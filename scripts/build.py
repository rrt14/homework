#!/usr/bin/env python3
"""Fetch the Canvas calendar feed and write site/assignments.json.

Reads the feed URL from the CANVAS_ICS_URL environment variable
(a GitHub Actions secret), or a local file from CANVAS_ICS_FILE for testing.
Standard library only.
"""
import datetime as dt
import json
import os
import re
import sys
import urllib.request
from zoneinfo import ZoneInfo

PT = ZoneInfo("America/Los_Angeles")
OUT = os.path.join(os.path.dirname(__file__), "..", "site", "assignments.json")

# Friendly course names. First regex that matches the bracketed course label wins.
COURSES = [
    (r"BIO", "Bio", "Wilson"),
    (r"English", "English", "Bisch"),
    (r"GEOM", "Geometry", "Black"),
    (r"WHH", "History", "Enmeier"),
    (r"SP1", "Spanish", "Ramirez"),
]

TEST_WORDS = re.compile(r"\b(test|final|exam|quiz|midterm)\b", re.I)
NOT_TEST_WORDS = re.compile(r"\b(practice|packet|review|extra.?credit|worksheet|notes)\b", re.I)


def load_ics():
    path = os.environ.get("CANVAS_ICS_FILE")
    if path:
        with open(path, encoding="utf-8") as f:
            return f.read()
    url = os.environ.get("CANVAS_ICS_URL")
    if not url:
        sys.exit("Set CANVAS_ICS_URL (or CANVAS_ICS_FILE for a local test).")
    req = urllib.request.Request(url, headers={"User-Agent": "homework-app"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read().decode("utf-8", "replace")


def unescape(s):
    return (s.replace("\\n", " ").replace("\\N", " ").replace("\\,", ",")
             .replace("\\;", ";").replace("\\\\", "\\")).strip()


def parse_events(text):
    text = re.sub(r"\r?\n[ \t]", "", text)  # unfold continuation lines
    events, cur = [], None
    for line in text.splitlines():
        if line == "BEGIN:VEVENT":
            cur = {}
        elif line == "END:VEVENT":
            if cur is not None:
                events.append(cur)
            cur = None
        elif cur is not None and ":" in line:
            head, value = line.split(":", 1)
            name, *params = head.split(";")
            cur[name.upper()] = (value, params)
    return events


def parse_due(value, params):
    """Return (aware datetime in PT, all_day)."""
    if "VALUE=DATE" in params or re.fullmatch(r"\d{8}", value):
        d = dt.datetime.strptime(value[:8], "%Y%m%d")
        return d.replace(hour=23, minute=59, tzinfo=PT), True
    if value.endswith("Z"):
        d = dt.datetime.strptime(value, "%Y%m%dT%H%M%SZ").replace(tzinfo=dt.timezone.utc)
        return d.astimezone(PT), False
    tz = PT
    for p in params:
        if p.startswith("TZID="):
            try:
                tz = ZoneInfo(p[5:])
            except Exception:
                pass
    d = dt.datetime.strptime(value[:15], "%Y%m%dT%H%M%S").replace(tzinfo=tz)
    return d.astimezone(PT), False


def course_info(label):
    for pattern, name, teacher in COURSES:
        if re.search(pattern, label, re.I):
            return name, teacher
    return label.strip() or "Other", ""


def clean_title(summary):
    t = re.sub(r"\s*\[[^\]]*\]\s*$", "", summary)           # trailing [course]
    t = re.sub(r"\s*\([^)]*-P\d[^)]*\)", "", t)              # (Honors Biology-P5-Wilson D)
    t = re.sub(r"^\s*JLC\s*//\s*", "", t)                     # "JLC // " prefix
    t = re.sub(r"\s{2,}", " ", t).strip(" :-")
    return t or summary


def main():
    now = dt.datetime.now(PT)
    start, end = now - dt.timedelta(days=21), now + dt.timedelta(days=45)
    items = []
    for ev in parse_events(load_ics()):
        if "DTSTART" not in ev or "SUMMARY" not in ev:
            continue
        summary = unescape(ev["SUMMARY"][0])
        due, all_day = parse_due(*ev["DTSTART"])
        if not (start <= due <= end):
            continue
        m = re.search(r"\[([^\]]*)\]\s*$", summary)
        course, teacher = course_info(m.group(1) if m else "")
        title = clean_title(summary)
        is_test = bool(TEST_WORDS.search(title)) and not NOT_TEST_WORDS.search(title)
        uid = ev.get("UID", (summary + due.isoformat(), []))[0]
        items.append({
            "id": re.sub(r"[^A-Za-z0-9_-]", "", uid)[-60:] or str(len(items)),
            "title": title,
            "course": course,
            "teacher": teacher,
            "due": due.isoformat(),
            "allDay": all_day,
            "kind": "test" if is_test else "assignment",
            "url": unescape(ev.get("URL", ("", []))[0]),
        })
    items.sort(key=lambda i: i["due"])
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({"updated": now.isoformat(timespec="minutes"), "items": items}, f, indent=1)
    print(f"Wrote {len(items)} items to {os.path.normpath(OUT)}")


if __name__ == "__main__":
    main()
