// Personal Moodle calendar export (export_execute.php?userid=…&authtoken=…).
// Each user stores their own URL locally (setting "moodle_calendar_url"); it is fetched through the
// transport (Rust or relay) like every other HWR request and never leaves the device otherwise.
// Web fallback: a URL configured on the relay (.env MOODLE_CALENDAR_URL).
// Events are merged into the task list as a supplement to (or fallback for) the Moodle sync.

import { getSetting } from "./db";
import { parseIcs } from "./ics";
import { IS_TAURI } from "./platform";
import { isAllowedHost, transport, TransportError } from "./transport";
import { PROXY_BASE } from "./transport/web";
import type { Task } from "./types";

export const MOODLE_CALENDAR_PATH = "/calendar/export_execute.php";

/** Normalises a pasted calendar URL; throws a readable error if it is not a Moodle calendar export. */
export function normalizeCalendarUrl(raw: string): string {
  const url = raw.trim().replace(/^webcal:\/\//i, "https://");
  if (!isAllowedHost(url)) throw new Error("Die Kalender-URL muss mit https://moodle.hwr-berlin.de beginnen.");
  const u = new URL(url);
  if (!u.pathname.endsWith(MOODLE_CALENDAR_PATH) || !u.searchParams.get("userid") || !u.searchParams.get("authtoken")) {
    throw new Error("Das ist keine Moodle-Kalender-URL (erwartet …/calendar/export_execute.php?userid=…&authtoken=…).");
  }
  // "monthnow" stops at the end of the month; "recentupcoming" also covers the next 60 days.
  if (u.searchParams.get("preset_time") === "monthnow" || !u.searchParams.get("preset_time")) u.searchParams.set("preset_time", "recentupcoming");
  if (!u.searchParams.get("preset_what")) u.searchParams.set("preset_what", "all");
  return u.toString();
}

async function loadIcs(): Promise<string | null> {
  const own = await getSetting("moodle_calendar_url");
  if (own) {
    const res = await transport().request({ method: "GET", url: own });
    if (res.status >= 400) throw new TransportError(`Moodle-Kalender: HTTP ${res.status}`);
    if (!res.body.includes("BEGIN:VCALENDAR")) {
      throw new TransportError(`Moodle-Kalender: ${res.body.trim().slice(0, 80) || "keine Kalenderdaten"} – URL in den Einstellungen prüfen`);
    }
    return res.body;
  }
  if (IS_TAURI) return null;
  let res: Response;
  try {
    res = await fetch(`${PROXY_BASE}/api/moodle-calendar`);
  } catch {
    return null;
  }
  if (res.status === 404) return null; // not configured on the relay either
  if (!res.ok) {
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(j.error ?? `Moodle-Kalender: HTTP ${res.status}`);
  }
  return ((await res.json()) as { ics: string }).ics;
}

/** Moodle HTML-escapes text inside the ICS (e.g. "&amp;"). */
function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function unescapeText(v: string): string {
  return decodeEntities(v.replace(/\\([,;\\])/g, "$1").replace(/\\n/gi, " "));
}

/** Parses a Moodle calendar export into tasks. Exported for tests. */
export function calendarTasks(ics: string): Task[] {
  // parseIcs does not expose CATEGORIES (Moodle puts the course shortname there).
  const categories = new Map<string, string>();
  for (const block of ics.replace(/\r?\n[ \t]/g, "").split("BEGIN:VEVENT").slice(1)) {
    const uid = /^UID:(.*)$/m.exec(block)?.[1]?.trim();
    const cat = /^CATEGORIES:(.*)$/m.exec(block)?.[1]?.trim();
    if (uid && cat) categories.set(uid, unescapeText(cat));
  }
  return parseIcs(ics).map((ev) => ({
    id: `cal:${ev.uid}`,
    courseId: 0,
    courseName: categories.get(ev.uid) ?? "Moodle-Kalender",
    kind: "event",
    name: decodeEntities(ev.summary),
    dueTs: ev.end > ev.start ? ev.end : ev.start,
    url: ev.url ?? "https://moodle.hwr-berlin.de/calendar/view.php?view=upcoming",
    submitted: false,
    description: decodeEntities(ev.description),
  }));
}

/** null = no calendar configured. */
export async function fetchMoodleCalendar(): Promise<Task[] | null> {
  const ics = await loadIcs();
  return ics == null ? null : calendarTasks(ics);
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/\s+(ist fällig|fällig|endet|schließt|öffnet|is due|closes|opens)\b.*$/, "")
    .replace(/[^a-z0-9äöüß]+/g, " ")
    .trim();

/** Calendar events that are not already represented by a synced Moodle task (same name, same day). */
export function calendarExtras(events: Task[], tasks: Task[]): Task[] {
  const key = (t: Task) => `${norm(t.name)}|${t.dueTs ? Math.floor(t.dueTs / 86_400) : ""}`;
  const seen = new Set(tasks.map(key));
  return events.filter((e) => !seen.has(key(e)));
}
