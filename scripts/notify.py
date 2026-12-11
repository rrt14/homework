#!/usr/bin/env python3
"""Send the scheduled reminder pushes.

Runs hourly from GitHub Actions. It works out which reminder is due from the
Pacific time (DST-safe), and sends a small push saying which kind. The phone
builds the actual message from its own check-offs, so nothing it already
finished gets mentioned.

Secrets: VAPID_PRIVATE_KEY, PUSH_SUBSCRIPTIONS (the link code(s) from the app),
VAPID_EMAIL (optional contact address).
"""
import datetime as dt
import json
import os
import sys
from zoneinfo import ZoneInfo

from pywebpush import WebPushException, webpush

PT = ZoneInfo("America/Los_Angeles")


def kind_for(now):
    m = now.hour * 60 + now.minute
    wd = now.weekday()  # Mon=0 … Sun=6
    if wd == 6 and 16 * 60 + 30 <= m < 17 * 60 + 30:
        return "sunday"                       # Sunday ~4:45pm
    if wd < 5 and 15 * 60 + 30 <= m < 16 * 60 + 30:
        return "afternoon"                    # school days ~3:45pm
    if wd in (6, 0, 1, 2, 3) and 20 * 60 + 30 <= m < 21 * 60 + 30:
        return "evening"                      # Sun–Thu nights ~8:45pm
    return None


def subscriptions(raw):
    raw = (raw or "").strip()
    if not raw:
        return []
    try:
        val = json.loads(raw)
        return val if isinstance(val, list) else [val]
    except json.JSONDecodeError:
        return [json.loads(line) for line in raw.splitlines() if line.strip()]


def main():
    kind = os.environ.get("KIND") or kind_for(dt.datetime.now(PT))
    if not kind:
        print("No reminder due right now.")
        return
    subs = subscriptions(os.environ.get("PUSH_SUBSCRIPTIONS"))
    key = os.environ.get("VAPID_PRIVATE_KEY", "").strip()
    if not subs or not key:
        sys.exit("Missing PUSH_SUBSCRIPTIONS or VAPID_PRIVATE_KEY secret.")
    email = os.environ.get("VAPID_EMAIL") or "homework-app@example.com"
    failed = 0
    for s in subs:
        try:
            webpush(subscription_info=s, data=json.dumps({"kind": kind}), vapid_private_key=key,
                    vapid_claims={"sub": "mailto:" + email}, ttl=3 * 3600)
            print(f"Sent {kind} reminder.")
        except WebPushException as e:
            failed += 1
            code = getattr(e.response, "status_code", "?")
            print(f"Push failed ({code}). If 404/410, the phone needs to copy a new link code from the app.")
    if failed == len(subs):
        sys.exit(1)


if __name__ == "__main__":
    main()
