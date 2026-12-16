// Script & exam copilot: summary, active-recall questions (HWR e-exam style) and flashcards from one script.
import { aiCached, aiJson, AiError } from "./ai";
import type { Question } from "./quiz";

export interface Flashcard {
  front: string;
  back: string;
  topic: string;
}
export interface CopilotResult {
  summary: Array<{ heading: string; points: string[] }>;
  questions: Array<{ type: "single" | "multi" | "tf" | "open"; text: string; options: string[]; correct: number[]; answer: string; topic: string }>;
  cards: Flashcard[];
}

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "questions", "cards"],
  properties: {
    summary: { type: "array", items: { type: "object", additionalProperties: false, required: ["heading", "points"], properties: { heading: { type: "string" }, points: { type: "array", items: { type: "string" } } } } },
    questions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["type", "text", "options", "correct", "answer", "topic"],
        properties: {
          type: { type: "string", enum: ["single", "multi", "tf", "open"] },
          text: { type: "string" },
          options: { type: "array", items: { type: "string" } },
          correct: { type: "array", items: { type: "integer" } },
          answer: { type: "string" },
          topic: { type: "string" },
        },
      },
    },
    cards: { type: "array", items: { type: "object", additionalProperties: false, required: ["front", "back", "topic"], properties: { front: { type: "string" }, back: { type: "string" }, topic: { type: "string" } } } },
  },
} as const;

const SYSTEM = `Du bist Lern-Copilot für Studierende der HWR Berlin. Arbeite ausschließlich mit dem gelieferten Skripttext, erfinde nichts dazu.
Liefere auf Deutsch:
1. summary: strukturierte Zusammenfassung (5–10 Abschnitte, je 2–6 knappe Stichpunkte).
2. questions: 10–15 Active-Recall-Fragen im Stil einer HWR-E-Klausur (Moodle): gemischt Single Choice (4 Optionen), Multiple Choice, Wahr/Falsch (options ["Wahr","Falsch"]) und 2–3 offene Fragen. correct = Indizes der richtigen Optionen; answer = kurze Musterlösung/Begründung.
3. cards: 15–30 Karteikarten (front = Frage/Begriff, back = präzise Antwort).
Gewichte die angegebenen Schwachpunkt-Themen stärker. topic = passendes Thema.`;

/** Local model via Ollama (Settings "ai_local" = {"url":"http://localhost:11434","model":"llama3.1"}). */
async function viaOllama(cfg: { url: string; model: string }, user: string): Promise<CopilotResult> {
  const res = await fetch(`${cfg.url.replace(/\/$/, "")}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: cfg.model, stream: false, format: SCHEMA, messages: [{ role: "system", content: SYSTEM }, { role: "user", content: user }] }),
  }).catch(() => {
    throw new AiError(`Ollama unter ${cfg.url} nicht erreichbar (läuft „ollama serve“? OLLAMA_ORIGINS gesetzt?)`);
  });
  if (!res.ok) throw new AiError(`Ollama: HTTP ${res.status}`);
  const v = (await res.json()) as { message?: { content?: string } };
  return JSON.parse(v.message?.content ?? "{}") as CopilotResult;
}

export function localAi(raw: string | null | undefined): { url: string; model: string } | null {
  try {
    const v = raw ? JSON.parse(raw) : null;
    return v?.url && v?.model ? { url: String(v.url), model: String(v.model) } : null;
  } catch {
    return null;
  }
}

export async function runCopilot(title: string, text: string, weak: string[], local: { url: string; model: string } | null): Promise<CopilotResult> {
  const clipped = text.slice(0, local ? 24_000 : 120_000);
  if (clipped.trim().length < 200) throw new AiError("Zu wenig Text im Skript – erst unter Dokumente „Inhalte analysieren“ ausführen.");
  const user = `Skript: ${title}\nSchwachpunkt-Themen aus dem Lernplan: ${weak.join(", ") || "keine"}\n\n<skript>\n${clipped}\n</skript>`;
  if (local) return viaOllama(local, user);
  return aiCached("copilot-v1", user, () => aiJson<CopilotResult>({ system: SYSTEM, user, schema: SCHEMA as unknown as Record<string, unknown>, effort: "medium", maxTokens: 32000 }));
}

/** AI questions → trainer bank. */
export function toQuestions(r: CopilotResult, course: string, fileId: string): Question[] {
  return r.questions.map((q, i) => ({
    id: `ki:${fileId}:${i}:${q.text.slice(0, 30)}`,
    course,
    source: "ki" as const,
    type: q.type,
    text: q.text,
    options: q.type === "tf" ? ["Wahr", "Falsch"] : q.type === "open" ? [] : q.options,
    answer: q.type === "open" ? [q.answer] : q.correct,
    topic: q.topic,
    stats: { ok: 0, bad: 0 },
  }));
}

const csvCell = (s: string) => `"${s.replace(/"/g, '""')}"`;
/** Anki import (Datei › Importieren, Felder: Vorderseite; Rückseite; Schlagwörter). */
export const ankiCsv = (cards: Flashcard[]) => "#separator:Semicolon\n#html:false\n#tags column:3\n" + cards.map((c) => [c.front, c.back, c.topic.replace(/\s+/g, "_")].map(csvCell).join(";")).join("\n");
/** Quizlet import ("Begriff<Tab>Definition", one card per line). */
export const quizletTsv = (cards: Flashcard[]) => cards.map((c) => `${c.front.replace(/[\t\n]/g, " ")}\t${c.back.replace(/[\t\n]/g, " ")}`).join("\n");
