#!/usr/bin/env python3
"""ApplyDesk multi-source background opportunity scraper (zero AI API calls, zero credentials).

Discovers and classifies opportunities strictly into 4 tracks:
  - "Intern" | "Job" | "Research" | "Hackathon"

Filters out excluded terms (PhD, Ph.D, postdoc, faculty, professor, senior,
staff, principal, 5+ years, 3+ years) and unclassifiable news/blog fluff.

Sources checked (each isolated in its own try/except with short timeouts):
  1. python-jobspy: LinkedIn, Indeed, Glassdoor, Google Jobs, Naukri (India & Remote)
  2. Public ATS JSON APIs: Greenhouse & Lever (internships, research, entry-level jobs)
  3. Hackathons (online or India): Devpost, Unstop, Devfolio, MLH
  4. Open-web discovery (no-key RSS): Google News RSS across all 5 broad keyword sets

Writes:
  - jobs.json     (deduplicated latest ~500 entries with strict 4-track labels)
  - run_log.json  (per-source scanned/new/skipped counts, blocked events, 0 AI calls)
"""

from __future__ import annotations

import hashlib
import html
import json
import os
import re
import time
from collections import Counter
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, quote_plus, urlencode, urlparse, urlunparse

import requests

try:
    import feedparser  # type: ignore
except Exception:
    feedparser = None  # type: ignore

try:
    from bs4 import BeautifulSoup  # type: ignore
except Exception:
    BeautifulSoup = None  # type: ignore

ROOT = Path(__file__).resolve().parent
JOBS_FILE = ROOT / "jobs.json"
RUN_LOG_FILE = ROOT / "run_log.json"
KEYWORDS_FILE = ROOT / "keywords.json"

MAX_ROLES = 500
REQUEST_TIMEOUT = 12
HOURS_OLD = 96
RESULTS_PER_QUERY = 15
USER_AGENT = (
    "Mozilla/5.0 (compatible; ApplyDeskFeedBot/2.0; +https://github.com/)"
)

VALID_TRACKS = ("Intern", "Job", "Research", "Hackathon")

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

# python-jobspy platforms (includes Glassdoor)
JOBSPY_SITES = [
    ("linkedin", "LinkedIn", "linkedin.com"),
    ("indeed", "Indeed", "indeed.com"),
    ("glassdoor", "Glassdoor", "glassdoor.com"),
    ("google", "Google Jobs", "google.com"),
    ("naukri", "Naukri", "naukri.com"),
]

# Broad queries covering Internships, Research, and entry-level Jobs
JOBSPY_SEARCHES = [
    {
        "term": "AI ML internship",
        "google_term": '"AI/ML internship" OR "machine learning internship" India OR remote',
        "location": "India",
        "is_remote": False,
        "tag": "India",
        "default_category": "Intern",
    },
    {
        "term": "software engineering intern",
        "google_term": '"software engineering internship" OR "SDE internship" India OR remote',
        "location": "India",
        "is_remote": False,
        "tag": "India",
        "default_category": "Intern",
    },
    {
        "term": "computer science research intern",
        "google_term": '"computer science research internship" OR "undergraduate research fellowship"',
        "location": "India",
        "is_remote": False,
        "tag": "India",
        "default_category": "Research",
    },
    {
        "term": "machine learning software intern",
        "google_term": "remote machine learning OR software engineering internship",
        "location": "Remote",
        "is_remote": True,
        "tag": "Remote",
        "default_category": "Intern",
    },
    {
        "term": "software engineer AI engineer entry level",
        "google_term": '"software engineer" OR "AI engineer" entry level India OR remote',
        "location": "India",
        "is_remote": False,
        "tag": "India",
        "default_category": "Job",
    },
]

# Open-web no-key Google News RSS queries (broad platform-agnostic discovery)
RSS_QUERIES = [
    (
        '"AI/ML internship" OR "machine learning internship"',
        "Intern",
        "AI/ML Internships",
    ),
    (
        '"software engineering internship" OR "SDE internship"',
        "Intern",
        "SDE Internships",
    ),
    (
        '"computer science research internship" OR "undergraduate research fellowship"',
        "Research",
        "CS Research Fellowships",
    ),
    (
        '"AI hackathon" OR "coding hackathon" OR "online hackathon"',
        "Hackathon",
        "Hackathons",
    ),
    (
        '"software engineer" OR "AI engineer" entry level',
        "Job",
        "Entry-Level Jobs",
    ),
]

HACKATHON_RE = re.compile(
    r"\b(hackathon|buildathon|ideathon|datathon|codefest|competition|mlh|devpost|devfolio|unstop|makeathon)\b",
    re.IGNORECASE,
)
RESEARCH_RE = re.compile(
    r"\b(research|fellowship|srip|surp|lab|iit|iisc|nit|iiit|paper|thesis|summer research|visiting student|ra |ml researcher|student researcher|undergraduate research)\b",
    re.IGNORECASE,
)
INTERN_RE = re.compile(
    r"\b(intern|internship|summer research|research fellow|fellowship|student researcher|apprentice|co-op|coop|trainee)\b",
    re.IGNORECASE,
)
ENTRY_JOB_RE = re.compile(
    r"\b(entry[- ]?level|new grad|graduate|junior|jr\.?|associate|fresher|sde[- ]?1|sde[- ]?i|0[- ]2 years)\b",
    re.IGNORECASE,
)
TECH_RE = re.compile(
    r"\b(ai|ml|machine learning|deep learning|nlp|llm|computer vision|data scien|sde|software|backend|frontend|full[- ]?stack|developer|engineer|systems|cloud|devops|android|ios|research|computer science|cs|algorithms|distributed|security|pytorch|tensorflow|genai|coding|hackathon)\b",
    re.IGNORECASE,
)
DEFAULT_EXCLUDE_TERMS = [
    "phd",
    "ph.d",
    "postdoc",
    "post-doc",
    "faculty",
    "professor",
    "senior",
    "staff",
    "principal",
    "5+ years",
    "3+ years",
]
EXCLUDE_RE = re.compile(
    r"(?:\bphd\b|ph\.d\.?|\bpostdoc\b|\bpost-doc\b|\bfaculty\b|\bprofessor\b|\bsenior\b|\bstaff\b|\bprincipal\b|\b5\+\s*years\b|\b3\+\s*years\b)",
    re.IGNORECASE,
)


def load_keyword_rules() -> tuple[list[str], list[str]]:
    include_kw: list[str] = []
    exclude_kw: list[str] = list(DEFAULT_EXCLUDE_TERMS)

    if KEYWORDS_FILE.exists():
        try:
            raw = json.loads(KEYWORDS_FILE.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                if isinstance(raw.get("include"), list):
                    include_kw = [str(x).strip().lower() for x in raw["include"] if str(x).strip()]
                if isinstance(raw.get("exclude"), list):
                    exclude_kw = [str(x).strip().lower() for x in raw["exclude"] if str(x).strip()]
        except Exception:
            pass

    env_inc = os.getenv("INCLUDE_KEYWORDS", "").strip()
    if env_inc:
        include_kw = [s.strip().lower() for s in env_inc.split(",") if s.strip()]

    env_exc = os.getenv("EXCLUDE_KEYWORDS", "").strip()
    if env_exc:
        exclude_kw = [s.strip().lower() for s in env_exc.split(",") if s.strip()]

    return include_kw, exclude_kw


ACTIVE_INCLUDE_KEYWORDS, ACTIVE_EXCLUDE_KEYWORDS = load_keyword_rules()
EXCLUDED_COUNTER = 0
FLUFF_RE = re.compile(
    r"\b(how to (?:get|land|crack|prepare|win)|top \d+ |best \d+ |salary trends|why .* failed|interview tips|career advice|opinion:|podcast:|newsletter|stock price|layoffs? at|funding round)\b",
    re.IGNORECASE,
)
LOC_ALLOW_RE = re.compile(
    r"\b(india|remote|worldwide|anywhere|global|online|virtual|bengaluru|bangalore|hyderabad|pune|mumbai|delhi|noida|gurgaon|gurugram|chennai|kolkata|apac|work from home|wfh)\b",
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
    if not s or not re.match(r"^https?://", s, re.IGNORECASE):
        return ""
    try:
        parsed = urlparse(s)
        kept = [
            (k, v)
            for k, v in parse_qsl(parsed.query, keep_blank_values=False)
            if not k.lower().startswith("utm_")
            and k.lower() not in ("ref", "source", "trk", "trackingid", "oc")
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


def is_excluded(title: str, summary: str = "") -> bool:
    global EXCLUDED_COUNTER
    hay = f"{title} {summary}".lower()
    if ACTIVE_EXCLUDE_KEYWORDS:
        hit = any(kw in hay for kw in ACTIVE_EXCLUDE_KEYWORDS)
    else:
        hit = bool(EXCLUDE_RE.search(hay))
    if hit:
        EXCLUDED_COUNTER += 1
    return hit


def matches_include_rule(title: str, summary: str = "", track: str = "Job") -> bool:
    if not ACTIVE_INCLUDE_KEYWORDS:
        return True
    if track == "Hackathon":
        return True
    hay = f"{title} {summary}".lower()
    return any(kw in hay for kw in ACTIVE_INCLUDE_KEYWORDS)


def is_fluff(title: str, summary: str = "") -> bool:
    text = f"{title} {summary}".strip()
    if len(title.strip()) < 4:
        return True
    if FLUFF_RE.search(title):
        return True
    return False


def classify_track(title: str, summary: str = "", default: str = "Job") -> str:
    title_low = title.lower()
    text = f"{title} {summary}".lower()
    if default == "Hackathon" or HACKATHON_RE.search(title_low) or HACKATHON_RE.search(text):
        return "Hackathon"
    if RESEARCH_RE.search(title_low):
        return "Research"
    if INTERN_RE.search(title_low):
        return "Intern"
    if RESEARCH_RE.search(text):
        return "Research"
    if INTERN_RE.search(text):
        return "Intern"
    if default in VALID_TRACKS and default != "Job":
        return default
    return "Job"


def is_relevant_ats_role(title: str, location: str, summary: str) -> tuple[bool, str]:
    combined = f"{title} {summary}"
    if is_excluded(title, summary) or is_fluff(title, summary):
        return False, ""
    if not TECH_RE.search(combined):
        return False, ""
    is_intern = bool(INTERN_RE.search(title))
    is_research = bool(RESEARCH_RE.search(title))
    is_entry = bool(ENTRY_JOB_RE.search(title))
    if not (is_intern or is_research or is_entry):
        return False, ""
    loc = clean_text(location, 160)
    if loc and not LOC_ALLOW_RE.search(loc):
        return False, ""
    if is_research:
        return True, "Research"
    if is_intern:
        return True, "Intern"
    return True, "Job"


def format_date_str(val: Any, prefix: str = "Posted") -> str:
    raw = clean_text(val, 60)
    if not raw:
        return f"{prefix} {today_utc()}"
    m = re.match(r"^(\d{4}-\d{2}-\d{2})", raw)
    if m:
        return f"{prefix} {m.group(1)}"
    try:
        dt = parsedate_to_datetime(raw)
        return f"{prefix} {dt.strftime('%Y-%m-%d')}"
    except Exception:
        return f"{prefix} {raw[:24]}"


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


def build_record(
    source: str,
    company: str,
    role: str,
    url: str,
    date_raw: Any,
    reason: str,
    summary: str,
    category: str,
    date_prefix: str = "Posted",
) -> dict[str, Any] | None:
    clean_company = clean_text(company, 140)
    clean_role = clean_text(role, 200)
    clean_url = normalize_url(url)
    clean_summary = clean_text(summary, 420)
    if not clean_company or not clean_role or not clean_url:
        return None
    if is_excluded(clean_role, clean_summary) or is_fluff(clean_role, clean_summary):
        return None
    track = classify_track(clean_role, clean_summary, default=category if category in VALID_TRACKS else "Job")
    if not matches_include_rule(clean_role, clean_summary, track):
        return None
    return {
        "id": make_job_id(clean_company, clean_role, clean_url),
        "source": clean_text(source, 48) or "Feed",
        "company": clean_company,
        "role": clean_role,
        "track": track,
        "deadlineOrPosted": format_date_str(date_raw, prefix=date_prefix),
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
        return "Unsupported site in installed jobspy version"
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
                    "scope": "Internship / Research / Job",
                    "scanned": 0,
                    "autoSubmitted": 0,
                    "needsAction": 0,
                    "newlyAdded": 0,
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

        for cfg in JOBSPY_SEARCHES:
            # Naukri is India-only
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
                    if not TECH_RE.search(f"{title} {desc}"):
                        skipped += 1
                        continue

                    category = classify_track(title, desc, default=cfg["default_category"])
                    record = build_record(
                        source=label,
                        company=company,
                        role=title,
                        url=url,
                        date_raw=posted,
                        reason=f"{loc or cfg['tag']} · {category}",
                        summary=desc,
                        category=category,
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
            time.sleep(1.2)

        note = "python-jobspy"
        if notes_parts:
            note = "; ".join(list(dict.fromkeys(notes_parts)))[:120]

        platforms.append(
            {
                "platform": label,
                "scope": "Internship / Research / Job",
                "scanned": scanned,
                "autoSubmitted": 0,
                "needsAction": kept,
                "newlyAdded": 0,
                "skipped": skipped,
                "notes": note,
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
            if not res.ok:
                reason = "429 Rate limit" if res.status_code == 429 else f"HTTP {res.status_code}"
                skipped += 1
                errors.append(f"{slug}: {reason}")
                blocked.append({"timestamp": utc_stamp(), "site": f"greenhouse/{slug}", "reason": reason})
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
                ok, cat = is_relevant_ats_role(title, location, "")
                if not ok:
                    continue

                company = slug.replace("-", " ").title()
                record = build_record(
                    source="Greenhouse",
                    company=company,
                    role=title,
                    url=job.get("absolute_url") or "",
                    date_raw=job.get("updated_at") or job.get("first_published") or "",
                    reason=f"{location or 'Remote'} · ATS form",
                    summary=f"{company} — {location}" if location else company,
                    category=cat,
                )
                if record:
                    collected.append(record)
                    kept += 1
        except Exception as exc:
            reason = classify_error(exc)
            skipped += 1
            errors.append(f"{slug}: {reason}")
            blocked.append({"timestamp": utc_stamp(), "site": f"greenhouse/{slug}", "reason": reason})
        time.sleep(0.25)

    note = f"{len(slugs)} public boards"
    if errors:
        note = f"{note}; {len(errors)} skipped"
    platforms.append(
        {
            "platform": "Greenhouse",
            "scope": "Internship / Research / Job",
            "scanned": scanned,
            "autoSubmitted": 0,
            "needsAction": kept,
            "newlyAdded": 0,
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
            if not res.ok:
                reason = "429 Rate limit" if res.status_code == 429 else f"HTTP {res.status_code}"
                skipped += 1
                errors.append(f"{slug}: {reason}")
                blocked.append({"timestamp": utc_stamp(), "site": f"lever/{slug}", "reason": reason})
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
                ok, cat = is_relevant_ats_role(title, location, summary)
                if not ok:
                    continue

                company = slug.replace("-", " ").title()
                created_ms = job.get("createdAt")
                posted = (
                    datetime.fromtimestamp(created_ms / 1000, tz=timezone.utc).strftime("%Y-%m-%d")
                    if isinstance(created_ms, (int, float)) and created_ms > 0
                    else ""
                )
                record = build_record(
                    source="Lever",
                    company=company,
                    role=title,
                    url=job.get("hostedUrl") or job.get("applyUrl") or "",
                    date_raw=posted,
                    reason=f"{location or 'Remote'} · ATS form",
                    summary=summary,
                    category=cat,
                )
                if record:
                    collected.append(record)
                    kept += 1
        except Exception as exc:
            reason = classify_error(exc)
            skipped += 1
            errors.append(f"{slug}: {reason}")
            blocked.append({"timestamp": utc_stamp(), "site": f"lever/{slug}", "reason": reason})
        time.sleep(0.25)

    note = f"{len(slugs)} public boards"
    if errors:
        note = f"{note}; {len(errors)} skipped"
    platforms.append(
        {
            "platform": "Lever",
            "scope": "Internship / Research / Job",
            "scanned": scanned,
            "autoSubmitted": 0,
            "needsAction": kept,
            "newlyAdded": 0,
            "skipped": skipped,
            "notes": note,
        }
    )


def fetch_devpost(
    session: requests.Session,
    collected: list[dict[str, Any]],
    platforms: list[dict[str, Any]],
    blocked: list[dict[str, str]],
) -> None:
    scanned = 0
    kept = 0
    skipped = 0
    note = "Public JSON API"
    try:
        res = session.get(
            "https://devpost.com/api/hackathons",
            params={
                "status[]": ["open", "upcoming"],
                "open_to[]": "public",
                "order_by": "deadline",
                "per_page": 25,
            },
            timeout=REQUEST_TIMEOUT,
        )
        if not res.ok:
            reason = "429 Rate limit" if res.status_code == 429 else f"HTTP {res.status_code}"
            skipped += 1
            note = reason
            blocked.append({"timestamp": utc_stamp(), "site": "devpost.com", "reason": reason})
        else:
            data = res.json()
            items = data.get("hackathons", []) if isinstance(data, dict) else []
            scanned = len(items)
            for item in items:
                if not isinstance(item, dict):
                    continue
                title = clean_text(item.get("title"), 180)
                org = clean_text(item.get("organization_name") or "Devpost", 120)
                url = item.get("url") or ""
                loc_obj = item.get("displayed_location")
                loc = clean_text(
                    loc_obj.get("location") if isinstance(loc_obj, dict) else loc_obj, 100
                )
                if loc and not LOC_ALLOW_RE.search(loc):
                    continue
                themes = ", ".join(
                    clean_text(t.get("name"), 30)
                    for t in (item.get("themes") or [])
                    if isinstance(t, dict) and t.get("name")
                )
                prize = clean_text(item.get("prize_amount"), 40)
                summary = " · ".join(p for p in [loc or "Online", prize, themes] if p)
                deadline = item.get("submission_period_dates") or ""
                record = build_record(
                    source="Devpost",
                    company=org,
                    role=title,
                    url=url,
                    date_raw=deadline,
                    reason=f"{loc or 'Online'} · Hackathon",
                    summary=summary,
                    category="Hackathon",
                    date_prefix="Window",
                )
                if record:
                    collected.append(record)
                    kept += 1
    except Exception as exc:
        reason = classify_error(exc)
        skipped += 1
        note = reason
        blocked.append({"timestamp": utc_stamp(), "site": "devpost.com", "reason": reason})

    platforms.append(
        {
            "platform": "Devpost",
            "scope": "Hackathon",
            "scanned": scanned,
            "autoSubmitted": 0,
            "needsAction": kept,
            "newlyAdded": 0,
            "skipped": skipped,
            "notes": note,
        }
    )


def fetch_unstop(
    session: requests.Session,
    collected: list[dict[str, Any]],
    platforms: list[dict[str, Any]],
    blocked: list[dict[str, str]],
) -> None:
    scanned = 0
    kept = 0
    skipped = 0
    note = "Public API"
    try:
        res = session.get(
            "https://unstop.com/api/public/opportunity/search-result",
            params={"opportunity": "hackathons", "per_page": 25, "oppstatus": "open"},
            headers={"Accept": "application/json"},
            timeout=REQUEST_TIMEOUT,
        )
        if not res.ok:
            reason = "429 Rate limit" if res.status_code == 429 else f"HTTP {res.status_code}"
            skipped += 1
            note = reason
            blocked.append({"timestamp": utc_stamp(), "site": "unstop.com", "reason": reason})
        else:
            payload = res.json()
            data_obj = payload.get("data", {}) if isinstance(payload, dict) else {}
            items = data_obj.get("data", []) if isinstance(data_obj, dict) else []
            scanned = len(items)
            for item in items:
                if not isinstance(item, dict):
                    continue
                title = clean_text(item.get("title"), 180)
                org_obj = item.get("organisation")
                org = clean_text(
                    org_obj.get("name") if isinstance(org_obj, dict) else (org_obj or "Unstop"),
                    120,
                )
                public_url = clean_text(item.get("public_url") or "", 400)
                url = (
                    public_url
                    if public_url.startswith("http")
                    else (f"https://unstop.com/{public_url.lstrip('/')}" if public_url else "")
                )
                mode = clean_text(item.get("region") or item.get("type") or "India / Online", 60)
                regn_reqs = item.get("regnRequirements")
                deadline = (
                    item.get("end_date")
                    or (regn_reqs.get("end_regn_dt") if isinstance(regn_reqs, dict) else "")
                    or ""
                )
                record = build_record(
                    source="Unstop",
                    company=org,
                    role=title,
                    url=url,
                    date_raw=deadline,
                    reason=f"{mode} · Hackathon",
                    summary=f"{org} — {mode}",
                    category="Hackathon",
                    date_prefix="Deadline",
                )
                if record:
                    collected.append(record)
                    kept += 1
    except Exception as exc:
        reason = classify_error(exc)
        skipped += 1
        note = reason
        blocked.append({"timestamp": utc_stamp(), "site": "unstop.com", "reason": reason})

    platforms.append(
        {
            "platform": "Unstop",
            "scope": "Hackathon",
            "scanned": scanned,
            "autoSubmitted": 0,
            "needsAction": kept,
            "newlyAdded": 0,
            "skipped": skipped,
            "notes": note,
        }
    )


def fetch_devfolio(
    session: requests.Session,
    collected: list[dict[str, Any]],
    platforms: list[dict[str, Any]],
    blocked: list[dict[str, str]],
) -> None:
    scanned = 0
    kept = 0
    skipped = 0
    note = "Public API"
    try:
        res = session.post(
            "https://api.devfolio.co/api/search/hackathons",
            json={"type": "application_open", "from": 0, "size": 25},
            headers={"Accept": "application/json", "Content-Type": "application/json"},
            timeout=REQUEST_TIMEOUT,
        )
        if not res.ok:
            reason = "429 Rate limit" if res.status_code == 429 else f"HTTP {res.status_code}"
            skipped += 1
            note = reason
            blocked.append({"timestamp": utc_stamp(), "site": "devfolio.co", "reason": reason})
        else:
            payload = res.json()
            hits = (
                payload.get("hits", {}).get("hits", [])
                if isinstance(payload, dict) and isinstance(payload.get("hits"), dict)
                else []
            )
            scanned = len(hits)
            for hit in hits:
                src = hit.get("_source", {}) if isinstance(hit, dict) else {}
                if not isinstance(src, dict):
                    continue
                name = clean_text(src.get("name"), 180)
                slug = clean_text(src.get("slug"), 120)
                url = f"https://{slug}.devfolio.co/" if slug else ""
                is_online = bool(src.get("is_online"))
                city = clean_text(src.get("city") or src.get("country") or "", 80)
                loc = "Online" if is_online else (city or "India")
                if not is_online and city and not LOC_ALLOW_RE.search(city):
                    continue
                deadline = src.get("ends_at") or src.get("starts_at") or ""
                tagline = clean_text(src.get("tagline") or "", 300)
                record = build_record(
                    source="Devfolio",
                    company=name or "Devfolio",
                    role=name,
                    url=url,
                    date_raw=deadline,
                    reason=f"{loc} · Hackathon",
                    summary=tagline or f"{loc} hackathon on Devfolio",
                    category="Hackathon",
                    date_prefix="Ends",
                )
                if record:
                    collected.append(record)
                    kept += 1
    except Exception as exc:
        reason = classify_error(exc)
        skipped += 1
        note = reason
        blocked.append({"timestamp": utc_stamp(), "site": "devfolio.co", "reason": reason})

    platforms.append(
        {
            "platform": "Devfolio",
            "scope": "Hackathon",
            "scanned": scanned,
            "autoSubmitted": 0,
            "needsAction": kept,
            "newlyAdded": 0,
            "skipped": skipped,
            "notes": note,
        }
    )


def fetch_mlh(
    session: requests.Session,
    collected: list[dict[str, Any]],
    platforms: list[dict[str, Any]],
    blocked: list[dict[str, str]],
) -> None:
    scanned = 0
    kept = 0
    skipped = 0
    note = "Public HTML"

    if BeautifulSoup is None:
        platforms.append(
            {
                "platform": "MLH",
                "scope": "Hackathon",
                "scanned": 0,
                "autoSubmitted": 0,
                "needsAction": 0,
                "newlyAdded": 0,
                "skipped": 1,
                "notes": "beautifulsoup4 not installed",
            }
        )
        return

    year = datetime.now(timezone.utc).year
    urls = [f"https://mlh.io/seasons/{year}/events", f"https://mlh.io/seasons/{year + 1}/events"]

    for page_url in urls:
        try:
            res = session.get(page_url, timeout=REQUEST_TIMEOUT)
            if not res.ok:
                reason = "429 Rate limit" if res.status_code == 429 else f"HTTP {res.status_code}"
                skipped += 1
                note = reason
                blocked.append({"timestamp": utc_stamp(), "site": "mlh.io", "reason": reason})
                continue

            soup = BeautifulSoup(res.text, "html.parser")
            cards = soup.select(".event-wrapper, .event")
            scanned += len(cards)
            for card in cards[:40]:
                name_el = card.select_one(".event-name, h3")
                link_el = card.select_one("a[href]")
                date_el = card.select_one(".event-date")
                loc_el = card.select_one(".event-location")
                mode_el = card.select_one(".event-hybrid-notes")

                title = clean_text(name_el.get_text(" ") if name_el else "", 180)
                href = clean_text(link_el.get("href") if link_el else "", 500)
                date_txt = clean_text(date_el.get_text(" ") if date_el else "", 60)
                loc_txt = clean_text(loc_el.get_text(" ") if loc_el else "", 100)
                mode_txt = clean_text(mode_el.get_text(" ") if mode_el else "", 80)

                if not title or not href:
                    continue
                if not LOC_ALLOW_RE.search(f"{loc_txt} {mode_txt}"):
                    continue

                record = build_record(
                    source="MLH",
                    company="Major League Hacking",
                    role=title,
                    url=href,
                    date_raw=date_txt,
                    reason=f"{mode_txt or loc_txt or 'Online'} · Hackathon",
                    summary=f"{loc_txt} {mode_txt}".strip(),
                    category="Hackathon",
                    date_prefix="Date",
                )
                if record:
                    collected.append(record)
                    kept += 1
        except Exception as exc:
            reason = classify_error(exc)
            skipped += 1
            note = reason
            blocked.append({"timestamp": utc_stamp(), "site": "mlh.io", "reason": reason})
        time.sleep(0.4)

    platforms.append(
        {
            "platform": "MLH",
            "scope": "Hackathon",
            "scanned": scanned,
            "autoSubmitted": 0,
            "needsAction": kept,
            "newlyAdded": 0,
            "skipped": skipped,
            "notes": note,
        }
    )


def fetch_google_news_rss(
    session: requests.Session,
    collected: list[dict[str, Any]],
    platforms: list[dict[str, Any]],
    blocked: list[dict[str, str]],
) -> None:
    scanned = 0
    kept = 0
    skipped = 0
    errors: list[str] = []

    if feedparser is None:
        platforms.append(
            {
                "platform": "Web RSS",
                "scope": "Internship / Research / Hackathon / Job",
                "scanned": 0,
                "autoSubmitted": 0,
                "needsAction": 0,
                "newlyAdded": 0,
                "skipped": 1,
                "notes": "feedparser not installed",
            }
        )
        return

    for query, default_cat, label in RSS_QUERIES:
        rss_url = (
            f"https://news.google.com/rss/search?q={quote_plus(query)}"
            "&hl=en-IN&gl=IN&ceid=IN:en"
        )
        try:
            res = session.get(rss_url, timeout=REQUEST_TIMEOUT)
            if not res.ok:
                reason = "429 Rate limit" if res.status_code == 429 else f"HTTP {res.status_code}"
                skipped += 1
                errors.append(f"{label}: {reason}")
                blocked.append({"timestamp": utc_stamp(), "site": "news.google.com/rss", "reason": f"{label}: {reason}"})
                continue

            parsed = feedparser.parse(res.content)
            entries = getattr(parsed, "entries", []) or []
            scanned += len(entries)

            for entry in entries[:20]:
                raw_title = clean_text(entry.get("title"), 220)
                link = entry.get("link") or ""
                published = entry.get("published") or ""
                summary = clean_text(entry.get("summary") or "", 360)
                source_obj = entry.get("source")
                publisher = clean_text(
                    source_obj.get("title") if isinstance(source_obj, dict) else "", 100
                )

                # Google News titles often append " - Publisher"
                if publisher and raw_title.endswith(f" - {publisher}"):
                    title = raw_title[: -(len(publisher) + 3)].strip()
                else:
                    title = raw_title

                if not title or not link:
                    continue

                if not TECH_RE.search(f"{title} {summary}"):
                    skipped += 1
                    continue
                cat = classify_track(title, summary, default=default_cat)
                record = build_record(
                    source="Web RSS",
                    company=publisher or "Web Discovery",
                    role=title,
                    url=link,
                    date_raw=published,
                    reason=f"{label} · Open-web discovery",
                    summary=summary,
                    category=cat,
                )
                if record:
                    collected.append(record)
                    kept += 1
        except Exception as exc:
            reason = classify_error(exc)
            skipped += 1
            errors.append(f"{label}: {reason}")
            blocked.append({"timestamp": utc_stamp(), "site": "news.google.com/rss", "reason": f"{label}: {reason}"})
        time.sleep(0.4)

    note = f"{len(RSS_QUERIES)} keyword RSS queries"
    if errors:
        note = f"{note}; {len(errors)} skipped"
    platforms.append(
        {
            "platform": "Web RSS",
            "scope": "Internship / Research / Hackathon / Job",
            "scanned": scanned,
            "autoSubmitted": 0,
            "needsAction": kept,
            "newlyAdded": 0,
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

    # 1. Job boards via python-jobspy (LinkedIn, Indeed, Glassdoor, Google Jobs, Naukri)
    run_jobspy(collected, platforms, blocked)

    session = requests.Session()
    session.headers.update({"User-Agent": USER_AGENT})

    # 2. Public ATS JSON APIs
    gh_slugs = parse_board_env("GREENHOUSE_BOARDS", DEFAULT_GREENHOUSE_BOARDS)
    lv_slugs = parse_board_env("LEVER_BOARDS", DEFAULT_LEVER_BOARDS)
    fetch_greenhouse(session, gh_slugs, collected, platforms, blocked)
    fetch_lever(session, lv_slugs, collected, platforms, blocked)

    # 3. Hackathons (online or India)
    fetch_devpost(session, collected, platforms, blocked)
    fetch_unstop(session, collected, platforms, blocked)
    fetch_devfolio(session, collected, platforms, blocked)
    fetch_mlh(session, collected, platforms, blocked)

    # 4. Open-web discovery (no-key Google News RSS)
    fetch_google_news_rss(session, collected, platforms, blocked)

    # Deduplicate against existing jobs.json & across this run
    newly_added: list[dict[str, Any]] = []
    new_by_source: Counter[str] = Counter()
    for item in collected:
        u, pair = dedupe_key_pair(item)
        if (u and u in seen_urls) or (pair != "::" and pair in seen_pairs):
            continue
        if u:
            seen_urls.add(u)
        if pair != "::":
            seen_pairs.add(pair)
        newly_added.append(item)
        new_by_source[str(item.get("source") or "Feed")] += 1

    # Attach per-source newlyAdded count to run_log platforms
    for p in platforms:
        p["newlyAdded"] = int(new_by_source.get(p["platform"], 0))
        base_note = p.get("notes") or ""
        if p["newlyAdded"] > 0:
            p["notes"] = f"+{p['newlyAdded']} new · {base_note}" if base_note else f"+{p['newlyAdded']} new"

    # Normalize & exclude legacy items before merging
    clean_existing: list[dict[str, Any]] = []
    for it in existing:
        role_txt = clean_text(it.get("role") or it.get("title") or "", 200)
        summary_txt = clean_text(it.get("summary") or it.get("description") or "", 420)
        if is_excluded(role_txt, summary_txt) or is_fluff(role_txt, summary_txt):
            continue
        it_copy = dict(it)
        it_copy["track"] = classify_track(role_txt, summary_txt, default=str(it.get("track") or it.get("category") or "Job"))
        it_copy.pop("category", None)
        clean_existing.append(it_copy)

    merged = (newly_added + clean_existing)[:MAX_ROLES]
    total_scanned = sum(p["scanned"] for p in platforms)
    total_skipped = sum(p["skipped"] for p in platforms)
    track_counts = dict(Counter(str(it.get("track") or "Job") for it in merged))

    jobs_payload: dict[str, Any] = {
        "updatedAt": utc_now_iso(),
        "trackCounts": track_counts,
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
        "excludedCount": EXCLUDED_COUNTER,
        "activeIncludeKeywords": ACTIVE_INCLUDE_KEYWORDS,
        "activeExcludeKeywords": ACTIVE_EXCLUDE_KEYWORDS,
        "trackCounts": track_counts,
        "platforms": platforms,
        "blockedEvents": blocked[:120],
        "notes": (
            f"Newly added: {len(newly_added)} | Total stored: {len(merged)} "
            f"| Excluded: {EXCLUDED_COUNTER} | Skipped/blocked: {total_skipped} | AI calls used: 0"
        ),
    }

    write_json_atomic(JOBS_FILE, jobs_payload)
    write_json_atomic(RUN_LOG_FILE, run_log_payload)

    print(
        f"Done: scanned={total_scanned}, new={len(newly_added)}, "
        f"stored={len(merged)}, excluded={EXCLUDED_COUNTER}, skipped={total_skipped}, ai_calls=0, "
        f"tracks={track_counts}"
    )


if __name__ == "__main__":
    main()
