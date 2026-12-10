// Claude integration for inbox triage, document topics and study plans.
//
// Two ways to reach the Claude API (Settings › KI):
// - "server": through the user's UniManager server (proxy/server.js › /api/ai/messages). The server
//   holds the credentials (ANTHROPIC_API_KEY or `ant auth login`) and only accepts registered devices.
// - "key":    directly from this device with the user's own API key (official SDK, browser mode).
// Requests use structured JSON output; refusals and truncated answers are reported, never guessed.

import type Anthropic from "@anthropic-ai/sdk";
import { loadSecret } from "../core/credentials";
import { db, getSetting } from "../core/db";
import { syncServer } from "../core/deviceSync";

export type AiMode = "off" | "server" | "key";
export type Effort = "low" | "medium" | "high";

export const DEFAULT_AI_MODEL = "claude-opus-5-5";
export const AI_MODELS = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5 (Standard)" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
] as const;

/** Models that support the server-side refusal fallback ("default" routing by refusal category). */
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-sonnet-5-5"]);
export const FALLBACK_BETA = "server-side-fallback-2026-07-01";

export class AiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiError";
  }
}

export interface AiConfig {
  mode: AiMode;
  model: string;
}

export async function aiConfig(): Promise<AiConfig> {
  const mode = ((await getSetting("ai_mode")) ?? "off") as AiMode;
  const model = (await getSetting("ai_model")) ?? DEFAULT_AI_MODEL;
  return { mode: ["off", "server", "key"].includes(mode) ? mode : "off", model: AI_MODELS.some((m) => m.id === model) ? model : DEFAULT_AI_MODEL };
}

export async function aiEnabled(): Promise<boolean> {
  return (await aiConfig()).mode !== "off";
}

export interface AiRequest {
  /** Stable instructions (kept first so they can be cached). */
  system: string;
  /** The task input. */
  user: string;
  /** JSON schema of the answer (structured output). Omit for free text, e.g. with web search. */
  schema?: Record<string, unknown>;
  effort: Effort;
  maxTokens?: number;
  /** Server-side web search restricted to these domains. */
  webSearch?: { allowedDomains: string[]; maxUses: number };
}

type MessageParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type Message = Anthropic.Beta.Messages.BetaMessage;

function buildParams(req: AiRequest, model: string, messages: Anthropic.Beta.Messages.BetaMessageParam[]): MessageParams {
  return {
    model,
    max_tokens: req.maxTokens ?? 16000,
    system: req.system,
    messages,
    output_config: {
      effort: req.effort,
      ...(req.schema ? { format: { type: "json_schema" as const, schema: req.schema } } : {}),
    },
    ...(req.webSearch
      ? {
          tools: [
            {
              type: "web_search_20260318" as const,
              name: "web_search" as const,
              allowed_domains: req.webSearch.allowedDomains,
              max_uses: req.webSearch.maxUses,
            },
          ],
        }
      : {}),
  };
}

let clientPromise: Promise<{ client: Anthropic; Sdk: typeof Anthropic }> | null = null;
let clientKey: string | null = null;

/** Official SDK in browser mode with the user's own key (stays on this device). */
async function sdkClient(): Promise<{ client: Anthropic; Sdk: typeof Anthropic }> {
  const key = await loadSecret("anthropicKey");
  if (!key) throw new AiError("Kein API-Schlüssel hinterlegt (Einstellungen › KI).");
  if (!clientPromise || clientKey !== key) {
    clientKey = key;
    clientPromise = import("@anthropic-ai/sdk").then(({ default: Sdk }) => ({
      Sdk,
      client: new Sdk({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 2 }),
    }));
  }
  return clientPromise;
}

async function callWithKey(params: MessageParams): Promise<Message> {
  const { client, Sdk } = await sdkClient();
  try {
    return await client.beta.messages.create({
      ...params,
      ...(FALLBACK_MODELS.has(params.model) ? { betas: [FALLBACK_BETA], fallbacks: "default" as const } : {}),
    });
  } catch (e) {
    if (e instanceof Sdk.AuthenticationError) throw new AiError("Der API-Schlüssel wurde abgelehnt.");
    if (e instanceof Sdk.PermissionDeniedError) throw new AiError("Der API-Schlüssel hat keinen Zugriff auf dieses Modell.");
    if (e instanceof Sdk.RateLimitError) throw new AiError("Zu viele KI-Anfragen – bitte in einer Minute erneut versuchen.");
    if (e instanceof Sdk.BadRequestError) throw new AiError(`KI-Anfrage ungültig: ${e.message}`);
    if (e instanceof Sdk.APIConnectionError) throw new AiError("Claude-API nicht erreichbar (Internetverbindung?).");
    if (e instanceof Sdk.APIError) throw new AiError(`Claude-API-Fehler ${e.status ?? ""}: ${e.message}`);
    throw e;
  }
}

async function callViaServer(params: MessageParams): Promise<Message> {
  const server = await syncServer();
  const token = (await db.secrets.get("syncToken"))?.value;
  if (!server || typeof token !== "string") {
    throw new AiError("Für KI über den Server muss der Geräte-Sync aktiv sein (Einstellungen › Geräte).");
  }
  let res: Response;
  try {
    res = await fetch(`${server}/api/ai/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(params),
    });
  } catch (e) {
    throw new AiError(`UniManager-Server nicht erreichbar: ${e instanceof Error ? e.message : String(e)}`);
  }
  const json = (await res.json().catch(() => ({}))) as Message & { error?: string };
  if (!res.ok) throw new AiError(json.error ?? `KI über den Server fehlgeschlagen (HTTP ${res.status})`);
  return json;
}

function textOf(msg: Message): string {
  return msg.content
    .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
}

/** Parses the first JSON object in a free-text answer (used together with web search). */
export function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new AiError("Die KI-Antwort enthielt kein JSON.");
  return JSON.parse(text.slice(start, end + 1));
}

/** Runs one task and returns the parsed JSON answer. */
export async function aiJson<T>(req: AiRequest): Promise<T> {
  const cfg = await aiConfig();
  if (cfg.mode === "off") throw new AiError("KI ist ausgeschaltet (Einstellungen › KI).");
  const call = cfg.mode === "key" ? callWithKey : callViaServer;
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: "user", content: req.user }];

  let msg = await call(buildParams(req, cfg.model, messages));
  // Long server-tool turns (web search) may pause; continue them a few times.
  for (let i = 0; msg.stop_reason === "pause_turn" && i < 3; i++) {
    messages.push({ role: "assistant", content: msg.content });
    msg = await call(buildParams(req, cfg.model, messages));
  }
  if (msg.stop_reason === "refusal") {
    const category = msg.stop_details && "category" in msg.stop_details ? msg.stop_details.category : null;
    throw new AiError(`Die KI hat die Anfrage abgelehnt${category ? ` (${category})` : ""}.`);
  }
  if (msg.stop_reason === "max_tokens") throw new AiError("Die KI-Antwort war zu lang und wurde abgeschnitten – bitte weniger auf einmal verarbeiten.");

  const text = textOf(msg);
  try {
    return (req.schema ? JSON.parse(text) : extractJson(text)) as T;
  } catch {
    throw new AiError("Die KI-Antwort konnte nicht gelesen werden.");
  }
}

// ------------------------------------------------------------------ result cache

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hashOf(...parts: string[]): Promise<string> {
  return sha256(parts.join("\u0000"));
}

/** Same task + same input (+ same model) → cached answer instead of a new API call. */
export async function aiCached<T>(task: string, input: string, run: () => Promise<T>): Promise<T> {
  const { model } = await aiConfig();
  const key = await hashOf(task, model, input);
  const hit = await db.aiCache.get(key);
  if (hit) return hit.value as T;
  const value = await run();
  await db.aiCache.put({ key, value, at: Date.now() });
  return value;
}

/** Small request to check the configuration (Settings › KI › Verbindung testen). */
export async function aiPing(): Promise<string> {
  const r = await aiJson<{ ok: boolean; antwort: string }>({
    system: "Du prüfst nur die Verbindung. Antworte knapp auf Deutsch.",
    user: "Bestätige die Verbindung mit ok=true und einem kurzen Satz.",
    schema: {
      type: "object",
      properties: { ok: { type: "boolean" }, antwort: { type: "string" } },
      required: ["ok", "antwort"],
      additionalProperties: false,
    },
    effort: "low",
    maxTokens: 2000,
  });
  return r.antwort;
}
