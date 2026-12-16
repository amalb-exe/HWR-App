// Manual timetable edits (setting "lecture_edits", synced between devices).
// Applied on top of the synced views, so .ics / S.A.M. syncs never overwrite them. With `lock`
// (overrideLock) an edit stays even if the source changes the lecture; without it, a changed
// source wins and the edit is ignored.

import type { LectureView } from "./types";
import { berlinDateKey, berlinTs, collapse, meetingProvider, stableId, weekdayOfKey } from "./util";

export type EditScope = "one" | "series";

export interface LectureEdit {
  id: string;
  scope: EditScope;
  /** Lecture uid (scope "one"). */
  uid?: string;
  /** Lower-case module title (matching across devices/users). */
  title: string;
  /** Series slot: Monday-based weekday + original start "HH:MM" (Berlin). */
  weekday?: number;
  slot?: string;
  /** Series: lectures from this start on. */
  from: number;
  /** Original start of the edited lecture. */
  origStart: number;
  date?: string;
  start?: string;
  end?: string;
  room?: string;
  online?: boolean;
  meetingUrl?: string | null;
  accessCode?: string | null;
  cancelled?: boolean;
  deleted?: boolean;
  lock: boolean;
  /** Source state when edited: room and "HH:MM" start/end. */
  base: { room: string; start: string; end: string };
  updatedTs: number;
}

export type LiveLinks = Record<string, { url: string; accessCode: string | null; ts: number }>;

const hmFmt = new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin", hourCycle: "h23" });
export const hm = (ts: number) => hmFmt.format(new Date(ts * 1000));
const lc = (s: string) => collapse(s.toLowerCase());

export function parseEdits(raw: string | null | undefined): LectureEdit[] {
  try {
    const v = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? (v as LectureEdit[]) : [];
  } catch {
    return [];
  }
}

export function parseJsonMap<T>(raw: string | null | undefined): Record<string, T> {
  try {
    const v = raw ? JSON.parse(raw) : {};
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, T>) : {};
  } catch {
    return {};
  }
}

export function matches(l: LectureView, e: LectureEdit): boolean {
  if (e.scope === "one") return e.uid === l.uid || (lc(l.title) === e.title && l.startTs === e.origStart);
  return lc(l.title) === e.title && l.startTs >= e.from && weekdayOfKey(berlinDateKey(l.startTs)) === e.weekday && hm(l.startTs) === e.slot;
}

function sourceChanged(l: LectureView, e: LectureEdit): boolean {
  return collapse(l.room) !== collapse(e.base.room) || hm(l.startTs) !== e.base.start || hm(l.endTs) !== e.base.end || (e.scope === "one" && l.startTs !== e.origStart);
}

function at(dayKey: string, time: string | undefined, fallback: number): number {
  const [h, m] = (time ?? hm(fallback)).split(":").map(Number);
  return berlinTs(dayKey, h, m) ?? fallback;
}

/** New edit for a lecture (the fields to change are filled in by the caller). */
export function newEdit(l: LectureView, scope: EditScope, lock = true): LectureEdit {
  const day = berlinDateKey(l.startTs);
  return {
    id: stableId(["edit", scope, l.uid, String(Date.now())]),
    scope,
    uid: scope === "one" ? l.uid : undefined,
    title: lc(l.title),
    weekday: scope === "series" ? weekdayOfKey(day) : undefined,
    slot: scope === "series" ? hm(l.startTs) : undefined,
    from: l.startTs,
    origStart: l.startTs,
    lock,
    base: { room: l.room, start: hm(l.startTs), end: hm(l.endTs) },
    updatedTs: Math.floor(Date.now() / 1000),
  };
}

function apply(v: LectureView, e: LectureEdit): LectureView | null {
  if (e.deleted) return null;
  const day = e.date ?? berlinDateKey(v.startTs);
  const startTs = e.start || e.date ? at(day, e.start, v.startTs) : v.startTs;
  const endTs = e.end || e.date ? at(day, e.end, v.endTs) : v.endTs;
  const out: LectureView = { ...v, startTs, endTs };
  if (startTs !== v.startTs) out.prevStart = v.prevStart ?? v.startTs;
  if (e.room != null && collapse(e.room) !== collapse(v.effectiveRoom)) {
    out.prevRoom = v.prevRoom ?? v.effectiveRoom ?? v.room;
    out.effectiveRoom = e.room;
  }
  if (e.online != null) out.effectiveOnline = e.online;
  if (e.online === false) Object.assign(out, { meetingLink: null, meetingProvider: null, accessCode: null });
  if (e.meetingUrl) Object.assign(out, { meetingLink: e.meetingUrl, meetingProvider: meetingProvider(e.meetingUrl), accessCode: e.accessCode ?? null, effectiveOnline: e.online ?? true });
  if (e.cancelled != null) out.effectiveCancelled = e.cancelled;
  return out;
}

/** Links found shortly before the start (BBB live check) beat older mail/Moodle links. */
export function withLiveLinks(views: LectureView[], live: LiveLinks): LectureView[] {
  return views.map((v) => {
    const l = live[v.uid];
    return l && l.url !== v.meetingLink ? { ...v, meetingLink: l.url, meetingProvider: meetingProvider(l.url), accessCode: l.accessCode ?? v.accessCode, effectiveOnline: true } : v;
  });
}

/** Series edits first, single-date edits win; deleted lectures disappear. */
export function applyEdits(views: LectureView[], edits: LectureEdit[]): LectureView[] {
  if (!edits.length) return views;
  const ordered = [...edits].sort((a, b) => (a.scope === b.scope ? a.updatedTs - b.updatedTs : a.scope === "series" ? -1 : 1));
  const out: LectureView[] = [];
  for (const v of views) {
    let cur: LectureView | null = v;
    const used: LectureEdit[] = [];
    for (const e of ordered) {
      if (!cur) break;
      if (matches(v, e) && (e.lock || !sourceChanged(v, e))) {
        cur = apply(cur, e);
        used.push(e);
      }
    }
    if (cur && used.length)
      cur = { ...cur, manualEdit: { ids: used.map((e) => e.id), series: used.some((e) => e.scope === "series"), lock: used.every((e) => e.lock), src: { startTs: v.startTs, endTs: v.endTs, room: v.room } } };
    if (cur) out.push(cur);
  }
  return out.sort((a, b) => a.startTs - b.startTs);
}

// ------------------------------------------------------------------ sharing (A3)

interface SharedPatch {
  v: 1;
  e: Omit<LectureEdit, "id" | "uid" | "lock" | "updatedTs"> & { uid?: string };
}

const b64url = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));

export function encodePatch(e: LectureEdit): string {
  const { id: _id, lock: _lock, updatedTs: _ts, ...rest } = e;
  return b64url(JSON.stringify({ v: 1, e: rest } satisfies SharedPatch));
}

/** Patch code from a link (hwrapp://patch?d=…, …?patch=…, #patch=…) or the bare code. */
export function decodePatch(text: string): LectureEdit | null {
  const code = /(?:[?&#](?:d|patch)=)([A-Za-z0-9_-]+)/.exec(text)?.[1] ?? (/^[A-Za-z0-9_-]{20,}$/.test(text.trim()) ? text.trim() : null);
  if (!code) return null;
  try {
    const p = JSON.parse(unb64url(code)) as SharedPatch;
    if (p.v !== 1 || !p.e || typeof p.e.title !== "string" || (p.e.scope !== "one" && p.e.scope !== "series") || typeof p.e.origStart !== "number") return null;
    const url = p.e.meetingUrl;
    if (url != null && !/^https:\/\//i.test(url)) return null;
    return { ...p.e, id: stableId(["edit", "shared", code]), lock: true, updatedTs: Math.floor(Date.now() / 1000) };
  } catch {
    return null;
  }
}

export function patchLinks(e: LectureEdit): { app: string; web: string | null; code: string } {
  const code = encodePatch(e);
  const origin = (globalThis as { location?: { origin?: string } }).location?.origin ?? "";
  return { app: `hwrapp://patch?d=${code}`, web: /^https?:\/\//.test(origin) && !origin.includes("localhost") ? `${origin}/?patch=${code}` : null, code };
}

/** Short human summary ("Raum 5.201 · 10:30–12:00 · nur 05.01."). */
export function describeEdit(e: LectureEdit): string {
  const parts: string[] = [];
  if (e.deleted) parts.push("gelöscht");
  if (e.cancelled) parts.push("entfällt");
  if (e.cancelled === false) parts.push("findet statt");
  if (e.room != null) parts.push(`Raum ${e.room || "–"}`);
  if (e.online === true) parts.push(e.meetingUrl ? `online (${meetingProvider(e.meetingUrl) === "teams" ? "Teams" : meetingProvider(e.meetingUrl) === "bbb" ? "BBB" : "Link"})` : "online");
  if (e.online === false) parts.push("Präsenz");
  if (e.start || e.end) parts.push(`${e.start ?? e.base.start}–${e.end ?? e.base.end}`);
  if (e.date) parts.push(`am ${e.date.slice(8, 10)}.${e.date.slice(5, 7)}.`);
  const when = new Date(e.origStart * 1000).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", timeZone: "Europe/Berlin" });
  parts.push(e.scope === "series" ? `ab ${when}, jede Woche` : `nur ${when}`);
  return parts.join(" · ");
}
