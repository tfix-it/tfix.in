/* CLUTCHPRINT AI ready notifications (no sensitive PII transmitted in push payload). */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

self.addEventListener("push", e => e.waitUntil((async () => {
  let title = "Your CLUTCHPRINT AI order is ready";
  const body = "Collect your prints at T FIX®, South Pipeline Road, Kalamassery.";
  try {
    const sub = await self.registration.pushManager.getSubscription();
    if (sub) {
      const r = await fetch("/api/push.php?action=which", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint: sub.endpoint }),
        cache: "no-store"
      });
      const d = await r.json();
      const o = (d.orders || []).find(x => x.status === "ready") || (d.orders || [])[0];
      if (o && o.code) title = "#" + o.code + " is ready for collection";
    }
  } catch (err) { /* Fall back to neutral alert text */ }
  await self.registration.showNotification(title, {
    body,
    icon: "/favicon.svg",
    badge: "/favicon.svg",
    tag: "clutch-ready",
    renotify: true,
    data: { url: "/#workspace" }
  });
})()));

self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) {
      if (new URL(w.url).origin === self.location.origin) {
        await w.focus();
        return w.navigate(e.notification.data.url);
      }
    }
    return self.clients.openWindow(e.notification.data.url);
  })());
});
