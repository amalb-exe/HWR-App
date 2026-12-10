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

async function webSave(c: Credentials): Promise<void> {
  const key = await webKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(c));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain);
  await db.secrets.put({ id: "credentials", value: { iv, ciphertext } satisfies EncryptedBlob });
}

async function webLoad(): Promise<Credentials | null> {
  const row = await db.secrets.get("credentials");
  if (!row) return null;
  const blob = row.value as EncryptedBlob;
  try {
    const key = await webKey();
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: blob.iv }, key, blob.ciphertext);
    return JSON.parse(new TextDecoder().decode(plain)) as Credentials;
  } catch {
    return null;
  }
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
