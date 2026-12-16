// S.A.M. evaluations: free rooms from the course catalogue (VVZ) and registration/withdrawal deadlines.
import { roomInfo, type CampusId } from "./campus";
import { parseHtml } from "./html";
import type { SamPage } from "./scrapers/sam";
import { collapse } from "./util";

const DAYS: Array<[RegExp, number]> = [
  [/\b(mo|montag|mon)\b\.?/i, 0],
  [/\b(di|dienstag|tue)\b\.?/i, 1],
  [/\b(mi|mittwoch|wed)\b\.?/i, 2],
  [/\b(do|donnerstag|thu)\b\.?/i, 3],
  [/\b(fr|freitag|fri)\b\.?/i, 4],
  [/\b(sa|samstag|sat)\b\.?/i, 5],
];
const TIME_RE = /(\d{1,2})[:.](\d{2})\s*(?:-|–|bis)\s*(\d{1,2})[:.](\d{2})/;
const ROOM_RE = /\b(?:\d{1,2}[A-Z]?\.\d{1,2}\.\d{2,3}[a-z]?|\d{1,2}[A-Z]?\.\d{3}[a-z]?|[A-Z]\s?\d\.\d{2,3}[a-z]?)\b/g;

export interface RoomSlot {
  room: string;
  campus: CampusId | null;
  weekday: number;
  from: number;
  to: number;
}

/** Text of every row/item of a S.A.M. page (tables, list items, sections). */
function pageLines(page: SamPage): string[] {
  return [
    ...page.tables.flatMap((t) => t.rows.map((r) => r.cells.map((c) => c.text).join(" | "))),
    ...page.items.map((i) => `${i.title} | ${i.meta} | ${collapse(parseHtml(i.html).text)}`),
    ...page.sections.flatMap((s) => collapse(parseHtml(s.html).text).split(/(?<=\.)\s+(?=[A-ZÄÖÜ])/)),
  ];
}

/** Weekly room occupancy from VVZ rows ("Mo 09:45-11:15 6B.2.01"). */
export function roomSlots(pages: SamPage[]): RoomSlot[] {
  const out: RoomSlot[] = [];
  for (const line of pages.flatMap(pageLines)) {
    for (const part of line.split(/\s*(?:;|\n|\|\|)\s*/)) {
      const t = TIME_RE.exec(part);
      const day = DAYS.find(([re]) => re.test(part));
      const rooms = part.match(ROOM_RE);
      if (!t || !day || !rooms) continue;
      for (const room of new Set(rooms)) out.push({ room, campus: roomInfo(room).campus, weekday: day[1], from: +t[1] * 60 + +t[2], to: +t[3] * 60 + +t[4] });
    }
  }
  return out;
}

/** Rooms free right now, with minutes until their next booking that day (null = free for the rest of the day). */
export function freeRooms(slots: RoomSlot[], weekday: number, minute: number, campus: CampusId | null): Array<{ room: string; freeMin: number | null }> {
  const rooms = new Set(slots.filter((s) => !campus || s.campus === campus).map((s) => s.room));
  const out: Array<{ room: string; freeMin: number | null }> = [];
  for (const room of rooms) {
    const today = slots.filter((s) => s.room === room && s.weekday === weekday);
    if (today.some((s) => s.from <= minute && minute < s.to)) continue;
    const next = today.filter((s) => s.from > minute).sort((a, b) => a.from - b.from)[0];
    out.push({ room, freeMin: next ? next.from - minute : null });
  }
  return out.sort((a, b) => (b.freeMin ?? 9999) - (a.freeMin ?? 9999) || a.room.localeCompare(b.room));
}

export interface SamDeadline {
  id: string;
  kind: "anmeldung" | "ruecktritt" | "frist";
  label: string;
  ts: number;
  source: string;
}

const DATE_RE = /(\d{1,2})\.(\d{1,2})\.(\d{2,4})(?:,?\s*(?:um\s*)?(\d{1,2})[:.](\d{2}))?/g;

function berlinTs(d: number, m: number, y: number, hh: number, mm: number): number {
  const year = y < 100 ? 2000 + y : y;
  const utc = Date.UTC(year, m - 1, d, hh, mm);
  const off = new Date(utc).toLocaleString("en-US", { timeZone: "Europe/Berlin", timeZoneName: "shortOffset" }).match(/GMT([+-]\d+)/);
  return Math.floor(utc / 1000) - (off ? Number(off[1]) : 1) * 3600;
}

/**
 * Deadlines from pruefungen.php / kursbelegung.php: lines mentioning registration or withdrawal with a date.
 * A date range counts with its end ("bis"); without time the end of that day.
 */
export function extractDeadlines(page: SamPage, source: string): SamDeadline[] {
  const out: SamDeadline[] = [];
  for (const line of pageLines(page)) {
    const kind = /rücktritt|abmeld|zurücktreten/i.test(line) ? "ruecktritt" : /anmeld|belegung|einschreib|registrier/i.test(line) ? "anmeldung" : /frist|deadline|bis zum/i.test(line) ? "frist" : null;
    if (!kind) continue;
    const dates = [...line.matchAll(DATE_RE)];
    if (!dates.length) continue;
    const m = dates[dates.length - 1];
    const ts = berlinTs(+m[1], +m[2], +m[3], m[4] ? +m[4] : 23, m[5] ? +m[5] : 59);
    const label = collapse(line.replace(/\s*\|\s*/g, " · ")).slice(0, 140);
    out.push({ id: `${source}:${kind}:${ts}:${label.slice(0, 30)}`, kind, label, ts, source });
  }
  return [...new Map(out.map((d) => [d.id, d])).values()];
}

/** Lines that look like an open (not yet registered) mandatory module. */
export function openRegistrations(page: SamPage): string[] {
  return pageLines(page)
    .filter((l) => /pflicht/i.test(l) && /(nicht angemeldet|offen|anmelden\b|noch nicht)/i.test(l))
    .map((l) => collapse(l.replace(/\s*\|\s*/g, " · ")).slice(0, 140));
}

/** Alert steps before a deadline (72 h, 24 h, 6 h): which one is due now and not sent yet. */
export function dueAlert(ts: number, now: number, sent: number[]): number | null {
  const left = (ts - now) / 3600;
  if (left <= 0) return null;
  const step = [6, 24, 72].find((h) => left <= h);
  return step && !sent.includes(step) ? step : null;
}
