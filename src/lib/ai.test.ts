import { describe, expect, it } from "vitest";
import { detectAiProvider, extractGeminiText, extractJson, isValidAiKey, normalizeBaseUrl } from "./ai";

describe("multi-provider AI helpers", () => {
  it("detects provider, default model, and base URL from API key prefixes", () => {
    expect(detectAiProvider("AIzaSyDummyKey1234567890")).toEqual({
      provider: "gemini",
      model: "gemini-4-hydrogen",
    });
    expect(detectAiProvider("sk-ant-api03-examplekey")).toEqual({
      provider: "anthropic",
      model: "claude-opus-5-5",
    });
    expect(detectAiProvider("sk-or-v1-examplekey")).toEqual({
      provider: "custom",
      model: "google/gemini-4-hydrogen",
      baseUrl: "https://openrouter.ai/api/v1",
    });
    expect(detectAiProvider("gsk_examplekey123456")).toEqual({
      provider: "custom",
      model: "llama-3.3-70b-versatile",
      baseUrl: "https://api.groq.com/openai/v1",
    });
    expect(detectAiProvider("xai-examplekey123456")).toEqual({
      provider: "custom",
      model: "grok-3-mini",
      baseUrl: "https://api.x.ai/v1",
    });
    expect(detectAiProvider("sk-proj-examplekey123456")).toEqual({
      provider: "openai",
      model: "gpt-4.1-mini",
    });
    expect(detectAiProvider("my-custom-provider-token")).toBeNull();
  });

  it("validates API keys without locking into a single vendor prefix", () => {
    expect(isValidAiKey("AIzaSyDummyKey1234567890")).toBe(true);
    expect(isValidAiKey("custom_token_1234")).toBe(true);
    expect(isValidAiKey("short")).toBe(false);
    expect(isValidAiKey("has space inside")).toBe(false);
    expect(isValidAiKey("   ")).toBe(false);
  });

  it("extracts trailing model_output text from Gemini Interactions responses", () => {
    const interaction = {
      id: "v1_123",
      status: "completed",
      steps: [
        { type: "user_input", content: [{ type: "text", text: "Hi" }] },
        { type: "thought", content: [{ type: "thought", text: "Thinking..." }] },
        { type: "model_output", content: [{ type: "text", text: '{"ok":true,' }] },
        { type: "model_output", content: [{ type: "text", text: '"antwort":"Hallo"}' }] },
      ],
    };
    expect(extractGeminiText(interaction)).toBe('{"ok":true,"antwort":"Hallo"}');
    expect(extractGeminiText({})).toBe("");
  });

  it("extracts JSON even when wrapped in think tags or markdown fences", () => {
    expect(extractJson('{"ok":true}')).toEqual({ ok: true });
    expect(extractJson('<think>reasoning</think>\n```json\n{"ok":true,"antwort":"Bereit"}\n```')).toEqual({
      ok: true,
      antwort: "Bereit",
    });
    expect(() => extractJson("keine daten")).toThrow();
  });

  it("normalizes custom API base URLs", () => {
    expect(normalizeBaseUrl("  https://openrouter.ai/api/v1///  ")).toBe("https://openrouter.ai/api/v1");
  });
});
