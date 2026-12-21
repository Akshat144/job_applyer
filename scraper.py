#!/usr/bin/env python3
"""ApplyDesk background job scraper (zero AI API calls, zero credentials).

Aggregates internships and research opportunities for India & Remote from:
  - LinkedIn, Indeed, Google Jobs, and Naukri via python-jobspy
  - Public Greenhouse JSON API boards
  - Public Lever JSON API boards

Writes:
  - jobs.json     (matching ApplyDesk Needs Action feed schema)
  - run_log.json  (matching ApplyDesk Run Log schema)
"""

from __future__ import annotations

import hashlib
import html
import json
import os
import re
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

import requests

ROOT = Path(__file__).resolve().parent
JOBS_FILE = ROOT / "jobs.json"
RUN_LOG_FILE = ROOT / "run_log.json"

MAX_ROLES = 400
REQUEST_TIMEOUT = 15
HOURS_OLD = 96
RESULTS_PER_QUERY = 20
USER_AGENT = "ApplyDesk-Background-Feed/1.0 (+https://github.com/)"

# Safe public ATS board slugs (override via env vars if desired)
DEFAULT_GREENHOUSE_BOARDS = [
    "stripe",
    "figma",
    "databricks",
    "vercel",
    "anthropic",
    "scaleai",
    "huggingface",
    "notion",
    "razorpay",
]
DEFAULT_LEVER_BOARDS = [
    "palantir",
    "mistral",
    "spotify",
    "atlassian",
]

# Search queries targeting AI/ML, SDE, and CS / Research internships
JOBSPY_SITES = [
    ("linkedin", "LinkedIn", "linkedin.com"),
    ("indeed", "Indeed", "indeed.com"),
    ("google", "Google Jobs", "google.com"),
    ("naukri", "Naukri", "naukri.com"),
]

SEARCH_CONFIGS = [
    {
        "term": "AI ML intern",
        "google_term": "AI ML internship India OR remote",
        "location": "India",
        "is_remote": False,
        "tag": "India",
    },
    {
        "term": "software engineer intern",
        "google_term": "software engineer SDE internship India OR remote",
        "location": "India",
        "is_remote": False,
        "tag": "India",
    },
    {
        "term": "computer science research intern",
        "google_term": "computer science summer research internship India OR remote",
        "location": "India",
        "is_remote": False,
        "tag": "India",
    },
    {
        "term": "machine learning software intern",
        "google_term": "remote machine learning software internship",
        "location": "Remote",
        "is_remote": True,
        "tag": "Remote",
    },
]

ROLE_INTERN_RE = re.compile(
    r"\b(intern|internship|summer research|research fellow|fellowship|student researcher|apprentice|co-op|coop|trainee)\b",
    re.IGNORECASE,
)
ROLE_TECH_RE = re.compile(
    r"\b(ai|ml|machine learning|deep learning|nlp|llm|computer vision|data scien|sde|software|backend|frontend|full[- ]?stack|developer|engineer|systems|cloud|devops|android|ios|research|computer science|cs|algorithms|distributed|security|pytorch|tensorflow|genai)\b",
    re.IGNORECASE,
)
LOC_ALLOW_RE = re.compile(
    r"\b(india|remote|worldwide|anywhere|global|bengaluru|bangalore|hyderabad|pune|mumbai|delhi|noida|gurgaon|gurugram|chennai|kolkata|apac|work from home|wfh)\b",
    re.IGNORECASE,
)
TAG_RE = re.compile(r"<[^>]+>")


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def utc_stamp() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")


def today_utc() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def clean_text(val: Any, limit: int = 500) -> str:
    if val is None:
        return ""
    s = str(val)
    if s.lower() in ("nan", "none", "nat"):
        return ""
    s = html.unescape(s)
    s = TAG_RE.sub(" ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s[:limit]


def normalize_url(raw: Any) -> str:
    s = clean_text(raw, 1000)
    if not s:
        return ""
    if not re.match(r"^https?://", s, re.IGNORECASE):
        return ""
    try:
        parsed = urlparse(s)
        kept = [
            (k, v)
            for k, v in parse_qsl(parsed.query, keep_blank_values=False)
            if not k.lower().startswith("utm_")
            and k.lower() not in ("ref", "source", "trk", "trackingid")
        ]
        path = parsed.path.rstrip("/") or "/"
        return urlunparse(
            (parsed.scheme.lower(), parsed.netloc.lower(), path, "", urlencode(kept), "")
        )
    except Exception:
        return s


def make_job_id(company: str, role: str, url: str) -> str:
    digest = hashlib.sha1(f"{company.lower()}|{role.lower()}|{url.lower()}".encode("utf-8")).hexdigest()
    return f"job_{digest[:12]}"


def infer_track(title: str, summary: str = "") -> str:
    text = f"{title} {summary}".lower()
    if re.search(
        r"\b(research|fellowship|srip|surp|lab|professor|iit|iisc|nit|iiit|paper|thesis|summer research|visiting student|ra |ml researcher|student researcher)\b",
        text,
    ):
        return "Research"
    if re.search(
        r"\b(ai|ml|machine learning|deep learning|nlp|llm|computer vision|cv|data scien|pytorch|tensorflow|genai|generative ai)\b",
        text,
    ):
        return "AI/ML"
    if re.search(
        r"\b(sde|software|backend|frontend|full[- ]?stack|developer|engineer|devops|android|ios|react|node|systems|cloud|intern)\b",
        text,
    ):
        return "SDE"
    return "Other"


def is_relevant_ats_role(title: str, location: str, summary: str) -> bool:
    combined = f"{title} {summary}"
    if not ROLE_INTERN_RE.search(title) and not re.search(r"\b(summer research|fellowship)\b", title, re.I):
        return False
    if not ROLE_TECH_RE.search(combined):
        return False
    loc = clean_text(location, 160)
    if loc and not LOC_ALLOW_RE.search(loc):
        return False
    return True


def format_date_str(val: Any) -> str:
    raw = clean_text(val, 40)
    if not raw:
        return f"Posted {today_utc()}"
    m = re.match(r"^(\d{4}-\d{2}-\d{2})", raw)
    if m:
        return f"Posted {m.group(1)}"
    return f"Posted {raw[:24]}"


def load_existing_jobs(path: Path) -> list[dict[str, Any]]:
    if not path.exists():
        return []
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return []
    if isinstance(raw, list):
        return [it for it in raw if isinstance(it, dict)]
    if isinstance(raw, dict):
        for key in ("needsAction", "needs_action", "jobs"):
            arr = raw.get(key)
            if isinstance(arr, list):
                return [it for it in arr if isinstance(it, dict)]
    return []


def dedupe_key_pair(item: dict[str, Any]) -> tuple[str, str]:
    company = clean_text(item.get("company") or item.get("org") or "", 160).lower()
    role = clean_text(item.get("role") or item.get("title") or "", 200).lower()
    url = normalize_url(item.get("url") or item.get("link") or "")
    return url, f"{company}::{role}"


def build_job_record(
    source: str,
    company: str,
    role: str,
    url: str,
    posted_raw: Any,
    reason: str,
    summary: str,
) -> dict[str, Any] | None:
    clean_company = clean_text(company, 140)
    clean_role = clean_text(role, 200)
    clean_url = normalize_url(url)
    if not clean_company or not clean_role:
        return None
    clean_summary = clean_text(summary, 420)
    return {
        "id": make_job_id(clean_company, clean_role, clean_url),
        "source": clean_text(source, 48) or "Feed",
        "company": clean_company,
        "role": clean_role,
        "track": infer_track(clean_role, clean_summary),
        "deadlineOrPosted": format_date_str(posted_raw),
        "url": clean_url,
        "reason": clean_text(reason, 140),
        "summary": clean_summary,
    }


def classify_error(err: Exception | str) -> str:
    msg = str(err).strip()
    low = msg.lower()
    if "429" in low or "rate limit" in low or "too many requests" in low:
        return "429 Rate limit"
    if "403" in low or "captcha" in low or "blocked" in low or "cloudflare" in low:
        return "403 / CAPTCHA / blocked"
    if "timeout" in low or "timed out" in low:
        return "Request timeout"
    if "not supported" in low or "invalid site" in low:
        return "Site unsupported by installed jobspy version"
    return msg[:140] or "Request failed"


def run_jobspy(
    collected: list[dict[str, Any]],
    platforms: list[dict[str, Any]],
    blocked: list[dict[str, str]],
) -> None:
    try:
        from jobspy import scrape_jobs  # type: ignore
    except Exception as exc:
        reason = f"python-jobspy unavailable: {classify_error(exc)}"
        blocked.append({"timestamp": utc_stamp(), "site": "python-jobspy", "reason": reason})
        for _, label, _ in JOBSPY_SITES:
            platforms.append(
                {
                    "platform": label,
                    "scanned": 0,
                    "autoSubmitted": 0,
                    "needsAction": 0,
                    "skipped": 1,
                    "notes": "jobspy import failed",
                }
            )
        return

    for site_key, label, domain in JOBSPY_SITES:
        scanned = 0
        kept = 0
        skipped = 0
        notes_parts: list[str] = []

        for cfg in SEARCH_CONFIGS:
            # Naukri is India-only; skip separate remote-only pass
            if site_key == "naukri" and cfg["is_remote"]:
                continue

            try:
                kwargs: dict[str, Any] = {
                    "site_name": [site_key],
                    "search_term": cfg["term"],
                    "location": cfg["location"],
                    "results_wanted": RESULTS_PER_QUERY,
                    "hours_old": HOURS_OLD,
                    "is_remote": cfg["is_remote"],
                    "country_indeed": "India" if not cfg["is_remote"] else "USA",
                    "verbose": 0,
                }
                if site_key == "google":
                    kwargs["google_search_term"] = cfg["google_term"]

                df = scrape_jobs(**kwargs)
                if df is None or getattr(df, "empty", True):
                    continue

                rows = df.to_dict(orient="records")
                scanned += len(rows)

                for r in rows:
                    title = clean_text(r.get("title"), 200)
                    company = clean_text(r.get("company"), 140)
                    url = r.get("job_url_direct") or r.get("job_url") or ""
                    loc = clean_text(r.get("location"), 100)
                    desc = clean_text(r.get("description"), 420)
                    posted = r.get("date_posted")

                    if not title or not company:
                        skipped += 1
                        continue
                    if not ROLE_TECH_RE.search(f"{title} {desc}"):
                        skipped += 1
                        continue

                    loc_note = loc or cfg["tag"]
                    reason = f"{loc_note} · Manual apply"
                    record = build_job_record(
                        source=label,
                        company=company,
                        role=title,
                        url=url,
                        posted_raw=posted,
                        reason=reason,
                        summary=desc,
                    )
                    if record:
                        collected.append(record)
                        kept += 1
                    else:
                        skipped += 1
            except Exception as exc:
                reason = classify_error(exc)
                skipped += 1
                notes_parts.append(reason)
                blocked.append(
                    {
                        "timestamp": utc_stamp(),
                        "site": domain,
                        "reason": f"{cfg['term']} ({cfg['tag']}): {reason}",
                    }
                )
            time.sleep(1.5)

        platform_note = "python-jobspy"
        if notes_parts:
            unique_notes = list(dict.fromkeys(notes_parts))
            platform_note = "; ".join(unique_notes)[:120]

        platforms.append(
            {
                "platform": label,
                "scanned": scanned,
                "autoSubmitted": 0,
                "needsAction": kept,
                "skipped": skipped,
                "notes": platform_note,
            }
        )


def fetch_greenhouse(
    session: requests.Session,
    slugs: list[str],
    collected: list[dict[str, Any]],
    platforms: list[dict[str, Any]],
    blocked: list[dict[str, str]],
) -> None:
    scanned = 0
    kept = 0
    skipped = 0
    errors: list[str] = []

    for slug in slugs:
        url = f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs"
        try:
            res = session.get(url, timeout=REQUEST_TIMEOUT)
            if res.status_code == 429:
                skipped += 1
                errors.append(f"{slug}: 429")
                blocked.append(
                    {
                        "timestamp": utc_stamp(),
                        "site": f"boards-api.greenhouse.io/{slug}",
                        "reason": "429 Rate limit",
                    }
                )
                continue
            if not res.ok:
                skipped += 1
                errors.append(f"{slug}: HTTP {res.status_code}")
                blocked.append(
                    {
                        "timestamp": utc_stamp(),
                        "site": f"boards-api.greenhouse.io/{slug}",
                        "reason": f"HTTP {res.status_code}",
                    }
                )
                continue

            data = res.json()
            jobs = data.get("jobs", []) if isinstance(data, dict) else []
            scanned += len(jobs)

            for job in jobs:
                if not isinstance(job, dict):
                    continue
                title = clean_text(job.get("title"), 200)
                loc_obj = job.get("location")
                location = clean_text(loc_obj.get("name") if isinstance(loc_obj, dict) else loc_obj, 140)
                if not is_relevant_ats_role(title, location, ""):
                    continue

                company = slug.replace("-", " ").title()
                posted = job.get("updated_at") or job.get("first_published") or ""
                job_url = job.get("absolute_url") or ""
                reason = f"{location or 'Remote'} · ATS form"
                record = build_job_record(
                    source="Greenhouse",
                    company=company,
                    role=title,
                    url=job_url,
                    posted_raw=posted,
                    reason=reason,
                    summary=f"{company} — {location}" if location else company,
                )
                if record:
                    collected.append(record)
                    kept += 1
        except Exception as exc:
            reason = classify_error(exc)
            skipped += 1
            errors.append(f"{slug}: {reason}")
            blocked.append(
                {
                    "timestamp": utc_stamp(),
                    "site": f"boards-api.greenhouse.io/{slug}",
                    "reason": reason,
                }
            )
        time.sleep(0.3)

    note = f"{len(slugs)} public boards"
    if errors:
        note = f"{note}; {len(errors)} skipped"
    platforms.append(
        {
            "platform": "Greenhouse",
            "scanned": scanned,
            "autoSubmitted": 0,
            "needsAction": kept,
            "skipped": skipped,
            "notes": note,
        }
    )


def fetch_lever(
    session: requests.Session,
    slugs: list[str],
    collected: list[dict[str, Any]],
    platforms: list[dict[str, Any]],
    blocked: list[dict[str, str]],
) -> None:
    scanned = 0
    kept = 0
    skipped = 0
    errors: list[str] = []

    for slug in slugs:
        url = f"https://api.lever.co/v0/postings/{slug}?mode=json"
        try:
            res = session.get(url, timeout=REQUEST_TIMEOUT)
            if res.status_code == 429:
                skipped += 1
                errors.append(f"{slug}: 429")
                blocked.append(
                    {
                        "timestamp": utc_stamp(),
                        "site": f"api.lever.co/{slug}",
                        "reason": "429 Rate limit",
                    }
                )
                continue
            if not res.ok:
                skipped += 1
                errors.append(f"{slug}: HTTP {res.status_code}")
                blocked.append(
                    {
                        "timestamp": utc_stamp(),
                        "site": f"api.lever.co/{slug}",
                        "reason": f"HTTP {res.status_code}",
                    }
                )
                continue

            jobs = res.json()
            if not isinstance(jobs, list):
                continue
            scanned += len(jobs)

            for job in jobs:
                if not isinstance(job, dict):
                    continue
                title = clean_text(job.get("text"), 200)
                cats = job.get("categories") if isinstance(job.get("categories"), dict) else {}
                location = clean_text(cats.get("location") or job.get("country") or "", 140)
                summary = clean_text(job.get("descriptionPlain") or job.get("description") or "", 420)
                if not is_relevant_ats_role(title, location, summary):
                    continue

                company = slug.replace("-", " ").title()
                created_ms = job.get("createdAt")
                if isinstance(created_ms, (int, float)) and created_ms > 0:
                    posted = datetime.fromtimestamp(created_ms / 1000, tz=timezone.utc).strftime("%Y-%m-%d")
                else:
                    posted = ""
                job_url = job.get("hostedUrl") or job.get("applyUrl") or ""
                reason = f"{location or 'Remote'} · ATS form"
                record = build_job_record(
                    source="Lever",
                    company=company,
                    role=title,
                    url=job_url,
                    posted_raw=posted,
                    reason=reason,
                    summary=summary,
                )
                if record:
                    collected.append(record)
                    kept += 1
        except Exception as exc:
            reason = classify_error(exc)
            skipped += 1
            errors.append(f"{slug}: {reason}")
            blocked.append(
                {
                    "timestamp": utc_stamp(),
                    "site": f"api.lever.co/{slug}",
                    "reason": reason,
                }
            )
        time.sleep(0.3)

    note = f"{len(slugs)} public boards"
    if errors:
        note = f"{note}; {len(errors)} skipped"
    platforms.append(
        {
            "platform": "Lever",
            "scanned": scanned,
            "autoSubmitted": 0,
            "needsAction": kept,
            "skipped": skipped,
            "notes": note,
        }
    )


def parse_board_env(env_name: str, default: list[str]) -> list[str]:
    raw = os.getenv(env_name, "").strip()
    if not raw:
        return default
    cleaned = [re.sub(r"[^a-z0-9_-]", "", s.strip().lower()) for s in raw.split(",")]
    return [s for s in cleaned if s] or default


def write_json_atomic(path: Path, payload: dict[str, Any]) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    tmp.replace(path)


def main() -> None:
    existing = load_existing_jobs(JOBS_FILE)
    seen_urls: set[str] = set()
    seen_pairs: set[str] = set()
    for item in existing:
        u, pair = dedupe_key_pair(item)
        if u:
            seen_urls.add(u)
        if pair and pair != "::":
            seen_pairs.add(pair)

    collected: list[dict[str, Any]] = []
    platforms: list[dict[str, Any]] = []
    blocked: list[dict[str, str]] = []

    run_jobspy(collected, platforms, blocked)

    session = requests.Session()
    session.headers.update({"User-Agent": USER_AGENT})
    gh_slugs = parse_board_env("GREENHOUSE_BOARDS", DEFAULT_GREENHOUSE_BOARDS)
    lv_slugs = parse_board_env("LEVER_BOARDS", DEFAULT_LEVER_BOARDS)

    fetch_greenhouse(session, gh_slugs, collected, platforms, blocked)
    fetch_lever(session, lv_slugs, collected, platforms, blocked)

    newly_added: list[dict[str, Any]] = []
    for item in collected:
        u, pair = dedupe_key_pair(item)
        if (u and u in seen_urls) or (pair != "::" and pair in seen_pairs):
            continue
        if u:
            seen_urls.add(u)
        if pair != "::":
            seen_pairs.add(pair)
        newly_added.append(item)

    merged = (newly_added + existing)[:MAX_ROLES]
    total_scanned = sum(p["scanned"] for p in platforms)
    total_skipped = sum(p["skipped"] for p in platforms)

    jobs_payload: dict[str, Any] = {
        "updatedAt": utc_now_iso(),
        "needsAction": merged,
    }

    run_log_payload: dict[str, Any] = {
        "runDate": utc_stamp(),
        "sourceLabel": "GitHub Actions (job_hunter)",
        "updatedAt": utc_now_iso(),
        "newlyAdded": len(newly_added),
        "totalScanned": total_scanned,
        "totalStored": len(merged),
        "totalSkipped": total_skipped,
        "aiCallsUsed": 0,
        "platforms": platforms,
        "blockedEvents": blocked[:100],
        "notes": (
            f"Newly added: {len(newly_added)} | Total stored: {len(merged)} "
            f"| Skipped/blocked: {total_skipped} | AI calls used: 0"
        ),
    }

    write_json_atomic(JOBS_FILE, jobs_payload)
    write_json_atomic(RUN_LOG_FILE, run_log_payload)

    print(
        f"Done: scanned={total_scanned}, new={len(newly_added)}, "
        f"stored={len(merged)}, skipped={total_skipped}, ai_calls=0"
    )


if __name__ == "__main__":
    main()
