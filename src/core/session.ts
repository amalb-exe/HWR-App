// HWR session manager on top of the Transport: Moodle form login, sesskey handling and
// automatic re-authentication when a request lands on the login page or returns 401.

import { loadCredentials } from "./credentials";
import { transport, TransportError, type HttpRequest, type HttpResponse } from "./transport";
import type { Credentials } from "./types";
import {
  contentDispositionFilename,
  extractLoginError,
  extractLogintoken,
  extractSesskey,
  filenameFromUrl,
  withQuery,
} from "./util";

export const MOODLE_BASE = "https://moodle.hwr-berlin.de";

export class AuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthError";
  }
}

export interface Download {
  finalUrl: string;
  filename: string | null;
  contentType: string;
  data: Uint8Array;
}

export function isLoginUrl(url: string): boolean {
  return url.includes("/login/index.php");
}

class HwrSession {
  sesskey: string | null = null;
  wsToken: string | null = null;
  wsUnavailable = false;
  oxSession: string | null = null;
  private loginInFlight: Promise<string> | null = null;

  reset(): void {
    this.sesskey = null;
    this.wsToken = null;
    this.wsUnavailable = false;
    this.oxSession = null;
  }

  async credentials(): Promise<Credentials> {
    const c = await loadCredentials();
    if (!c) throw new AuthError("Nicht angemeldet");
    return c;
  }

  /** Moodle form login. Concurrent callers share one login round-trip. */
  moodleLogin(): Promise<string> {
    if (!this.loginInFlight) {
      this.loginInFlight = this.doLogin().finally(() => {
        this.loginInFlight = null;
      });
    }
    return this.loginInFlight;
  }

  private async doLogin(): Promise<string> {
    const creds = await this.credentials();
    const t = transport();
    const loginUrl = `${MOODLE_BASE}/login/index.php`;
    const page = await t.request({ method: "GET", url: loginUrl });
    const form: Array<[string, string]> = [
      ["anchor", ""],
      ["username", creds.username],
      ["password", creds.password],
    ];
    const token = extractLogintoken(page.body);
    if (token) form.push(["logintoken", token]);

    const res = await t.request({ method: "POST", url: loginUrl, form });
    if (isLoginUrl(res.url)) {
      throw new AuthError(extractLoginError(res.body) ?? "Benutzername oder Kennwort ist falsch.");
    }
    let key = extractSesskey(res.body);
    if (!key) {
      const dash = await t.request({ method: "GET", url: `${MOODLE_BASE}/my/` });
      key = extractSesskey(dash.body);
    }
    if (!key) throw new AuthError("Moodle-Sitzung konnte nicht bestätigt werden.");
    this.sesskey = key;
    return key;
  }

  /** Sends a Moodle request, re-logging in once if the session expired. */
  async send(req: HttpRequest): Promise<HttpResponse> {
    const t = transport();
    let relogged = false;
    for (;;) {
      const res = await t.request(req);
      if (res.status === 401 || isLoginUrl(res.url)) {
        if (relogged) throw new AuthError("Moodle-Sitzung konnte nicht erneuert werden.");
        await this.moodleLogin();
        relogged = true;
        continue;
      }
      if (res.status >= 400) throw new TransportError(`HTTP ${res.status} für ${req.url}`);
      if (req.responseType !== "bytes") {
        const k = extractSesskey(res.body);
        if (k) this.sesskey = k;
      }
      return res;
    }
  }

  async get(url: string, query: Array<[string, string]> = []): Promise<{ url: string; body: string }> {
    const res = await this.send({ method: "GET", url: withQuery(url, query) });
    return { url: res.url, body: res.body };
  }

  async postForm(url: string, form: Array<[string, string]>): Promise<{ url: string; body: string }> {
    const res = await this.send({ method: "POST", url, form });
    return { url: res.url, body: res.body };
  }

  async download(url: string, authenticated = true): Promise<Download> {
    const req: HttpRequest = { method: "GET", url, responseType: "bytes" };
    const res = authenticated ? await this.send(req) : await transport().request(req);
    if (res.status >= 400) throw new TransportError(`HTTP ${res.status} beim Download`);
    const contentType = (res.headers["content-type"] ?? "application/octet-stream").split(";")[0].trim();
    return {
      finalUrl: res.url,
      filename: contentDispositionFilename(res.headers["content-disposition"]) ?? filenameFromUrl(res.url),
      contentType,
      data: res.data ?? new Uint8Array(),
    };
  }

  /** Text GET; Moodle URLs use the session, other HWR URLs a plain request. */
  async fetchText(url: string): Promise<string> {
    if (url.startsWith(MOODLE_BASE)) return (await this.get(url)).body;
    const res = await transport().request({ method: "GET", url });
    if (res.status >= 400) throw new TransportError(`HTTP ${res.status} für ${url}`);
    return res.body;
  }

  async currentSesskey(): Promise<string> {
    if (this.sesskey) return this.sesskey;
    await this.get(`${MOODLE_BASE}/my/`);
    if (this.sesskey) return this.sesskey;
    return this.moodleLogin();
  }
}

export const session = new HwrSession();
