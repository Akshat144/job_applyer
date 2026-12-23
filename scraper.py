#!/usr/bin/env python3
"""ApplyDesk multi-source background opportunity scraper (zero AI API calls, zero credentials).

Discovers, verifies, deduplicates, and classifies opportunities strictly into 4 tracks:
  - "Intern" | "Job" | "Research" | "Hackathon"

Key guarantees:
  1. Pre-save link & closure verification (5-8s timeout, HEAD + ranged GET):
     - Hard-drops invalid URLs (None, NaN, relative paths, empty), 404/410, DNS errors,
       and redirects to generic homepages / 404 pages.
     - Treats 403/429/999 anti-bot responses as unverified-but-kept and logs them under
       skipped_or_blocked.
     - Scans readable HTML/JSON for closed/expired indicators and drops immediately.
     - Prunes passed deadlines and postings older than 35 days (except upcoming
       hackathons/research fellowships with future deadlines).
     - Re-validates existing jobs.json entries on every run.
  2. URL priority & normalization:
     - Stores platform_url (job_url) and direct_url (job_url_direct) separately.
     - Normalizes LinkedIn job URLs to https://www.linkedin.com/jobs/view/<id>/.
     - Strips tracking params (utm_*, ref, trk, etc.) while preserving job IDs (e.g. jk).
     - Primary `url` prefers platform_url first, falling back to direct_url only if missing/invalid.
  3. Cross-platform deduplication by normalized URL AND company + role fingerprint,
     keeping the entry with the best verified link.
  4. Strict exclude keywords (including security clearance, US citizens only) from
     keywords.json / env vars / defaults.

Writes:
  - jobs.json     (deduplicated verified entries with strict 4-track labels)
  - run_log.json  (exact scan/new/drop/dedup/anti-bot counts, skipped_or_blocked, 0 AI calls)
"""

from __future__ import annotations

import hashlib
import html
import json
import os
import re
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, timedelta, timezone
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
VERIFY_TIMEOUT = 7
VERIFY_MAX_WORKERS = 8
MAX_HTML_BYTES = 65536
MAX_AGE_DAYS = 35
HOURS_OLD = 96
RESULTS_PER_QUERY = 15

BROWSER_USER_AGENT = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

VALID_TRACKS = ("Intern", "Job", "Research", "Hackathon")

DEFAULT_GREENHOUSE_BOARDS = [
    "stripe",
    "figma",
    "databricks",
    "vercel",
    "anthropic",
    "scaleai",
]
DEFAULT_LEVER_BOARDS = [
    "palantir",
    "spotify",
]

JOBSPY_SITES = [
    ("linkedin", "LinkedIn", "linkedin.com"),
    ("indeed", "Indeed", "indeed.com"),
    ("glassdoor", "Glassdoor", "glassdoor.com"),
    ("google", "Google Jobs", "google.com"),
    ("naukri", "Naukri", "naukri.com"),
]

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
        '"software engineer" OR "AI engineer" entry level',
        "Job",
        "Entry-Level Jobs",
    ),
]

INTERNSHALA_PATHS = [
    ("https://internshala.com/internships/computer-science-internship/", "Intern", "CS Internships"),
    ("https://internshala.com/internships/machine-learning-internship/", "Intern", "ML Internships"),
    ("https://internshala.com/internships/software-development-internship/", "Intern", "Software Internships"),
]

# 14 curated/gov/startup portals discovered via zero-key Google News site: RSS
# (many use login walls, heavy JS, or bot protection on GitHub Actions IPs).
PORTAL_RSS_SOURCES = [
    {
        "label": "AICTE Internship",
        "domain": "aicte-india.org",
        "query": "site:aicte-india.org (internship OR intern OR stipend)",
        "default_cat": "Intern",
        "scope": "Intern",
        "require_tech": False,
    },
    {
        "label": "PM Internship Scheme",
        "domain": "mca.gov.in",
        "query": 'site:mca.gov.in ("PM Internship" OR internship OR PMIS)',
        "default_cat": "Intern",
        "scope": "Intern",
        "require_tech": False,
    },
    {
        "label": "Wellfound",
        "domain": "wellfound.com",
        "query": "site:wellfound.com (intern OR software OR engineer OR developer OR AI OR ML)",
        "default_cat": "Job",
        "scope": "Intern / Job",
        "require_tech": True,
    },
    {
        "label": "Prosple India",
        "domain": "prosple.com",
        "query": "site:prosple.com (India OR remote) (intern OR graduate OR software OR data)",
        "default_cat": "Intern",
        "scope": "Intern / Job",
        "require_tech": True,
    },
    {
        "label": "Cuvette",
        "domain": "cuvette.tech",
        "query": "site:cuvette.tech (internship OR intern OR job OR software OR developer)",
        "default_cat": "Intern",
        "scope": "Intern / Job",
        "require_tech": False,
    },
    {
        "label": "MyInternships.in",
        "domain": "myinternships.in",
        "query": "site:myinternships.in (internship OR intern OR software OR AI OR data)",
        "default_cat": "Intern",
        "scope": "Intern",
        "require_tech": False,
    },
    {
        "label": "Skill India Digital",
        "domain": "skillindiadigital.gov.in",
        "query": "site:skillindiadigital.gov.in (internship OR apprenticeship OR software OR IT)",
        "default_cat": "Intern",
        "scope": "Intern",
        "require_tech": False,
    },
    {
        "label": "Digital India (MeitY)",
        "domain": "meity.gov.in",
        "query": 'site:meity.gov.in (internship OR "Digital India Internship" OR fellowship)',
        "default_cat": "Intern",
        "scope": "Intern / Research",
        "require_tech": False,
    },
    {
        "label": "MEA Internship",
        "domain": "mea.gov.in",
        "query": "site:mea.gov.in (internship OR intern OR fellowship)",
        "default_cat": "Intern",
        "scope": "Intern / Research",
        "require_tech": False,
    },
    {
        "label": "MoSPI Internship",
        "domain": "mospi.gov.in",
        "query": "site:mospi.gov.in (internship OR intern OR research)",
        "default_cat": "Research",
        "scope": "Intern / Research",
        "require_tech": False,
    },
    {
        "label": "YC Work at a Startup",
        "domain": "workatastartup.com",
        "query": "site:workatastartup.com (intern OR software OR AI OR ML OR engineer)",
        "default_cat": "Job",
        "scope": "Intern / Job",
        "require_tech": True,
    },
    {
        "label": "Cutshort",
        "domain": "cutshort.io",
        "query": "site:cutshort.io (intern OR software OR AI OR backend OR frontend OR fullstack)",
        "default_cat": "Job",
        "scope": "Intern / Job",
        "require_tech": True,
    },
    {
        "label": "HelloIntern",
        "domain": "hellointern.in",
        "query": "site:hellointern.in (internship OR intern OR software OR tech OR data)",
        "default_cat": "Intern",
        "scope": "Intern",
        "require_tech": False,
    },
    {
        "label": "developersIndia",
        "domain": "developersindia.in",
        "query": "site:developersindia.in (job OR hiring OR intern OR software OR engineer)",
        "default_cat": "Job",
        "scope": "Intern / Job",
        "require_tech": False,
    },
]

OPP_HINT_RE = re.compile(
    r"\b(intern|internship|hiring|job|role|fellowship|apprenticeship|opening|engineer|developer|analyst|scientist|trainee|pmis|careers?)\b",
    re.IGNORECASE,
)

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
    "security clearance",
    "us citizens only",
]
EXCLUDE_RE = re.compile(
    r"(?:\bphd\b|ph\.d\.?|\bpostdoc\b|\bpost-doc\b|\bfaculty\b|\bprofessor\b|\bsenior\b|\bstaff\b|\bprincipal\b|\b5\+\s*years\b|\b3\+\s*years\b|security clearance|u\.?s\.?\s+citizens?\s+only)",
    re.IGNORECASE,
)

CLOSED_TEXT_RE = re.compile(
    r"(?:"
    r"no longer accepting applications|"
    r"position has been filled|"
    r"job is closed|"
    r"listing has expired|"
    r"registration closed|"
    r"submission closed|"
    r"submissions? (?:are )?closed|"
    r"applications? (?:are )?closed|"
    r"deadline (?:has )?passed|"
    r"this job (?:is|has) (?:no longer available|expired|closed|ended)|"
    r"this position (?:is|has) (?:no longer available|expired|closed|ended)|"
    r"this listing (?:is|has) (?:no longer available|expired|closed|ended)|"
    r"\b(?:hackathon|event|registration|submission|opportunity|program|challenge)s?\s+(?:has|have)\s+ended\b|"
    r"\b(?:hackathon|event)\s+ended\b|"
    r">\s*(?:ended|closed|expired)\s*<|"
    r"[\"']status[\"']\s*:\s*[\"']?(?:closed|expired|ended)[\"']?"
    r")",
    re.IGNORECASE,
)

TRACKING_QUERY_PARAMS = {
    "ref",
    "refid",
    "source",
    "src",
    "trk",
    "trackingid",
    "trkemail",
    "oc",
    "gclid",
    "fbclid",
    "igshid",
    "mc_cid",
    "mc_eid",
    "li_fat_id",
    "lipi",
    "ebp",
    "midtoken",
    "midsig",
    "recommendedflavor",
    "original_referer",
    "from",
    "sc_cid",
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_term",
    "utm_content",
    "utm_id",
}

GENERIC_REDIRECT_PATHS = {
    "/",
    "/jobs",
    "/jobs/",
    "/careers",
    "/careers/",
    "/404",
    "/404/",
    "/not-found",
    "/not-found/",
    "/expired",
    "/expired/",
    "/closed",
    "/closed/",
    "/error",
    "/error/",
    "/job-not-found",
    "/job-not-found/",
    "/page-not-found",
    "/page-not-found/",
}

FLUFF_RE = re.compile(
    r"\b("
    r"how to (?:get|land|crack|prepare|win|become)|"
    r"how much do .* make|"
    r"salary guide|salary trends|salary\s*:|your\s+20\d{2}\s+guide|"
    r"degree pathways?|"
    r"resume\s*:\s*examples|"
    r"tips and more|"
    r"top \d+ |best \d+ |"
    r"why .* failed|"
    r"interview tips|career advice|"
    r"opinion:|podcast:|newsletter|"
    r"stock price|layoffs? at|funding round"
    r")\b",
    re.IGNORECASE,
)
HACKATHON_NEWS_OR_PAST_RE = re.compile(
    r"\b("
    r"winners?\s+(?:are\s+|have\s+been\s+)?announced|"
    r"first[- ]round\s+winners?|"
    r"results?\s+(?:are\s+|have\s+been\s+)?(?:announced|declared|out)|"
    r"concludes?|concluded|wrapped\s+up|"
    r"team\s+wins|students?\s+win|wins\s+\d{4}|"
    r"won\s+(?:first|second|third|top|the|\$|\₹)|"
    r"recap|highlights?|attends?|emphasizes|"
    r"sole\s+indian\s+academic\s+partner|"
    r"to\s+be\s+held\s+on"
    r")\b",
    re.IGNORECASE,
)
LOC_ALLOW_RE = re.compile(
    r"\b(india|remote|worldwide|anywhere|global|online|virtual|bengaluru|bangalore|hyderabad|pune|mumbai|delhi|noida|gurgaon|gurugram|chennai|kolkata|apac|work from home|wfh)\b",
    re.IGNORECASE,
)
TAG_RE = re.compile(r"<[^>]+>")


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

# Run-wide observability counters (guarded by lock for threaded verification)
_METRICS_LOCK = threading.Lock()
EXCLUDED_COUNTER = 0
DROPPED_BROKEN = 0
DROPPED_CLOSED = 0
DEDUPLICATED_COUNT = 0
BLOCKED_ANTIBOT_COUNT = 0


def inc_metric(name: str, amount: int = 1) -> None:
    global EXCLUDED_COUNTER, DROPPED_BROKEN, DROPPED_CLOSED, DEDUPLICATED_COUNT, BLOCKED_ANTIBOT_COUNT
    with _METRICS_LOCK:
        if name == "excluded":
            EXCLUDED_COUNTER += amount
        elif name == "broken":
            DROPPED_BROKEN += amount
        elif name == "closed":
            DROPPED_CLOSED += amount
        elif name == "dedup":
            DEDUPLICATED_COUNT += amount
        elif name == "antibot":
            BLOCKED_ANTIBOT_COUNT += amount


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def utc_stamp() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")


def today_utc_date() -> date:
    return datetime.now(timezone.utc).date()


def today_utc() -> str:
    return today_utc_date().isoformat()


def clean_text(val: Any, limit: int = 500) -> str:
    if val is None:
        return ""
    if isinstance(val, float) and val != val:  # NaN check
        return ""
    s = str(val)
    if s.strip().lower() in ("nan", "none", "nat", "null", "undefined"):
        return ""
    s = html.unescape(s)
    s = TAG_RE.sub(" ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s[:limit]


def normalize_linkedin_url(parsed_scheme: str, netloc: str, path: str, query_items: list[tuple[str, str]]) -> str:
    host = netloc.lower()
    if "linkedin.com" not in host:
        return ""

    # Match /jobs/view/1234567890 or /jobs/view/some-title-1234567890
    m = re.search(r"/jobs/view/(?:[^/?#]*-)?(\d{6,})(?:/|$)", path)
    if m:
        return f"https://www.linkedin.com/jobs/view/{m.group(1)}/"

    # Match ?currentJobId=1234567890
    for k, v in query_items:
        if k.lower() in ("currentjobid", "jobid") and re.fullmatch(r"\d{6,}", v.strip()):
            return f"https://www.linkedin.com/jobs/view/{v.strip()}/"

    clean_path = path.rstrip("/")
    if clean_path.startswith("/jobs/view/"):
        return f"https://www.linkedin.com{clean_path}/"

    return ""


def normalize_url(raw: Any) -> str:
    s = clean_text(raw, 1200)
    if not s or not re.match(r"^https?://", s, re.IGNORECASE):
        return ""
    try:
        parsed = urlparse(s)
        scheme = parsed.scheme.lower()
        netloc = parsed.netloc.lower().strip()
        if scheme not in ("http", "https") or not netloc or "." not in netloc:
            return ""
        # Reject local/invalid hostnames
        host_only = netloc.split(":")[0]
        if host_only in ("localhost", "127.0.0.1", "0.0.0.0", "nan", "null", "none"):
            return ""

        raw_q = parse_qsl(parsed.query, keep_blank_values=False)

        # Canonicalize LinkedIn job URLs cleanly
        if "linkedin.com" in host_only:
            li_canonical = normalize_linkedin_url(scheme, netloc, parsed.path, raw_q)
            if li_canonical:
                return li_canonical

        kept = [
            (k, v)
            for k, v in raw_q
            if not k.lower().startswith("utm_") and k.lower() not in TRACKING_QUERY_PARAMS
        ]
        path = parsed.path.rstrip("/") or "/"
        # Normalize LinkedIn trailing slash for consistency
        if "linkedin.com" in host_only and path.startswith("/jobs/view/"):
            path = f"{path}/"
        return urlunparse((scheme, netloc, path, "", urlencode(kept), ""))
    except Exception:
        return ""


def normalize_fingerprint(company: str, role: str) -> str:
    c = re.sub(r"[^a-z0-9]+", " ", clean_text(company, 200).lower()).strip()
    r = re.sub(r"[^a-z0-9]+", " ", clean_text(role, 260).lower()).strip()
    if not c and not r:
        return ""
    return f"{c}::{r}"


def make_job_id(company: str, role: str, url: str) -> str:
    fp = normalize_fingerprint(company, role)
    digest = hashlib.sha1(f"{fp}|{url.lower()}".encode("utf-8")).hexdigest()
    return f"job_{digest[:12]}"


def is_excluded(title: str, summary: str = "") -> bool:
    hay = f"{title} {summary}".lower()
    if ACTIVE_EXCLUDE_KEYWORDS:
        hit = any(kw in hay for kw in ACTIVE_EXCLUDE_KEYWORDS)
    else:
        hit = bool(EXCLUDE_RE.search(hay))
    if hit:
        inc_metric("excluded")
    return hit


def matches_include_rule(title: str, summary: str = "", track: str = "Job") -> bool:
    if not ACTIVE_INCLUDE_KEYWORDS:
        return True
    if track == "Hackathon":
        return True
    hay = f"{title} {summary}".lower()
    return any(kw in hay for kw in ACTIVE_INCLUDE_KEYWORDS)


def is_fluff(title: str, summary: str = "") -> bool:
    if len(title.strip()) < 4:
        return True
    if FLUFF_RE.search(title):
        return True
    return False


def is_non_registration_hackathon(
    source: str,
    url: str,
    title: str,
    summary: str = "",
    track: str = "Job",
) -> bool:
    if track != "Hackathon":
        return False
    src_low = str(source or "").strip().lower()
    host = _extract_domain(url)
    # Google News / Web RSS links are news articles without registration forms
    if src_low == "web rss" or host == "news.google.com":
        return True
    hay = f"{title} {summary}"
    if HACKATHON_NEWS_OR_PAST_RE.search(hay) or CLOSED_TEXT_RE.search(hay):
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


def parse_any_date(text: str) -> date | None:
    s = clean_text(text, 120)
    if not s:
        return None
    # Pick the last ISO date in string (handles ranges like "2026-11-01 to 2026-12-20")
    iso_matches = re.findall(r"(\d{4}-\d{2}-\d{2})", s)
    if iso_matches:
        try:
            return date.fromisoformat(iso_matches[-1])
        except ValueError:
            pass
    # RFC2822
    try:
        return parsedate_to_datetime(s).date()
    except Exception:
        pass
    # Same-month ranges like "Window Dec 02 - 22, 2026" -> extract end date ("Dec 22, 2026")
    same_month_range = re.findall(
        r"([A-Za-z]{3,9})\s+\d{1,2}\s*[-–—]\s*(\d{1,2}),?\s+(20\d{2})",
        s,
    )
    if same_month_range:
        mon, end_day, yr = same_month_range[-1]
        for fmt in ("%b %d %Y", "%B %d %Y"):
            try:
                return datetime.strptime(f"{mon} {end_day} {yr}", fmt).date()
            except ValueError:
                continue
    # Human dates like "Dec 20, 2026" or "20 Dec 2026" (take last match for ranges)
    human_matches = re.findall(
        r"([A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})",
        s,
    )
    if human_matches:
        candidate = human_matches[-1].replace(",", "")
        for fmt in ("%b %d %Y", "%B %d %Y", "%d %b %Y", "%d %B %Y"):
            try:
                return datetime.strptime(candidate, fmt).date()
            except ValueError:
                continue
    return None


def is_stale_or_expired(item: dict[str, Any], ref_date: date | None = None) -> tuple[bool, str]:
    now_d = ref_date or today_utc_date()
    track = str(item.get("track") or "Job")
    raw_label = clean_text(item.get("deadlineOrPosted") or item.get("deadline") or item.get("posted") or "", 100)
    low = raw_label.lower()
    parsed = parse_any_date(raw_label)

    # Explicit deadline check
    is_deadline_label = any(tag in low for tag in ("deadline", "ends", "window", "closes", "due"))
    if is_deadline_label and parsed is not None:
        if parsed < now_d:
            return True, f"Deadline passed ({parsed.isoformat()})"
        # Future deadline explicitly keeps Hackathons / Research fellowships alive
        return False, ""

    # Posted age pruning (>35 days)
    if parsed is not None:
        age_days = (now_d - parsed).days
        if age_days > MAX_AGE_DAYS:
            if track in ("Hackathon", "Research"):
                # Allow only if explicit future deadline exists in summary/deadline field
                explicit_dl = parse_any_date(clean_text(item.get("deadline") or "", 80))
                if explicit_dl and explicit_dl >= now_d:
                    return False, ""
            return True, f"Older than {MAX_AGE_DAYS}d ({parsed.isoformat()})"

    return False, ""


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


_GENERIC_REASON_RE = re.compile(
    r"^(?:manual apply|ats form|external|web search|custom|login|captcha|auto[- ]?(?:applied|submitted))",
    re.IGNORECASE,
)


def _infer_location(explicit: str = "", reason: str = "", summary: str = "", role: str = "") -> str:
    clean_exp = clean_text(explicit, 120)
    if clean_exp and clean_exp.lower() not in ("nan", "none", "n/a"):
        return clean_exp
    first_part = clean_text(str(reason or "").split("·")[0], 120)
    if first_part and not _GENERIC_REASON_RE.search(first_part) and first_part.lower() not in ("nan", "none", "n/a"):
        return first_part
    hay = f"{summary} {role}"
    if re.search(r"\b(?:remote|work from home|wfh|anywhere)\b", hay, re.IGNORECASE):
        return "Remote"
    if re.search(r"\b(?:online|virtual)\b", hay, re.IGNORECASE):
        return "Online"
    if re.search(r"\bhybrid\b", hay, re.IGNORECASE):
        return "Hybrid"
    return ""


def build_record(
    source: str,
    company: str,
    role: str,
    platform_url: str,
    direct_url: str = "",
    date_raw: Any = "",
    reason: str = "",
    summary: str = "",
    category: str = "Job",
    date_prefix: str = "Posted",
    location: str = "",
) -> dict[str, Any] | None:
    clean_company = clean_text(company, 140)
    clean_role = clean_text(role, 200)
    norm_platform = normalize_url(platform_url)
    norm_direct = normalize_url(direct_url)
    # Priority: platform_url FIRST, fall back to direct_url only if platform_url is missing/invalid
    primary_url = norm_platform or norm_direct
    if not clean_company or not clean_role:
        return None
    if not primary_url:
        inc_metric("broken")
        return None

    clean_summary = clean_text(summary, 420)
    if is_excluded(clean_role, clean_summary) or is_fluff(clean_role, clean_summary):
        return None
    track = classify_track(clean_role, clean_summary, default=category if category in VALID_TRACKS else "Job")
    if is_non_registration_hackathon(source, primary_url, clean_role, clean_summary, track):
        inc_metric("closed")
        return None
    if not matches_include_rule(clean_role, clean_summary, track):
        return None

    clean_reason = clean_text(reason, 140)
    record: dict[str, Any] = {
        "id": make_job_id(clean_company, clean_role, primary_url),
        "source": clean_text(source, 48) or "Feed",
        "company": clean_company,
        "role": clean_role,
        "track": track,
        "location": _infer_location(location, clean_reason, clean_summary, clean_role),
        "deadlineOrPosted": format_date_str(date_raw, prefix=date_prefix),
        "url": primary_url,
        "platform_url": norm_platform,
        "direct_url": norm_direct if norm_direct != norm_platform else "",
        "reason": clean_reason,
        "summary": clean_summary,
        "link_status": "verified",
    }

    stale, _ = is_stale_or_expired(record)
    if stale:
        inc_metric("closed")
        return None

    return record


def is_generic_redirect(original_url: str, final_url: str) -> bool:
    try:
        orig = urlparse(original_url)
        fin = urlparse(final_url)
        orig_path = orig.path.rstrip("/") or "/"
        fin_path = fin.path.rstrip("/") or "/"
        # Check obvious error paths
        if fin_path.lower() in ("/404", "/not-found", "/expired", "/closed", "/error", "/job-not-found", "/page-not-found"):
            return True
        if re.search(r"/(?:404|not-found|expired|job-closed|error)(?:/|$)", fin_path, re.IGNORECASE):
            return True
        # Original was a deep job listing, redirected to generic homepage /jobs or /
        orig_depth = len([seg for seg in orig_path.split("/") if seg])
        if orig_depth >= 2 and fin_path.lower() in GENERIC_REDIRECT_PATHS:
            return True
        return False
    except Exception:
        return False


def _extract_domain(url: str) -> str:
    try:
        return urlparse(url).netloc.lower().removeprefix("www.") or "unknown"
    except Exception:
        return "unknown"


def verify_single_url(
    url: str,
    cache: dict[str, tuple[str, str, int]],
    cache_lock: threading.Lock,
) -> tuple[str, str, int]:
    """Verify a URL with strict 7s timeout.

    Returns (outcome, reason, status_code):
      - "verified": reachable 2xx/3xx page without closed indicators
      - "antibot": 403/429/999 (unverified-but-kept, logged in skipped_or_blocked)
      - "broken": invalid URL, 404/410, DNS/connection error, bad redirect
      - "closed": readable HTML/JSON indicates job/event is closed or expired
    """
    norm = normalize_url(url)
    if not norm:
        return "broken", "Invalid or missing URL", 0

    with cache_lock:
        if norm in cache:
            return cache[norm]

    headers = {
        "User-Agent": BROWSER_USER_AGENT,
        "Accept": "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
    }

    def store(res_tuple: tuple[str, str, int]) -> tuple[str, str, int]:
        with cache_lock:
            cache[norm] = res_tuple
        return res_tuple

    # Step 1: Quick HEAD probe
    need_body_scan = True
    try:
        head_res = requests.head(norm, headers=headers, timeout=VERIFY_TIMEOUT, allow_redirects=True)
        code = head_res.status_code
        final_url = str(head_res.url or norm)

        if code in (404, 410):
            return store(("broken", f"HTTP {code}", code))
        if code in (403, 429, 999):
            return store(("antibot", f"HTTP {code} anti-bot/rate-limit", code))
        if is_generic_redirect(norm, final_url):
            return store(("broken", f"Redirected to generic/error page ({final_url[:80]})", code))
        ctype = (head_res.headers.get("Content-Type") or "").lower()
        if code < 400 and ctype and not any(t in ctype for t in ("text/html", "application/json", "text/plain", "xml")):
            need_body_scan = False
    except requests.exceptions.ConnectionError:
        return store(("broken", "DNS / connection error", 0))
    except requests.exceptions.Timeout:
        # Timed out HEAD -> try lightweight GET once? No, strict timeout budget; treat timeout as antibot/unverified for LinkedIn/Indeed else broken
        dom = _extract_domain(norm)
        if any(b in dom for b in ("linkedin.com", "indeed.", "glassdoor.", "naukri.com")):
            return store(("antibot", "Timeout (likely anti-bot)", 0))
        return store(("broken", "Connection timeout", 0))
    except Exception as exc:
        return store(("broken", f"Request error: {str(exc)[:80]}", 0))

    if not need_body_scan:
        return store(("verified", "OK", 200))

    # Step 2: Lightweight ranged GET to verify status & scan HTML/JSON for closed indicators
    try:
        get_headers = dict(headers)
        get_headers["Range"] = f"bytes=0-{MAX_HTML_BYTES - 1}"
        with requests.get(norm, headers=get_headers, timeout=VERIFY_TIMEOUT, allow_redirects=True, stream=True) as res:
            code = res.status_code
            final_url = str(res.url or norm)

            if code in (404, 410):
                return store(("broken", f"HTTP {code}", code))
            if code in (403, 429, 999):
                return store(("antibot", f"HTTP {code} anti-bot/rate-limit", code))
            if code >= 500:
                return store(("broken", f"HTTP {code} server error", code))
            if is_generic_redirect(norm, final_url):
                return store(("broken", f"Redirected to generic/error page ({final_url[:80]})", code))

            ctype = (res.headers.get("Content-Type") or "").lower()
            if any(t in ctype for t in ("text/html", "application/json", "text/plain")):
                chunks: list[bytes] = []
                total = 0
                for chunk in res.iter_content(chunk_size=8192):
                    if not chunk:
                        break
                    chunks.append(chunk)
                    total += len(chunk)
                    if total >= MAX_HTML_BYTES:
                        break
                body_bytes = b"".join(chunks)
                text = body_bytes.decode("utf-8", errors="ignore")
                # Check Greenhouse JSON error or closed text
                if "greenhouse" in _extract_domain(norm) and '"error"' in text.lower() and "not found" in text.lower():
                    return store(("broken", "Greenhouse listing not found", code))
                if CLOSED_TEXT_RE.search(text):
                    return store(("closed", "Closed/expired text detected", code))

            return store(("verified", "OK", code))
    except requests.exceptions.ConnectionError:
        return store(("broken", "DNS / connection error", 0))
    except requests.exceptions.Timeout:
        dom = _extract_domain(norm)
        if any(b in dom for b in ("linkedin.com", "indeed.", "glassdoor.", "naukri.com")):
            return store(("antibot", "Timeout (likely anti-bot)", 0))
        return store(("broken", "Connection timeout", 0))
    except Exception as exc:
        return store(("broken", f"GET error: {str(exc)[:80]}", 0))


def verify_records(
    records: list[dict[str, Any]],
    skipped_or_blocked: list[dict[str, Any]],
    blocked_legacy: list[dict[str, str]],
) -> list[dict[str, Any]]:
    """Verify URLs concurrently, dropping broken/closed listings and marking 403/429/999."""
    if not records:
        return []

    cache: dict[str, tuple[str, str, int]] = {}
    cache_lock = threading.Lock()
    verified_out: list[dict[str, Any]] = []

    def check_one(rec: dict[str, Any]) -> tuple[dict[str, Any] | None, list[dict[str, Any]]]:
        logs: list[dict[str, Any]] = []
        p_url = normalize_url(rec.get("platform_url") or "")
        d_url = normalize_url(rec.get("direct_url") or "")
        primary_candidate = p_url or normalize_url(rec.get("url") or "") or d_url

        if not primary_candidate:
            inc_metric("broken")
            return None, logs

        # Verify primary URL (platform_url first!)
        outcome, reason, code = verify_single_url(primary_candidate, cache, cache_lock)

        if outcome == "verified":
            rec["url"] = primary_candidate
            rec["platform_url"] = p_url if p_url else ""
            rec["direct_url"] = d_url if d_url and d_url != p_url else ""
            rec["link_status"] = "verified"
            return rec, logs

        if outcome == "antibot":
            inc_metric("antibot")
            logs.append(
                {
                    "timestamp": utc_stamp(),
                    "site": _extract_domain(primary_candidate),
                    "url": primary_candidate,
                    "statusCode": code,
                    "reason": reason,
                }
            )
            rec["url"] = primary_candidate
            rec["platform_url"] = p_url if p_url else ""
            rec["direct_url"] = d_url if d_url and d_url != p_url else ""
            rec["link_status"] = "unverified_antibot"
            return rec, logs

        # Primary was broken or closed -> try direct_url fallback if distinct
        if d_url and d_url != primary_candidate:
            d_outcome, d_reason, d_code = verify_single_url(d_url, cache, cache_lock)
            if d_outcome in ("verified", "antibot"):
                if d_outcome == "antibot":
                    inc_metric("antibot")
                    logs.append(
                        {
                            "timestamp": utc_stamp(),
                            "site": _extract_domain(d_url),
                            "url": d_url,
                            "statusCode": d_code,
                            "reason": d_reason,
                        }
                    )
                rec["platform_url"] = ""
                rec["direct_url"] = d_url
                rec["url"] = d_url
                rec["link_status"] = "verified" if d_outcome == "verified" else "unverified_antibot"
                return rec, logs

        # Both failed -> drop item
        if outcome == "closed":
            inc_metric("closed")
        else:
            inc_metric("broken")
        return None, logs

    with ThreadPoolExecutor(max_workers=VERIFY_MAX_WORKERS) as pool:
        futures = [pool.submit(check_one, rec) for rec in records]
        for fut in as_completed(futures):
            try:
                kept_rec, logs = fut.result()
                if kept_rec is not None:
                    verified_out.append(kept_rec)
                for entry in logs:
                    skipped_or_blocked.append(entry)
                    blocked_legacy.append(
                        {
                            "timestamp": entry["timestamp"],
                            "site": entry["site"],
                            "reason": entry["reason"],
                        }
                    )
            except Exception:
                inc_metric("broken")

    return verified_out


def record_quality_score(item: dict[str, Any]) -> int:
    score = 0
    if item.get("link_status") == "verified":
        score += 100
    if normalize_url(item.get("platform_url") or ""):
        score += 30
    if normalize_url(item.get("direct_url") or ""):
        score += 15
    src = str(item.get("source") or "").lower()
    if src in ("greenhouse", "lever", "devpost", "unstop", "devfolio", "mlh", "internshala"):
        score += 12
    elif src in ("indeed", "naukri", "glassdoor", "wellfound", "yc work at a startup", "cutshort", "prosple india"):
        score += 8
    elif src == "linkedin":
        score += 6
    if parse_any_date(str(item.get("deadlineOrPosted") or "")) is not None:
        score += 5
    return score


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
    skipped_or_blocked: list[dict[str, Any]],
    blocked: list[dict[str, str]],
) -> None:
    try:
        from jobspy import scrape_jobs  # type: ignore
    except Exception as exc:
        reason = f"python-jobspy unavailable: {classify_error(exc)}"
        blocked.append({"timestamp": utc_stamp(), "site": "python-jobspy", "reason": reason})
        skipped_or_blocked.append({"timestamp": utc_stamp(), "site": "python-jobspy", "url": "", "statusCode": 0, "reason": reason})
        for _, label, _ in JOBSPY_SITES:
            platforms.append(
                {
                    "platform": label,
                    "scope": "Intern / Research / Job",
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
                    # CRITICAL: preserve platform_url (job_url) FIRST, direct_url (job_url_direct) separately
                    platform_url = clean_text(r.get("job_url"), 1200)
                    direct_url = clean_text(r.get("job_url_direct"), 1200)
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
                        platform_url=platform_url,
                        direct_url=direct_url,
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
                ev_reason = f"{cfg['term']} ({cfg['tag']}): {reason}"
                blocked.append({"timestamp": utc_stamp(), "site": domain, "reason": ev_reason})
                skipped_or_blocked.append(
                    {"timestamp": utc_stamp(), "site": domain, "url": "", "statusCode": 0, "reason": ev_reason}
                )
            time.sleep(1.2)

        note = "python-jobspy"
        if notes_parts:
            note = "; ".join(list(dict.fromkeys(notes_parts)))[:120]

        platforms.append(
            {
                "platform": label,
                "scope": "Intern / Research / Job",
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
    skipped_or_blocked: list[dict[str, Any]],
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
                skipped_or_blocked.append(
                    {"timestamp": utc_stamp(), "site": f"greenhouse/{slug}", "url": url, "statusCode": res.status_code, "reason": reason}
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
                ok, cat = is_relevant_ats_role(title, location, "")
                if not ok:
                    continue

                company = slug.replace("-", " ").title()
                abs_url = clean_text(job.get("absolute_url"), 1200)
                record = build_record(
                    source="Greenhouse",
                    company=company,
                    role=title,
                    platform_url=abs_url,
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
            skipped_or_blocked.append(
                {"timestamp": utc_stamp(), "site": f"greenhouse/{slug}", "url": url, "statusCode": 0, "reason": reason}
            )
        time.sleep(0.25)

    note = f"{len(slugs)} public boards"
    if errors:
        note = f"{note}; {len(errors)} skipped"
    platforms.append(
        {
            "platform": "Greenhouse",
            "scope": "Intern / Research / Job",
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
    skipped_or_blocked: list[dict[str, Any]],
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
                skipped_or_blocked.append(
                    {"timestamp": utc_stamp(), "site": f"lever/{slug}", "url": url, "statusCode": res.status_code, "reason": reason}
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
                hosted = clean_text(job.get("hostedUrl") or job.get("applyUrl"), 1200)
                record = build_record(
                    source="Lever",
                    company=company,
                    role=title,
                    platform_url=hosted,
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
            skipped_or_blocked.append(
                {"timestamp": utc_stamp(), "site": f"lever/{slug}", "url": url, "statusCode": 0, "reason": reason}
            )
        time.sleep(0.25)

    note = f"{len(slugs)} public boards"
    if errors:
        note = f"{note}; {len(errors)} skipped"
    platforms.append(
        {
            "platform": "Lever",
            "scope": "Intern / Research / Job",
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
    skipped_or_blocked: list[dict[str, Any]],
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
            skipped_or_blocked.append(
                {"timestamp": utc_stamp(), "site": "devpost.com", "url": "https://devpost.com/api/hackathons", "statusCode": res.status_code, "reason": reason}
            )
        else:
            data = res.json()
            items = data.get("hackathons", []) if isinstance(data, dict) else []
            scanned = len(items)
            for item in items:
                if not isinstance(item, dict):
                    continue
                open_state = str(item.get("open_state") or "").lower()
                if open_state in ("ended", "closed", "winners_announced"):
                    inc_metric("closed")
                    skipped += 1
                    continue
                title = clean_text(item.get("title"), 180)
                org = clean_text(item.get("organization_name") or "Devpost", 120)
                url = clean_text(item.get("url"), 1200)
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
                    platform_url=url,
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
        skipped_or_blocked.append(
            {"timestamp": utc_stamp(), "site": "devpost.com", "url": "https://devpost.com/api/hackathons", "statusCode": 0, "reason": reason}
        )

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
    skipped_or_blocked: list[dict[str, Any]],
    blocked: list[dict[str, str]],
) -> None:
    scanned = 0
    kept = 0
    skipped = 0
    errors: list[str] = []
    endpoints = [
        ("hackathons", "Hackathon", "Deadline"),
        ("internships", "Intern", "Deadline"),
        ("jobs", "Job", "Deadline"),
    ]
    for opp_type, default_cat, date_prefix in endpoints:
        try:
            res = session.get(
                "https://unstop.com/api/public/opportunity/search-result",
                params={"opportunity": opp_type, "per_page": 20, "oppstatus": "open"},
                headers={"Accept": "application/json"},
                timeout=REQUEST_TIMEOUT,
            )
            if not res.ok:
                reason = "429 Rate limit" if res.status_code == 429 else f"HTTP {res.status_code}"
                skipped += 1
                errors.append(f"{opp_type}: {reason}")
                blocked.append({"timestamp": utc_stamp(), "site": "unstop.com", "reason": f"{opp_type}: {reason}"})
                skipped_or_blocked.append(
                    {"timestamp": utc_stamp(), "site": "unstop.com", "url": "https://unstop.com/api/public/opportunity/search-result", "statusCode": res.status_code, "reason": f"{opp_type}: {reason}"}
                )
                continue

            payload = res.json()
            data_obj = payload.get("data", {}) if isinstance(payload, dict) else {}
            items = data_obj.get("data", []) if isinstance(data_obj, dict) else []
            scanned += len(items)
            for item in items:
                if not isinstance(item, dict):
                    continue
                status_val = str(item.get("status") or "").lower()
                if status_val in ("expired", "closed", "ended"):
                    inc_metric("closed")
                    skipped += 1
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
                if opp_type in ("internships", "jobs") and not TECH_RE.search(title):
                    continue
                regn_reqs = item.get("regnRequirements")
                deadline = (
                    item.get("end_date")
                    or (regn_reqs.get("end_regn_dt") if isinstance(regn_reqs, dict) else "")
                    or ""
                )
                cat = default_cat if default_cat == "Hackathon" else classify_track(title, "", default=default_cat)
                record = build_record(
                    source="Unstop",
                    company=org,
                    role=title,
                    platform_url=url,
                    date_raw=deadline,
                    reason=f"{mode} · {cat}",
                    summary=f"{org} — {mode}",
                    category=cat,
                    date_prefix=date_prefix,
                )
                if record:
                    collected.append(record)
                    kept += 1
        except Exception as exc:
            reason = classify_error(exc)
            skipped += 1
            errors.append(f"{opp_type}: {reason}")
            blocked.append({"timestamp": utc_stamp(), "site": "unstop.com", "reason": f"{opp_type}: {reason}"})
            skipped_or_blocked.append(
                {"timestamp": utc_stamp(), "site": "unstop.com", "url": "https://unstop.com/api/public/opportunity/search-result", "statusCode": 0, "reason": f"{opp_type}: {reason}"}
            )
        time.sleep(0.35)

    note = "Public API (hackathons, internships, jobs)"
    if errors:
        note = f"{note}; {'; '.join(errors)[:80]}"
    platforms.append(
        {
            "platform": "Unstop",
            "scope": "Intern / Job / Hackathon",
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
    skipped_or_blocked: list[dict[str, Any]],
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
            skipped_or_blocked.append(
                {"timestamp": utc_stamp(), "site": "devfolio.co", "url": "https://api.devfolio.co/api/search/hackathons", "statusCode": res.status_code, "reason": reason}
            )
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
                    platform_url=url,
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
        skipped_or_blocked.append(
            {"timestamp": utc_stamp(), "site": "devfolio.co", "url": "https://api.devfolio.co/api/search/hackathons", "statusCode": 0, "reason": reason}
        )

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
    skipped_or_blocked: list[dict[str, Any]],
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
                skipped_or_blocked.append(
                    {"timestamp": utc_stamp(), "site": "mlh.io", "url": page_url, "statusCode": res.status_code, "reason": reason}
                )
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
                    platform_url=href,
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
            skipped_or_blocked.append(
                {"timestamp": utc_stamp(), "site": "mlh.io", "url": page_url, "statusCode": 0, "reason": reason}
            )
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
    skipped_or_blocked: list[dict[str, Any]],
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
                "scope": "Intern / Research / Hackathon / Job",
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
                skipped_or_blocked.append(
                    {"timestamp": utc_stamp(), "site": "news.google.com/rss", "url": rss_url, "statusCode": res.status_code, "reason": f"{label}: {reason}"}
                )
                continue

            parsed = feedparser.parse(res.content)
            entries = getattr(parsed, "entries", []) or []
            scanned += len(entries)

            for entry in entries[:20]:
                raw_title = clean_text(entry.get("title"), 220)
                link = clean_text(entry.get("link"), 1200)
                published = entry.get("published") or ""
                summary = clean_text(entry.get("summary") or "", 360)
                source_obj = entry.get("source")
                publisher = clean_text(
                    source_obj.get("title") if isinstance(source_obj, dict) else "", 100
                )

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
                    platform_url=link,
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
            skipped_or_blocked.append(
                {"timestamp": utc_stamp(), "site": "news.google.com/rss", "url": rss_url, "statusCode": 0, "reason": f"{label}: {reason}"}
            )
        time.sleep(0.4)

    note = f"{len(RSS_QUERIES)} keyword RSS queries"
    if errors:
        note = f"{note}; {len(errors)} skipped"
    platforms.append(
        {
            "platform": "Web RSS",
            "scope": "Intern / Research / Hackathon / Job",
            "scanned": scanned,
            "autoSubmitted": 0,
            "needsAction": kept,
            "newlyAdded": 0,
            "skipped": skipped,
            "notes": note,
        }
    )


def fetch_internshala(
    session: requests.Session,
    collected: list[dict[str, Any]],
    platforms: list[dict[str, Any]],
    skipped_or_blocked: list[dict[str, Any]],
    blocked: list[dict[str, str]],
) -> None:
    scanned = 0
    kept = 0
    skipped = 0
    note = "Public HTML"
    blocked_html = False

    if BeautifulSoup is not None:
        for page_url, default_cat, label in INTERNSHALA_PATHS:
            try:
                res = session.get(page_url, timeout=REQUEST_TIMEOUT)
                if not res.ok:
                    reason = "429 Rate limit" if res.status_code == 429 else f"HTTP {res.status_code}"
                    skipped += 1
                    blocked_html = True
                    note = f"{label}: {reason}"
                    blocked.append({"timestamp": utc_stamp(), "site": "internshala.com", "reason": f"{label}: {reason}"})
                    skipped_or_blocked.append(
                        {"timestamp": utc_stamp(), "site": "internshala.com", "url": page_url, "statusCode": res.status_code, "reason": reason}
                    )
                    continue

                soup = BeautifulSoup(res.text, "html.parser")
                cards = soup.select(".individual_internship, [data-internship_id]")
                scanned += len(cards)
                for card in cards[:25]:
                    title_el = card.select_one(".job-internship-name a, .profile a, h3 a")
                    comp_el = card.select_one(".company-name, .company_name, h4 a")
                    loc_el = card.select_one(".locations a, .location_link, #location_names a")
                    stip_el = card.select_one(".stipend")

                    title = clean_text(title_el.get_text(" ") if title_el else "", 180)
                    href = clean_text(title_el.get("href") if title_el else "", 500)
                    if href.startswith("/"):
                        href = f"https://internshala.com{href}"
                    company = clean_text(comp_el.get_text(" ") if comp_el else "Internshala", 120)
                    loc = clean_text(loc_el.get_text(" ") if loc_el else "India / Remote", 100)
                    stipend = clean_text(stip_el.get_text(" ") if stip_el else "", 60)

                    if not title or not href:
                        skipped += 1
                        continue
                    record = build_record(
                        source="Internshala",
                        company=company,
                        role=title,
                        platform_url=href,
                        date_raw=today_utc(),
                        reason=f"{loc} · {label}",
                        summary=" · ".join(p for p in [loc, stipend] if p),
                        location=loc,
                        category=default_cat,
                    )
                    if record:
                        collected.append(record)
                        kept += 1
            except Exception as exc:
                reason = classify_error(exc)
                skipped += 1
                blocked_html = True
                note = reason
                blocked.append({"timestamp": utc_stamp(), "site": "internshala.com", "reason": f"{label}: {reason}"})
                skipped_or_blocked.append(
                    {"timestamp": utc_stamp(), "site": "internshala.com", "url": page_url, "statusCode": 0, "reason": reason}
                )
            time.sleep(0.4)

    # Fallback to Google News site: RSS if HTML was empty or blocked
    if kept == 0 and feedparser is not None:
        rss_url = (
            "https://news.google.com/rss/search?q="
            + quote_plus("site:internshala.com (internship OR intern) (software OR AI OR ML OR data)")
            + "&hl=en-IN&gl=IN&ceid=IN:en"
        )
        try:
            res = session.get(rss_url, timeout=10)
            if res.ok:
                parsed = feedparser.parse(res.content)
                entries = getattr(parsed, "entries", []) or []
                scanned += len(entries)
                for entry in entries[:15]:
                    raw_title = clean_text(entry.get("title"), 220)
                    link = clean_text(entry.get("link"), 1200)
                    published = entry.get("published") or ""
                    summary = clean_text(entry.get("summary") or "", 360)
                    if not raw_title or not link or not OPP_HINT_RE.search(f"{raw_title} {summary}"):
                        continue
                    record = build_record(
                        source="Internshala",
                        company="Internshala",
                        role=raw_title,
                        platform_url=link,
                        date_raw=published,
                        reason="India / Remote · RSS discovery",
                        summary=summary,
                        category="Intern",
                    )
                    if record:
                        collected.append(record)
                        kept += 1
                note = "RSS fallback" if blocked_html else "Public HTML + RSS"
        except Exception:
            pass

    platforms.append(
        {
            "platform": "Internshala",
            "scope": "Intern",
            "scanned": scanned,
            "autoSubmitted": 0,
            "needsAction": kept,
            "newlyAdded": 0,
            "skipped": skipped,
            "notes": note,
        }
    )


def fetch_portal_sources(
    session: requests.Session,
    collected: list[dict[str, Any]],
    platforms: list[dict[str, Any]],
    skipped_or_blocked: list[dict[str, Any]],
    blocked: list[dict[str, str]],
) -> None:
    for cfg in PORTAL_RSS_SOURCES:
        label = cfg["label"]
        domain = cfg["domain"]
        query = cfg["query"]
        default_cat = cfg["default_cat"]
        scope = cfg["scope"]
        require_tech = bool(cfg.get("require_tech"))

        scanned = 0
        kept = 0
        skipped = 0
        note = "RSS site discovery"

        if feedparser is None:
            platforms.append(
                {
                    "platform": label,
                    "scope": scope,
                    "scanned": 0,
                    "autoSubmitted": 0,
                    "needsAction": 0,
                    "newlyAdded": 0,
                    "skipped": 1,
                    "notes": "feedparser not installed",
                }
            )
            continue

        rss_url = (
            f"https://news.google.com/rss/search?q={quote_plus(query)}"
            "&hl=en-IN&gl=IN&ceid=IN:en"
        )
        try:
            res = session.get(rss_url, timeout=10)
            if not res.ok:
                reason = "429 Rate limit" if res.status_code == 429 else f"HTTP {res.status_code}"
                skipped += 1
                note = reason
                blocked.append({"timestamp": utc_stamp(), "site": domain, "reason": reason})
                skipped_or_blocked.append(
                    {"timestamp": utc_stamp(), "site": domain, "url": rss_url, "statusCode": res.status_code, "reason": reason}
                )
            else:
                parsed = feedparser.parse(res.content)
                entries = getattr(parsed, "entries", []) or []
                scanned = len(entries)
                for entry in entries[:15]:
                    raw_title = clean_text(entry.get("title"), 220)
                    link = clean_text(entry.get("link"), 1200)
                    published = entry.get("published") or ""
                    summary = clean_text(entry.get("summary") or "", 360)
                    source_obj = entry.get("source")
                    publisher = clean_text(
                        source_obj.get("title") if isinstance(source_obj, dict) else "", 100
                    )
                    if publisher and raw_title.endswith(f" - {publisher}"):
                        title = raw_title[: -(len(publisher) + 3)].strip()
                    else:
                        title = raw_title
                    if not title or not link:
                        continue
                    hay = f"{title} {summary}"
                    if not OPP_HINT_RE.search(hay):
                        skipped += 1
                        continue
                    if require_tech and not TECH_RE.search(hay):
                        skipped += 1
                        continue
                    cat = classify_track(title, summary, default=default_cat)
                    record = build_record(
                        source=label,
                        company=publisher or label,
                        role=title,
                        platform_url=link,
                        date_raw=published,
                        reason=f"{domain} · RSS discovery",
                        summary=summary,
                        category=cat,
                    )
                    if record:
                        collected.append(record)
                        kept += 1
        except Exception as exc:
            reason = classify_error(exc)
            skipped += 1
            note = reason
            blocked.append({"timestamp": utc_stamp(), "site": domain, "reason": reason})
            skipped_or_blocked.append(
                {"timestamp": utc_stamp(), "site": domain, "url": rss_url, "statusCode": 0, "reason": reason}
            )
        time.sleep(0.35)

        platforms.append(
            {
                "platform": label,
                "scope": scope,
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


def normalize_existing_item(raw: dict[str, Any]) -> dict[str, Any] | None:
    company = clean_text(raw.get("company") or raw.get("org") or "", 140)
    role = clean_text(raw.get("role") or raw.get("title") or "", 200)
    summary = clean_text(raw.get("summary") or raw.get("description") or "", 420)
    if not company or not role:
        inc_metric("broken")
        return None
    if is_excluded(role, summary) or is_fluff(role, summary):
        return None

    platform_url = normalize_url(raw.get("platform_url") or raw.get("job_url") or "")
    direct_url = normalize_url(raw.get("direct_url") or raw.get("job_url_direct") or "")
    legacy_url = normalize_url(raw.get("url") or raw.get("link") or "")

    # Infer platform_url vs direct_url for legacy rows
    if not platform_url and legacy_url:
        src_low = str(raw.get("source") or "").lower()
        dom = _extract_domain(legacy_url)
        known_boards = (
            "linkedin.com", "indeed.", "naukri.com", "glassdoor.", "devpost.com", "unstop.com",
            "devfolio.co", "mlh.io", "greenhouse.io", "lever.co", "ashbyhq.com", "internshala.com",
            "aicte-india.org", "mca.gov.in", "wellfound.com", "prosple.com", "cuvette.tech",
            "myinternships.in", "skillindiadigital.gov.in", "meity.gov.in", "mea.gov.in",
            "mospi.gov.in", "workatastartup.com", "cutshort.io", "hellointern.in",
            "developersindia.in", "google.",
        )
        known_src_labels = (
            "linkedin", "indeed", "naukri", "glassdoor", "devpost", "unstop", "devfolio", "mlh",
            "greenhouse", "lever", "internshala", "aicte internship", "pm internship scheme",
            "wellfound", "prosple india", "cuvette", "myinternships.in", "skill india digital",
            "digital india (meity)", "mea internship", "mospi internship", "yc work at a startup",
            "cutshort", "hellointern", "developersindia",
        )
        if any(kb in dom for kb in known_boards) or src_low in known_src_labels:
            platform_url = legacy_url
        else:
            direct_url = direct_url or legacy_url

    primary_url = platform_url or direct_url or legacy_url
    if not primary_url:
        inc_metric("broken")
        return None

    track = classify_track(role, summary, default=str(raw.get("track") or raw.get("category") or "Job"))
    src_val = clean_text(raw.get("source") or "Feed", 48)
    if is_fluff(role, summary) or is_non_registration_hackathon(src_val, primary_url, role, summary, track):
        inc_metric("closed")
        return None
    clean_reason = clean_text(raw.get("reason") or "", 140)
    item: dict[str, Any] = {
        "id": clean_text(raw.get("id"), 60) or make_job_id(company, role, primary_url),
        "source": clean_text(raw.get("source") or "Feed", 48),
        "company": company,
        "role": role,
        "track": track,
        "location": _infer_location(str(raw.get("location") or ""), clean_reason, summary, role),
        "deadlineOrPosted": clean_text(raw.get("deadlineOrPosted") or raw.get("deadline") or raw.get("posted") or f"Posted {today_utc()}", 60),
        "url": primary_url,
        "platform_url": platform_url,
        "direct_url": direct_url if direct_url and direct_url != platform_url else "",
        "reason": clean_reason,
        "summary": summary,
        "link_status": str(raw.get("link_status") or "verified"),
    }

    stale, _ = is_stale_or_expired(item)
    if stale:
        inc_metric("closed")
        return None

    return item


def deduplicate_best(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Cross-platform deduplication by normalized URL AND company + role fingerprint.

    When duplicates collide, retains the record with the highest link/source quality score.
    """
    best_by_fp: dict[str, dict[str, Any]] = {}
    url_to_fp: dict[str, str] = {}

    for rec in records:
        fp = normalize_fingerprint(rec.get("company", ""), rec.get("role", ""))
        urls = [
            normalize_url(rec.get("platform_url") or ""),
            normalize_url(rec.get("direct_url") or ""),
            normalize_url(rec.get("url") or ""),
        ]
        urls = [u for u in urls if u]

        matched_key: str | None = None
        if fp and fp in best_by_fp:
            matched_key = fp
        else:
            for u in urls:
                if u in url_to_fp:
                    matched_key = url_to_fp[u]
                    break

        if matched_key is None:
            key = fp or (urls[0] if urls else make_job_id("x", "y", str(time.time())))
            best_by_fp[key] = rec
            for u in urls:
                url_to_fp[u] = key
        else:
            inc_metric("dedup")
            existing = best_by_fp[matched_key]
            if record_quality_score(rec) > record_quality_score(existing):
                best_by_fp[matched_key] = rec
            # Always backfill secondary direct_url/platform_url if the winner is missing one
            winner = best_by_fp[matched_key]
            loser = existing if winner is rec else rec
            if not winner.get("platform_url") and loser.get("platform_url"):
                winner["platform_url"] = loser["platform_url"]
                winner["url"] = winner["platform_url"]
            if not winner.get("direct_url") and loser.get("direct_url") and loser["direct_url"] != winner.get("url"):
                winner["direct_url"] = loser["direct_url"]
            for u in urls:
                url_to_fp[u] = matched_key

    return list(best_by_fp.values())


def main() -> None:
    raw_existing = load_existing_jobs(JOBS_FILE)
    existing_keys: set[str] = set()
    existing_candidates: list[dict[str, Any]] = []
    for raw_it in raw_existing:
        norm_it = normalize_existing_item(raw_it)
        if norm_it:
            existing_candidates.append(norm_it)
            fp = normalize_fingerprint(norm_it["company"], norm_it["role"])
            if fp:
                existing_keys.add(fp)
            if norm_it["url"]:
                existing_keys.add(norm_it["url"])

    collected: list[dict[str, Any]] = []
    platforms: list[dict[str, Any]] = []
    skipped_or_blocked: list[dict[str, Any]] = []
    blocked: list[dict[str, str]] = []

    def run_source(name: str, fn: Any, *args: Any) -> None:
        try:
            fn(*args)
        except Exception as exc:
            reason = classify_error(exc)
            print(f"Source {name} failed safely: {reason}")
            blocked.append({"timestamp": utc_stamp(), "site": name, "reason": reason})
            skipped_or_blocked.append(
                {"timestamp": utc_stamp(), "site": name, "url": "", "statusCode": 0, "reason": reason}
            )

    # 1. Job boards via python-jobspy (LinkedIn, Indeed, Glassdoor, Google Jobs, Naukri)
    run_source("python-jobspy", run_jobspy, collected, platforms, skipped_or_blocked, blocked)

    session = requests.Session()
    session.headers.update({"User-Agent": BROWSER_USER_AGENT})

    # 2. Public ATS JSON APIs
    gh_slugs = parse_board_env("GREENHOUSE_BOARDS", DEFAULT_GREENHOUSE_BOARDS)
    lv_slugs = parse_board_env("LEVER_BOARDS", DEFAULT_LEVER_BOARDS)
    run_source("greenhouse", fetch_greenhouse, session, gh_slugs, collected, platforms, skipped_or_blocked, blocked)
    run_source("lever", fetch_lever, session, lv_slugs, collected, platforms, skipped_or_blocked, blocked)

    # 3. Hackathons (online or India) & Unstop internships/jobs
    run_source("devpost", fetch_devpost, session, collected, platforms, skipped_or_blocked, blocked)
    run_source("unstop", fetch_unstop, session, collected, platforms, skipped_or_blocked, blocked)
    run_source("devfolio", fetch_devfolio, session, collected, platforms, skipped_or_blocked, blocked)
    run_source("mlh", fetch_mlh, session, collected, platforms, skipped_or_blocked, blocked)

    # 4. Direct Internshala + 14 curated/gov/startup portal sources
    run_source("internshala", fetch_internshala, session, collected, platforms, skipped_or_blocked, blocked)
    run_source("portals", fetch_portal_sources, session, collected, platforms, skipped_or_blocked, blocked)

    # 5. Open-web discovery (no-key Google News RSS)
    run_source("google-news-rss", fetch_google_news_rss, session, collected, platforms, skipped_or_blocked, blocked)

    # Pre-verify deduplication (saves redundant HTTP checks)
    combined_pre = deduplicate_best(collected + existing_candidates)

    # Pre-save link & closure verification (re-validates existing entries too!)
    verified = verify_records(combined_pre, skipped_or_blocked, blocked)

    # Final cross-platform dedup keeping best verified link
    merged = deduplicate_best(verified)[:MAX_ROLES]

    # Compute genuinely newly added items (not in previous jobs.json)
    new_by_source: Counter[str] = Counter()
    newly_added_count = 0
    for item in merged:
        fp = normalize_fingerprint(item["company"], item["role"])
        if fp not in existing_keys and item["url"] not in existing_keys:
            newly_added_count += 1
            new_by_source[str(item.get("source") or "Feed")] += 1

    # Attach per-source newlyAdded count to run_log platforms
    for p in platforms:
        p["newlyAdded"] = int(new_by_source.get(p["platform"], 0))
        base_note = p.get("notes") or ""
        if p["newlyAdded"] > 0:
            p["notes"] = f"+{p['newlyAdded']} new · {base_note}" if base_note else f"+{p['newlyAdded']} new"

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
        "newlyAdded": newly_added_count,
        "totalScanned": total_scanned,
        "totalStored": len(merged),
        "totalSkipped": total_skipped,
        "droppedBroken": DROPPED_BROKEN,
        "droppedClosed": DROPPED_CLOSED,
        "droppedExcluded": EXCLUDED_COUNTER,
        "excludedCount": EXCLUDED_COUNTER,
        "deduplicatedCount": DEDUPLICATED_COUNT,
        "blockedByAntiBot": BLOCKED_ANTIBOT_COUNT,
        "aiCallsUsed": 0,
        "activeIncludeKeywords": ACTIVE_INCLUDE_KEYWORDS,
        "activeExcludeKeywords": ACTIVE_EXCLUDE_KEYWORDS,
        "trackCounts": track_counts,
        "platforms": platforms,
        "skipped_or_blocked": skipped_or_blocked[:150],
        "blockedEvents": blocked[:150],
        "notes": (
            f"Scanned: {total_scanned} | Newly added: {newly_added_count} | Stored: {len(merged)} "
            f"| Broken/404: {DROPPED_BROKEN} | Closed/Expired: {DROPPED_CLOSED} "
            f"| Excluded: {EXCLUDED_COUNTER} | Deduplicated: {DEDUPLICATED_COUNT} "
            f"| Anti-bot (403/429/999): {BLOCKED_ANTIBOT_COUNT} | AI calls used: 0"
        ),
    }

    write_json_atomic(JOBS_FILE, jobs_payload)
    write_json_atomic(RUN_LOG_FILE, run_log_payload)

    print(
        f"Done: scanned={total_scanned}, new={newly_added_count}, stored={len(merged)}, "
        f"broken={DROPPED_BROKEN}, closed={DROPPED_CLOSED}, excluded={EXCLUDED_COUNTER}, "
        f"dedup={DEDUPLICATED_COUNT}, antibot={BLOCKED_ANTIBOT_COUNT}, ai_calls=0, tracks={track_counts}"
    )


if __name__ == "__main__":
    main()
