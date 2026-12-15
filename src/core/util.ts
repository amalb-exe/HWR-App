// Shared helpers for all adapters: text extraction, Berlin time handling, IDs, file names.
// Environment-agnostic: runs in the page, the service worker, the Tauri webview and Node (tests).

import { parse } from "node-html-parser";

export const BERLIN = "Europe/Berlin";

export const nowTs = () => Math.floor(Date.now() / 1000);

// ------------------------------------------------------------------ text

const BLOCK_TAG_RE = /<\s*(?:br\s*\/?|\/p|\/div|\/li|\/tr|\/h[1-6]|\/table|\/blockquote)\s*>/gi;

export function collapse(s: string): string {
  return s.split(/\s+/).filter(Boolean).join(" ");
}

export function cleanText(s: string): string {
  const lines = s
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim().replace(/[ \t ​]+/g, " "));
  return lines.join("\n").trim().replace(/\n{3,}/g, "\n\n");
}

/** HTML fragment → readable plain text (entities decoded, paragraph breaks kept). */
export function htmlToText(html: string): string {
  if (!html) return "";
  // Keep meeting links behind link texts like "Join" / "Teilnehmen" (Teams invitations).
  const withLinks = html.replace(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (m, href: string, inner: string) => {
    const url = unwrapSafeLinks(href.replace(/&amp;/g, "&"));
    return isMeetingUrl(url) && !inner.replace(/&amp;/g, "&").includes(url) ? `${m} ${url.replace(/&/g, "&amp;")} ` : m;
  });
  const withBreaks = withLinks.replace(BLOCK_TAG_RE, (m) => `${m}\n`);
  return cleanText(parse(withBreaks, { comment: false }).text);
}

export function extractSesskey(html: string): string | null {
  const m = /(?:"sesskey"\s*:\s*"|name="sesskey"\s+value="|sesskey=)([A-Za-z0-9]{6,})/.exec(html);
  return m ? m[1] : null;
}

export function extractLogintoken(html: string): string | null {
  const m = /name="logintoken"\s+value="([^"]+)"/.exec(html);
  return m ? m[1] : null;
}

export function extractLoginError(html: string): string | null {
  const m = /(?:id="loginerrormessage"|class="[^"]*alert-danger[^"]*")[^>]*>([\s\S]*?)<\/(?:a|div|span|p)>/.exec(html);
  if (!m) return null;
  const t = collapse(htmlToText(m[1]));
  return t || null;
}

// ------------------------------------------------------------------ ids

/** Fast, stable, non-cryptographic 96-bit hash (cyrb53 ×2) as hex. */
export function stableId(parts: string[]): string {
  const str = parts.join("\u001f");
  const h = (seed: number) => {
    let h1 = 0xdeadbeef ^ seed;
    let h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
  };
  return (h(1) + h(7)).slice(0, 24);
}

// ------------------------------------------------------------------ time zones

const offsetFormatters = new Map<string, Intl.DateTimeFormat>();

export function validTimeZone(tz: string | null | undefined): string {
  if (!tz) return BERLIN;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return BERLIN;
  }
}

function formatterFor(tz: string): Intl.DateTimeFormat {
  let f = offsetFormatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    offsetFormatters.set(tz, f);
  }
  return f;
}

export interface WallClock {
  y: number;
  m: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

/** Wall-clock components of a unix timestamp in the given zone. */
export function zonedParts(ts: number, tz: string = BERLIN): WallClock {
  const parts = formatterFor(tz).formatToParts(new Date(ts * 1000));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return { y: get("year"), m: get("month"), d: get("day"), h: get("hour") % 24, mi: get("minute"), s: get("second") };
}

function offsetAt(ts: number, tz: string): number {
  const p = zonedParts(ts, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) / 1000 - ts;
}

/** Unix timestamp for a wall-clock time in a zone (earliest match in DST overlaps). */
export function zonedToUtc(w: WallClock, tz: string = BERLIN): number {
  const naive = Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s) / 1000;
  const first = naive - offsetAt(naive, tz);
  const second = naive - offsetAt(first, tz);
  return Math.min(first, second);
}

// ------------------------------------------------------------------ calendar dates ("YYYY-MM-DD")

export function dateKey(y: number, m: number, d: number): string | null {
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function keyParts(key: string): { y: number; m: number; d: number } {
  const [y, m, d] = key.split("-").map(Number);
  return { y, m, d };
}

export function addDaysKey(key: string, days: number): string {
  const { y, m, d } = keyParts(key);
  const t = new Date(Date.UTC(y, m - 1, d) + days * 86_400_000);
  return dateKey(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate())!;
}

export function diffDaysKey(a: string, b: string): number {
  const pa = keyParts(a);
  const pb = keyParts(b);
  return Math.round((Date.UTC(pa.y, pa.m - 1, pa.d) - Date.UTC(pb.y, pb.m - 1, pb.d)) / 86_400_000);
}

/** 0 = Monday … 6 = Sunday */
export function weekdayOfKey(key: string): number {
  const { y, m, d } = keyParts(key);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

export function berlinDateKey(ts: number): string {
  const p = zonedParts(ts, BERLIN);
  return dateKey(p.y, p.m, p.d)!;
}

export function berlinTs(key: string, h: number, mi: number): number | null {
  if (h < 0 || h > 23 || mi < 0 || mi > 59) return null;
  const { y, m, d } = keyParts(key);
  return zonedToUtc({ y, m, d, h, mi, s: 0 }, BERLIN);
}

const MONTHS: Record<string, number> = {
  januar: 1, jan: 1, january: 1, "jänner": 1,
  februar: 2, feb: 2, february: 2,
  "märz": 3, maerz: 3, "mär": 3, mrz: 3, march: 3, mar: 3,
  april: 4, apr: 4,
  mai: 5, may: 5,
  juni: 6, jun: 6, june: 6,
  juli: 7, jul: 7, july: 7,
  august: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  oktober: 10, okt: 10, october: 10, oct: 10,
  november: 11, nov: 11,
  dezember: 12, dez: 12, december: 12, dec: 12,
};

export function monthFromName(name: string): number | null {
  return MONTHS[name.toLowerCase().replace(/\.$/, "")] ?? null;
}

/** Chooses the year for day/month so that the date lies closest to `referenceKey`. */
export function inferYear(day: number, month: number, referenceKey: string): string | null {
  const ref = keyParts(referenceKey);
  let best: string | null = null;
  let bestDist = Infinity;
  for (const y of [ref.y - 1, ref.y, ref.y + 1]) {
    const k = dateKey(y, month, day);
    if (!k) continue;
    const dist = Math.abs(diffDaysKey(k, referenceKey));
    if (dist < bestDist) {
      best = k;
      bestDist = dist;
    }
  }
  return best;
}

/** Moodle date strings: "Montag, 15. Dezember 2025, 23:59", "15 December 2025, 11:59 PM", "15.12.2025, 23:59". */
export function parseMoodleDatetime(text: string): number | null {
  const named = /(\d{1,2})\.?\s+([a-zäöü]+)\.?\s+(\d{4}),?\s+(\d{1,2}):(\d{2})\s*([ap]\.?m\.?)?/i.exec(text);
  if (named) {
    const month = monthFromName(named[2]);
    if (month) {
      let hour = Number(named[4]);
      if (named[6]) {
        const pm = named[6].toLowerCase().startsWith("p");
        if (pm && hour < 12) hour += 12;
        else if (!pm && hour === 12) hour = 0;
      }
      const key = dateKey(Number(named[3]), month, Number(named[1]));
      if (key) return berlinTs(key, hour, Number(named[5]));
    }
  }
  const num = /(\d{1,2})\.(\d{1,2})\.(\d{4}),?\s+(\d{1,2}):(\d{2})/.exec(text);
  if (num) {
    const key = dateKey(Number(num[3]), Number(num[2]), Number(num[1]));
    if (key) return berlinTs(key, Number(num[4]), Number(num[5]));
  }
  return null;
}

// ------------------------------------------------------------------ urls

const URL_RE = /https?:\/\/[^\s<>"')\]}|]+/g;

export function findUrls(text: string): string[] {
  return [...text.matchAll(URL_RE)].map((m) => m[0].replace(/[.,;:!?]+$/, ""));
}

const MEETING_HOSTS = [
  "zoom.us",
  "zoom.com",
  "teams.microsoft.com",
  "teams.live.com",
  "bigbluebutton",
  "bbb.",
  "/b/",
  "/rooms/",
  "webex.com",
  "meet.google.com",
  "meet.jit.si",
  "jitsi",
  "gotomeet",
];

export function isMeetingUrl(url: string): boolean {
  const u = url.toLowerCase();
  return MEETING_HOSTS.some((h) => u.includes(h));
}

const BBB_RE = /https?:\/\/meet\.hwr-berlin\.de\/(?:rooms|b)\/[^\s<>"']+/i;
const TEAMS_RE = /https?:\/\/teams\.(?:microsoft|live)\.com\/(?:l\/meetup-join|meet)\/[^\s<>"']+/i;
const SAFELINK_RE = /https?:\/\/[\w.-]*safelinks\.protection\.outlook\.com\/?\?[^\s<>"']+/gi;
const CODE_RE = /(?:Zugangscode|Zugangs-Code|Access\s*code|Passwort|Kennwort|Kenncode|Passcode|Code|PIN)\s*[:\-]?\s*([A-Za-z0-9_-]{4,32})/i;

export function meetingProvider(url: string): "bbb" | "teams" | "other" {
  const u = url.toLowerCase();
  if (u.includes("meet.hwr-berlin.de") || u.includes("bigbluebutton") || u.includes("bbb") || u.includes("/rooms/")) return "bbb";
  if (u.includes("teams.microsoft.com") || u.includes("teams.live.com")) return "teams";
  return "other";
}

/** Meeting link (HWR BigBlueButton and Teams first) plus an access code/PIN written near it. */
/** Outlook SafeLinks (…safelinks.protection.outlook.com/?url=…) → original URL. */
export function unwrapSafeLinks(text: string): string {
  return text.replace(SAFELINK_RE, (m) => {
    try {
      return new URL(m.replace(/&amp;/g, "&")).searchParams.get("url") ?? m;
    } catch {
      return m;
    }
  });
}

export function findMeeting(raw: string): { url: string; provider: "bbb" | "teams" | "other"; accessCode: string | null } | null {
  const text = unwrapSafeLinks(raw);
  const m = BBB_RE.exec(text) ?? TEAMS_RE.exec(text);
  const url = m ? m[0].replace(/[.,;:!?)\]]+$/, "") : findMeetingUrl(text);
  if (!url) return null;
  const at = Math.max(0, text.indexOf(url));
  const near = text.slice(Math.max(0, at - 200), at + url.length + 250).replace(url, " ");
  const code = CODE_RE.exec(near)?.[1] ?? null;
  return { url, provider: meetingProvider(url), accessCode: code && !/^(ist|lautet|und|f[üu]r)$/i.test(code) ? code : null };
}

export function findMeetingUrl(text: string): string | null {
  return findUrls(text).find(isMeetingUrl) ?? null;
}

export function absolutize(base: string, href: string | null | undefined): string | null {
  if (!href) return null;
  let h = href.trim();
  if (!h || h.startsWith("#") || h.toLowerCase().startsWith("javascript:")) return null;
  if (h.toLowerCase().startsWith("webcal://")) h = `https://${h.slice(9)}`;
  try {
    return new URL(h, base).href;
  } catch {
    return null;
  }
}

export function withQuery(url: string, query: Array<[string, string]>): string {
  if (query.length === 0) return url;
  const u = new URL(url);
  for (const [k, v] of query) u.searchParams.append(k, v);
  return u.href;
}

// ------------------------------------------------------------------ files

export function percentDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s.replace(/%([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
  }
}

export function contentDispositionFilename(header: string | null | undefined): string | null {
  if (!header) return null;
  const star = /filename\*\s*=\s*(?:utf-8|iso-8859-1)?'[^']*'([^;]+)/i.exec(header);
  if (star) return percentDecode(star[1].trim().replace(/^"|"$/g, ""));
  const plain = /filename\s*=\s*(?:"([^"]+)"|([^;]+))/i.exec(header);
  if (plain) return percentDecode((plain[1] ?? plain[2]).trim().replace(/^"|"$/g, ""));
  return null;
}

export function filenameFromUrl(url: string): string | null {
  const path = url.split(/[?#]/)[0];
  const last = path.split("/").pop();
  return last ? percentDecode(last) : null;
}

export function sanitizeFilename(name: string): string {
  let r = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .trim()
    .replace(/^\.+|\.+$/g, "")
    .trim();
  r = [...r].slice(0, 120).join("");
  if (!r) r = "Unbenannt";
  const stem = (r.split(".")[0] ?? "").toUpperCase();
  if (["CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "LPT1", "LPT2", "LPT3"].includes(stem)) r = `_${r}`;
  return r;
}

export function extension(name: string): string | null {
  const i = name.lastIndexOf(".");
  if (i <= 0) return null;
  const ext = name.slice(i + 1);
  if (ext.length === 0 || ext.length > 5 || ext.includes(" ")) return null;
  return ext.toLowerCase();
}

const MIME: Record<string, string> = {
  pdf: "application/pdf",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  zip: "application/zip",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  svg: "image/svg+xml",
  txt: "text/plain",
  csv: "text/csv",
  mp4: "video/mp4",
  mp3: "audio/mpeg",
};

export function mimeFromFilename(name: string): string {
  return MIME[extension(name) ?? ""] ?? "application/octet-stream";
}

const WEEKDAYS_DE = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

/** "Mo 14.12. 10:00" in Berlin time. */
export function fmtBerlin(ts: number): string {
  const p = zonedParts(ts, BERLIN);
  const key = dateKey(p.y, p.m, p.d)!;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${WEEKDAYS_DE[weekdayOfKey(key)]} ${pad(p.d)}.${pad(p.m)}. ${pad(p.h)}:${pad(p.mi)}`;
}
