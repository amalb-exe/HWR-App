const TZ = "Europe/Berlin";

const timeFmt = new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit", timeZone: TZ });
const dateFmt = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: TZ });
const shortDateFmt = new Intl.DateTimeFormat("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: TZ });
const dayHeaderFmt = new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "numeric", month: "long", timeZone: TZ });
const dateTimeFmt = new Intl.DateTimeFormat("de-DE", {
  weekday: "short",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: TZ,
});
const keyFmt = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: TZ });

export const nowTs = () => Math.floor(Date.now() / 1000);

export const fmtTime = (ts: number) => timeFmt.format(ts * 1000);
export const fmtDate = (ts: number) => dateFmt.format(ts * 1000);
export const fmtShortDate = (ts: number) => shortDateFmt.format(ts * 1000);
export const fmtDayHeader = (ts: number) => dayHeaderFmt.format(ts * 1000);
export const fmtDateTime = (ts: number) => dateTimeFmt.format(ts * 1000);

/** YYYY-MM-DD of a unix timestamp in Berlin time. */
export const dayKey = (ts: number) => keyFmt.format(ts * 1000);
export const dateDayKey = (d: Date) => keyFmt.format(d);

export function fmtDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  if (days > 0) return hours > 0 ? `${days} T ${hours} Std` : `${days} T`;
  if (hours > 0) return minutes > 0 ? `${hours} Std ${minutes} Min` : `${hours} Std`;
  if (minutes > 0) return `${minutes} Min`;
  return "< 1 Min";
}

export function fmtRelative(ts: number, now: number): string {
  const diff = ts - now;
  return diff >= 0 ? `in ${fmtDuration(diff)}` : `vor ${fmtDuration(-diff)}`;
}

export function fmtSize(bytes: number): string {
  if (!bytes) return "";
  const units = ["B", "KB", "MB", "GB"];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toLocaleString("de-DE", { maximumFractionDigits: i === 0 ? 0 : 1 })} ${units[i]}`;
}

/** Monday 12:00 local time of the week containing `d` (noon avoids DST edge cases). */
export function startOfWeek(d: Date): Date {
  const r = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12);
  const offset = (r.getDay() + 6) % 7;
  r.setDate(r.getDate() - offset);
  return r;
}

export function addDays(d: Date, n: number): Date {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}

/** Unix timestamp of the end of the current week (Sunday 23:59:59 local). */
export function endOfWeekTs(now: Date = new Date()): number {
  const sunday = addDays(startOfWeek(now), 6);
  sunday.setHours(23, 59, 59, 0);
  return Math.floor(sunday.getTime() / 1000);
}

export function isoWeek(d: Date): number {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

export function fileKind(name: string, mime: string): "pdf" | "image" | "slides" | "doc" | "sheet" | "archive" | "video" | "other" {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "pdf" || mime === "application/pdf") return "pdf";
  if (["png", "jpg", "jpeg", "gif", "svg", "webp"].includes(ext) || mime.startsWith("image/")) return "image";
  if (["ppt", "pptx", "key", "odp"].includes(ext)) return "slides";
  if (["doc", "docx", "odt", "txt", "rtf", "md"].includes(ext)) return "doc";
  if (["xls", "xlsx", "csv", "ods"].includes(ext)) return "sheet";
  if (["zip", "rar", "7z", "tar", "gz"].includes(ext)) return "archive";
  if (["mp4", "mov", "webm", "mp3", "m4a"].includes(ext) || mime.startsWith("video/")) return "video";
  return "other";
}

const hmFmt = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: TZ });

/** Minutes since midnight (Berlin time) of a unix timestamp. */
export function minutesOfDay(ts: number): number {
  const [h, m] = hmFmt.format(ts * 1000).split(":").map(Number);
  return h * 60 + m;
}

/** Countdown text: "2 Std 05 Min", "14:59 Min" under an hour, "3 T 4 Std" for days. */
export function fmtCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s >= 86_400) return fmtDuration(s);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h} Std ${String(m).padStart(2, "0")} Min`;
  return `${m}:${String(sec).padStart(2, "0")} Min`;
}
