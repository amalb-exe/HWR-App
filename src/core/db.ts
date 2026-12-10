// Offline-first persistence (IndexedDB via Dexie) – identical in browser, PWA and Tauri webview.

import Dexie, { type Table } from "dexie";
import type { Course, Exam, FileItem, Lecture, LectureOverride, MailItem, Settings, Task } from "./types";

export interface SettingRow {
  key: string;
  value: string;
}

export interface BlobRow {
  id: string;
  data: Blob;
  savedTs: number;
}

export interface SecretRow {
  id: string;
  value: unknown;
}

export class UniDb extends Dexie {
  settings!: Table<SettingRow, string>;
  lectures!: Table<Lecture, string>;
  mails!: Table<MailItem, string>;
  overrides!: Table<LectureOverride, string>;
  courses!: Table<Course, number>;
  tasks!: Table<Task, string>;
  files!: Table<FileItem, string>;
  blobs!: Table<BlobRow, string>;
  exams!: Table<Exam, number>;
  secrets!: Table<SecretRow, string>;

  constructor() {
    super("unimanager");
    this.version(1).stores({
      settings: "key",
      lectures: "uid, startTs",
      mails: "id, source, receivedTs",
      overrides: "id, lectureUid",
      courses: "id",
      tasks: "id, dueTs",
      files: "id, courseId",
      blobs: "id",
      exams: "++id, exam_date",
      secrets: "id",
    });
  }
}

export const db = new UniDb();

export async function getSetting(key: string): Promise<string | null> {
  return (await db.settings.get(key))?.value ?? null;
}

export async function setSetting(key: string, value: string): Promise<void> {
  await db.settings.put({ key, value });
}

export async function deleteSetting(key: string): Promise<void> {
  await db.settings.delete(key);
}

export async function allSettings(): Promise<Settings> {
  const rows = await db.settings.toArray();
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export function settingFlag(value: string | null, fallback: boolean): boolean {
  return value == null ? fallback : value === "1" || value === "true";
}

/** Random id that identifies this browser's cookie jar on the relay. */
export async function relaySessionId(): Promise<string> {
  const row = await db.secrets.get("relaySid");
  if (row && typeof row.value === "string") return row.value;
  const sid = crypto.randomUUID();
  await db.secrets.put({ id: "relaySid", value: sid });
  return sid;
}

/** Wipes everything except user-entered exam data. */
export async function clearCache(): Promise<void> {
  await db.transaction("rw", [db.settings, db.lectures, db.mails, db.overrides, db.courses, db.tasks, db.files, db.blobs, db.secrets], async () => {
    await Promise.all([
      db.settings.clear(),
      db.lectures.clear(),
      db.mails.clear(),
      db.overrides.clear(),
      db.courses.clear(),
      db.tasks.clear(),
      db.files.clear(),
      db.blobs.clear(),
      db.secrets.clear(),
    ]);
  });
}
