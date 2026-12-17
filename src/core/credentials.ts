// Credential storage.
// - Tauri: Windows Credential Manager / iOS Keychain via the Rust `keyring` crate.
// - Web: AES-GCM (Web Crypto). The 256-bit key is generated as *non-extractable* and kept
//   in IndexedDB as a CryptoKey object, so the raw key bytes never exist in JS or on disk
//   in readable form; only the ciphertext + IV are stored next to it.

import { invoke } from "@tauri-apps/api/core";
import { db } from "./db";
import { IS_TAURI } from "./platform";
import type { Credentials } from "./types";

interface EncryptedBlob {
  iv: Uint8Array;
  ciphertext: ArrayBuffer;
}

async function webKey(): Promise<CryptoKey> {
  const row = await db.secrets.get("aesKey");
  if (row && row.value instanceof CryptoKey) return row.value;
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  await db.secrets.put({ id: "aesKey", value: key });
  return key;
}

async function encryptTo(id: string, text: string): Promise<void> {
  const key = await webKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(text));
  await db.secrets.put({ id, value: { iv, ciphertext } satisfies EncryptedBlob });
}

async function decryptFrom(id: string): Promise<string | null> {
  const row = await db.secrets.get(id);
  if (!row) return null;
  const blob = row.value as EncryptedBlob;
  try {
    const key = await webKey();
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: blob.iv }, key, blob.ciphertext);
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

async function webSave(c: Credentials): Promise<void> {
  await encryptTo("credentials", JSON.stringify(c));
}

async function webLoad(): Promise<Credentials | null> {
  const text = await decryptFrom("credentials");
  return text ? (JSON.parse(text) as Credentials) : null;
}

export type SecretId = "aiKey" | "anthropicKey" | "moodleToken" | "moodleAutoToken";

/**
 * Other device-local secrets (own AI API key, own Moodle web-service token): AES-GCM with the same non-extractable key,
 * on every platform. Never synced to other devices.
 */
export async function saveSecret(id: SecretId, value: string): Promise<void> {
  if (value.trim()) await encryptTo(id, value.trim());
  else await db.secrets.delete(id);
}

export async function loadSecret(id: SecretId): Promise<string | null> {
  return decryptFrom(id);
}

let cached: Credentials | null | undefined;

export async function loadCredentials(): Promise<Credentials | null> {
  if (cached !== undefined) return cached;
  if (IS_TAURI) {
    const raw = await invoke<string | null>("secret_get");
    cached = raw ? (JSON.parse(raw) as Credentials) : null;
  } else {
    cached = await webLoad();
  }
  return cached;
}

export async function saveCredentials(c: Credentials): Promise<void> {
  if (IS_TAURI) await invoke("secret_set", { value: JSON.stringify(c) });
  else await webSave(c);
  cached = c;
}

export async function clearCredentials(): Promise<void> {
  await db.secrets.delete("moodleAutoToken").catch(() => undefined);
  if (IS_TAURI) await invoke("secret_clear");
  else {
    await db.secrets.delete("credentials");
    await db.secrets.delete("aesKey");
  }
  cached = null;
}

/** Keeps credentials in memory only, e.g. during the login check before they are persisted. */
export function setSessionCredentials(c: Credentials | null): void {
  cached = c;
}
