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

/** Triage + TL;DR of one mail, produced by the rules or by the AI. */
export interface MailMetaRow {
  id: string;
  important: boolean;
  category: string;
  reason: string;
  tldr: string[];
  by: "ai";
  /** Hash of subject + body the result belongs to (re-run when the mail changed). */
  hash: string;
  at: number;
}

/** Text extracted from a course document (PDF, PPTX, DOCX) for topic detection and study plans. */
export interface DocTextRow {
  fileId: string;
  courseId: number;
  title: string;
  headings: string[];
  excerpt: string;
  pages: number;
  /** Text per page/slide for the full-text search (missing in rows from older versions). */
  pageTexts?: string[];
  extractedAt: number;
  error: string | null;
}

export interface AiCacheRow {
  key: string;
  value: unknown;
  at: number;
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
  mailMeta!: Table<MailMetaRow, string>;
  docText!: Table<DocTextRow, string>;
  aiCache!: Table<AiCacheRow, string>;

  constructor() {
    super("unimanager"); // storage name since v1 – renaming would drop all local data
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
    // v2: inbox triage, document texts, AI result cache
    this.version(2).stores({
      mailMeta: "id",
      docText: "fileId, courseId",
      aiCache: "key",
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
  await db.transaction(
    "rw",
    [db.settings, db.lectures, db.mails, db.overrides, db.courses, db.tasks, db.files, db.blobs, db.secrets, db.mailMeta, db.docText, db.aiCache],
    async () => {
    await Promise.all([
      db.mailMeta.clear(),
      db.docText.clear(),
      db.aiCache.clear(),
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
    },
  );
}
