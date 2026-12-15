import { SYNC_KEYS } from "../core/deviceSync";
import type { Exam } from "../core/types";

export const BACKUP_SCHEMA = 1;

export interface Backup {
  app: "hwr-app";
  schema: number;
  exportedAt: string;
  /** Configuration, study plans (incl. notes), folders, rules – the keys that also sync between devices. */
  settings: Record<string, string>;
  /** Manually tracked exams/grades. */
  exams: Exam[];
}

export function makeBackup(settings: Record<string, string>, exams: Exam[]): Backup {
  const picked: Record<string, string> = {};
  for (const k of SYNC_KEYS) if (settings[k] != null && settings[k] !== "") picked[k] = settings[k];
  return { app: "hwr-app", schema: BACKUP_SCHEMA, exportedAt: new Date().toISOString(), settings: picked, exams: exams.map(({ id: _id, ...e }) => e) };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Validates an imported file; throws a readable error, ignores unknown setting keys. */
export function parseBackup(text: string): { backup: Backup; ignored: string[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("Keine gültige JSON-Datei");
  }
  if (!isObj(raw) || raw.app !== "hwr-app") throw new Error("Keine Sicherung der HWR App");
  if (typeof raw.schema !== "number" || raw.schema > BACKUP_SCHEMA) throw new Error("Sicherung stammt aus einer neueren Version – bitte die App aktualisieren");
  if (!isObj(raw.settings)) throw new Error("Sicherung beschädigt: Einstellungen fehlen");
  const allowed = new Set<string>(SYNC_KEYS);
  const settings: Record<string, string> = {};
  const ignored: string[] = [];
  for (const [k, v] of Object.entries(raw.settings)) {
    if (!allowed.has(k) || typeof v !== "string" || v.length > 5_000_000) ignored.push(k);
    else settings[k] = v;
  }
  const examsRaw = raw.exams ?? [];
  if (!Array.isArray(examsRaw)) throw new Error("Sicherung beschädigt: Prüfungen");
  const exams: Exam[] = examsRaw.map((e, i) => {
    if (!isObj(e) || typeof e.module !== "string" || typeof e.ects !== "number") throw new Error(`Sicherung beschädigt: Prüfung ${i + 1}`);
    return {
      module: e.module,
      ects: e.ects,
      exam_date: typeof e.exam_date === "string" ? e.exam_date : null,
      exam_kind: typeof e.exam_kind === "string" ? e.exam_kind : "",
      grade: typeof e.grade === "number" ? e.grade : null,
      weight: typeof e.weight === "number" ? e.weight : 1,
      semester: typeof e.semester === "string" ? e.semester : "",
      notes: typeof e.notes === "string" ? e.notes : "",
    };
  });
  return { backup: { app: "hwr-app", schema: raw.schema, exportedAt: String(raw.exportedAt ?? ""), settings, exams }, ignored };
}
