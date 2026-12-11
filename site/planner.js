/* Homework planner engine. Shared by the app (index.html) and the service worker (sw.js).
   No DOM access here. Exposes self.HW. */
(function (g) {
  const DAY = 86400000;
  const HORIZON = 21; // days planned ahead

  // ---------- dates ----------
  const sod = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
  const addDays = (d, n) => { const x = sod(d); x.setDate(x.getDate() + n); return x; };
  const dayKey = d => { const x = new Date(d); return x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0"); };
  const daysBetween = (a, b) => Math.round((sod(b) - sod(a)) / DAY);
  const weekday = d => new Date(d).toLocaleDateString("en-US", { weekday: "long" });
  const shortDay = d => new Date(d).toLocaleDateString("en-US", { weekday: "short" });
  const fmtTime = d => new Date(d).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(":00", "").replace(" ", "").toLowerCase();

  // ---------- defaults ----------
  const DEFAULT_WEEK = {
    0: { min: 90, label: "" },  // Sun
    1: { min: 90, label: "" },
    2: { min: 90, label: "" },
    3: { min: 90, label: "" },
    4: { min: 90, label: "" },
    5: { min: 30, label: "" },  // Fri
    6: { min: 60, label: "" }   // Sat
  };
  const defaultState = () => ({ done: {}, est: {}, week: JSON.parse(JSON.stringify(DEFAULT_WEEK)), overrides: {}, sharedEndpoint: "" });

  // ---------- storage (IndexedDB, works in page + service worker) ----------
  function idb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open("homework", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("kv");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function loadState() {
    try {
      const db = await idb();
      const v = await new Promise((res, rej) => {
        const q = db.transaction("kv").objectStore("kv").get("state");
        q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
      });
      return Object.assign(defaultState(), v || {});
    } catch { return defaultState(); }
  }
  async function saveState(state) {
    try {
      const db = await idb();
      await new Promise((res, rej) => {
        const t = db.transaction("kv", "readwrite");
        t.objectStore("kv").put(state, "state");
        t.oncomplete = res; t.onerror = () => rej(t.error);
      });
    } catch {}
  }

  // ---------- time estimates (minutes) ----------
  function estimate(it, state) {
    if (state && state.est && state.est[it.id]) return state.est[it.id];
    if (it.kind === "study") return it.min;
    const t = it.title.toLowerCase();
    if (/rough draft|final draft|essay|dbq|research/.test(t)) return 60;
    if (/project|presentation|power ?point|slides/.test(t)) return 60;
    if (/packet|practice|review/.test(t)) return 45;
    if (/outline/.test(t)) return 30;
    if (/notes/.test(t)) return 30;
    if (/lab/.test(t)) return 30;
    if (/reading/.test(t)) return 25;
    if (/worksheet|work sheet/.test(t)) return 25;
    if (/calenta|warm.?up|bell ?ringer|participation/.test(t)) return 10;
    return 25;
  }
  function studyTotal(test) {
    const t = test.title.toLowerCase();
    if (/final|midterm/.test(t)) return 120;
    if (/quiz/.test(t)) return 40;
    return 80;
  }

  function capacity(date, state) {
    const ov = state.overrides && state.overrides[dayKey(date)];
    if (ov) return { min: ov.min, label: ov.label || "", override: true };
    const w = (state.week || DEFAULT_WEEK)[new Date(date).getDay()] || { min: 60, label: "" };
    return { min: w.min, label: w.label || "", override: false };
  }

  // ---------- the planner ----------
  function plan(items, state, now) {
    now = now ? new Date(now) : new Date();
    const today = sod(now);
    const done = state.done || {};
    const isDone = id => !!done[id];

    // days
    const days = [];
    for (let i = 0; i < HORIZON; i++) {
      const d = addDays(today, i), c = capacity(d, state);
      days.push({ i, date: d, key: dayKey(d), cap: c.min, label: c.label, override: c.override, load: 0, tasks: [], due: [], doneToday: [] });
    }
    // Late at night, don't pile more onto today.
    const h = now.getHours() + now.getMinutes() / 60;
    if (h >= 22) days[0].cap = 0;
    else if (h >= 20.5) days[0].cap = Math.min(days[0].cap, 45);
    // Work already finished today uses up today's time.
    const finishedToday = [];
    const idxOf = d => daysBetween(today, d);

    const assignments = items.filter(i => i.kind !== "test");
    const tests = items.filter(i => i.kind === "test");

    // due markers
    for (const it of items) {
      const k = idxOf(it.due);
      if (k >= 0 && k < HORIZON) days[k].due.push(it);
    }

    // study sessions for upcoming tests
    const study = [];
    for (const t of tests) {
      const k = idxOf(t.due);
      if (k < 1 || k >= HORIZON) continue;
      const total = studyTotal(t), n = Math.max(1, Math.ceil(total / 40)), per = Math.round(total / n / 5) * 5;
      const windowDays = /final|midterm/i.test(t.title) ? 6 : /quiz/i.test(t.title) ? 2 : 4;
      for (let s = 0; s < n; s++) {
        study.push({
          id: "study-" + t.id + "-" + s, kind: "study", testId: t.id, course: t.course, teacher: t.teacher,
          title: "Study for " + t.title + (n > 1 ? ` (${s + 1}/${n})` : ""), due: t.due, allDay: t.allDay, url: t.url, min: per,
          lastDay: k - 1, earliest: Math.max(0, k - Math.max(windowDays, n + 1))
        });
      }
    }

    const all = assignments.concat(study);
    for (const it of all) {
      if (isDone(it.id) && done[it.id] >= today.getTime()) finishedToday.push(it);
    }
    const usedToday = finishedToday.reduce((a, it) => a + estimate(it, state), 0);
    days[0].doneToday = finishedToday;
    days[0].capLeft = Math.max(0, days[0].cap - usedToday);

    const left = days.map(d => d.i === 0 ? d.capLeft : d.cap);
    const place = (task, di, reason, flags = {}) => {
      const m = estimate(task, state);
      days[di].tasks.push(Object.assign({}, task, { min: m, planDay: di, reason }, flags));
      days[di].load += m; left[di] -= m;
    };

    // overdue → spread one per day as a catch-up plan
    const overdue = assignments.filter(i => !isDone(i.id) && new Date(i.due) < now && now - new Date(i.due) < 14 * DAY)
      .sort((a, b) => new Date(b.due) - new Date(a.due));

    // upcoming work
    const tasks = [];
    for (const it of assignments) {
      if (isDone(it.id)) continue;
      const due = new Date(it.due);
      if (due < now) continue;
      const k = idxOf(due);
      if (k >= HORIZON) continue;
      tasks.push(Object.assign({}, it, { lastDay: Math.max(0, k - 1), earliest: 0 }));
    }
    for (const s of study) if (!isDone(s.id)) tasks.push(s);
    tasks.sort((a, b) => b.lastDay - a.lastDay || new Date(b.due) - new Date(a.due));

    const crunch = [];
    // Work that can only be done tonight is placed first, so later work can't crowd it out.
    tasks.sort((a, b) => (a.lastDay === 0 ? 0 : 1) - (b.lastDay === 0 ? 0 : 1));
    for (const t of tasks) {
      const m = estimate(t, state), lo = Math.max(0, t.earliest || 0), hi = t.lastDay;
      const sameTest = di => t.testId && days[di].tasks.some(x => x.testId === t.testId);
      const fits = (di, ratio) => left[di] - m >= days[di].cap * (1 - ratio) - 0.001 && !sameTest(di);
      let pick = -1;
      // 1) latest day close to the deadline with comfortable room
      for (let d = hi; d >= Math.max(lo, hi - 3) && pick < 0; d--) if (fits(d, 0.85)) pick = d;
      // 2) any day back to today with room
      for (let d = hi; d >= lo && pick < 0; d--) if (left[d] - m >= 0 && !sameTest(d)) pick = d;
      // 3) nowhere fits — put it where there's the most room and flag it
      let over = false;
      if (pick < 0) {
        pick = hi; let best = -Infinity;
        // never pile work onto a day marked as no homework time, unless there's no other choice
        for (let d = lo; d <= hi; d++) if (days[d].cap > 0 && left[d] > best) { best = left[d]; pick = d; }
        if (best === -Infinity) for (let d = lo; d <= hi; d++) if (left[d] > best) { best = left[d]; pick = d; }
        over = true;
      }
      let reason;
      if (pick === hi) {
        reason = t.kind === "study" ? (hi - pick === 0 && idxOf(t.due) - pick === 1 ? "Test is tomorrow" : "Test is " + weekday(t.due)) : dueText(t, today);
      } else {
        // why early? find a busy day between pick and the deadline
        let busy = null;
        for (let d = pick + 1; d <= hi; d++) if (days[d].label || days[d].cap <= 30 || left[d] < 15) { busy = days[d]; break; }
        const busyWord = b => (b.label || b.cap <= 30) ? `${weekday(b.date)} is busy${b.label ? " (" + b.label + ")" : ""}` : `${weekday(b.date)} is already full`;
        reason = busy ? `Getting ahead — ${busyWord(busy)}` : (t.kind === "study" ? "Spread out so the test isn't a cram" : "Getting ahead so it's not last-minute");
      }
      place(t, pick, reason, { crunch: over });
      if (over) crunch.push(t);
    }
    // overdue → a catch-up plan: about one per day, wherever there's room
    overdue.forEach((it, n) => {
      const m = estimate(it, state);
      let pick = -1;
      for (let d = Math.min(n, 6); d < HORIZON && pick < 0; d++) if (left[d] - m >= 0) pick = d;
      if (pick < 0) pick = Math.min(n, HORIZON - 1);
      place(it, pick, "Catch-up — was due " + shortDay(it.due), { overdue: true });
    });
    for (const d of days) d.tasks.sort((a, b) => (a.overdue ? 1 : 0) - (b.overdue ? 1 : 0) || new Date(a.due) - new Date(b.due));

    // ---------- warnings: things compounding ----------
    const warnings = [];
    const seenTest = new Set(); let crunchHw = 0;
    for (const t of crunch) {
      if (t.kind === "study") {
        if (seenTest.has(t.testId) || seenTest.size >= 2) continue; seenTest.add(t.testId);
        warnings.push({ level: "red", text: `Tight on study time for the ${t.course} ${/final/i.test(t.title) ? "final" : "test"} (${weekday(t.due)}). Find an extra 30–40 min this weekend, or lighten another night.` });
      } else if (daysBetween(today, t.due) > 1 && crunchHw++ < 1) {
        warnings.push({ level: "red", text: `Not enough free time for "${t.title}" before ${weekday(t.due)}. Free up an evening, or ask ${t.teacher ? "Mr./Ms. " + t.teacher : "the teacher"} about it early.` });
      }
    }
    for (let d = 0; d < 7 && warnings.length < 4; d++) {
      const day = days[d], cap = d === 0 ? day.capLeft : day.cap;
      if (day.load > cap + 10) warnings.push({ level: "amber", text: d === 0
        ? `Big night: about ${Math.round(day.load / 60 * 10) / 10} hrs of work is due soon. Do the top 3 first; whatever's left goes into the catch-up plan.`
        : `${weekday(day.date)} is overloaded: about ${day.load} min of work, ${cap} min free${day.label ? " (" + day.label + ")" : ""}.` });
    }
    // Big week: tests + heavy load in the next 7 days
    const weekTests = tests.filter(t => { const k = idxOf(t.due); return k >= 0 && k < 7; });
    const weekLoad = days.slice(0, 7).reduce((a, d) => a + d.load, 0), weekCap = days.slice(0, 7).reduce((a, d) => a + (d.i === 0 ? d.capLeft : d.cap), 0);
    if (weekTests.length >= 2) warnings.push({ level: "purple", text: `${weekTests.length} tests in the next 7 days (${weekTests.map(t => t.course + " " + shortDay(t.due)).join(", ")}). Study is already spread out in your plan.` });
    else if (weekCap > 0 && weekLoad / weekCap > 0.8) warnings.push({ level: "amber", text: `Heavy week ahead: about ${Math.round(weekLoad / 60 * 10) / 10} hrs of work for ${Math.round(weekCap / 60 * 10) / 10} hrs of free time. Stick to each day's plan and it stays doable.` });
    // Busy day right before something due
    for (let d = 1; d < 6 && warnings.length < 5; d++) {
      const day = days[d], next = days[d + 1];
      if ((day.label || day.cap <= 30) && next && next.due.some(x => x.kind === "test" || estimate(x, state) >= 45)) {
        const big = next.due.find(x => x.kind === "test" || estimate(x, state) >= 45);
        warnings.push({ level: "amber", text: `${weekday(day.date)} is busy${day.label ? " (" + day.label + ")" : ""} and ${big.course} ${big.kind === "test" ? "test" : "\"" + big.title + "\""} is ${weekday(next.date)}. That's why some work moved earlier.` });
        break;
      }
    }

    return { now, today, days, overdue, warnings, tests: tests.filter(t => { const k = idxOf(t.due); return new Date(t.due) >= now && k < 14; }) };
  }

  function dueText(it, today) {
    const d = new Date(it.due), n = daysBetween(today, d), t = it.allDay ? "" : " " + fmtTime(d);
    if (n < 0) return "Was due " + shortDay(d);
    if (n === 0) return "Due today" + t;
    if (n === 1) return "Due tomorrow" + t;
    if (n < 7) return "Due " + weekday(d) + t;
    return "Due " + d.toLocaleDateString("en-US", { month: "numeric", day: "numeric" });
  }

  // ---------- notification text ----------
  function notification(p, kind) {
    const d0 = p.days[0];
    const open = d0.tasks.slice(0, 3), extra = d0.tasks.length - open.length;
    const mins = open.reduce((a, t) => a + t.min, 0);
    const warn = p.warnings[0];
    const cut = (s, n) => s.length > n ? s.slice(0, n - 1) + "…" : s;
    if (kind === "evening") {
      if (!open.length) return { title: "Tonight's plan is done ✓", body: "Nice work. Rest up.", count: 0 };
      return { title: extra > 0 ? "Still on your top 3 tonight" : `Still on tonight: ${open.length} ${open.length === 1 ? "thing" : "things"}`, body: cut(open.map(t => t.course + ": " + t.title).join(" · "), 170) + (open.length ? "\nCheck them off when you're done." : ""), count: open.length };
    }
    if (kind === "sunday") {
      const tests = p.tests.filter(t => daysBetween(p.today, t.due) < 7);
      const busiest = p.days.slice(1, 7).reduce((a, d) => d.load > (a ? a.load : -1) ? d : a, null);
      let body = tests.length ? "Tests: " + tests.map(t => t.course + " " + shortDay(t.due)).join(", ") + ". " : "No tests this week. ";
      if (busiest && busiest.load) body += `Busiest night: ${weekday(busiest.date)} (~${busiest.load} min). `;
      if (warn) body += warn.text;
      body += open.length ? ` Tonight: ${open.length} ${open.length === 1 ? "thing" : "things"}, ~${mins} min.` : "";
      body += " Different week? Update it in My time.";
      return { title: "Your week ahead", body: cut(body, 260), count: open.length };
    }
    // afternoon
    if (!open.length) return { title: "Nothing planned tonight 🎉", body: warn ? cut("Heads up: " + warn.text, 200) : "Enjoy it. Open the app if you want to get ahead.", count: 0 };
    let body = `Start with ${open[0].course}: ${open[0].title}.`;
    if (open.some(t => t.overdue)) body += " One catch-up item is in the plan.";
    if (warn) body += " Heads up: " + warn.text;
    if (extra > 0) body += ` (${extra} more after that if you have time.)`;
    return { title: extra > 0 ? "Big night — start with these 3" : `Tonight: ${open.length} ${open.length === 1 ? "thing" : "things"} · ~${mins} min`, body: cut(body, 230), count: d0.tasks.length };
  }

  g.HW = { DAY, HORIZON, sod, addDays, dayKey, daysBetween, weekday, shortDay, fmtTime, DEFAULT_WEEK, defaultState, loadState, saveState, estimate, capacity, plan, dueText, notification };
})(typeof self !== "undefined" ? self : this);
