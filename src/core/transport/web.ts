import type { MailItem } from "../types";
import { encodeMultipart, TransportError, type HttpRequest, type HttpResponse, type Transport } from "./types";

/**
 * Base URL of the relay. Empty = same origin (proxy/server.js also serves the web app).
 * Set VITE_PROXY_URL at build time to host the relay elsewhere.
 */
export const PROXY_BASE: string = (import.meta.env.VITE_PROXY_URL ?? "").replace(/\/$/, "");

async function readError(res: Response): Promise<string> {
  try {
    const j = (await res.json()) as { error?: string };
    return j.error ?? `Relay-Fehler ${res.status}`;
  } catch {
    return `Relay-Fehler ${res.status}`;
  }
}

/** Browser / PWA: requests go through the Fastify relay, which keeps the HWR cookies per session id. */
export class WebTransport implements Transport {
  readonly kind = "web" as const;

  constructor(private readonly sessionId: () => Promise<string>) {}

  async request(req: HttpRequest): Promise<HttpResponse> {
    const sid = await this.sessionId();
    let res: Response;
    try {
      res = await fetch(`${PROXY_BASE}/api/relay`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(req.multipart ? (({ multipart, ...rest }) => { const mp = encodeMultipart(multipart!); return { sid, ...rest, bodyBase64: mp.base64, headers: { ...(rest.headers ?? {}), "content-type": mp.contentType } }; })(req) : { sid, ...req }),
      });
    } catch (e) {
      throw new TransportError(`Relay nicht erreichbar (${PROXY_BASE || "gleicher Server"}): ${String(e)}`);
    }
    if (!res.ok) throw new TransportError(await readError(res));

    if (req.responseType === "bytes") {
      const meta = res.headers.get("x-relay-meta");
      if (!meta) throw new TransportError("Relay-Antwort ohne Metadaten");
      const parsed = JSON.parse(decodeURIComponent(meta)) as { status: number; url: string; headers: Record<string, string> };
      return { ...parsed, body: "", data: new Uint8Array(await res.arrayBuffer()) };
    }
    const json = (await res.json()) as { status: number; url: string; headers: Record<string, string>; body: string };
    return { ...json, data: null };
  }

  async fetchPublic(url: string): Promise<string> {
    let res: Response;
    try {
      res = await fetch(`${PROXY_BASE}/api/public-ics`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url }),
      });
    } catch (e) {
      throw new TransportError(`Relay nicht erreichbar: ${String(e)}`);
    }
    if (!res.ok) throw new TransportError(await readError(res));
    return ((await res.json()) as { text: string }).text;
  }

  async clearCookies(): Promise<void> {
    const sid = await this.sessionId();
    await fetch(`${PROXY_BASE}/api/cookies/clear`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sid }),
    }).catch(() => undefined);
  }

  async imapRecent(username: string, password: string, sinceTs: number, max: number): Promise<MailItem[]> {
    const res = await fetch(`${PROXY_BASE}/api/imap/recent`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password, sinceTs, max }),
    });
    if (!res.ok) throw new TransportError(await readError(res));
    return (await res.json()) as MailItem[];
  }
}
