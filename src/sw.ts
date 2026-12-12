/// <reference lib="webworker" />
// Service worker for the web/PWA build:
// - precaches the app shell (works fully offline with the IndexedDB data)
// - runs the shared sync core on Periodic Background Sync (installed Chromium PWAs)
// - focuses/opens the app when a notification is clicked

import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: Array<string | { url: string; revision: string | null }> };

interface PeriodicSyncEvent extends ExtendableEvent {
  tag: string;
}

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
registerRoute(new NavigationRoute(createHandlerBoundToURL("index.html"), { denylist: [/^\/api\//, /^\/feed\//] }));

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

async function backgroundSync(): Promise<void> {
  const { loadCredentials } = await import("./core/credentials");
  if (!(await loadCredentials())) return;
  const { runSync } = await import("./core/sync");
  try {
    await runSync({ notify: true });
  } catch (e) {
    console.warn("Hintergrund-Sync fehlgeschlagen", e);
  }
}

self.addEventListener("periodicsync", (event) => {
  const e = event as PeriodicSyncEvent;
  if (e.tag === "hwr-app-sync" || e.tag === "unimanager-sync" /* registered by versions ≤ 2.1 */) e.waitUntil(backgroundSync());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const existing = windows[0];
      if (existing) await existing.focus();
      else await self.clients.openWindow("/");
    })(),
  );
});
