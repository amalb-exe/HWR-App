import { Capacitor, registerPlugin } from "@capacitor/core";
import { IS_CAPACITOR } from "../core/platform";
import { meetingProvider } from "../core/util";
import { api } from "./api";
import { openUrl } from "./open";

interface MeetingViewPlugin {
  /** Native in-app meeting container (mic/camera, keeps running in the background). */
  open(o: { url: string; code?: string | null; title?: string }): Promise<void>;
  /** Android: Do-not-disturb on/off (needs notification policy access; opens settings otherwise). */
  setDnd(o: { on: boolean }): Promise<{ ok: boolean }>;
}

const MeetingView = registerPlugin<MeetingViewPlugin>("MeetingView");

/**
 * Joins an online lecture: Moodle BBB activities are resolved to the direct join URL, BBB opens
 * in the native in-app container on Android/iOS, everything else (Teams, desktop, web) externally.
 */
export async function joinMeeting(url: string, code: string | null, title: string): Promise<void> {
  let target = url;
  if (/\/mod\/bigbluebuttonbn\/view\.php/.test(url)) target = (await api.moodle.bbbJoinUrl(url).catch(() => null)) ?? url;
  if (code) void navigator.clipboard?.writeText(code).catch(() => undefined);
  if (IS_CAPACITOR && meetingProvider(target) === "bbb") {
    try {
      await MeetingView.open({ url: target, code, title });
      return;
    } catch (e) {
      console.warn("In-App-Meeting nicht verfügbar", e);
    }
  }
  await openUrl(target);
}

/** A10: focus mode – Android DND toggle, iOS runs the user's Shortcut (e.g. "HWR Fokus"). */
export async function setFocus(on: boolean, shortcut: string): Promise<string | null> {
  if (!IS_CAPACITOR) return "Fokus-Modus gibt es nur in der Android-/iOS-App";
  if (Capacitor.getPlatform() === "ios") {
    await openUrl(`shortcuts://run-shortcut?name=${encodeURIComponent(on ? shortcut : `${shortcut} aus`)}`);
    return null;
  }
  const r = await MeetingView.setDnd({ on }).catch(() => ({ ok: false }));
  return r.ok ? null : "Bitte „Nicht stören“-Zugriff für die HWR App erlauben und erneut tippen";
}
