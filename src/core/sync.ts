// Sync orchestration: fetch all sources, diff against IndexedDB, persist, recompute
// email overrides, publish the calendar feed and raise notifications.
// Runs in the page (all platforms) and in the PWA service worker (periodic background sync).

import { db, getSetting, setSetting, settingFlag } from "./db";
import { publishFeed } from "./feed";
import { generateIcs } from "./ics";
import { notify } from "./notify";
import { buildViews, computeOverrides, overrideLabel } from "./overrides";
import { DeviceRevokedError, exchange } from "./deviceSync";
import { calendarExtras, fetchMoodleCalendar } from "./moodleCalendar";
import { moodleSnapshot } from "./scrapers/moodle";
import { oxRecent } from "./scrapers/oxMail";
import { fetchTimetable } from "./scrapers/timetable";
import { session } from "./session";
import { transport } from "./transport";
import type { Lecture, LectureView, MailItem, SyncProgress, SyncReport, Task } from "./types";
import { berlinDateKey, fmtBerlin, nowTs } from "./util";

export const MAIL_WINDOW_DAYS = 30;
export const MAIL_LIMIT = 120;
const LOCK_NAME = "unimanager-sync";

export class SyncBusyError extends Error {
  constructor() {
    super("Eine Synchronisierung läuft bereits.");
    this.name = "SyncBusyError";
  }
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function lectureViews(): Promise<LectureView[]> {
  const [lectures, overrides, mails] = await Promise.all([db.lectures.toArray(), db.overrides.toArray(), db.mails.toArray()]);
  return buildViews(lectures, overrides, mails);
}

export function diffLectures(old: Lecture[], next: Lecture[], now: number): string[] {
  const oldMap = new Map(old.filter((l) => l.endTs >= now).map((l) => [l.uid, l]));
  const newMap = new Map(next.filter((l) => l.endTs >= now).map((l) => [l.uid, l]));
  const changes: string[] = [];
  const added = [...newMap.values()].filter((l) => !oldMap.has(l.uid)).sort((a, b) => a.startTs - b.startTs);
  const removed = [...oldMap.values()].filter((l) => !newMap.has(l.uid)).sort((a, b) => a.startTs - b.startTs);

  // Removed + added lecture of the same module on the same day = time change.
  const usedAdded = new Set<string>();
  for (const r of removed) {
    const day = berlinDateKey(r.startTs);
    const partner = added.find((a) => !usedAdded.has(a.uid) && a.title === r.title && berlinDateKey(a.startTs) === day);
    if (partner) {
      usedAdded.add(partner.uid);
      changes.push(`${r.title}: Zeit geändert ${fmtBerlin(r.startTs)} → ${fmtBerlin(partner.startTs)}`);
    } else {
      changes.push(`Entfernt: ${r.title} (${fmtBerlin(r.startTs)})`);
    }
  }
  for (const a of added) if (!usedAdded.has(a.uid)) changes.push(`Neu: ${a.title} (${fmtBerlin(a.startTs)})`);
  for (const [uid, n] of newMap) {
    const o = oldMap.get(uid);
    if (!o) continue;
    if (o.room !== n.room && n.room) changes.push(`${n.title} (${fmtBerlin(n.startTs)}): Raum ${o.room} → ${n.room}`);
    if (!o.cancelled && n.cancelled) changes.push(`${n.title} (${fmtBerlin(n.startTs)}) entfällt laut Stundenplan`);
    if (!o.online && n.online) changes.push(`${n.title} (${fmtBerlin(n.startTs)}) ist jetzt online`);
  }
  return changes;
}

async function notifyBatch(title: string, messages: string[], summary: (n: number) => string): Promise<void> {
  if (messages.length === 0) return;
  if (messages.length <= 4) for (const m of messages) await notify(title, m);
  else await notify(title, summary(messages.length));
}

export interface SyncOptions {
  /** false = never notify (e.g. right after login). */
  notify?: boolean;
  onProgress?: (p: SyncProgress) => void;
}

async function syncInner(opts: SyncOptions): Promise<SyncReport> {
  const progress = (stage: string, message: string) => opts.onProgress?.({ stage, message });
  const creds = await session.credentials();
  const now = nowTs();
  const firstSync = (await getSetting("initialized")) == null;
  const shouldNotify = (opts.notify ?? true) && !firstSync && settingFlag(await getSetting("notify_enabled"), true);
  const report: SyncReport = {
    startedTs: now,
    finishedTs: 0,
    lectureCount: 0,
    mailCount: 0,
    taskCount: 0,
    fileCount: 0,
    overrideCount: 0,
    timetableSource: null,
    changes: [],
    warnings: [],
    errors: [],
  };

  // -------------------------------------------------------------- other devices (pull + push)
  try {
    const applied = await exchange();
    if (applied.length) report.changes.push(`Von deinen anderen Geräten übernommen: ${applied.length} Einstellung(en)`);
  } catch (e) {
    if (e instanceof DeviceRevokedError) throw e;
    report.warnings.push(`Geräte-Sync: ${errText(e)}`);
  }

  // -------------------------------------------------------------- timetable
  progress("stundenplan", "Stundenplan wird geladen …");
  const oldLectures = await db.lectures.toArray();
  let lectures = oldLectures;
  let timetableChanges: string[] = [];
  const filterRaw = await getSetting("timetable_filter");
  try {
    const result = await fetchTimetable({
      icsUrl: await getSetting("timetable_ics_url"),
      icsData: await getSetting("timetable_ics_data"),
      filter: filterRaw ? (JSON.parse(filterRaw) as string[]) : [],
    });
    report.timetableSource = result.source;
    if (result.source === "keine") {
      report.warnings.push("Stundenplan: Noch kein Kalender importiert – unter Einstellungen › Stundenplan eine .ics-Datei oder -Adresse hinterlegen.");
    } else if (result.lectures.length === 0) {
      report.warnings.push("Stundenplan: Keine Termine gefunden – Cache bleibt erhalten.");
    } else {
      timetableChanges = diffLectures(oldLectures, result.lectures, now);
      await db.transaction("rw", db.lectures, async () => {
        await db.lectures.clear();
        await db.lectures.bulkPut(result.lectures);
      });
      lectures = result.lectures;
    }
  } catch (e) {
    report.errors.push(`Stundenplan: ${errText(e)}`);
  }
  report.lectureCount = lectures.length;

  // -------------------------------------------------------------- Moodle
  progress("moodle", "Moodle-Kurse werden gelesen …");
  const since = now - MAIL_WINDOW_DAYS * 86_400;
  const oldTaskIds = new Set((await db.tasks.toArray()).map((t) => t.id));
  const oldFiles = new Map((await db.files.toArray()).map((f) => [f.id, f]));
  const newTasks: string[] = [];
  const newFiles: Array<[string, string]> = [];
  try {
    const snap = await moodleSnapshot(settingFlag(await getSetting("moodle_only_current"), true), since, (m) => progress("moodle", m));
    report.warnings.push(...snap.warnings);
    for (const t of snap.tasks) {
      if (!oldTaskIds.has(t.id) && !t.submitted && (t.dueTs == null || t.dueTs > now)) {
        newTasks.push(t.dueTs != null ? `${t.name} (${t.courseName}) – fällig ${fmtBerlin(t.dueTs)}` : `${t.name} (${t.courseName})`);
      }
    }
    const complete = new Set(snap.completeCourses);
    const keepIds = new Set(snap.files.map((f) => f.id));
    await db.transaction("rw", [db.courses, db.tasks, db.files, db.blobs, db.mails], async () => {
      await db.courses.clear();
      await db.courses.bulkPut(snap.courses);
      await db.tasks.clear();
      await db.tasks.bulkPut(snap.tasks satisfies Task[]);
      // Files of fully synced courses that disappeared, and changed files lose their offline copy.
      const removed = [...oldFiles.values()].filter((f) => complete.has(f.courseId) && !keepIds.has(f.id)).map((f) => f.id);
      await db.files.bulkDelete(removed);
      await db.blobs.bulkDelete(removed);
      const merged = snap.files.map((f) => {
        const prev = oldFiles.get(f.id);
        if (!prev) return f;
        if (prev.timeModified !== f.timeModified) return { ...f, cachedTs: null };
        return { ...f, filename: prev.cachedTs ? prev.filename : f.filename, cachedTs: prev.cachedTs, size: f.size || prev.size };
      });
      const invalidated = merged.filter((f) => f.cachedTs == null && oldFiles.get(f.id)?.cachedTs).map((f) => f.id);
      await db.blobs.bulkDelete(invalidated);
      await db.files.bulkPut(merged);
      await db.mails.where("source").equals("moodle").delete();
      await db.mails.bulkPut(snap.announcements);
    });
    for (const f of snap.files) if (!oldFiles.has(f.id)) newFiles.push([f.courseName, f.filename]);
    report.taskCount = snap.tasks.length;
    report.fileCount = snap.files.length;
  } catch (e) {
    report.errors.push(`Moodle: ${errText(e)}`);
  }

  // -------------------------------------------------------------- Moodle calendar feed (web relay)
  try {
    const events = await fetchMoodleCalendar();
    if (events) {
      const existing = (await db.tasks.toArray()).filter((t) => !t.id.startsWith("cal:"));
      const extras = calendarExtras(events, existing);
      await db.transaction("rw", db.tasks, async () => {
        await db.tasks.filter((t) => t.id.startsWith("cal:")).delete();
        await db.tasks.bulkPut(extras);
      });
      for (const t of extras) {
        if (!oldTaskIds.has(t.id) && t.dueTs != null && t.dueTs > now) newTasks.push(`${t.name} – ${fmtBerlin(t.dueTs)}`);
      }
      report.taskCount += extras.length;
    }
  } catch (e) {
    report.warnings.push(`Moodle-Kalender: ${errText(e)}`);
  }

  // -------------------------------------------------------------- mail
  const mailSource = (await getSetting("mail_source")) ?? "auto";
  if (mailSource !== "off") {
    progress("mail", "E-Mails werden geprüft …");
    let mails: MailItem[] | null = null;
    if (mailSource === "auto" || mailSource === "ox") {
      try {
        mails = await oxRecent(since, MAIL_LIMIT);
      } catch (e) {
        if (mailSource === "ox") report.errors.push(`Webmail: ${errText(e)}`);
        else console.warn("OX-API fehlgeschlagen, versuche IMAP", e);
      }
    }
    if (!mails && (mailSource === "auto" || mailSource === "imap")) {
      try {
        mails = await transport().imapRecent(creds.username, creds.password, since, MAIL_LIMIT);
      } catch (e) {
        report.errors.push(`E-Mail (IMAP): ${errText(e)}`);
      }
    }
    if (mails) {
      report.mailCount = mails.length;
      const fresh = mails;
      await db.transaction("rw", db.mails, async () => {
        await db.mails.where("source").anyOf("ox", "imap").delete();
        await db.mails.bulkPut(fresh);
      });
    }
  }

  // -------------------------------------------------------------- overrides
  progress("overrides", "E-Mails werden mit dem Stundenplan abgeglichen …");
  const oldKeys = new Set((await db.overrides.toArray()).map((o) => `${o.lectureUid}|${o.kind}`));
  const recentMails = await db.mails.where("receivedTs").aboveOrEqual(since).toArray();
  const computed = computeOverrides(lectures, recentMails);
  await db.transaction("rw", db.overrides, async () => {
    await db.overrides.clear();
    await db.overrides.bulkPut(computed);
  });
  report.overrideCount = computed.length;

  const lectureMap = new Map(lectures.map((l) => [l.uid, l]));
  const mailMap = new Map(recentMails.map((m) => [m.id, m]));
  const overrideMsgs: string[] = [];
  for (const o of computed) {
    if (oldKeys.has(`${o.lectureUid}|${o.kind}`)) continue;
    const l = lectureMap.get(o.lectureUid);
    if (!l || l.endTs < now) continue;
    const source = mailMap.get(o.mailId)?.source ?? "ox";
    overrideMsgs.push(`${overrideLabel(o.kind, source)}: ${l.title} (${fmtBerlin(l.startTs)})${o.newRoom ? ` → ${o.newRoom}` : ""}`);
  }

  // -------------------------------------------------------------- notifications
  const byCourse = new Map<string, string[]>();
  for (const [course, name] of newFiles) byCourse.set(course, [...(byCourse.get(course) ?? []), name]);
  const fileMsgs = [...byCourse].map(([course, names]) => (names.length === 1 ? `${names[0]} – ${course}` : `${names.length} neue Dateien in ${course}`));
  report.changes.push(...timetableChanges, ...overrideMsgs, ...newTasks.map((t) => `Neue Aufgabe: ${t}`), ...fileMsgs.map((m) => `Neue Datei: ${m}`));

  if (shouldNotify) {
    await notifyBatch("Stundenplan geändert", timetableChanges, (n) => `${n} Änderungen im Stundenplan`);
    await notifyBatch("Hinweis aus E-Mail", overrideMsgs, (n) => `${n} Veranstaltungen mit neuen Hinweisen`);
    await notifyBatch("Neue Aufgabe", newTasks, (n) => `${n} neue Aufgaben in Moodle`);
    await notifyBatch("Neue Unterlagen", fileMsgs, (n) => `Neue Dateien in ${n} Kursen`);
  }

  // -------------------------------------------------------------- finish
  try {
    await publishFeed(generateIcs(await lectureViews()));
  } catch (e) {
    report.warnings.push(`Kalender-Feed: ${errText(e)}`);
  }
  report.finishedTs = nowTs();
  await setSetting("last_sync", String(report.finishedTs));
  await setSetting("last_report", JSON.stringify(report));
  if (firstSync && report.errors.length === 0) await setSetting("initialized", "1");
  return report;
}

let running: Promise<SyncReport> | null = null;

interface LockManagerLike {
  request<T>(name: string, options: { ifAvailable: boolean }, cb: (lock: unknown) => Promise<T>): Promise<T>;
}

/** Runs one sync. Never runs twice in parallel – also not across page and service worker. */
export function runSync(opts: SyncOptions = {}): Promise<SyncReport> {
  if (running) return Promise.reject(new SyncBusyError());
  const locks = (globalThis.navigator as unknown as { locks?: LockManagerLike } | undefined)?.locks;
  const exec = locks
    ? locks.request(LOCK_NAME, { ifAvailable: true }, async (lock) => {
        if (!lock) throw new SyncBusyError();
        return syncInner(opts);
      })
    : syncInner(opts);
  running = exec.finally(() => {
    running = null;
    broadcastSynced();
  });
  return running;
}

/** Tells other tabs / the page (when run from the service worker) to reload data. */
function broadcastSynced(): void {
  if (typeof BroadcastChannel === "undefined") return;
  const ch = new BroadcastChannel("unimanager");
  ch.postMessage({ type: "synced" });
  ch.close();
}

export async function lastReport(): Promise<SyncReport | null> {
  const raw = await getSetting("last_report");
  return raw ? (JSON.parse(raw) as SyncReport) : null;
}
