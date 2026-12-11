/* Service worker: receives scheduled pushes and builds the reminder on the phone,
   using the latest assignments and the check-offs saved on this device. */
importScripts("planner.js");

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

self.addEventListener("push", e => {
  e.waitUntil((async () => {
    let kind = "afternoon";
    try { kind = (e.data && e.data.json().kind) || kind; } catch {}
    let n = { title: "Homework", body: "Open the app to see tonight's plan.", count: 0 };
    try {
      const r = await fetch("assignments.json?t=" + Date.now(), { cache: "no-store" });
      const data = await r.json();
      const state = await HW.loadState();
      n = HW.notification(HW.plan(data.items, state), kind);
    } catch {}
    try { if (self.navigator.setAppBadge) n.count ? self.navigator.setAppBadge(n.count) : self.navigator.clearAppBadge(); } catch {}
    await self.registration.showNotification(n.title, {
      body: n.body, icon: "icon-180.png", badge: "icon-180.png", tag: "hw-" + kind, data: { url: "./" }
    });
  })());
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) { if ("focus" in c) return c.focus(); }
    return self.clients.openWindow("./");
  })());
});
