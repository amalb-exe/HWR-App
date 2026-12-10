import { IS_CAPACITOR, IS_TAURI } from "../core/platform";

/** Opens a URL in the system browser / target app (Tauri, Capacitor) or a new tab (web). */
export async function openUrl(url: string): Promise<void> {
  if (IS_TAURI) {
    const opener = await import("@tauri-apps/plugin-opener");
    await opener.openUrl(url);
    return;
  }
  // App schemes (shortcuts://, webcal://, tel:) must be navigated to so the OS hands them over.
  if (!/^https?:/i.test(url)) {
    window.location.href = url;
    return;
  }
  if (IS_CAPACITOR) {
    // Capacitor opens external http(s) links in the system browser.
    window.open(url, "_system");
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}
