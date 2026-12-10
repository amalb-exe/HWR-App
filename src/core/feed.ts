// Calendar subscription feed.
// - Windows app: Rust serves the latest ICS at webcal://127.0.0.1:<port>/stundenplan.ics
// - Web: the relay stores it under an unguessable token: <relay>/feed/<token>.ics
//   (only after the user enables it in the settings).

import { invoke } from "@tauri-apps/api/core";
import { db, getSetting } from "./db";
import { IS_TAURI } from "./platform";
import { PROXY_BASE } from "./transport/web";

async function webFeedToken(): Promise<string> {
  const row = await db.secrets.get("feedToken");
  if (row && typeof row.value === "string") return row.value;
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const token = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  await db.secrets.put({ id: "feedToken", value: token });
  return token;
}

function relayOrigin(): string {
  if (PROXY_BASE) return PROXY_BASE;
  const loc = (globalThis as unknown as { location?: { origin: string } }).location;
  return loc?.origin ?? "";
}

export async function publishFeed(ics: string): Promise<void> {
  if (IS_TAURI) {
    await invoke("set_calendar_feed", { ics });
    return;
  }
  if ((await getSetting("web_feed_enabled")) !== "1") return;
  const token = await webFeedToken();
  await fetch(`${PROXY_BASE}/api/feed/${token}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ics }),
  });
}

export async function feedUrl(): Promise<string | null> {
  if (IS_TAURI) return invoke<string | null>("calendar_feed_url");
  if ((await getSetting("web_feed_enabled")) !== "1") return null;
  const origin = relayOrigin();
  if (!origin) return null;
  return `${origin.replace(/^https?:/, "webcal:")}/feed/${await webFeedToken()}.ics`;
}

export async function deleteWebFeed(): Promise<void> {
  if (IS_TAURI) return;
  const row = await db.secrets.get("feedToken");
  if (row && typeof row.value === "string") {
    await fetch(`${PROXY_BASE}/api/feed/${row.value}`, { method: "DELETE" }).catch(() => undefined);
    await db.secrets.delete("feedToken");
  }
}
