// Course documents grouped by topic.
// Automatic (in this order): AI topics (if created) → meaningful Moodle sections → numbered series
// (lecture 4 + exercise 4 = one topic) → shared keywords. Manual: folders + tags per course.

import type { DocTextRow } from "../core/db";
import type { FileItem } from "../core/types";
import { aiJson, hashOf } from "./ai";

export type TopicSource = "ki" | "abschnitt" | "reihe" | "schlagwort" | "sonstige";

export interface TopicGroup {
  id: string;
  title: string;
  summary?: string;
  source: TopicSource;
  fileIds: string[];
}

// ------------------------------------------------------------------ helpers

const MONTHS = "jan|feb|mär|mar|apr|mai|jun|jul|aug|sep|okt|oct|nov|dez|dec";
const GENERIC_SECTION_RE = new RegExp(
  `^(|allgemein(es)?|general|organisatorisches|organisation|kursinformationen|informationen|ankündigungen|news|forum|abschnitt\\s*\\d+|section\\s*\\d+|topic\\s*\\d+|thema\\s*\\d+|woche\\s*\\d+|week\\s*\\d+|sitzung\\s*\\d+|termin\\s*\\d+|einheit\\s*\\d+|.*\\b\\d{1,2}\\.\\s*(${MONTHS})\\w*.*|.*\\d{1,2}\\.\\d{1,2}\\..*)$`,
  "i",
);

const STOPWORDS = new Set(
  (
    "und oder der die das den dem des ein eine einer eines mit für fur von zu zum zur im in an am auf aus bei als vs " +
    "vl vorlesung vorlesungen folien folie skript script slides slide lecture lectures chapter kapitel kap teil part parts " +
    "übung übungen uebung uebungen ue ub aufgabe aufgaben aufgabenblatt blatt sheet lösung lösungen loesung loesungen solution solutions musterlösung " +
    "handout tutorium tut final neu new version kopie copy entwurf draft ws ss wise sose wintersemester sommersemester semester " +
    "pdf pptx docx doc ppt txt kurz ausführlich ausfuehrlich mit ohne gesamt komplett zusammenfassung material materialien unterlagen dokument datei " +
    "einheit unit lektion session sitzung woche week termin nr teil"
  ).split(" "),
);

/** Lower-case word stems of a text (filename or heading), without stopwords and numbers. */
export function tokens(text: string): string[] {
  return text
    .replace(/\.[a-z0-9]{2,4}$/i, "")
    .replace(/([a-zäöü])([A-ZÄÖÜ])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-zäöüß]+/)
    .filter((w) => w.length >= 4 && !STOPWORDS.has(w))
    .map(stem);
}

/** Very small German/English stemmer: Elastizitäten → elastizität, Funktionen → funktion. */
export function stem(w: string): string {
  for (const suf of ["ungen", "en", "es", "er", "e", "n", "s"]) {
    if (w.length - suf.length >= 5 && w.endsWith(suf)) return suf === "ungen" ? `${w.slice(0, -5)}ung` : w.slice(0, -suf.length);
  }
  return w;
}

/** Sequence number of a file in a lecture series ("03_…", "Teil 2", "Prg_part6", "4a Elastizitäten"). */
export function seqNumber(filename: string): number | null {
  const name = filename
    .replace(/\.[a-z0-9]{2,4}$/i, "")
    .replace(/\b(19|20)\d{2}\b/g, " ")
    .replace(/\b\d{1,2}\.\d{1,2}\.(\d{2,4})?/g, " ")
    // Copy suffixes like "-2" or " (1)" – but not "Teil 2".
    .replace(/(?:-\d|\s*\(\d\))\s*$/, "");
  const keyword =
    /(?:part|teil|kapitel|kap|chapter|lecture|vl|vorlesung|einheit|unit|lektion|session|sitzung|woche|week|übung|uebung|ue|blatt|sheet|tutorium|tut|thema|topic)[\s_.-]*0?(\d{1,2})(?!\d)/i.exec(name);
  if (keyword) return Number(keyword[1]);
  const leading = /^\s*0?(\d{1,2})(?:[a-z])?(?=[\s_.-]|$)/i.exec(name);
  return leading ? Number(leading[1]) : null;
}

const natural = new Intl.Collator("de", { numeric: true, sensitivity: "base" });
const byName = (files: Map<string, FileItem>) => (a: string, b: string) => {
  const fa = files.get(a);
  const fb = files.get(b);
  return natural.compare(fa?.filename ?? a, fb?.filename ?? b);
};

function cleanSection(s: string): string {
  const t = s.replace(/^\s*(thema|kapitel|topic|teil|einheit|woche)\s*\d+\s*[:.–-]\s*/i, "").trim();
  return t || s.trim();
}

function capitalise(w: string): string {
  return w ? w[0].toUpperCase() + w.slice(1) : w;
}

// ------------------------------------------------------------------ automatic topics

/** Groups one course's files. `texts` (optional) improves titles and keyword grouping. */
export function autoTopics(files: FileItem[], texts: Map<string, DocTextRow> = new Map()): TopicGroup[] {
  if (files.length === 0) return [];
  const fileMap = new Map(files.map((f) => [f.id, f]));
  const sortIds = byName(fileMap);

  // 1) Moodle sections, when the lecturer structured the course by topic.
  const sections = new Map<string, string[]>();
  for (const f of files) sections.set(f.section, [...(sections.get(f.section) ?? []), f.id]);
  const meaningful = [...sections.keys()].filter((s) => !GENERIC_SECTION_RE.test(s.trim()));
  if (meaningful.length >= 2 && meaningful.length >= sections.size * 0.6) {
    const groups: TopicGroup[] = meaningful.map((s, i) => ({ id: `s${i}`, title: cleanSection(s), source: "abschnitt", fileIds: sections.get(s)!.sort(sortIds) }));
    const rest = [...sections.keys()].filter((s) => !meaningful.includes(s)).flatMap((s) => sections.get(s)!);
    if (rest.length) groups.push({ id: "rest", title: "Allgemeine Unterlagen", source: "sonstige", fileIds: rest.sort(sortIds) });
    return groups;
  }

  // 2) Numbered series: same number = same topic (lecture + exercise + solution).
  const numbered = new Map<number, string[]>();
  for (const f of files) {
    const n = seqNumber(f.filename);
    if (n != null) numbered.set(n, [...(numbered.get(n) ?? []), f.id]);
  }
  const numberedCount = [...numbered.values()].reduce((s, l) => s + l.length, 0);
  if (numbered.size >= 2 && numberedCount >= files.length * 0.5) {
    const groups: TopicGroup[] = [...numbered.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([n, ids]) => ({ id: `n${n}`, title: seriesTitle(n, ids, fileMap, texts), source: "reihe" as TopicSource, fileIds: ids.sort(sortIds) }));
    const rest = files.filter((f) => seqNumber(f.filename) == null).map((f) => f.id);
    if (rest.length) groups.push({ id: "rest", title: "Weitere Unterlagen", source: "sonstige", fileIds: rest.sort(sortIds) });
    return groups;
  }

  // 3) Shared keywords from file names and (if analysed) titles/headings.
  return keywordTopics(files, texts, sortIds);
}

/** "Elastizitäten - Vorlesung 3" → "Elastizitäten"; null when nothing topical is left. */
export function cleanDocTitle(title: string): string | null {
  const t = title
    .replace(/\b(vorlesung(en)?|vl|teil|part|kapitel|chapter|lecture|übungs?blatt|uebungs?blatt|übung(en)?|uebung(en)?|folien|slides|skript|handout|lösung(en)?|loesung(en)?|musterlösung|einheit|sitzung|woche|termin)\b\s*\d*[a-z]?\b/gi, " ")
    .replace(/\b(ws|ss|wise|sose)\s*\d{2,4}(\/\d{2,4})?\b/gi, " ")
    .replace(/\b(19|20)\d{2}\b/g, " ")
    .replace(/^[\s\d.:·–|-]+|[\s.:·–|-]+$/g, "")
    .replace(/\s*[-–|:]\s*$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return t.length >= 3 && /[A-Za-zÄÖÜäöü]{3}/.test(t) ? t : null;
}

function seriesTitle(n: number, ids: string[], files: Map<string, FileItem>, texts: Map<string, DocTextRow>): string {
  // Prefer the analysed title of the main (largest) document of this part.
  const docs = ids.map((id) => ({ f: files.get(id)!, t: texts.get(id) })).sort((a, b) => (b.t?.pages ?? 0) - (a.t?.pages ?? 0) || b.f.size - a.f.size);
  for (const d of docs) {
    if (!d.t || d.t.error) continue;
    const title = [d.t.title, ...d.t.headings.slice(0, 1)].map((x) => cleanDocTitle(x)).find((x): x is string => !!x && x.length <= 80);
    if (title) return `${n} · ${title}`;
  }
  // Otherwise the most frequent meaningful word of the file names.
  // stem → how often it occurs, and how often each spelling occurs
  const counts = new Map<string, { n: number; forms: Map<string, number> }>();
  for (const id of ids) {
    const name = files.get(id)!.filename;
    for (const raw of name.replace(/\.[a-z0-9]{2,4}$/i, "").split(/[^A-Za-zÄÖÜäöüß]+/)) {
      if (raw.length < 4 || STOPWORDS.has(raw.toLowerCase())) continue;
      const k = stem(raw.toLowerCase());
      const c = counts.get(k) ?? { n: 0, forms: new Map<string, number>() };
      c.n++;
      c.forms.set(raw, (c.forms.get(raw) ?? 0) + 1);
      counts.set(k, c);
    }
  }
  const best = [...counts.values()].sort((a, b) => b.n - a.n)[0];
  if (!best) return `Teil ${n}`;
  const word = [...best.forms.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0];
  return `${n} · ${capitalise(word)}`;
}

function keywordTopics(files: FileItem[], texts: Map<string, DocTextRow>, sortIds: (a: string, b: string) => number): TopicGroup[] {
  const docTokens = new Map<string, Map<string, number>>();
  const display = new Map<string, string>();
  for (const f of files) {
    const weights = new Map<string, number>();
    const add = (text: string, w: number) => {
      for (const raw of text.split(/[^A-Za-zÄÖÜäöüß]+/)) {
        const t = tokens(raw)[0];
        if (!t) continue;
        weights.set(t, (weights.get(t) ?? 0) + w);
        if (!display.has(t)) display.set(t, capitalise(raw));
      }
    };
    add(f.filename.replace(/\.[a-z0-9]{2,4}$/i, ""), 3);
    const t = texts.get(f.id);
    if (t && !t.error) {
      add(t.title, 3);
      t.headings.slice(0, 20).forEach((h) => add(h, 1));
    }
    docTokens.set(f.id, weights);
  }
  const df = new Map<string, number>();
  for (const w of docTokens.values()) for (const t of w.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  const n = files.length;
  const candidates = new Set([...df].filter(([, c]) => c >= 2 && (n < 4 || c <= Math.ceil(n * 0.6))).map(([t]) => t));

  const groups = new Map<string, string[]>();
  const rest: string[] = [];
  for (const f of files) {
    const w = docTokens.get(f.id)!;
    let best: string | null = null;
    let bestScore = 0;
    for (const [t, weight] of w) {
      if (!candidates.has(t)) continue;
      const score = weight * Math.log(1 + n / df.get(t)!);
      if (score > bestScore || (score === bestScore && best && t.length > best.length)) {
        best = t;
        bestScore = score;
      }
    }
    if (best) groups.set(best, [...(groups.get(best) ?? []), f.id]);
    else rest.push(f.id);
  }
  const out: TopicGroup[] = [];
  for (const [t, ids] of [...groups.entries()].sort((a, b) => b[1].length - a[1].length || natural.compare(a[0], b[0]))) {
    if (ids.length < 2) {
      rest.push(...ids);
      continue;
    }
    out.push({ id: `k-${t}`, title: display.get(t) ?? capitalise(t), source: "schlagwort", fileIds: ids.sort(sortIds) });
  }
  if (rest.length) out.push({ id: "rest", title: out.length ? "Weitere Unterlagen" : "Alle Unterlagen", source: "sonstige", fileIds: rest.sort(sortIds) });
  return out;
}

// ------------------------------------------------------------------ AI topics

export interface AiTopicsEntry {
  /** Hash of the file ids the topics were made for. */
  fileKey: string;
  at: number;
  topics: Array<{ title: string; summary: string; fileIds: string[] }>;
}

export type AiTopicsStore = Record<string, AiTopicsEntry>;

export function parseAiTopics(raw: string | undefined | null): AiTopicsStore {
  try {
    return raw ? (JSON.parse(raw) as AiTopicsStore) : {};
  } catch {
    return {};
  }
}

export const fileKeyOf = (files: FileItem[]) => hashOf(...files.map((f) => f.id).sort());

/** AI topics applied to the current files; files added since go to "Neu hinzugekommen". */
export function topicsFromAi(entry: AiTopicsEntry, files: FileItem[]): TopicGroup[] {
  const present = new Set(files.map((f) => f.id));
  const fileMap = new Map(files.map((f) => [f.id, f]));
  const used = new Set<string>();
  const groups: TopicGroup[] = entry.topics
    .map((t, i) => {
      const ids = t.fileIds.filter((id) => present.has(id) && !used.has(id));
      ids.forEach((id) => used.add(id));
      return { id: `ai${i}`, title: t.title, summary: t.summary, source: "ki" as TopicSource, fileIds: ids };
    })
    .filter((g) => g.fileIds.length > 0);
  const added = files.filter((f) => !used.has(f.id)).map((f) => f.id);
  if (added.length) groups.push({ id: "neu", title: "Neu hinzugekommen", source: "sonstige", fileIds: added.sort(byName(fileMap)) });
  return groups;
}

const AI_SYSTEM = `Du ordnest Lehrmaterialien eines Hochschulkurses (HWR Berlin) nach Themen.
Bilde 3 bis 12 inhaltliche Themen in sinnvoller Lernreihenfolge und ordne jede Datei genau einem Thema zu.
Zusammengehörige Vorlesungsfolien, Übungsblätter und Lösungen zum selben Inhalt gehören in dasselbe Thema.
Titel: kurz und inhaltlich (z. B. „Preiselastizität der Nachfrage“), nicht „Teil 3“ oder „Vorlesung 2“.
summary: ein Satz auf Deutsch, worum es in dem Thema geht.
Verwende ausschließlich die übergebenen Datei-IDs.`;

const AI_SCHEMA = {
  type: "object",
  properties: {
    topics: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          summary: { type: "string" },
          fileIds: { type: "array", items: { type: "string" } },
        },
        required: ["title", "summary", "fileIds"],
        additionalProperties: false,
      },
    },
  },
  required: ["topics"],
  additionalProperties: false,
};

/** Overview of each file for the AI: name, Moodle section, title, headings and the start of the text. */
export function fileDigest(files: FileItem[], texts: Map<string, DocTextRow>, excerptChars: number): string {
  return files
    .map((f) => {
      const t = texts.get(f.id);
      const lines = [`<datei id="${f.id}">`, `Name: ${f.filename}`, `Abschnitt: ${f.section}`];
      if (t && !t.error) {
        lines.push(`Titel: ${t.title}`, `Seiten/Folien: ${t.pages}`);
        if (t.headings.length) lines.push(`Überschriften: ${t.headings.slice(0, 25).join(" | ")}`);
        if (t.excerpt && excerptChars > 0) lines.push(`Textanfang: ${t.excerpt.slice(0, excerptChars)}`);
      }
      lines.push("</datei>");
      return lines.join("\n");
    })
    .join("\n");
}

export async function createAiTopics(courseName: string, files: FileItem[], texts: Map<string, DocTextRow>): Promise<AiTopicsEntry> {
  const result = await aiJson<{ topics: AiTopicsEntry["topics"] }>({
    system: AI_SYSTEM,
    user: `Kurs: ${courseName}\n\n${fileDigest(files, texts, 700)}`,
    schema: AI_SCHEMA,
    effort: "medium",
  });
  const valid = new Set(files.map((f) => f.id));
  return {
    fileKey: await fileKeyOf(files),
    at: Date.now(),
    topics: result.topics
      .map((t) => ({ title: t.title.trim(), summary: t.summary.trim(), fileIds: t.fileIds.filter((id) => valid.has(id)) }))
      .filter((t) => t.title && t.fileIds.length > 0),
  };
}

// ------------------------------------------------------------------ manual folders + tags

export interface CourseOrg {
  folders: Array<{ id: string; name: string }>;
  /** fileId → folderId */
  assign: Record<string, string>;
  /** fileId → tags */
  tags: Record<string, string[]>;
}

export type DocOrg = Record<string, CourseOrg>;

export function parseDocOrg(raw: string | undefined | null): DocOrg {
  try {
    return raw ? (JSON.parse(raw) as DocOrg) : {};
  } catch {
    return {};
  }
}

export const emptyOrg = (): CourseOrg => ({ folders: [], assign: {}, tags: {} });

export function newFolderId(): string {
  return `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Manual folders pre-filled from the automatic topics. */
export function orgFromTopics(groups: TopicGroup[]): CourseOrg {
  const org = emptyOrg();
  for (const g of groups) {
    const id = newFolderId() + g.id;
    org.folders.push({ id, name: g.title });
    for (const fid of g.fileIds) org.assign[fid] = id;
  }
  return org;
}
