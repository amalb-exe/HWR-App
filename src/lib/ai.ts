// Multi-provider AI integration for inbox triage, document topics and study plans.
//
// Two ways to reach AI (Settings › KI):
// - "server": through the user's HWR App server (proxy/server.js › /api/ai/messages). The server
//   holds the credentials (ANTHROPIC_API_KEY or `ant auth login`) and only accepts registered devices.
// - "key":    directly from this device with the user's own API key:
//             Gemini (Google Interactions v1 REST API), Claude (Anthropic SDK), OpenAI, or any
//             OpenAI-compatible endpoint (OpenRouter, Groq, Mistral, DeepSeek, xAI, Ollama, …).
// Requests use structured JSON output; refusals and truncated answers are reported, never guessed.

import type Anthropic from "@anthropic-ai/sdk";
import { loadSecret } from "../core/credentials";
import { db, getSetting } from "../core/db";
import { syncServer } from "../core/deviceSync";

export type AiMode = "off" | "server" | "key";
export type AiProvider = "gemini" | "anthropic" | "openai" | "custom";
export type Effort = "low" | "medium" | "high";

export const DEFAULT_AI_MODEL = "claude-opus-5-5";
export const AI_MODELS = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5 (Standard)" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
] as const;

export const AI_PROVIDERS: ReadonlyArray<{ id: AiProvider; label: string; hint: string; placeholder: string }> = [
  { id: "gemini", label: "Gemini", hint: "Google AI Studio (aistudio.google.com/apikey)", placeholder: "AIza…" },
  { id: "anthropic", label: "Claude", hint: "Anthropic Console (console.anthropic.com)", placeholder: "sk-ant-…" },
  { id: "openai", label: "OpenAI", hint: "OpenAI Platform (platform.openai.com)", placeholder: "sk-…" },
  { id: "custom", label: "Beliebige API", hint: "Jede OpenAI-kompatible API (OpenRouter, Groq, Mistral, Ollama, …)", placeholder: "API-Schlüssel (lokal optional)" },
];

export const PROVIDER_MODELS: Record<Exclude<AiProvider, "custom">, ReadonlyArray<{ id: string; label: string }>> = {
  gemini: [
    { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen (Standard)" },
    { id: "gemini-4-neon", label: "Gemini 4 Neon" },
    { id: "gemini-4-carbon", label: "Gemini 4 Carbon" },
    { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite" },
  ],
  anthropic: AI_MODELS,
  openai: [
    { id: "gpt-4.1-mini", label: "GPT-4.1 mini (Standard)" },
    { id: "gpt-4.1", label: "GPT-4.1" },
    { id: "gpt-4o", label: "GPT-4o" },
    { id: "o4-mini", label: "o4-mini" },
  ],
};

export const CUSTOM_PRESETS: ReadonlyArray<{ id: string; label: string; baseUrl: string; model: string }> = [
  { id: "openrouter", label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "google/gemini-4-hydrogen" },
  { id: "groq", label: "Groq", baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile" },
  { id: "mistral", label: "Mistral", baseUrl: "https://api.mistral.ai/v1", model: "mistral-small-latest" },
  { id: "deepseek", label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" },
  { id: "xai", label: "xAI (Grok)", baseUrl: "https://api.x.ai/v1", model: "grok-3-mini" },
  { id: "ollama", label: "Ollama (lokal)", baseUrl: "http://localhost:11434/v1", model: "llama3.1" },
];

export function defaultModelForProvider(provider: AiProvider): string {
  if (provider === "gemini") return "gemini-4-hydrogen";
  if (provider === "openai") return "gpt-4.1-mini";
  if (provider === "custom") return "gpt-4o-mini";
  return DEFAULT_AI_MODEL;
}

export function isValidAiKey(raw: string): boolean {
  const s = raw.trim();
  return s.length >= 8 && !/\s/.test(s);
}

export function detectAiProvider(rawKey: string): { provider: AiProvider; model: string; baseUrl?: string } | null {
  const key = rawKey.trim();
  if (!key) return null;
  if (/^AIza[0-9A-Za-z_-]{10,}$/.test(key)) return { provider: "gemini", model: "gemini-4-hydrogen" };
  if (/^sk-ant-/i.test(key)) return { provider: "anthropic", model: DEFAULT_AI_MODEL };
  if (/^sk-or-/i.test(key)) return { provider: "custom", model: "google/gemini-4-hydrogen", baseUrl: "https://openrouter.ai/api/v1" };
  if (/^gsk_/i.test(key)) return { provider: "custom", model: "llama-3.3-70b-versatile", baseUrl: "https://api.groq.com/openai/v1" };
  if (/^xai-/i.test(key)) return { provider: "custom", model: "grok-3-mini", baseUrl: "https://api.x.ai/v1" };
  if (/^sk-/i.test(key)) return { provider: "openai", model: "gpt-4.1-mini" };
  return null;
}

export function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

function inferProviderFromModel(model: string): AiProvider {
  if (/^gemini-/i.test(model)) return "gemini";
  if (/^(?:gpt-|o[134](?:-|$))/i.test(model)) return "openai";
  return "anthropic";
}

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
  provider: AiProvider;
  model: string;
  baseUrl: string;
}

export async function aiConfig(): Promise<AiConfig> {
  const rawMode = ((await getSetting("ai_mode")) ?? "off") as AiMode;
  const mode: AiMode = ["off", "server", "key"].includes(rawMode) ? rawMode : "off";
  const rawModel = (await getSetting("ai_model"))?.trim() ?? "";
  const rawProvider = ((await getSetting("ai_provider")) ?? "") as AiProvider;
  const provider: AiProvider = ["gemini", "anthropic", "openai", "custom"].includes(rawProvider)
    ? rawProvider
    : inferProviderFromModel(rawModel);
  const baseUrl = normalizeBaseUrl((await getSetting("ai_base_url")) ?? "");

  if (mode === "server") {
    return {
      mode,
      provider: "anthropic",
      model: AI_MODELS.some((m) => m.id === rawModel) ? rawModel : DEFAULT_AI_MODEL,
      baseUrl: "",
    };
  }

  return {
    mode,
    provider,
    model: rawModel || defaultModelForProvider(provider),
    baseUrl,
  };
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

async function loadAiKey(): Promise<string | null> {
  return (await loadSecret("aiKey")) ?? (await loadSecret("anthropicKey"));
}

// ------------------------------------------------------------------ Anthropic (Claude)

type MessageParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type Message = Anthropic.Beta.Messages.BetaMessage;

function buildAnthropicParams(req: AiRequest, model: string, messages: Anthropic.Beta.Messages.BetaMessageParam[]): MessageParams {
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
  const key = await loadAiKey();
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
    throw new AiError(`HWR-App-Server nicht erreichbar: ${e instanceof Error ? e.message : String(e)}`);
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

async function callAnthropicJson<T>(req: AiRequest, model: string, viaServer: boolean): Promise<T> {
  const call = viaServer ? callViaServer : callWithKey;
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: "user", content: req.user }];

  let msg = await call(buildAnthropicParams(req, model, messages));
  // Long server-tool turns (web search) may pause; continue them a few times.
  for (let i = 0; msg.stop_reason === "pause_turn" && i < 3; i++) {
    messages.push({ role: "assistant", content: msg.content });
    msg = await call(buildAnthropicParams(req, model, messages));
  }
  if (msg.stop_reason === "refusal") {
    const category = msg.stop_details && "category" in msg.stop_details ? msg.stop_details.category : null;
    throw new AiError(`Die KI hat die Anfrage abgelehnt${category ? ` (${category})` : ""}.`);
  }
  if (msg.stop_reason === "max_tokens") {
    throw new AiError("Die KI-Antwort war zu lang und wurde abgeschnitten – bitte weniger auf einmal verarbeiten.");
  }

  const text = textOf(msg);
  try {
    return (req.schema ? JSON.parse(text) : extractJson(text)) as T;
  } catch {
    throw new AiError("Die KI-Antwort konnte nicht gelesen werden.");
  }
}

// ------------------------------------------------------------------ Gemini (Interactions API v1)

interface GeminiStep {
  type?: string;
  content?: Array<{ type?: string; text?: string }>;
}

interface GeminiInteractionResponse {
  status?: string;
  steps?: GeminiStep[];
  errors?: Array<{ message?: string }>;
  error?: { message?: string };
}

/** Extracts trailing consecutive model_output text parts from a Gemini Interactions response. */
export function extractGeminiText(interaction: unknown): string {
  const steps = (interaction as GeminiInteractionResponse | null | undefined)?.steps;
  if (!Array.isArray(steps)) return "";

  const trailing: GeminiStep[] = [];
  for (let i = steps.length - 1; i >= 0; i--) {
    if (steps[i]?.type === "model_output") trailing.unshift(steps[i]);
    else if (trailing.length > 0) break;
  }
  const source = trailing.length > 0 ? trailing : steps.filter((s) => s?.type === "model_output");
  return source
    .flatMap((s) => (Array.isArray(s.content) ? s.content : []))
    .filter((p) => p?.type === "text" && typeof p.text === "string")
    .map((p) => p.text as string)
    .join("");
}

async function callGeminiJson<T>(req: AiRequest, model: string): Promise<T> {
  const key = await loadAiKey();
  if (!key) throw new AiError("Kein API-Schlüssel hinterlegt (Einstellungen › KI).");

  const body: Record<string, unknown> = {
    model,
    system_instruction: req.system,
    input: req.user,
    store: false,
    generation_config: {
      max_output_tokens: req.maxTokens ?? 16000,
      thinking_level: req.effort,
    },
    ...(req.schema ? { response_format: { type: "text", mime_type: "application/json", schema: req.schema } } : {}),
    ...(req.webSearch ? { tools: [{ type: "google_search" }] } : {}),
  };

  let res: Response;
  try {
    res = await fetch("https://generativelanguage.googleapis.com/v1/interactions", {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(body),
    });
  } catch (e) {
    throw new AiError(`Gemini-API nicht erreichbar: ${e instanceof Error ? e.message : String(e)}`);
  }

  const data = (await res.json().catch(() => ({}))) as GeminiInteractionResponse;
  if (!res.ok) {
    const msg = data.error?.message;
    if (res.status === 401 || res.status === 403) throw new AiError("Der Gemini-API-Schlüssel wurde abgelehnt.");
    if (res.status === 429) throw new AiError("Zu viele KI-Anfragen – bitte in einer Minute erneut versuchen.");
    throw new AiError(`Gemini-API-Fehler ${res.status}${msg ? `: ${msg}` : ""}`);
  }

  if (data.status === "failed") {
    const msg = data.errors?.[0]?.message ?? data.error?.message;
    throw new AiError(`Gemini hat die Anfrage abgebrochen${msg ? `: ${msg}` : "."}`);
  }

  const text = extractGeminiText(data);
  if (!text.trim()) throw new AiError("Die Gemini-Antwort war leer.");
  try {
    if (req.schema) {
      try {
        return JSON.parse(text) as T;
      } catch {
        return extractJson(text) as T;
      }
    }
    return extractJson(text) as T;
  } catch {
    throw new AiError("Die KI-Antwort konnte nicht gelesen werden.");
  }
}

// ------------------------------------------------------------------ OpenAI & OpenAI-compatible APIs

interface OpenAiResponse {
  choices?: Array<{
    finish_reason?: string | null;
    message?: { content?: string | Array<{ type?: string; text?: string }> | null };
  }>;
  error?: { message?: string };
}

function openAiEndpoint(cfg: AiConfig): string {
  if (cfg.provider === "openai") return "https://api.openai.com/v1/chat/completions";
  const base = normalizeBaseUrl(cfg.baseUrl);
  if (!base) throw new AiError("Bitte eine API-Basis-URL angeben (Einstellungen › KI).");
  return base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
}

async function callOpenAiCompatibleJson<T>(req: AiRequest, cfg: AiConfig): Promise<T> {
  const endpoint = openAiEndpoint(cfg);
  const key = await loadAiKey();
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(endpoint);
  if (!key && !isLocal) throw new AiError("Kein API-Schlüssel hinterlegt (Einstellungen › KI).");

  const system = req.schema
    ? `${req.system}\n\nAntworte ausschließlich mit einem gültigen JSON-Objekt gemäß diesem JSON-Schema (ohne Markdown-Codeblock):\n${JSON.stringify(req.schema)}`
    : req.system;
  const maxTokens = req.maxTokens ?? 16000;
  const isReasoning = /^o[134](?:-|$)/i.test(cfg.model);
  const tokenLimit = isReasoning ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens };

  const formats: Array<Record<string, unknown> | undefined> = req.schema
    ? cfg.provider === "openai"
      ? [{ type: "json_schema", json_schema: { name: "hwr_response", strict: true, schema: req.schema } }, { type: "json_object" }, undefined]
      : [{ type: "json_object" }, undefined]
    : [undefined];

  let data: OpenAiResponse = {};
  for (let i = 0; i < formats.length; i++) {
    const responseFormat = formats[i];
    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(key ? { authorization: `Bearer ${key}` } : {}),
        },
        body: JSON.stringify({
          model: cfg.model,
          ...tokenLimit,
          messages: [
            { role: "system", content: system },
            { role: "user", content: req.user },
          ],
          ...(responseFormat ? { response_format: responseFormat } : {}),
        }),
      });
    } catch (e) {
      throw new AiError(`KI-API nicht erreichbar: ${e instanceof Error ? e.message : String(e)}`);
    }

    data = (await res.json().catch(() => ({}))) as OpenAiResponse;
    if (res.ok) break;
    if (res.status === 400 && i < formats.length - 1) continue;

    const msg = data.error?.message;
    if (res.status === 401 || res.status === 403) throw new AiError("Der API-Schlüssel wurde abgelehnt.");
    if (res.status === 429) throw new AiError("Zu viele KI-Anfragen – bitte in einer Minute erneut versuchen.");
    throw new AiError(`KI-API-Fehler ${res.status}${msg ? `: ${msg}` : ""}`);
  }

  const choice = data.choices?.[0];
  const rawContent = choice?.message?.content;
  const text = Array.isArray(rawContent)
    ? rawContent
        .filter((p) => p?.type === "text" && typeof p.text === "string")
        .map((p) => p.text as string)
        .join("")
    : (rawContent ?? "");

  if (!text.trim()) throw new AiError("Die KI-Antwort war leer.");
  try {
    return extractJson(text) as T;
  } catch {
    if (choice?.finish_reason === "length") {
      throw new AiError("Die KI-Antwort war zu lang und wurde abgeschnitten – bitte weniger auf einmal verarbeiten.");
    }
    throw new AiError("Die KI-Antwort konnte nicht gelesen werden.");
  }
}

// ------------------------------------------------------------------ public API

/** Parses the first JSON object in a free-text answer (strips optional think tags and code fences). */
export function extractJson(text: string): unknown {
  const cleaned = text
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```(?:json)?\s*/gi, "")
    .replace(/```/g, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) throw new AiError("Die KI-Antwort enthielt kein JSON.");
  return JSON.parse(cleaned.slice(start, end + 1));
}

/** Runs one task and returns the parsed JSON answer. */
export async function aiJson<T>(req: AiRequest): Promise<T> {
  const cfg = await aiConfig();
  if (cfg.mode === "off") throw new AiError("KI ist ausgeschaltet (Einstellungen › KI).");
  if (cfg.mode === "server") return callAnthropicJson<T>(req, cfg.model, true);
  if (cfg.provider === "anthropic") return callAnthropicJson<T>(req, cfg.model, false);
  if (cfg.provider === "gemini") return callGeminiJson<T>(req, cfg.model);
  return callOpenAiCompatibleJson<T>(req, cfg);
}

// ------------------------------------------------------------------ result cache

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hashOf(...parts: string[]): Promise<string> {
  return sha256(parts.join("\u0000"));
}

/** Same task + same input (+ same provider/model) → cached answer instead of a new API call. */
export async function aiCached<T>(task: string, input: string, run: () => Promise<T>): Promise<T> {
  const { provider, model, baseUrl } = await aiConfig();
  const key = await hashOf(task, provider, model, baseUrl, input);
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
