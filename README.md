# Homework

A homework planner for a phone. It pulls assignments from a Canvas calendar feed,
plans each night around the free time set in "My time", warns when work is piling
up, and sends reminders.

## How it fits together
- `scripts/build.py` fetches the Canvas feed (secret `CANVAS_ICS_URL`) and writes `site/assignments.json`.
- `.github/workflows/update.yml` runs that every 2 hours (6am–10pm Pacific) and deploys `site/` to GitHub Pages.
- `site/planner.js` is the planner: time estimates, scheduling around free time, study sessions for tests, catch-up spreading, warnings.
- `site/sw.js` receives reminder pushes and builds the message on the phone from its own check-offs.
- `scripts/notify.py` + `.github/workflows/remind.yml` send the pushes: ~3:45pm school days, ~8:45pm Sun–Thu, ~4:45pm Sunday.
- No assignment data is committed. Check-offs and schedule stay on the phone.

## Secrets (Settings → Secrets and variables → Actions)
- `CANVAS_ICS_URL` — the Canvas calendar feed link
- `VAPID_PRIVATE_KEY` — from the setup file
- `PUSH_SUBSCRIPTIONS` — the "link code" copied from the app's My time tab (paste several as a JSON list for more than one phone)
- `VAPID_EMAIL` — optional, your email

Pages: Settings → Pages → Source → "GitHub Actions".
Test a reminder: Actions → Send reminders → Run workflow.
