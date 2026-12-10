import { relaySessionId } from "../db";
import { IS_CAPACITOR, IS_TAURI } from "../platform";
import { CapacitorTransport } from "./capacitor";
import { NativeTransport } from "./native";
import type { Transport } from "./types";
import { WebTransport } from "./web";

export * from "./types";

let instance: Transport | null = null;

/** Picks the transport for the current runtime (Tauri → Rust, Capacitor → native HTTP, otherwise → relay). */
export function transport(): Transport {
  if (!instance) instance = IS_TAURI ? new NativeTransport() : IS_CAPACITOR ? new CapacitorTransport() : new WebTransport(relaySessionId);
  return instance;
}

/** Test hook: inject a fake transport. */
export function setTransport(t: Transport | null): void {
  instance = t;
}
