import { CapacitorCookies, CapacitorHttp } from "@capacitor/core";
import { getSetting } from "../db";
import type { MailItem } from "../types";
import { bytesToBase64, isAllowedHost, TransportError, type HttpRequest, type HttpResponse, type Transport } from "./types";

function lowerHeaders(h: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h ?? {})) out[k.toLowerCase()] = String(v);
  return out;
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Android / iOS (Capacitor): native HTTP without CORS. Cookies live in the shared native cookie
 * store (CapacitorCookies enabled in capacitor.config.ts), redirects are followed natively.
 */
export class CapacitorTransport implements Transport {
  readonly kind = "capacitor" as const;

  async request(req: HttpRequest): Promise<HttpResponse> {
    if (!isAllowedHost(req.url)) throw new TransportError("Nur HWR-Server sind erlaubt");
    const headers: Record<string, string> = { "Accept-Language": "de-DE,de;q=0.9,en;q=0.5", ...(req.headers ?? {}) };
    let data: unknown;
    let dataType: "formData" | undefined;
    if (req.method === "POST" && req.multipart) {
      // Native multipart (CapacitorHttp "formData": strings and base64 files).
      headers["Content-Type"] = `multipart/form-data; boundary=----HwrApp${Date.now()}`;
      dataType = "formData";
      data = req.multipart.map((p) =>
        p.data ? { key: p.name, value: bytesToBase64(p.data), type: "base64File", contentType: p.type || "application/octet-stream", fileName: p.filename ?? "datei" } : { key: p.name, value: p.value ?? "", type: "string" },
      );
    } else if (req.method === "POST" && req.form) {
      // The native layers url-encode an object body for this content type.
      headers["Content-Type"] = "application/x-www-form-urlencoded";
      data = Object.fromEntries(req.form);
    } else if (req.method === "POST" && req.json !== undefined) {
      headers["Content-Type"] = "application/json";
      data = req.json;
    }
    try {
      const res = await CapacitorHttp.request({
        url: req.url,
        method: req.method,
        headers,
        data,
        dataType,
        responseType: req.responseType === "bytes" ? "arraybuffer" : "text",
        connectTimeout: 15_000,
        readTimeout: 120_000,
      });
      const h = lowerHeaders(res.headers);
      if (req.responseType === "bytes") {
        const bytes = typeof res.data === "string" ? base64ToBytes(res.data) : new Uint8Array(res.data as ArrayBuffer);
        return { status: res.status, url: res.url || req.url, headers: h, body: "", data: bytes };
      }
      const body = typeof res.data === "string" ? res.data : JSON.stringify(res.data ?? "");
      return { status: res.status, url: res.url || req.url, headers: h, body, data: null };
    } catch (e) {
      throw new TransportError(`Netzwerkfehler: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async fetchPublic(url: string): Promise<string> {
    if (!/^https?:\/\//i.test(url)) throw new TransportError("Nur http(s)-Adressen");
    const res = await CapacitorHttp.get({ url, responseType: "text", connectTimeout: 15_000, readTimeout: 60_000 });
    if (res.status >= 400) throw new TransportError(`HTTP ${res.status}`);
    return typeof res.data === "string" ? res.data : String(res.data);
  }

  async clearCookies(): Promise<void> {
    await CapacitorCookies.clearAllCookies().catch(() => undefined);
  }

  /** No raw sockets in the WebView: IMAP goes through the user's sync server (relay) if one is set. */
  async imapRecent(username: string, password: string, sinceTs: number, max: number): Promise<MailItem[]> {
    const server = (await getSetting("sync_server"))?.replace(/\/$/, "");
    if (!server) throw new TransportError("IMAP ist in der App nur über einen Sync-Server möglich (Einstellungen › Geräte)");
    const res = await CapacitorHttp.post({
      url: `${server}/api/imap/recent`,
      headers: { "Content-Type": "application/json" },
      data: { username, password, sinceTs, max },
    });
    if (res.status >= 400) throw new TransportError((res.data as { error?: string })?.error ?? `IMAP HTTP ${res.status}`);
    return res.data as MailItem[];
  }
}
