// Inbox triage without AI: sender- and content-based rules plus an extractive TL;DR.
// The AI (src/lib/inbox.ts) can replace both per mail; manual decisions always win.

import type { MailItem } from "../core/types";

export type Triage = "important" | "unimportant";
export type MailCategory = "pruefung" | "frist" | "dozent" | "verwaltung" | "kurs" | "rundmail" | "newsletter" | "sonstiges";
export const MAIL_CATEGORIES: MailCategory[] = ["pruefung", "frist", "dozent", "verwaltung", "kurs", "rundmail", "newsletter", "sonstiges"];

export const CATEGORY_LABEL: Record<MailCategory, string> = {
  pruefung: "Prüfung",
  frist: "Frist",
  dozent: "Dozent:in",
  verwaltung: "Verwaltung",
  kurs: "Lehrveranstaltung",
  rundmail: "Rundmail",
  newsletter: "Newsletter",
  sonstiges: "Sonstiges",
};

export interface TriageResult {
  important: boolean;
  category: MailCategory;
  reason: string;
}

/** Manual decisions, synced across devices (setting "mail_triage"). */
export interface TriageOverrides {
  mails: Record<string, Triage>;
  senders: Record<string, Triage>;
}

export interface TriageContext {
  /** Lecturer surnames from the timetable, lower-case. */
  lecturers: string[];
  /** Addresses that sent several different mails in the current window (mass mailings). */
  bulkSenders: Set<string>;
}

const ADMIN_RE =
  /(prüfungsamt|pruefungsamt|prüfungsausschuss|prüfungsverwaltung|studierendenservice|studienbüro|studienbuero|immatrikulation|zulassungsamt|studiengangsleitung|dekanat|sekretariat|praktikumsamt|auslandsamt|international office|bafög|bafoeg|semesterbeitrag)/i;
const EXAM_RE =
  /\b(prüfung|pruefung|klausur|nachklausur|nachschreib|prüfungsanmeldung|klausureinsicht|notenbekanntgabe|bewertung|noten?\b|hausarbeit|referat|projektarbeit|bachelorarbeit|thesis|mündliche)/i;
const DEADLINE_RE =
  /\b(frist|deadline|abgabe|abzugeben|einreich|spätestens|bis\s+(zum|spätestens|einschließlich)|anmeldeschluss|rückmeldung|rückmeldefrist|letzter\s+tag|verlängert)/i;
const CHANGE_RE =
  /(raumänderung|raumwechsel|entfällt|entfallen|fällt\s+aus|ausfall\b|verschoben|verlegt|findet\s+(heute\s+)?online\s+statt|online\s+statt|neuer\s+termin|terminänderung)/i;
const COURSE_RE = /\b(vorlesung|seminar|übung|tutorium|kurs|modul|moodle|folien|skript|unterlagen|aufgabenblatt|sprechstunde)/i;
const URGENT_RE = /\b(wichtig|dringend|bitte\s+beachten|achtung|erinnerung)\b/i;
const NEWSLETTER_RE =
  /(newsletter|rundmail|rundschreiben|infomail|abmelden|abbestellen|unsubscribe|veranstaltungstipp|save\s+the\s+date|gewinnspiel|umfrage|befragung|jobangebot|stellenangebot|werkstudent|karrieremesse|\bparty\b|speiseplan|hochschulsport|kulturprogramm|webinar|rabatt)/i;
const BULK_SENDER_RE =
  /(newsletter|noreply|no-reply|donotreply|mailer|^info@|news@|asta|stura|marketing|career|alumni|hochschulsport|bibliothek|presse|kommunikation|verteiler|listserv)/i;
const ALL_STUDENTS_RE = /(an\s+alle\s+studierenden|liebe\s+studierende\b|dear\s+students)/i;
const DATE_RE =
  /\b\d{1,2}\.\d{1,2}\.(?:\d{2,4})?|\b\d{1,2}\.\s*(?:januar|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember)\b/i;
const TIME_RE = /\b\d{1,2}[:.]\d{2}\s*uhr\b|\b\d{1,2}\s*uhr\b/i;

interface Signal {
  w: number;
  category: MailCategory;
  reason: string;
}

/** Surnames from timetable lecturer strings like "Prof. Dr. Max Muster, Dr. Erika Beispiel". */
export function lecturerSurnames(lecturers: string[]): string[] {
  const out = new Set<string>();
  for (const raw of lecturers) {
    for (const part of raw.split(/[,;/&]|\bund\b/i)) {
      const words = part
        .replace(/\b(prof|dr|dipl|ing|rer|pol|oec|nat|phil|habil|m\.?\s?a|b\.?\s?a|ll\.?\s?m)\.?/gi, " ")
        .split(/\s+/)
        .map((w) => w.replace(/[^a-zäöüß-]/gi, ""))
        .filter((w) => w.length >= 3);
      const last = words[words.length - 1];
      if (last) out.add(last.toLowerCase());
    }
  }
  return [...out];
}

/** Senders with several different mails (not one conversation) in the list → likely mass mailings. */
export function bulkSenders(mails: MailItem[]): Set<string> {
  const subjects = new Map<string, Set<string>>();
  for (const m of mails) {
    if (!m.senderAddr) continue;
    const key = m.senderAddr.toLowerCase();
    const s = subjects.get(key) ?? new Set<string>();
    s.add(m.subject.replace(/^((re|aw|fwd?|wg)\s*:\s*)+/i, "").trim().toLowerCase());
    subjects.set(key, s);
  }
  return new Set([...subjects].filter(([, s]) => s.size >= 3).map(([k]) => k));
}

export function ruleTriage(mail: MailItem, ctx: TriageContext): TriageResult {
  const senderText = `${mail.sender} ${mail.senderAddr}`.toLowerCase();
  const addr = mail.senderAddr.toLowerCase();
  const body = mail.body.slice(0, 6000);
  const text = `${mail.subject}\n${body}`;
  const signals: Signal[] = [];

  const lecturer = ctx.lecturers.find((n) => n.length >= 3 && senderText.includes(n));
  if (lecturer) signals.push({ w: 4, category: "dozent", reason: `Dozent:in (${lecturer[0].toUpperCase()}${lecturer.slice(1)})` });
  if (mail.source === "moodle") signals.push({ w: 3, category: "kurs", reason: mail.courseName ? `Moodle-Ankündigung · ${mail.courseName}` : "Moodle-Ankündigung" });
  if (ADMIN_RE.test(senderText)) signals.push({ w: 4, category: "verwaltung", reason: "Prüfungsamt / Verwaltung" });
  else if (ADMIN_RE.test(text)) signals.push({ w: 1.5, category: "verwaltung", reason: "Verwaltung" });
  if (EXAM_RE.test(mail.subject)) signals.push({ w: 3, category: "pruefung", reason: "Prüfungsthema" });
  else if (EXAM_RE.test(body)) signals.push({ w: 1.5, category: "pruefung", reason: "Erwähnt Prüfung" });
  if (DEADLINE_RE.test(text)) {
    const date = DATE_RE.exec(text)?.[0];
    signals.push(date ? { w: 3, category: "frist", reason: `Frist (${date.trim()})` } : { w: 1.5, category: "frist", reason: "Frist / Abgabe" });
  }
  if (CHANGE_RE.test(text)) signals.push({ w: 3, category: "kurs", reason: "Änderung einer Veranstaltung" });
  else if (COURSE_RE.test(mail.subject)) signals.push({ w: 1, category: "kurs", reason: "Lehrveranstaltung" });
  if (URGENT_RE.test(mail.subject)) signals.push({ w: 1.5, category: "sonstiges", reason: "Als wichtig markiert" });

  if (NEWSLETTER_RE.test(mail.subject)) signals.push({ w: -4, category: "newsletter", reason: "Newsletter / Info" });
  else if (NEWSLETTER_RE.test(body)) signals.push({ w: -2, category: "newsletter", reason: "Newsletter-Merkmale" });
  if (BULK_SENDER_RE.test(addr) || BULK_SENDER_RE.test(mail.sender.toLowerCase())) signals.push({ w: -3, category: "rundmail", reason: "Rundmail / Verteiler" });
  if (addr && ctx.bulkSenders.has(addr) && !lecturer) signals.push({ w: -2, category: "rundmail", reason: "Wiederkehrende Rundmail" });
  if (ALL_STUDENTS_RE.test(body.slice(0, 400))) signals.push({ w: -1.5, category: "rundmail", reason: "An alle Studierenden" });

  // A personal-looking HWR sender (first.last@…hwr-berlin.de) without mass-mail traits.
  const personal = /^[a-zäöüß]+[.-][a-zäöüß-]+@([a-z0-9-]+\.)*hwr-berlin\.de$/i.test(addr) && !BULK_SENDER_RE.test(addr);
  if (personal) signals.push({ w: 1, category: "sonstiges", reason: "Persönliche Nachricht (HWR)" });

  const score = signals.reduce((s, x) => s + x.w, 0);
  const important = score >= 1;
  const relevant = signals.filter((x) => (important ? x.w > 0 : x.w < 0)).sort((a, b) => Math.abs(b.w) - Math.abs(a.w));
  const top = relevant[0];
  return {
    important,
    category: top?.category ?? "sonstiges",
    reason: top?.reason ?? (important ? "Hinweise auf Wichtigkeit" : "Keine Hinweise auf Handlungsbedarf"),
  };
}

// ------------------------------------------------------------------ extractive TL;DR

const GREETING_RE = /^(liebe|lieber|hallo|hi|guten\s+(tag|morgen|abend)|sehr\s+geehrte|dear|moin|servus)\b/i;
const CLOSING_RE = /^(mit\s+freundlichen\s+grüßen|mfg|viele\s+grüße|beste\s+grüße|freundliche\s+grüße|herzliche\s+grüße|liebe\s+grüße|schöne\s+grüße|best\s+regards|kind\s+regards|regards|gruß|grüße|cheers)\b/i;
const ACTION_RE =
  /\b(bitte|müssen|muss|sollten|sollen|melden\s+sie\s+sich|meldet\s+euch|anmelden|abgeben|einreichen|mitbringen|beachten|findet\b.*\bstatt|entfällt|nicht\s+vergessen|erforderlich|notwendig|benötigt|teilnehmen|vorbereiten)/i;
const ROOM_RE = /\b\d?[A-H]\s?\.?\s?\d{1,2}\.\d{1,3}\b|\braum\s+\S+/i;
const ABBREVIATIONS = ["z. B.", "z.B.", "d. h.", "d.h.", "u. a.", "u.a.", "bzw.", "ca.", "Dr.", "Prof.", "Nr.", "Str.", "inkl.", "evtl.", "ggf.", "usw.", "etc.", "vgl.", "Abs.", "S.", "Hr.", "Fr.", "Mo.", "Di.", "Mi.", "Do.", "Sa.", "So."];
const DOT = "․"; // one-dot leader, restored afterwards

/** Body without quotes, forwarded headers, greeting and signature. */
export function cleanBody(body: string): string[] {
  const out: string[] = [];
  for (const raw of body.replace(/\r/g, "").split("\n")) {
    const l = raw.trim();
    if (!l) continue;
    if (l.startsWith(">")) continue;
    if (/^--\s*$/.test(l) || CLOSING_RE.test(l)) break;
    if (/^(am|on)\s.+\s(schrieb|wrote).*:$/i.test(l)) break;
    if (out.length > 2 && /^(von|from|gesendet|sent|betreff|subject)\s*:/i.test(l)) break;
    if (out.length === 0 && GREETING_RE.test(l) && l.length < 80) continue;
    out.push(l);
  }
  return out;
}

function splitSentences(line: string): string[] {
  let t = line;
  for (const a of ABBREVIATIONS) t = t.split(a).join(a.replace(/\./g, DOT));
  // "15. Januar", "3. Semester": ordinal dots are no sentence ends.
  t = t.replace(/\b(\d{1,2})\.(\s+[A-ZÄÖÜ])/g, `$1${DOT}$2`);
  // Split after . ! ? followed by whitespace and an upper-case start (no lookbehind: older iOS Safari).
  const parts = t.split(/([.!?])\s+(?=[A-ZÄÖÜ0-9„"(])/);
  const out: string[] = [];
  for (let i = 0; i < parts.length; i += 2) out.push(parts[i] + (parts[i + 1] ?? ""));
  return out.map((s) => s.split(DOT).join(".").trim()).filter(Boolean);
}

function shorten(s: string, max = 170): string {
  const t = s.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 20)).replace(/[,;:–-]\s*$/, "")} …`;
}

/** 2–3 most informative sentences (dates, deadlines, changes, requests), in original order. */
export function extractiveTldr(mail: Pick<MailItem, "subject" | "body">): string[] {
  const sentences = cleanBody(mail.body).flatMap(splitSentences);
  const scored = sentences.map((s, i) => {
    let score = 0;
    if (DATE_RE.test(s) || TIME_RE.test(s)) score += 3;
    if (DEADLINE_RE.test(s)) score += 3;
    if (CHANGE_RE.test(s)) score += 3;
    if (EXAM_RE.test(s)) score += 2;
    if (ACTION_RE.test(s)) score += 2;
    if (ROOM_RE.test(s)) score += 1;
    if (i < 3) score += 1;
    if (/^(https?:\/\/|www\.)\S+$/i.test(s)) score -= 4;
    if (s.length < 25) score -= 2;
    if (NEWSLETTER_RE.test(s) && /abmelden|abbestellen|unsubscribe/i.test(s)) score -= 4;
    return { s, i, score };
  });
  let picked = scored.filter((x) => x.score >= 2).sort((a, b) => b.score - a.score || a.i - b.i).slice(0, 3);
  if (picked.length === 0) picked = scored.filter((x) => x.s.length >= 25).slice(0, 2);
  const seen = new Set<string>();
  const out = picked
    .sort((a, b) => a.i - b.i)
    .map((x) => shorten(x.s))
    .filter((s) => {
      const k = s.toLowerCase().slice(0, 60);
      return !seen.has(k) && seen.add(k);
    });
  return out.length > 0 ? out : mail.subject ? [shorten(mail.subject)] : [];
}
