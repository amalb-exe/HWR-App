import { invoke } from "@tauri-apps/api/core";
import type { MailItem } from "../types";
import { encodeMultipart, TransportError, type HttpRequest, type HttpResponse, type Transport } from "./types";

interface NativeResponse {
  status: number;
  url: string;
  headers: Record<string, string>;
  body: string | null;
  bodyId: number | null;
}

/** Windows / iOS: requests go through Rust (reqwest, persistent cookie jar, no CORS). */
export class NativeTransport implements Transport {
  readonly kind = "native" as const;

  async request(req: HttpRequest): Promise<HttpResponse> {
    let res: NativeResponse;
    try {
      const mp = req.multipart ? encodeMultipart(req.multipart) : null;
      res = await invoke<NativeResponse>("http_request", {
        req: {
          method: req.method,
          url: req.url,
          form: req.form ?? null,
          json: req.json ?? null,
          bodyBase64: mp?.base64 ?? null,
          headers: mp ? { ...(req.headers ?? {}), "Content-Type": mp.contentType } : (req.headers ?? null),
          responseType: req.responseType ?? "text",
        },
      });
    } catch (e) {
      throw new TransportError(typeof e === "string" ? e : String(e));
    }
    let data: Uint8Array | null = null;
    if (res.bodyId != null) {
      const buf = await invoke<ArrayBuffer>("http_take_body", { id: res.bodyId });
      data = new Uint8Array(buf);
    }
    return { status: res.status, url: res.url, headers: res.headers, body: res.body ?? "", data };
  }

  async fetchPublic(url: string): Promise<string> {
    try {
      return await invoke<string>("fetch_public_ics", { url });
    } catch (e) {
      throw new TransportError(typeof e === "string" ? e : String(e));
    }
  }

  async clearCookies(): Promise<void> {
    await invoke("http_clear_cookies");
  }

  async imapRecent(_username: string, _password: string, sinceTs: number, max: number): Promise<MailItem[]> {
    // Credentials are read from the OS keychain inside Rust; nothing secret crosses the bridge.
    return invoke<MailItem[]>("imap_recent", { sinceTs, max });
  }
}
