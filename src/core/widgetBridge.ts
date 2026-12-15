import { registerPlugin } from "@capacitor/core";
import { IS_CAPACITOR } from "./platform";
import type { LectureView } from "./types";

interface WidgetBridgePlugin {
  update(opts: { json: string }): Promise<void>;
}
const WidgetBridge = registerPlugin<WidgetBridgePlugin>("WidgetBridge");
let last = "";
let lastTs = 0;

/** Upcoming lectures → Android home screen widget, iOS widget and Live Activity. */
export async function updateWidgets(lectures: LectureView[]): Promise<void> {
  if (!IS_CAPACITOR) return;
  const now = Date.now() / 1000;
  const items = lectures
    .filter((l) => !l.effectiveCancelled && l.endTs > now)
    .sort((a, b) => a.startTs - b.startTs)
    .slice(0, 10)
    .map((l) => ({
      uid: l.uid,
      title: l.title,
      room: l.effectiveOnline && !l.effectiveRoom ? "Online" : l.effectiveRoom || l.room,
      start: l.startTs,
      end: l.endTs,
      url: l.meetingLink ?? null,
      code: l.meetingLink ? (l.accessCode ?? null) : null,
      online: l.effectiveOnline,
    }));
  const json = JSON.stringify(items);
  // Same data: still re-send every 10 min so the Live Activity starts 90 min before a lecture.
  if (json === last && Date.now() - lastTs < 600_000) return;
  last = json;
  lastTs = Date.now();
  try {
    await WidgetBridge.update({ json });
  } catch {
    /* older app build without the native widget part */
  }
}
