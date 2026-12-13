// Timetable source: an .ics URL (auto-sync) or an uploaded .ics file – works for any course.
// HWR URLs are fetched with the Moodle session (course feeds may require login); any other
// https URL is fetched anonymously (Google, Rapla, Outlook, …).

import { filterEvents } from "../icsImport";
import { parseIcs } from "../ics";
import { session } from "../session";
import { isAllowedHost, transport } from "../transport";
import type { Lecture } from "../types";
import { collapse, findMeeting, findMeetingUrl, isMeetingUrl, stableId } from "../util";

export interface TimetableConfig {
  /** Auto-synced feed; takes precedence over `icsData`. */
  icsUrl: string | null;
  /** Content of an uploaded .ics file. */
  icsData: string | null;
  /** Selected course groups (multi-course files only); empty = all. */
  filter: string[];
}

export interface TimetableResult {
  lectures: Lecture[];
  source: "ics-url" | "ics-datei" | "keine";
}

const ONLINE_MARK_RE = /\b(online|digital|virtuell|zoom|bbb|bigbluebutton|webex|ms teams|distanzlehre|remote)\b/i;
const CANCEL_MARK_RE = /(entf[äa]llt|f[äa]llt aus|abgesagt|ausfall)/i;
const LECTURER_RE = /^\s*(?:dozent(?:in|en)?|dozierende[r]?|lehrende[r]?|lehrkraft|referent(?:in)?|lecturer|doz\.?)\s*[:=]\s*(.+)$/im;
const ROOM_LABEL_RE = /^\s*(?:raum|räume|ort|room|location)\s*[:=]\s*(.+)$/im;

/** Downloads an .ics feed. */
export async function fetchIcsText(url: string): Promise<string> {
  const text = isAllowedHost(url) ? await session.fetchText(url) : await transport().fetchPublic(url);
  if (!text.includes("BEGIN:VCALENDAR")) throw new Error("Die Adresse liefert keinen Kalender (.ics)");
  return text;
}

export async function fetchTimetable(cfg: TimetableConfig): Promise<TimetableResult> {
  const url = cfg.icsUrl?.trim();
  if (url) return { lectures: lecturesFromIcs(await fetchIcsText(url), cfg.filter), source: "ics-url" };
  if (cfg.icsData) return { lectures: lecturesFromIcs(cfg.icsData, cfg.filter), source: "ics-datei" };
  return { lectures: [], source: "keine" };
}

export function lecturesFromIcs(text: string, filter: string[] = []): Lecture[] {
  const seen = new Set<string>();
  return filterEvents(parseIcs(text), filter)
    .map((ev): Lecture => {
      const all = `${ev.summary}\n${ev.location}\n${ev.description}`;
      const lecturer = LECTURER_RE.exec(ev.description)?.[1];
      const room = ev.location || ROOM_LABEL_RE.exec(ev.description)?.[1] || "";
      const meetingUrl = (ev.url && isMeetingUrl(ev.url) ? ev.url : null) ?? findMeetingUrl(all);
      return {
        uid: stableId(["ics", ev.uid, String(ev.start)]),
        title: ev.summary || "Termin",
        lecturer: lecturer ? collapse(lecturer) : "",
        room: collapse(room),
        startTs: ev.start,
        endTs: ev.end,
        online: ONLINE_MARK_RE.test(all) || meetingUrl != null,
        cancelled: ev.cancelled || CANCEL_MARK_RE.test(ev.summary),
        info: ev.description.slice(0, 1500),
        meetingUrl,
        accessCode: meetingUrl ? (findMeeting(all)?.accessCode ?? null) : null,
      };
    })
    .filter((l) => !seen.has(l.uid) && seen.add(l.uid))
    .sort((a, b) => a.startTs - b.startTs);
}
