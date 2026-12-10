import { platform } from "@tauri-apps/plugin-os";
import { useEffect, useState } from "react";
import { CAPACITOR_PLATFORM, IS_CAPACITOR, IS_TAURI, isIosBrowser } from "../core/platform";

function detect(): string {
  if (IS_CAPACITOR) return CAPACITOR_PLATFORM ?? "mobile";
  if (!IS_TAURI) return isIosBrowser() ? "ios-web" : "web";
  try {
    return platform();
  } catch {
    return "unknown";
  }
}

export const PLATFORM = detect();
export const IS_WEB = !IS_TAURI && !IS_CAPACITOR;
/** Native iOS/Android app. */
export const IS_MOBILE = PLATFORM === "ios" || PLATFORM === "android";
/** Any iOS device (app or Safari). */
export const IS_IOS = PLATFORM === "ios" || PLATFORM === "ios-web";

/** True on phones and in narrow windows. */
export function useCompactLayout(): boolean {
  const query = "(max-width: 767px)";
  const [narrow, setNarrow] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const handler = (e: MediaQueryListEvent) => setNarrow(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);
  return IS_MOBILE || narrow;
}

/** Re-renders every `intervalMs` and returns the current unix timestamp. */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const id = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function applyTheme(theme: string | undefined) {
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const dark = theme === "dark" || ((!theme || theme === "system") && prefersDark);
  document.documentElement.classList.toggle("dark", dark);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#0b0b0d" : "#f2f3f7");
}

/** Text for "where did my export go". */
export const EXPORT_TARGET = IS_MOBILE ? "Dateien › UniManager" : IS_WEB ? "Downloads" : "den gewählten Ordner";
