// Automatic device sync: at start, 3 s after a local change of a synced setting, every 5 min,
// when the app comes back to the foreground and when the network returns. Unsent changes stay
// marked locally (offline queue) and go out with the next successful exchange; conflicts are
// resolved per key by timestamp (newest wins) on the server.

import { useEffect, useSyncExternalStore } from "react";
import { DeviceRevokedError, exchange, isRegistered, SYNC_DIRTY_EVENT, type AppliedSetting } from "../core/deviceSync";

export interface AutoSyncStatus {
  state: "off" | "idle" | "syncing" | "ok" | "offline" | "error";
  at: number | null;
  error: string | null;
  pending: boolean;
}

let status: AutoSyncStatus = { state: "idle", at: null, error: null, pending: false };
const listeners = new Set<() => void>();
const set = (patch: Partial<AutoSyncStatus>) => {
  status = { ...status, ...patch };
  listeners.forEach((l) => l());
};
export const useAutoSyncStatus = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => status,
  );

let running: Promise<AppliedSetting[]> | null = null;

/** One exchange (never two at once); updates the live status. */
export function syncDevicesNow(): Promise<AppliedSetting[]> {
  if (running) return running;
  running = (async () => {
    if (!(await isRegistered())) {
      set({ state: "off", pending: false });
      return [];
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      set({ state: "offline" });
      return [];
    }
    set({ state: "syncing" });
    try {
      const applied = await exchange();
      set({ state: "ok", at: Date.now(), error: null, pending: false });
      return applied;
    } catch (e) {
      const offline = e instanceof Error && /nicht erreichbar/.test(e.message);
      set({ state: e instanceof DeviceRevokedError ? "off" : offline ? "offline" : "error", error: e instanceof Error ? e.message : String(e) });
      throw e;
    }
  })().finally(() => {
    running = null;
  });
  return running;
}

/** Wires the triggers; `onApplied` reloads the UI when other devices changed something. */
export function useAutoDeviceSync(onApplied: (applied: AppliedSetting[]) => void) {
  useEffect(() => {
    let debounce: number | undefined;
    const run = () => void syncDevicesNow().then((a) => a.length && onApplied(a), () => undefined);
    const dirty = () => {
      set({ pending: true });
      window.clearTimeout(debounce);
      debounce = window.setTimeout(run, 3000);
    };
    const visible = () => document.visibilityState === "visible" && run();
    run();
    const timer = window.setInterval(run, 5 * 60_000);
    window.addEventListener(SYNC_DIRTY_EVENT, dirty);
    window.addEventListener("online", run);
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.clearTimeout(debounce);
      window.clearInterval(timer);
      window.removeEventListener(SYNC_DIRTY_EVENT, dirty);
      window.removeEventListener("online", run);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [onApplied]);
}
