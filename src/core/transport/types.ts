import type { MailItem } from "../types";

export interface HttpRequest {
  method: "GET" | "POST";
  url: string;
  /** application/x-www-form-urlencoded body */
  form?: Array<[string, string]>;
  /** JSON body */
  json?: unknown;
  headers?: Record<string, string>;
  /** "bytes" returns `data`, "text" (default) returns `body`. */
  responseType?: "text" | "bytes";
}

export interface HttpResponse {
  status: number;
  /** Final URL after redirects. */
  url: string;
  /** Lower-cased header names. */
  headers: Record<string, string>;
  body: string;
  data: Uint8Array | null;
}

/**
 * The only platform-specific piece of the networking stack.
 * - native: Rust reqwest + persistent cookie jar (Tauri commands, no CORS)
 * - capacitor: CapacitorHttp (Android/iOS native HTTP, shared WebView cookie store)
 * - web: relay (`proxy/server.js`) holding the cookie jar per session
 * All follow redirects and store cookies from every hop.
 */
export interface Transport {
  readonly kind: "native" | "capacitor" | "web";
  /** Request to an HWR host (with cookies). */
  request(req: HttpRequest): Promise<HttpResponse>;
  /** Anonymous GET of a public calendar (.ics) on any https host; returns the text. */
  fetchPublic(url: string): Promise<string>;
  clearCookies(): Promise<void>;
  /** IMAP fallback (mail.stud.hwr-berlin.de:993). Native reads credentials from the OS store. */
  imapRecent(username: string, password: string, sinceTs: number, max: number): Promise<MailItem[]>;
}

export class TransportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TransportError";
  }
}

/** Only HWR hosts may be contacted – the relay and the native layer enforce the same rule. */
export function isAllowedHost(url: string): boolean {
  try {
    const u = new URL(url);
    const h = u.hostname.toLowerCase();
    return u.protocol === "https:" && (h === "hwr-berlin.de" || h.endsWith(".hwr-berlin.de"));
  } catch {
    return false;
  }
}
