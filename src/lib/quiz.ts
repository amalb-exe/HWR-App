// Offline exam trainer: question bank (Moodle quiz reviews + AI questions), grading, wrong-answer list.
import { parseHtml, textOf } from "../core/html";
import { collapse } from "../core/util";

export type QType = "single" | "multi" | "tf" | "gap" | "match" | "open";

export interface Question {
  id: string;
  course: string;
  source: "moodle" | "ki";
  type: QType;
  text: string;
  /** Answer options (single/multi/tf), left side (match). */
  options: string[];
  /** Correct option indices (single/multi/tf) or texts (gap: one per gap; open: model answer; match: right side per left). */
  answer: Array<number | string>;
  /** Choices for the right side of a match question. */
  choices?: string[];
  /** Image URLs (offline copy in db.blobs under "quizimg:<url>"). */
  images?: string[];
  topic?: string;
  timeLimitMin?: number;
  quiz?: string;
  stats: { ok: number; bad: number; lastBad?: number };
}

export type Response = number[] | string[];

export function parseBank(raw: string | null | undefined): Question[] {
  try {
    const v = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? (v as Question[]).filter((q) => q && q.id && q.text) : [];
  } catch {
    return [];
  }
}

const norm = (s: string) => collapse(s).toLowerCase().replace(/[.,;:!?"'„“]/g, "");

/** Grades one answer; open questions count as correct when ≥ 60 % of the model answer's key words appear. */
export function isCorrect(q: Question, r: Response): boolean {
  if (q.type === "single" || q.type === "multi" || q.type === "tf") {
    const want = [...(q.answer as number[])].sort();
    const got = [...(r as number[])].sort();
    return want.length === got.length && want.every((x, i) => x === got[i]);
  }
  if (q.type === "gap" || q.type === "match") return q.answer.length > 0 && q.answer.every((a, i) => norm(String(a)) === norm(String(r[i] ?? "")));
  const words = norm(String(q.answer[0] ?? "")).split(" ").filter((w) => w.length > 4);
  const text = norm(String(r[0] ?? ""));
  return words.length > 0 && words.filter((w) => text.includes(w)).length / words.length >= 0.6;
}

/** Moodle question types → trainer types (null = not supported offline). */
function typeOf(moodleType: string, html: string): QType | null {
  if (moodleType === "truefalse") return "tf";
  if (moodleType === "multichoice") return /type="checkbox"/.test(html) ? "multi" : "single";
  if (["match", "randomsamatch", "ddmatch"].includes(moodleType)) return "match";
  if (["gapselect", "multianswer", "ddwtos", "shortanswer", "numerical", "gapfill"].includes(moodleType)) return "gap";
  if (moodleType === "essay") return "open";
  return null;
}

/** "Die richtige Antwort ist: X" / "Die richtigen Antworten sind: X, Y" → ["X", "Y"]. */
export function rightAnswerTexts(html: string): string[] {
  const el = parseHtml(html).querySelector(".rightanswer");
  if (!el) return [];
  const t = collapse(textOf(el)).replace(/^(die richtigen? antwort(?:en)? (ist|sind|lautet|lauten)|the correct answers? (is|are))\s*:?\s*/i, "");
  return t.split(/,\s+|\n/).map((s) => s.trim().replace(/^'|'$/g, "")).filter(Boolean);
}

/** One question of a finished Moodle attempt review (mod_quiz_get_attempt_review › questions[]). */
export function parseReviewQuestion(q: { type: string; html: string; slot: number }, course: string, quiz: string, timeLimitMin?: number): Question | null {
  const type = typeOf(q.type, q.html);
  if (!type) return null;
  const doc = parseHtml(q.html);
  const qtext = doc.querySelector(".qtext");
  const text = qtext ? collapse(textOf(qtext)) : "";
  if (!text) return null;
  const images = (qtext?.querySelectorAll("img") ?? []).map((i) => i.getAttribute("src") ?? "").filter((s) => /^https?:/.test(s));
  const right = rightAnswerTexts(q.html);
  const base = { id: `moodle:${quiz}:${q.slot}:${text.slice(0, 40)}`, course, source: "moodle" as const, text, images, quiz, timeLimitMin, stats: { ok: 0, bad: 0 } };
  if (type === "single" || type === "multi" || type === "tf") {
    const rows = doc.querySelectorAll(".answer > div, .answer .r0, .answer .r1");
    const options = [...new Set(rows.map((r) => collapse(textOf(r.querySelector("label, .flex-fill") ?? r)).replace(/^[a-z]\.\s*/i, "")).filter(Boolean))];
    if (type === "tf" && options.length === 0) options.push("Wahr", "Falsch");
    let answer = options.map((o, i) => (right.some((r) => norm(r) === norm(o)) ? i : -1)).filter((i) => i >= 0);
    if (!answer.length) answer = rows.map((r, i) => (r.classList.contains("correct") ? i : -1)).filter((i) => i >= 0);
    if (type === "tf" && !answer.length && right.length) answer = [/wahr|true/i.test(right[0]) ? 0 : 1];
    return options.length && answer.length ? { ...base, type, options, answer } : null;
  }
  if (type === "match") {
    const lefts = doc.querySelectorAll("table.answer tr td.text").map((td) => collapse(textOf(td)));
    const choices = [...new Set(doc.querySelectorAll("table.answer select option").map((o) => collapse(textOf(o))).filter((t) => t && !/^(auswählen|choose)/i.test(t)))];
    const pairs = right.map((p) => p.split(/\s*(?:→|->)\s*/));
    const answer = lefts.map((l) => pairs.find((p) => norm(p[0]) === norm(l))?.[1] ?? "");
    return lefts.length && answer.every(Boolean) ? { ...base, type, options: lefts, answer, choices } : null;
  }
  if (type === "gap") return right.length ? { ...base, type, options: [], answer: right } : null;
  return { ...base, type, options: [], answer: [right.join(" ") || ""] };
}

/** Merge: keep stats of known questions, add new ones. */
export function mergeBank(bank: Question[], add: Question[]): Question[] {
  const known = new Map(bank.map((q) => [q.id, q]));
  for (const q of add) known.set(q.id, known.has(q.id) ? { ...q, stats: known.get(q.id)!.stats } : q);
  return [...known.values()];
}

/** Hit rate of the last answers (for exam crunch / statistics). */
export function bankRate(bank: Question[]): number | null {
  const ok = bank.reduce((s, q) => s + q.stats.ok, 0);
  const all = ok + bank.reduce((s, q) => s + q.stats.bad, 0);
  return all ? ok / all : null;
}
