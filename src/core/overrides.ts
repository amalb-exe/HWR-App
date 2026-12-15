// Smart Email Override Engine.
// 1. Classify: keyword patterns + extracted meeting links decide the override kind.
// 2. Match: score every module by title words, full title, lecturer surname (sender,
//    address, body) and, for Moodle announcements, the course name.
// 3. Target: explicit dates ("12.12.", "12. Dezember"), relative dates (heute, morgen,
//    übermorgen, weekdays) or open-ended phrases ("ab sofort", "bis auf weiteres");
//    otherwise the next lecture of the module.
// 4. Resolve: per lecture the newest message wins.

import type { Lecture, LectureOverride, LectureView, MailItem, OverrideKind } from "./types";
import { addDaysKey, berlinDateKey, berlinTs, collapse, dateKey, inferYear, monthFromName, stableId, weekdayOfKey, findMeeting, meetingProvider } from "./util";

const CANCEL_RE =
  /(entf[äa]llt|entfallen|f[äa]llt\s+(?:\S+\s+){0,3}aus\b|ausfallen|abgesagt|absagen|findet\s+(?:\S+\s+){0,3}nicht\s+statt|keine\s+(?:vorlesung|veranstaltung|lehrveranstaltung|sitzung|übung|uebung|präsenz)|is\s+cancell?ed|cancell?ation)/i;
const MOVED_RE = /(verschoben|verlegt\s+auf|verlegung|ersatztermin|nachholtermin|wird\s+nachgeholt|neuer\s+termin|rescheduled|postponed)/i;
const ROOM_CHANGE_RE =
  /(raumänderung|raumaenderung|raumwechsel|anderer\s+raum|neuer\s+raum|neuen\s+raum|raum\s+(?:hat\s+sich\s+)?geändert|findet\s+(?:\S+\s+){0,4}in\s+(?:raum|hörsaal)|room\s+change|statt\s+in\s+raum)/i;
const ONLINE_RE =
  /(\b(?:findet|finden|wird|werden|ist|sind|treffen\s+uns|statt)\b[^.\n]{0,60}\b(?:online|digital|virtuell|per\s+zoom|via\s+zoom|in\s+zoom|über\s+zoom|im\s+bbb|per\s+bbb|in\s+teams|per\s+teams|über\s+teams)\b|\b(?:online|digital)[- ]?(?:vorlesung|veranstaltung|sitzung|termin|lehre|seminar|übung|session|lecture)\b|\bzoom\b|\bbbb\b|bigbluebutton|webex|ms\s+teams|microsoft\s+teams|online\s+statt|digital\s+statt|als\s+videokonferenz)/i;
// No lookbehind anywhere: iOS 15 WebKit does not support it.
// Room keyword must stand alone ("Raumänderung" is not "Raum"); the value must not be glued to letters.
const ROOM_VALUE_RE = /(?:^|[^\p{L}])(?:raum|räume|hörsaal|room)(?![\p{L}])[^\n]{0,30}?(?:^|[^\p{L}\d])(\d?[A-H]\s?\.?\s?\d{1,2}\.\d{1,3}[a-z]?|[A-H]\s?\d{3}[a-z]?|\d{1,2}\.\d{3}[a-z]?)(?![\p{L}\d])/iu;
const DATE_RE = /\b(\d{1,2})\.\s?(\d{1,2})\.(?:\s?(\d{4}|\d{2})\b)?/g;
const NAMED_DATE_RE = /\b(\d{1,2})\.\s*(januar|februar|märz|maerz|april|mai|juni|juli|august|september|oktober|november|dezember)(?:\s+(\d{4}))?/gi;
const RELATIVE_RE = /(?:^|[^\p{L}])(heute|morgen|übermorgen|uebermorgen)(?![\p{L}])/giu;
const WEEKDAY_RE = /(?:^|[^\p{L}])(nächsten|naechsten|kommenden|diesen)?\s*(montag|dienstag|mittwoch|donnerstag|freitag|samstag)(?![\p{L}])/giu;
const PERMANENT_RE =
  /(ab\s+sofort|bis\s+auf\s+weiteres|alle\s+(?:weiteren|folgenden|kommenden|restlichen)|restlichen\s+(?:termine|vorlesungen|sitzungen)|für\s+den\s+rest\s+des\s+semesters|das\s+gesamte\s+semester|dauerhaft|ab\s+jetzt|ab\s+(?:dem|der)\s+\d)/i;
const GREETING_RE = /guten\s+morgen/gi;

const STOPWORDS = new Set([
  "und", "oder", "der", "die", "das", "den", "dem", "des", "für", "fuer", "mit", "von", "zur", "zum",
  "einführung", "einfuehrung", "grundlagen", "vorlesung", "übung", "uebung", "seminar", "modul",
  "teil", "gruppe", "kurs", "the", "and", "with", "into", "introduction", "lehrveranstaltung",
  "veranstaltung", "semester", "wintersemester", "sommersemester", "tutorium", "klausur",
]);
const SURNAME_SKIP = new Set(["prof", "dr", "dipl", "ing", "phd", "mba", "msc", "bsc", "frau", "herr"]);

interface Signal {
  kind: OverrideKind;
  room: string | null;
  meetingUrl: string | null;
  accessCode: string | null;
  snippet: string;
}

interface Module {
  titleLc: string;
  tokens: string[];
  surnames: string[];
  lectures: Lecture[];
}

interface Targets {
  dates: string[];
  permanent: boolean;
  /** Clock times mentioned ([h, min]) – pick the matching lecture when a module meets twice a day. */
  times?: Array<[number, number]>;
}

/** Course names that mean the same module (HWR English ↔ Business English). */
const ALIASES = [["hwr english", "business english", "wirtschaftsenglisch"]];

export function withAliases(lc: string): string {
  const extra = ALIASES.filter((g) => g.some((a) => lc.includes(a))).flat();
  return extra.length ? `${lc} ${extra.join(" ")}` : lc;
}

export function tokens(s: string): string[] {
  const seen = new Set<string>();
  return s
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => [...t].length >= 4 && !/^\d+$/.test(t) && !STOPWORDS.has(t) && !seen.has(t) && !!seen.add(t));
}

function surnames(lecturer: string): string[] {
  return lecturer
    .split(/[,;/&]/)
    .map((person) =>
      person
        .split(/[\s.]+/)
        .map((w) => w.trim().toLowerCase())
        .filter((w) => [...w].length >= 3 && !SURNAME_SKIP.has(w))
        .pop(),
    )
    .filter((s): s is string => !!s);
}

function sentenceAround(text: string, pos: number): string {
  const before = text.slice(0, pos);
  const start = Math.max(before.lastIndexOf("."), before.lastIndexOf("!"), before.lastIndexOf("?"), before.lastIndexOf("\n")) + 1;
  const rest = text.slice(pos);
  const endRel = rest.search(/[.!?\n]/);
  const end = endRel < 0 ? text.length : pos + endRel + 1;
  const s = collapse(text.slice(start, end));
  return [...s].length > 240 ? `${[...s].slice(0, 239).join("")}…` : s;
}

export function classify(text: string): Signal | null {
  const meeting = findMeeting(text);
  const meetingUrl = meeting?.url ?? null;
  const accessCode = meeting?.accessCode ?? null;
  const cancel = CANCEL_RE.exec(text);
  const moved = MOVED_RE.exec(text);
  const room = ROOM_CHANGE_RE.exec(text);
  const online = ONLINE_RE.exec(text);

  // "Präsenz entfällt, wir treffen uns in Zoom: <link>" is an online switch, not a cancellation.
  let kind: OverrideKind;
  let match: RegExpExecArray;
  if (online && meetingUrl) [kind, match] = ["online", online];
  else if (cancel) [kind, match] = ["cancelled", cancel];
  else if (moved) [kind, match] = ["moved", moved];
  else if (room) [kind, match] = ["room", room];
  else if (online) [kind, match] = ["online", online];
  else if (meeting) {
    // A meeting link (+ code) without a status change: only provides the link.
    const pos = Math.max(0, text.indexOf(meeting.url));
    return { kind: "link", room: null, meetingUrl, accessCode, snippet: sentenceAround(text, pos) };
  } else return null;

  const newRoom = kind === "room" || kind === "moved" ? (ROOM_VALUE_RE.exec(text)?.[1] ?? null) : null;
  return { kind, room: newRoom ? collapse(newRoom) : null, meetingUrl, accessCode, snippet: sentenceAround(text, match.index) };
}

const WEEKDAYS: Record<string, number> = { montag: 0, dienstag: 1, mittwoch: 2, donnerstag: 3, freitag: 4, samstag: 5 };

function targets(textLc: string, receivedTs: number): Targets {
  const received = berlinDateKey(receivedTs);
  const text = textLc.replace(GREETING_RE, " ");
  const dates: string[] = [];

  for (const m of text.matchAll(DATE_RE)) {
    const day = +m[1];
    const month = +m[2];
    let key: string | null;
    if (m[3]) {
      let y = +m[3];
      if (y < 100) y += 2000;
      key = dateKey(y, month, day);
    } else key = inferYear(day, month, received);
    if (key) dates.push(key);
  }
  for (const m of text.matchAll(NAMED_DATE_RE)) {
    const month = monthFromName(m[2]);
    if (!month) continue;
    const key = m[3] ? dateKey(+m[3], month, +m[1]) : inferYear(+m[1], month, received);
    if (key) dates.push(key);
  }
  for (const m of text.matchAll(RELATIVE_RE)) {
    const w = m[1].toLowerCase();
    dates.push(addDaysKey(received, w === "heute" ? 0 : w === "morgen" ? 1 : 2));
  }
  if (dates.length === 0) {
    for (const m of text.matchAll(WEEKDAY_RE)) {
      const target = WEEKDAYS[m[2].toLowerCase()];
      let diff = (target - weekdayOfKey(received) + 7) % 7;
      if (diff === 0 && m[1]?.startsWith("n")) diff = 7;
      dates.push(addDaysKey(received, diff));
    }
  }
  // Ignore dates in the past (e.g. quoted older messages).
  const yesterday = addDaysKey(received, -1);
  const unique = [...new Set(dates.filter((d) => d >= yesterday))].sort();
  const times = [...text.matchAll(TIME_RE)].map((m): [number, number] => [+m[1], +(m[2] ?? m[3] ?? 0)]);
  return { dates: unique, permanent: PERMANENT_RE.test(text), times };
}

function score(m: Module, mail: MailItem, textLc: string): number {
  let s = 0;
  if ([...m.titleLc].length >= 5 && textLc.includes(m.titleLc)) s += 4;
  if (m.tokens.length) {
    const hits = m.tokens.filter((t) => textLc.includes(t));
    s += (3 * hits.length) / m.tokens.length;
    s += hits.filter((t) => [...t].length >= 7).length * 0.5;
  }
  if (mail.courseName) {
    const courseTokens = tokens(mail.courseName);
    if (courseTokens.length && m.tokens.length) {
      const overlap = m.tokens.filter((t) => courseTokens.includes(t)).length;
      if (overlap / Math.min(m.tokens.length, courseTokens.length) >= 0.5) s += 3;
    }
    if (mail.courseName.toLowerCase().includes(m.titleLc)) s += 2;
  }
  const senderLc = `${mail.sender} ${mail.senderAddr}`.toLowerCase();
  for (const surname of m.surnames) {
    if (senderLc.includes(surname)) s += 2.5;
    else if (textLc.includes(surname)) s += 1;
  }
  return s;
}

function selectLectures(m: Module, t: Targets, receivedTs: number): Lecture[] {
  const notBefore = receivedTs - 1_800;
  if (t.permanent) {
    const fromDate = t.dates[0] ? berlinTs(t.dates[0], 0, 0) : null;
    const from = Math.max(fromDate ?? notBefore, notBefore);
    return m.lectures.filter((l) => l.startTs >= from);
  }
  if (t.dates.length) {
    const onDay = m.lectures.filter((l) => t.dates.includes(berlinDateKey(l.startTs)));
    const atTime = onDay.filter((l) => t.times?.some(([h, mi]) => berlinTs(berlinDateKey(l.startTs), h, mi) === l.startTs));
    return atTime.length ? atTime : onDay;
  }
  const next = m.lectures.find((l) => l.startTs >= notBefore && l.startTs <= receivedTs + 14 * 86_400);
  return next ? [next] : [];
}

export function computeOverrides(lectures: Lecture[], mails: MailItem[]): LectureOverride[] {
  const grouped = new Map<string, Module>();
  for (const l of lectures) {
    const key = collapse(l.title.toLowerCase());
    let m = grouped.get(key);
    if (!m) {
      m = { titleLc: key, tokens: tokens(l.title), surnames: [], lectures: [] };
      grouped.set(key, m);
    }
    for (const s of surnames(l.lecturer)) if (!m.surnames.includes(s)) m.surnames.push(s);
    m.lectures.push(l);
  }
  const modules = [...grouped.values()];
  modules.forEach((m) => m.lectures.sort((a, b) => a.startTs - b.startTs));

  const best = new Map<string, LectureOverride>();
  for (const mail of mails) {
    const text = `${mail.subject}\n${mail.body}`;
    const signal = classify(text);
    if (!signal) continue;
    const textLc = withAliases(text.toLowerCase());
    const scored = modules
      .map((m) => ({ s: score(m, mail, textLc), m }))
      .filter((x) => x.s >= 2)
      .sort((a, b) => b.s - a.s);
    if (scored.length === 0) continue;
    const top = scored[0].s;
    const chosen = scored.filter((x) => x.s >= top * 0.75).slice(0, 2);
    const t = targets(textLc, mail.receivedTs);
    for (const { m } of chosen) {
      for (const lecture of selectLectures(m, t, mail.receivedTs)) {
        const existing = best.get(lecture.uid);
        if (existing && existing.receivedTs >= mail.receivedTs) continue;
        best.set(lecture.uid, {
          id: stableId([lecture.uid, signal.kind, mail.id]),
          lectureUid: lecture.uid,
          kind: signal.kind,
          newRoom: signal.room,
          meetingUrl: signal.meetingUrl,
          accessCode: signal.accessCode,
          mailId: mail.id,
          snippet: signal.snippet,
          receivedTs: mail.receivedTs,
        });
      }
    }
  }
  return [...best.values()].sort((a, b) => a.receivedTs - b.receivedTs);
}

const TIME_RE = /(?:^|[^\d.:])([01]?\d|2[0-3])(?::([0-5]\d)|\.([0-5]\d)(?=\s*uhr)|\s*uhr)/gi;

export interface MailEventSuggestion {
  /** Lecture to update, or null for an extra/replacement date. */
  replaces: string | null;
  title: string;
  lecturer: string;
  room: string;
  startTs: number;
  endTs: number;
  /** What changes, for the button label ("10:30 · Raum 1.302"). */
  summary: string;
}

/** Time/room change or replacement date in a mail ("morgen erst ab 10:30 in Raum 1.302") → timetable entry. */
export function suggestFromMail(mail: MailItem, lectures: Lecture[], now = Date.now() / 1000): MailEventSuggestion | null {
  const text = `${mail.subject}\n${mail.body}`.replace(GREETING_RE, " ");
  const textLc = withAliases(text.toLowerCase());
  const times = [...text.matchAll(TIME_RE)];
  const roomM = ROOM_VALUE_RE.exec(text);
  const room = roomM ? collapse(roomM[1]) : null;
  if (!times.length && !room) return null;
  if (CANCEL_RE.test(text) && !MOVED_RE.test(text)) return null;

  const grouped = new Map<string, Module>();
  for (const l of lectures) {
    const key = collapse(l.title.toLowerCase());
    const m = grouped.get(key) ?? { titleLc: key, tokens: tokens(l.title), surnames: [], lectures: [] };
    grouped.set(key, m);
    for (const s of surnames(l.lecturer)) if (!m.surnames.includes(s)) m.surnames.push(s);
    m.lectures.push(l);
  }
  const best = [...grouped.values()].map((m) => ({ s: score(m, mail, textLc), m })).sort((a, b) => b.s - a.s)[0];
  if (!best || best.s < 2) return null;
  const mod = best.m;
  mod.lectures.sort((a, b) => a.startTs - b.startTs);
  const t = targets(textLc, mail.receivedTs);
  // "verschoben/Ersatztermin": the new date is usually the later one mentioned.
  const date = (MOVED_RE.test(text) ? t.dates[t.dates.length - 1] : t.dates[0]) ?? null;
  const onDate = date ? mod.lectures.find((l) => berlinDateKey(l.startTs) === date) : null;
  const base = onDate ?? (date ? null : selectLectures(mod, t, mail.receivedTs)[0]) ?? null;
  const ref = base ?? mod.lectures[mod.lectures.length - 1];
  const day = date ?? (base ? berlinDateKey(base.startTs) : null);
  if (!day || !ref) return null;
  const hm = (m: RegExpMatchArray) => [+m[1], +(m[2] ?? m[3] ?? 0)] as const;
  const duration = ref.endTs - ref.startTs;
  let startTs = base?.startTs ?? null;
  let endTs = base?.endTs ?? null;
  if (times.length) {
    const [h, mi] = hm(times[0]);
    startTs = berlinTs(day, h, mi);
    const second = times[1];
    const between = second ? text.slice((times[0].index ?? 0) + times[0][0].length, second.index) : "";
    if (second && /^\s*(?:uhr)?\s*(?:-|–|bis)\s*$/i.test(between)) endTs = berlinTs(day, ...hm(second));
    else if (startTs != null) endTs = base && startTs < base.endTs - 1_800 ? base.endTs : startTs + duration;
  }
  if (startTs == null || endTs == null || endTs <= startTs || endTs < now) return null;
  const newRoom = room ?? base?.room ?? "";
  if (base && base.startTs === startTs && base.endTs === endTs && collapse(base.room) === newRoom) return null;
  const parts = [base && base.startTs === startTs ? null : `${String(new Date(startTs * 1000).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" }))}`, room ? `Raum ${room}` : null];
  return {
    replaces: base?.uid ?? null,
    title: ref.title,
    lecturer: ref.lecturer,
    room: newRoom,
    startTs,
    endTs,
    summary: parts.filter(Boolean).join(" · "),
  };
}

/** Standing meeting links from Moodle courses → all coming lectures of the matching module. */
export function moodleLinkOverrides(
  lectures: Lecture[],
  links: Array<{ courseName: string; title: string; url: string; accessCode: string | null }>,
  now: number,
): LectureOverride[] {
  const out: LectureOverride[] = [];
  const byTitle = new Map<string, Lecture[]>();
  for (const l of lectures) if (l.endTs >= now - 86_400) byTitle.set(l.title, [...(byTitle.get(l.title) ?? []), l]);
  for (const [title, ls] of byTitle) {
    const tk = tokens(title);
    if (tk.length === 0) continue;
    let best: { s: number; link: (typeof links)[number] } | null = null;
    for (const link of links) {
      const hay = withAliases(`${link.courseName} ${link.title}`.toLowerCase());
      const hits = tk.filter((t) => hay.includes(t)).length;
      // Direct HWR BBB/Teams links beat Moodle activity pages (which need a Moodle login).
      const s = hits + (meetingProvider(link.url) !== "other" && !link.url.includes("moodle") ? 0.5 : 0);
      if (hits >= Math.max(1, Math.ceil(tk.length * 0.5)) && (!best || s > best.s)) best = { s, link };
    }
    if (!best) continue;
    for (const l of ls)
      out.push({
        id: stableId([l.uid, "link", best.link.url]),
        lectureUid: l.uid,
        kind: "link",
        newRoom: null,
        meetingUrl: best.link.url,
        accessCode: best.link.accessCode,
        mailId: `moodle:${best.link.courseName}`,
        snippet: `${best.link.courseName} › ${best.link.title}`,
        receivedTs: 0,
      });
  }
  return out;
}

export function overrideLabel(kind: OverrideKind, source: string): string {
  switch (kind) {
    case "cancelled":
      return "Entfällt";
    case "moved":
      return "Verschoben";
    case "room":
      return "Raumänderung";
    case "link":
      return source === "moodle" ? "Meeting-Link (Moodle)" : "Meeting-Link (E-Mail)";
    default:
      return source === "moodle" ? "Online (laut Moodle)" : "Online (laut E-Mail)";
  }
}

/** Merges timetable rows with their newest override. */
export function buildViews(lectures: Lecture[], overrides: LectureOverride[], mails: MailItem[]): LectureView[] {
  const mailMap = new Map(mails.map((m) => [m.id, m]));
  // Status (cancelled/moved/room/online) and meeting link are resolved separately, so a newer
  // mail that only shares the link doesn't hide an older cancellation.
  const byLecture = new Map<string, LectureOverride>();
  const linkBy = new Map<string, LectureOverride>();
  for (const o of overrides) {
    if (o.kind !== "link") {
      const ex = byLecture.get(o.lectureUid);
      if (!ex || ex.receivedTs < o.receivedTs) byLecture.set(o.lectureUid, o);
    }
    if (o.meetingUrl) {
      const ex = linkBy.get(o.lectureUid);
      if (!ex || ex.receivedTs < o.receivedTs) linkBy.set(o.lectureUid, o);
    }
  }
  return lectures
    .slice()
    .sort((a, b) => a.startTs - b.startTs)
    .map((l) => {
      const o = byLecture.get(l.uid) ?? null;
      const link = linkBy.get(l.uid) ?? null;
      const meetingLink = link?.meetingUrl ?? l.meetingUrl;
      const mail = o ? mailMap.get(o.mailId) : undefined;
      const source = mail?.source ?? "ox";
      return {
        ...l,
        effectiveRoom: o?.newRoom ?? l.room,
        effectiveOnline: o?.kind === "online" ? true : o?.kind === "room" ? false : l.online,
        effectiveCancelled: l.cancelled || o?.kind === "cancelled",
        moved: o?.kind === "moved",
        meetingLink,
        meetingProvider: meetingLink ? meetingProvider(meetingLink) : null,
        accessCode: (link ? link.accessCode : l.accessCode) ?? null,
        overrideInfo: o
          ? {
              kind: o.kind,
              label: overrideLabel(o.kind, source),
              mailId: o.mailId,
              subject: mail?.subject ?? "",
              sender: mail?.sender ?? "",
              source,
              receivedTs: o.receivedTs,
              snippet: o.snippet,
              newRoom: o.newRoom,
            }
          : null,
      };
    });
}
