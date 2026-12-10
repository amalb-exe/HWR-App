// Notifications: native OS notifications in Tauri, Service-Worker notifications in the browser/PWA.

import { IS_SERVICE_WORKER, IS_TAURI } from "./platform";

const ICON = "/icons/icon-192.png";

interface SwRegistration {
  showNotification(title: string, options?: NotificationOptions): Promise<void>;
}
interface SwScope {
  registration: SwRegistration;
}

export async function notificationsAllowed(): Promise<boolean> {
  if (IS_TAURI) {
    const n = await import("@tauri-apps/plugin-notification");
    return n.isPermissionGranted();
  }
  return typeof Notification !== "undefined" && Notification.permission === "granted";
}

export async function requestNotificationPermission(): Promise<boolean> {
  try {
    if (IS_TAURI) {
      const n = await import("@tauri-apps/plugin-notification");
      if (await n.isPermissionGranted()) return true;
      return (await n.requestPermission()) === "granted";
    }
    if (typeof Notification === "undefined") return false;
    if (Notification.permission === "granted") return true;
    const N = Notification as unknown as { requestPermission(): Promise<string> };
    return (await N.requestPermission()) === "granted";
  } catch {
    return false;
  }
}

export async function notify(title: string, body: string): Promise<void> {
  try {
    if (IS_TAURI) {
      const n = await import("@tauri-apps/plugin-notification");
      n.sendNotification({ title, body });
      return;
    }
    if (IS_SERVICE_WORKER) {
      await (globalThis as unknown as SwScope).registration.showNotification(title, { body, icon: ICON, tag: `${title}:${body}`.slice(0, 64) });
      return;
    }
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const nav = navigator as unknown as { serviceWorker?: { getRegistration(): Promise<SwRegistration | undefined> } };
    const reg = nav.serviceWorker ? await nav.serviceWorker.getRegistration() : undefined;
    if (reg) await reg.showNotification(title, { body, icon: ICON });
    else new Notification(title, { body, icon: ICON });
  } catch (e) {
    console.warn("Benachrichtigung fehlgeschlagen", e);
  }
}
