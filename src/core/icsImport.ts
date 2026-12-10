// Universal timetable import: any .ics file (upload) or URL (auto-sync).
// Files that contain several courses can be filtered by course group; events without a
// recognisable group (shared lectures) are always kept.

import { parseIcs, type IcsEvent } from "./ics";

export interface IcsGroup {
  key: string;
  count: number;
}

export interface IcsAnalysis {
  calendarName: string | null;
  eventCount: number;
  firstTs: number | null;
  lastTs: number | null;
  /** Course groups; only meaningful (and shown as a filter) when there are at least two. */
  groups: IcsGroup[];
  /** Events without a group – always imported. */
  ungrouped: number;
}

const GROUP_RE = /\b(kurs|gruppe|grp|zug|klasse|group|class)\s*[-:.]?\s*([a-z](?![a-z])|\d{1,2}[a-z]?)\b/i;
const GROUP_NAMES: Record<string, string> = { kurs: "Kurs", gruppe: "Gruppe", grp: "Gruppe", zug: "Zug", klasse: "Klasse", group: "Gruppe", class: "Klasse" };

/** Course group of an event: CATEGORIES first, otherwise "Kurs B" / "Gruppe 2" in title or description. */
export function groupKey(ev: Pick<IcsEvent, "categories" | "summary" | "description">): string | null {
  if (ev.categories.length > 0) return ev.categories.join(", ");
  const m = GROUP_RE.exec(`${ev.summary}\n${ev.description}`);
  if (!m) return null;
  return `${GROUP_NAMES[m[1].toLowerCase()] ?? m[1]} ${m[2].toUpperCase()}`;
}

export function calendarName(text: string): string | null {
  const m = /^X-WR-CALNAME(?:;[^:]*)?:(.+)$/m.exec(text.replace(/\r?\n[ \t]/g, ""));
  return m ? m[1].trim().replace(/\\([,;\\])/g, "$1") || null : null;
}

export function analyzeIcs(text: string): IcsAnalysis {
  const events = parseIcs(text);
  const counts = new Map<string, number>();
  let ungrouped = 0;
  for (const ev of events) {
    const k = groupKey(ev);
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
    else ungrouped++;
  }
  const groups = [...counts].map(([key, count]) => ({ key, count })).sort((a, b) => a.key.localeCompare(b.key, "de", { numeric: true }));
  return {
    calendarName: calendarName(text),
    eventCount: events.length,
    firstTs: events[0]?.start ?? null,
    lastTs: events.length ? events[events.length - 1].start : null,
    groups,
    ungrouped,
  };
}

/** Keeps events of the selected groups plus all events without a group. Empty selection = everything. */
export function filterEvents(events: IcsEvent[], selected: string[]): IcsEvent[] {
  if (selected.length === 0) return events;
  const keep = new Set(selected);
  return events.filter((ev) => {
    const k = groupKey(ev);
    return k == null || keep.has(k);
  });
}

/** webcal:// → https://, trims, requires http(s). */
export function normalizeIcsUrl(raw: string): string {
  const url = raw.trim().replace(/^webcals?:\/\//i, "https://");
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error("Bitte eine vollständige Adresse eingeben (https://… oder webcal://…).");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("Nur https://- oder webcal://-Adressen werden unterstützt.");
  return u.toString();
}

/** Readable label for a feed URL ("semester1-kursb.ics" → "Semester 1 · Kurs B"). */
export function labelFromUrl(url: string): string {
  let file = url;
  try {
    const u = new URL(url);
    const values: string[] = [];
    u.searchParams.forEach((v) => values.push(v));
    file = decodeURIComponent(values.find((v) => /\.ics$/i.test(v)) ?? u.pathname);
  } catch {
    /* keep raw */
  }
  const name = (file.split("/").filter(Boolean).pop() ?? "").replace(/\.(ics|ical)$/i, "");
  const words = name
    .split(/[-_\s.]+/)
    .filter(Boolean)
    .map((w) => {
      let m = /^(semester|sem)(\d{1,2})$/i.exec(w);
      if (m) return `Semester ${m[2]}`;
      m = /^(kurs|gruppe|zug)([a-z0-9]{1,2})$/i.exec(w);
      if (m) return `${GROUP_NAMES[m[1].toLowerCase()]} ${m[2].toUpperCase()}`;
      return w[0].toUpperCase() + w.slice(1);
    });
  return words.join(" · ") || "Stundenplan";
}
