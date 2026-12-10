// Runtime detection shared by page, service worker and tests.

const g = globalThis as unknown as Record<string, unknown>;

/** True inside the Tauri webview (Windows / iOS app). */
export const IS_TAURI = typeof g.__TAURI_INTERNALS__ === "object" && g.__TAURI_INTERNALS__ !== null;

/** True inside the Capacitor shell (Android / iOS app). */
export const IS_CAPACITOR =
  !IS_TAURI &&
  typeof (g.Capacitor as { isNativePlatform?: () => boolean } | undefined)?.isNativePlatform === "function" &&
  (g.Capacitor as { isNativePlatform: () => boolean }).isNativePlatform();

/** "android" | "ios" inside Capacitor, otherwise null. */
export const CAPACITOR_PLATFORM: string | null = IS_CAPACITOR
  ? ((g.Capacitor as { getPlatform?: () => string }).getPlatform?.() ?? null)
  : null;

/** True inside the service worker. */
export const IS_SERVICE_WORKER =
  typeof g.ServiceWorkerGlobalScope === "function" && g.self instanceof (g.ServiceWorkerGlobalScope as typeof Object);

let nativePlatformCache: string | null | undefined;

/** "windows" | "ios" | … inside Tauri, otherwise null. */
export async function nativePlatform(): Promise<string | null> {
  if (nativePlatformCache !== undefined) return nativePlatformCache;
  if (!IS_TAURI) {
    nativePlatformCache = null;
    return null;
  }
  try {
    const os = await import("@tauri-apps/plugin-os");
    nativePlatformCache = os.platform();
  } catch {
    nativePlatformCache = null;
  }
  return nativePlatformCache;
}

export function isIosBrowser(): boolean {
  const nav = g.navigator as { userAgent?: string; maxTouchPoints?: number } | undefined;
  const ua = nav?.userAgent ?? "";
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && (nav?.maxTouchPoints ?? 0) > 1);
}
