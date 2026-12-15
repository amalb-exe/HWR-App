// Lecture alarm ("Vorlesungs-Wecker"): rings a configurable time before the first lecture of the day.
// Platforms:
// - Android (Capacitor): exact alarm via LocalNotifications (AlarmManager, allowWhileIdle) on a
//   high-priority "Wecker" channel – fires with the app closed, in Doze and after reboot.
// - iOS (Capacitor): local notifications (time-sensitive) + .ics with VALARM + optional Shortcuts
//   deep link that creates a real alarm in the Clock app.
// - Desktop app / browser: in-app timers while the app is open + .ics with VALARM.

import { departures, parseBvg, transitShift } from "./bvg";
import { getSetting } from "./db";
import { escapeIcsText, foldLine } from "./ics";
import { notify } from "./notify";
import { CAPACITOR_PLATFORM, IS_CAPACITOR } from "./platform";
import type { LectureView } from "./types";
import { berlinDateKey, fmtBerlin } from "./util";

export interface AlarmRules {
  enabled: boolean;
  /** Minutes before the first lecture. */
  leadMin: number;
  /** Monday-based weekdays (0 = Mo … 6 = So) on which the alarm may ring. */
  weekdays: number[];
  /** Online lectures do not need travel time: ignore them when looking for the first lecture. */
  skipOnline: boolean;
}

export const DEFAULT_RULES: AlarmRules = { enabled: false, leadMin: 90, weekdays: [0, 1, 2, 3, 4], skipOnline: false };
export const LEAD_PRESETS = [60, 90, 120] as const;

export interface PlannedAlarm {
  /** Unix seconds when the alarm rings. */
  at: number;
  lecture: LectureView;
  dayKey: string;
  /** Moved forward because of a delayed/cancelled connection. */
  note?: string;
}

/** Native notification ids reserved for alarms. */
const ID_BASE = 7000;
const MAX_ALARMS = 60;
const HORIZON_DAYS = 21;

export function parseRules(raw: string | null | undefined): AlarmRules {
  if (!raw) return { ...DEFAULT_RULES };
  try {
    const r = JSON.parse(raw) as Partial<AlarmRules>;
    const lead = Math.round(Number(r.leadMin));
    return {
      enabled: r.enabled === true,
      leadMin: Number.isFinite(lead) ? Math.min(600, Math.max(5, lead)) : DEFAULT_RULES.leadMin,
      weekdays: Array.isArray(r.weekdays) ? r.weekdays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6) : DEFAULT_RULES.weekdays,
      skipOnline: r.skipOnline === true,
    };
  } catch {
    return { ...DEFAULT_RULES };
  }
}

export async function loadRules(): Promise<AlarmRules> {
  return parseRules(await getSetting("alarm_rules"));
}

/** Monday-based weekday of a Berlin date key (YYYY-MM-DD). */
function weekdayOf(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

/** First relevant lecture per day → alarm time, for the next `HORIZON_DAYS` days. */
export function planAlarms(lectures: LectureView[], rules: AlarmRules, now: number): PlannedAlarm[] {
  if (!rules.enabled) return [];
  const until = now + HORIZON_DAYS * 86_400;
  const firstByDay = new Map<string, LectureView>();
  for (const l of lectures) {
    if (l.effectiveCancelled || (rules.skipOnline && l.effectiveOnline)) continue;
    if (l.startTs < now || l.startTs > until) continue;
    const key = berlinDateKey(l.startTs);
    const cur = firstByDay.get(key);
    if (!cur || l.startTs < cur.startTs) firstByDay.set(key, l);
  }
  const out: PlannedAlarm[] = [];
  for (const [dayKey, lecture] of firstByDay) {
    if (!rules.weekdays.includes(weekdayOf(dayKey))) continue;
    const at = lecture.startTs - rules.leadMin * 60;
    if (at > now) out.push({ at, lecture, dayKey });
  }
  return out.sort((a, b) => a.at - b.at).slice(0, MAX_ALARMS);
}

function alarmText(a: PlannedAlarm): { title: string; body: string } {
  const l = a.lecture;
  const place = l.effectiveOnline && !l.effectiveRoom ? "online" : l.effectiveRoom || l.room;
  return {
    title: "⏰ Vorlesungs-Wecker",
    body: `Erste Vorlesung ${fmtBerlin(l.startTs).split(" ").pop()}: ${l.title}${place ? ` (${place})` : ""}${a.note ? ` – früher wegen ${a.note}` : ""}`,
  };
}

/** Dynamic alarm: alarms in the next 3 h move forward when the planned connection is late/cancelled. */
async function adjustForTransit(alarms: PlannedAlarm[], now: number): Promise<void> {
  const cfg = parseBvg(await getSetting("bvg"));
  if (!cfg.dynamic || !cfg.home) return;
  for (const a of alarms) {
    if (a.at - now > 3 * 3600 || a.lecture.effectiveOnline) continue;
    const latest = a.lecture.startTs - cfg.travelMin * 60;
    try {
      const deps = await departures(cfg.home.id, { whenTs: latest - 40 * 60, duration: 45, results: 40 });
      const shift = transitShift(deps, cfg, a.lecture.startTs);
      if (shift) {
        a.at = Math.max(now + 60, a.at - shift.min * 60);
        a.note = shift.note;
      }
    } catch {
      /* offline: keep the regular time */
    }
  }
}

// ------------------------------------------------------------------ in-app timers (desktop / web)

const timers: Array<ReturnType<typeof setTimeout>> = [];
function clearTimers(): void {
  while (timers.length) clearTimeout(timers.pop());
}

// ------------------------------------------------------------------ native (Capacitor)

async function scheduleCapacitor(alarms: PlannedAlarm[]): Promise<string> {
  const { LocalNotifications } = await import("@capacitor/local-notifications");
  const perm = await LocalNotifications.checkPermissions();
  if (perm.display !== "granted" && (await LocalNotifications.requestPermissions()).display !== "granted") {
    throw new Error("Mitteilungen sind für die HWR App nicht erlaubt (Systemeinstellungen › Apps › HWR App).");
  }
  let note = "";
  if (CAPACITOR_PLATFORM === "android") {
    await LocalNotifications.createChannel({
      id: "wecker",
      name: "Vorlesungs-Wecker",
      description: "Weckt vor der ersten Vorlesung des Tages",
      importance: 5,
      visibility: 1,
      vibration: true,
      lights: true,
    });
    // Android 12+: exact alarms need the "Wecker & Erinnerungen" permission.
    const exact = await LocalNotifications.checkExactNotificationSetting().catch(() => ({ exact_alarm: "granted" as const }));
    if (exact.exact_alarm !== "granted") {
      note = " Bitte „Wecker & Erinnerungen“ für die HWR App erlauben, damit der Wecker minutengenau klingelt.";
      await LocalNotifications.changeExactNotificationSetting().catch(() => undefined);
    }
  }
  const pending = await LocalNotifications.getPending();
  const old = pending.notifications.filter((n) => n.id >= ID_BASE && n.id < ID_BASE + 1000).map((n) => ({ id: n.id }));
  if (old.length) await LocalNotifications.cancel({ notifications: old });
  if (alarms.length) {
    await LocalNotifications.schedule({
      notifications: alarms.map((a, i) => ({
        id: ID_BASE + i,
        ...alarmText(a),
        channelId: "wecker",
        schedule: { at: new Date(a.at * 1000), allowWhileIdle: true },
        sound: undefined,
        autoCancel: true,
        extra: { lectureUid: a.lecture.uid },
      })),
    });
  }
  return note;
}

/**
 * (Re)schedules all alarms for the current timetable. Safe to call after every sync or rule change.
 * Returns a short status text for the UI.
 */
export async function applyAlarms(lectures: LectureView[], rules?: AlarmRules): Promise<string> {
  const r = rules ?? (await loadRules());
  const now = Math.floor(Date.now() / 1000);
  const alarms = planAlarms(lectures, r, now);
  await adjustForTransit(alarms, now);
  clearTimers();

  if (IS_CAPACITOR) {
    const note = await scheduleCapacitor(alarms);
    if (!r.enabled) return "Wecker aus";
    return alarms.length ? `${alarms.length} Wecker geplant – nächster ${fmtBerlin(alarms[0].at)}.${note}` : "Keine anstehenden Vorlesungen für den Wecker.";
  }

  // Desktop app / browser: timers fire while HWR App is open (setTimeout max ≈ 24.8 days).
  for (const a of alarms) {
    const delay = (a.at - now) * 1000;
    if (delay > 0 && delay < 2_000_000_000) {
      const { title, body } = alarmText(a);
      timers.push(globalThis.setTimeout(() => void notify(title, body), delay));
    }
  }
  if (!r.enabled) return "Wecker aus";
  return alarms.length
    ? `Nächster Wecker ${fmtBerlin(alarms[0].at)} – klingelt, solange die HWR App geöffnet ist. Für zuverlässiges Wecken die Wecker-.ics in deinen Kalender importieren.`
    : "Keine anstehenden Vorlesungen für den Wecker.";
}

// ------------------------------------------------------------------ .ics with VALARM

const icsDate = (ts: number) => new Date(ts * 1000).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");

/** Calendar with the first lecture of each day and an alarm `leadMin` before it (VALARM, display + audio). */
export function alarmIcs(lectures: LectureView[], rules: AlarmRules, now: number): string {
  const alarms = planAlarms(lectures, { ...rules, enabled: true }, now);
  const stamp = icsDate(now);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//HWR App//Vorlesungs-Wecker//DE",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:HWR App Wecker",
  ];
  for (const a of alarms) {
    const l = a.lecture;
    lines.push(
      "BEGIN:VEVENT",
      `UID:wecker-${a.dayKey}-${l.uid}@unimanager`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${icsDate(l.startTs)}`,
      `DTEND:${icsDate(l.endTs)}`,
      `SUMMARY:${escapeIcsText(`Erste Vorlesung: ${l.title}`)}`,
      ...(l.effectiveRoom ? [`LOCATION:${escapeIcsText(l.effectiveRoom)}`] : []),
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${escapeIcsText(`Wecker – ${l.title}`)}`,
      `TRIGGER:-PT${rules.leadMin}M`,
      "END:VALARM",
      "BEGIN:VALARM",
      "ACTION:AUDIO",
      `TRIGGER:-PT${rules.leadMin}M`,
      "END:VALARM",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(foldLine).join("\r\n")}\r\n`;
}

// ------------------------------------------------------------------ iOS Shortcuts

export const SHORTCUT_NAME = "HWR App Wecker";

/** Deep link that runs the user's shortcut with the alarm time ("HH:MM") as text input. */
export function shortcutUrl(at: number): string {
  const hm = new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" }).format(at * 1000);
  return `shortcuts://run-shortcut?name=${encodeURIComponent(SHORTCUT_NAME)}&input=text&text=${encodeURIComponent(hm)}`;
}

export function isIos(): boolean {
  if (CAPACITOR_PLATFORM === "ios") return true;
  const nav = globalThis.navigator as { userAgent?: string; maxTouchPoints?: number } | undefined;
  const ua = nav?.userAgent ?? "";
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && (nav?.maxTouchPoints ?? 0) > 1);
}
