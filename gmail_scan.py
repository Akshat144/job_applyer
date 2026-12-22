#!/usr/bin/env python3
"""ApplyDesk background Gmail scanner for GitHub Actions (read-only IMAP + 1 batched Gemini call).

Reads credentials strictly from environment variables / GitHub Repository Secrets:
  - GMAIL_EMAIL        : Your Gmail address (e.g. you@gmail.com)
  - GMAIL_APP_PASSWORD : 16-character Google App Password (spaces are stripped automatically)
  - GEMINI_API_KEY     : Your Gemini API key (from Google AI Studio)

Optional environment variables:
  - LOOKBACK_DAYS      : Days to scan back (default: 14)
  - GEMINI_MODEL       : Gemini model name (default: gemini-2.5-flash)

If any required secret is missing, this script logs a notice and exits 0 so the
scheduled job scraper workflow continues succeeding.

Writes:
  - gmail_updates.json (automatically pulled by ApplyDesk alongside jobs.json)
"""

from __future__ import annotations

import email
import hashlib
import html
import imaplib
import json
import os
import re
from datetime import datetime, timedelta, timezone
from email.header import decode_header
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent
OUT_FILE = ROOT / "gmail_updates.json"

MAX_EMAILS_PER_RUN = 25
MAX_SCAN_MESSAGES = 120
MAX_STORED_UPDATES = 200
MAX_PROCESSED_IDS = 500
REQUEST_TIMEOUT = 25

VALID_STATUSES = {"Applied", "Assessment", "Interview", "Offer", "Rejected"}

KEYWORD_RE = re.compile(
    r"(?:"
    r"thank you for applying|application received|application submitted|application status|"
    r"we received your application|coding assessment|online assessment|technical assessment|"
    r"hackerrank|codesignal|codility|interview|shortlisted|next steps|schedule a call|"
    r"offer letter|pleased to offer|congratulations.*offer|unfortunately|not moving forward|"
    r"regret to inform|decided not to proceed|rejected|internship|fellowship|candidacy"
    r")",
    re.IGNORECASE,
)

DIGEST_RE = re.compile(
    r"(?:job alert|jobs you may like|recommended jobs|daily digest|weekly digest|"
    r"jobs matching|new jobs for|unsubscribe from job alerts|linkedin job alert)",
    re.IGNORECASE,
)

TAG_RE = re.compile(r"<[^>]+>")


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def decode_mime(val: str | None) -> str:
    if not val:
        return ""
    parts: list[str] = []
    for chunk, enc in decode_header(val):
        if isinstance(chunk, bytes):
            try:
                parts.append(chunk.decode(enc or "utf-8", errors="ignore"))
            except LookupError:
                parts.append(chunk.decode("utf-8", errors="ignore"))
        else:
            parts.append(str(chunk))
    return re.sub(r"\s+", " ", "".join(parts)).strip()


def extract_snippet(msg: email.message.Message, limit: int = 240) -> str:
    plain_text = ""
    html_text = ""

    if msg.is_multipart():
        for part in msg.walk():
            ctype = (part.get_content_type() or "").lower()
            disp = str(part.get("Content-Disposition") or "").lower()
            if "attachment" in disp:
                continue
            payload = part.get_payload(decode=True)
            if not isinstance(payload, bytes):
                continue
            charset = part.get_content_charset() or "utf-8"
            try:
                decoded = payload.decode(charset, errors="ignore")
            except LookupError:
                decoded = payload.decode("utf-8", errors="ignore")
            if ctype == "text/plain" and not plain_text:
                plain_text = decoded
            elif ctype == "text/html" and not html_text:
                html_text = decoded
    else:
        payload = msg.get_payload(decode=True)
        if isinstance(payload, bytes):
            charset = msg.get_content_charset() or "utf-8"
            try:
                decoded = payload.decode(charset, errors="ignore")
            except LookupError:
                decoded = payload.decode("utf-8", errors="ignore")
            if (msg.get_content_type() or "").lower() == "text/html":
                html_text = decoded
            else:
                plain_text = decoded

    text = plain_text or TAG_RE.sub(" ", html_text)
    text = html.unescape(text)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:limit]


def parse_email_date(raw_date: str | None) -> str:
    if not raw_date:
        return datetime.now(timezone.utc).strftime("%Y-%m-%d")
    try:
        dt = parsedate_to_datetime(raw_date)
        return dt.astimezone(timezone.utc).strftime("%Y-%m-%d")
    except Exception:
        return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def stable_id(raw_msg_id: str, subject: str, sender: str, date_str: str) -> str:
    seed = raw_msg_id.strip() or f"{subject}|{sender}|{date_str}"
    digest = hashlib.sha1(seed.encode("utf-8")).hexdigest()[:16]
    return f"gm_{digest}"


def build_gmail_url(raw_msg_id: str, subject: str) -> str:
    clean_mid = raw_msg_id.strip().strip("<>").strip()
    if clean_mid and "@" in clean_mid:
        return f"https://mail.google.com/mail/u/0/#search/{quote(f'rfc822msgid:{clean_mid}', safe='')}"
    return f"https://mail.google.com/mail/u/0/#search/{quote(subject or 'application', safe='')}"


def load_existing(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {
            "updatedAt": "",
            "sourceLabel": "GitHub Actions (Gmail IMAP)",
            "scannedCount": 0,
            "updates": [],
            "processedIds": [],
        }
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            return data
    except Exception:
        pass
    return {
        "updatedAt": "",
        "sourceLabel": "GitHub Actions (Gmail IMAP)",
        "scannedCount": 0,
        "updates": [],
        "processedIds": [],
    }


def write_json_atomic(path: Path, payload: dict[str, Any]) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    tmp.replace(path)


def classify_with_gemini(api_key: str, model: str, candidates: list[dict[str, str]]) -> list[dict[str, Any]]:
    prompt = "\n".join(
        [
            "Classify each job/internship/research application email snippet into one status:",
            '"Applied", "Assessment", "Interview", "Offer", "Rejected", or "Ignore" (for digests, newsletters, promotions, unrelated).',
            'Return ONLY valid JSON: {"results": [{"id": string, "status": string, "company": string, "role": string}]}.',
            json.dumps(candidates, ensure_ascii=False),
        ]
    )
    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{quote(model, safe='')}:generateContent?key={quote(api_key, safe='')}"
    )
    body_bytes = json.dumps(
        {
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {
                "temperature": 0.1,
                "responseMimeType": "application/json",
            },
        },
        ensure_ascii=False,
    ).encode("utf-8")
    req = Request(
        url,
        data=body_bytes,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urlopen(req, timeout=REQUEST_TIMEOUT) as res:
            raw_text = res.read().decode("utf-8", errors="ignore")
    except HTTPError as err:
        err_body = err.read().decode("utf-8", errors="ignore")[:250]
        raise RuntimeError(f"Gemini API HTTP {err.code}: {err_body}") from err

    data = json.loads(raw_text)
    text = (
        data.get("candidates", [{}])[0]
        .get("content", {})
        .get("parts", [{}])[0]
        .get("text", "{}")
    )
    parsed = json.loads(text)
    results = parsed.get("results", [])
    return results if isinstance(results, list) else []


def main() -> None:
    gmail_email = os.getenv("GMAIL_EMAIL", "").strip()
    gmail_app_password = re.sub(r"\s+", "", os.getenv("GMAIL_APP_PASSWORD", ""))
    gemini_key = os.getenv("GEMINI_API_KEY", "").strip()
    gemini_model = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"

    try:
        lookback_days = max(1, int(os.getenv("LOOKBACK_DAYS", "14").strip() or "14"))
    except ValueError:
        lookback_days = 14

    missing = [
        name
        for name, val in (
            ("GMAIL_EMAIL", gmail_email),
            ("GMAIL_APP_PASSWORD", gmail_app_password),
            ("GEMINI_API_KEY", gemini_key),
        )
        if not val
    ]
    if missing:
        print(f"Skipping Gmail scan: missing GitHub secret(s): {', '.join(missing)}.")
        return

    existing = load_existing(OUT_FILE)
    existing_updates = [x for x in existing.get("updates", []) if isinstance(x, dict)]
    processed_ids = [str(x) for x in existing.get("processedIds", []) if x]
    processed_set = set(processed_ids)

    since_str = (datetime.now(timezone.utc) - timedelta(days=lookback_days)).strftime("%d-%b-%Y")

    print(f"Connecting to Gmail IMAP (read-only) for emails since {since_str}...")
    imap = imaplib.IMAP4_SSL("imap.gmail.com", 993)
    try:
        imap.login(gmail_email, gmail_app_password)
        imap.select("INBOX", readonly=True)

        status, msg_nums = imap.search(None, f'(SINCE "{since_str}")')
        if status != "OK" or not msg_nums or not msg_nums[0]:
            print("No recent emails found in INBOX.")
            payload = {
                "updatedAt": utc_now_iso(),
                "sourceLabel": "GitHub Actions (Gmail IMAP)",
                "scannedCount": 0,
                "matchedCount": 0,
                "addedOrUpdated": 0,
                "updates": existing_updates[:MAX_STORED_UPDATES],
                "processedIds": processed_ids[:MAX_PROCESSED_IDS],
            }
            write_json_atomic(OUT_FILE, payload)
            return

        ids = msg_nums[0].split()
        # Inspect newest emails first, capped cleanly for fast runs
        recent_ids = list(reversed(ids[-MAX_SCAN_MESSAGES:]))

        candidates: list[dict[str, str]] = []
        raw_urls: dict[str, str] = {}
        newly_seen_ids: list[str] = []
        scanned_count = len(recent_ids)

        for num in recent_ids:
            if len(candidates) >= MAX_EMAILS_PER_RUN:
                break
            st, data = imap.fetch(num, "(BODY.PEEK[])")
            if st != "OK" or not data or not isinstance(data[0], tuple):
                continue

            msg = email.message_from_bytes(data[0][1])
            raw_mid = str(msg.get("Message-ID") or "").strip()
            subject = decode_mime(msg.get("Subject"))
            sender = decode_mime(msg.get("From"))
            iso_date = parse_email_date(msg.get("Date"))

            row_id = stable_id(raw_mid, subject, sender, iso_date)
            if row_id in processed_set:
                continue

            snippet = extract_snippet(msg, 240)
            hay = f"{subject} {sender} {snippet}"

            if DIGEST_RE.search(f"{subject} {sender}"):
                processed_set.add(row_id)
                newly_seen_ids.append(row_id)
                continue

            if not KEYWORD_RE.search(hay):
                continue

            candidates.append(
                {
                    "id": row_id,
                    "from": sender[:120],
                    "subject": subject[:160],
                    "date": iso_date,
                    "snippet": snippet,
                }
            )
            raw_urls[row_id] = build_gmail_url(raw_mid, subject)
            processed_set.add(row_id)
            newly_seen_ids.append(row_id)
    finally:
        try:
            imap.logout()
        except Exception:
            pass

    print(f"Gmail scanned={scanned_count}, new keyword matches={len(candidates)}.")

    if not candidates:
        print("No new matching job emails to classify (0 Gemini calls used).")
        payload = {
            "updatedAt": utc_now_iso(),
            "sourceLabel": "GitHub Actions (Gmail IMAP)",
            "scannedCount": scanned_count,
            "matchedCount": 0,
            "addedOrUpdated": 0,
            "updates": existing_updates[:MAX_STORED_UPDATES],
            "processedIds": (newly_seen_ids + processed_ids)[:MAX_PROCESSED_IDS],
        }
        write_json_atomic(OUT_FILE, payload)
        return

    results = classify_with_gemini(gemini_key, gemini_model, candidates)
    by_id = {str(r.get("id")): r for r in results if isinstance(r, dict) and r.get("id")}

    new_updates: list[dict[str, Any]] = []
    for cand in candidates:
        cls = by_id.get(cand["id"])
        if not cls:
            continue
        status_val = str(cls.get("status") or "").strip()
        if status_val not in VALID_STATUSES:
            continue
        company = str(cls.get("company") or "").strip()
        role = str(cls.get("role") or "").strip()
        sender_name = cand["from"].split("<")[0].strip().strip('"')[:60]

        new_updates.append(
            {
                "id": cand["id"],
                "source": "Gmail",
                "company": company or sender_name or "Unknown",
                "role": role or cand["subject"][:90] or "Application Update",
                "dateApplied": cand["date"],
                "status": status_val,
                "url": raw_urls.get(cand["id"], ""),
                "origin": "gmail",
                "lastEmailSubject": cand["subject"],
            }
        )

    seen_ids = {u["id"] for u in new_updates}
    merged_updates = new_updates + [u for u in existing_updates if u.get("id") not in seen_ids]
    merged_updates = merged_updates[:MAX_STORED_UPDATES]
    merged_processed = (newly_seen_ids + processed_ids)[:MAX_PROCESSED_IDS]

    payload = {
        "updatedAt": utc_now_iso(),
        "sourceLabel": "GitHub Actions (Gmail IMAP)",
        "scannedCount": scanned_count,
        "matchedCount": len(candidates),
        "addedOrUpdated": len(new_updates),
        "updates": merged_updates,
        "processedIds": merged_processed,
    }
    write_json_atomic(OUT_FILE, payload)
    print(f"Gmail scan complete: saved {len(new_updates)} new update(s) to {OUT_FILE.name}.")


if __name__ == "__main__":
    main()
