// Open-Xchange App Suite HTTP API adapter (webmail.stud.hwr-berlin.de, OX 7.10).
// Login: POST /appsuite/api/login?action=login → session id + cookies.
// List:  GET  /appsuite/api/mail?action=all&folder=default0/INBOX&columns=…
// Body:  GET  /appsuite/api/mail?action=get&view=text&unseen=true (does not mark as read)

import { db } from "../db";
import { AuthError, session } from "../session";
import { transport } from "../transport";
import type { MailItem } from "../types";
import { cleanText, htmlToText, withQuery } from "../util";

export const OX_API = "https://webmail.stud.hwr-berlin.de/appsuite/api";
export const INBOX = "default0/INBOX";
// 600 id, 601 folder, 603 from, 607 subject, 610 received_date
const LIST_COLUMNS = "600,601,603,607,610";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

export class MailError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MailError";
  }
}

let loginInFlight: Promise<string> | null = null;

/** OX error codes after which a fresh login helps (expired session, lost/invalid secret cookie). */
const RELOGIN_CODE_RE = /^(SES|SVL)-/;

function parseJson(text: string): Json {
  try {
    return JSON.parse(text || "{}");
  } catch {
    throw new MailError("Webmail antwortet nicht mit JSON (Wartung oder falsche Adresse?)");
  }
}

function oxErrorText(v: Json): string {
  const code = typeof v.code === "string" ? v.code : "";
  if (code === "LGI-0006" || code === "LGI-0008") return "Benutzername oder Kennwort wird von Webmail abgelehnt";
  if (code === "LGI-0016") return "Webmail-Konto ist gesperrt oder nicht aktiviert";
  const msg = typeof v.error === "string" ? v.error.replace(/%\d\$s|%s/g, "") : "Anmeldung abgelehnt";
  return code ? `${msg} (${code})` : msg;
}

/** Login names to try: as entered, then with the student mail domain. */
function loginNames(username: string): string[] {
  const u = username.trim();
  return u.includes("@") ? [u] : [u, `${u}@stud.hwr-berlin.de`];
}

export function oxLogin(): Promise<string> {
  if (!loginInFlight) {
    loginInFlight = (async () => {
      const c = await session.credentials();
      let lastError = "Anmeldung abgelehnt";
      for (const name of loginNames(c.username)) {
        const res = await transport().request({
          method: "POST",
          url: `${OX_API}/login?action=login`,
          form: [
            ["name", name],
            ["password", c.password],
            ["client", "open-xchange-appsuite"],
            ["version", "7.10.6"],
            ["timeout", "20000"],
            ["staySignedIn", "true"],
            ["rampup", "false"],
          ],
          headers: { accept: "application/json" },
        });
        if (res.status >= 400) throw new MailError(`Webmail HTTP ${res.status}`);
        const v: Json = parseJson(res.body);
        if (typeof v.session === "string") {
          session.oxSession = v.session;
          return v.session as string;
        }
        lastError = oxErrorText(v);
        // Only a credential error is worth retrying with the other login name.
        if (!/^LGI-000[68]$/.test(String(v.code ?? ""))) break;
      }
      session.oxSession = null;
      throw new AuthError(`Webmail: ${lastError}`);
    })().finally(() => {
      loginInFlight = null;
    });
  }
  return loginInFlight;
}

async function apiGet(module: string, params: Array<[string, string]>): Promise<Json> {
  let retried = false;
  for (;;) {
    const sid = session.oxSession ?? (await oxLogin());
    const res = await transport().request({
      method: "GET",
      url: withQuery(`${OX_API}/${module}`, [...params, ["session", sid]]),
      headers: { accept: "application/json" },
    });
    if (res.status === 401 || res.status === 403) {
      if (!retried) {
        session.oxSession = null;
        retried = true;
        continue;
      }
      throw new MailError(`Webmail HTTP ${res.status}`);
    }
    if (res.status >= 400) throw new MailError(`Webmail HTTP ${res.status}`);
    const v: Json = parseJson(res.body);
    if (v.error !== undefined) {
      const code = typeof v.code === "string" ? v.code : "";
      if (RELOGIN_CODE_RE.test(code) && !retried) {
        session.oxSession = null;
        retried = true;
        continue;
      }
      throw new MailError(`${v.error_desc ?? v.error}${code ? ` (${code})` : ""}`);
    }
    return v.data;
  }
}

async function body(folder: string, id: string): Promise<string> {
  const data = await apiGet("mail", [
    ["action", "get"],
    ["folder", folder],
    ["id", id],
    ["view", "text"],
    ["unseen", "true"],
    ["max_size", "100000"],
  ]);
  const att = ((data?.attachments as Json[]) ?? []).find(
    (a) => typeof a.content_type === "string" && a.content_type.startsWith("text/") && typeof a.content === "string",
  );
  if (!att) return "";
  return String(att.content_type).includes("html") ? htmlToText(att.content) : normalizeBody(att.content);
}

const asString = (v: Json): string | null => (typeof v === "string" ? v : typeof v === "number" ? String(v) : null);

/**
 * The complete original message for the full view: HTML (already sanitised by Open-Xchange,
 * sanitised again before rendering) or plain text, without the size limit of the sync.
 */
export async function oxFullMessage(mailId: string): Promise<{ html: string | null; text: string | null }> {
  const m = /^ox:(.+)\/([^/]+)$/.exec(mailId);
  if (!m) throw new MailError("Keine Webmail-Nachricht");
  const data = await apiGet("mail", [
    ["action", "get"],
    ["folder", m[1]],
    ["id", m[2]],
    ["view", "html"],
    ["unseen", "true"],
  ]);
  const parts = ((data?.attachments as Json[]) ?? []).filter((a) => typeof a.content === "string" && typeof a.content_type === "string");
  const html = parts.find((a) => String(a.content_type).includes("html"));
  const text = parts.find((a) => String(a.content_type).startsWith("text/plain"));
  return { html: html ? String(html.content) : null, text: text ? String(text.content) : null };
}

/** Open-Xchange's text view escapes for HTML display (<br>, <a>, &#39;) – turn that into plain text. */
export function normalizeBody(text: string): string {
  return /<(br|p|div|a|span)\b|&#\d+;|&(amp|lt|gt|quot|nbsp|apos);/i.test(text) ? htmlToText(text) : cleanText(text);
}

/** Runs `fn` over `items` with at most `limit` requests in flight. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * Recent INBOX messages (newest first) received at or after `sinceTs`.
 * Bodies of messages already cached locally are reused, so a sync only downloads new mails.
 */
export async function oxRecent(sinceTs: number, max: number): Promise<MailItem[]> {
  const rows: Json[] =
    (await apiGet("mail", [
      ["action", "all"],
      ["folder", INBOX],
      ["columns", LIST_COLUMNS],
      ["sort", "610"],
      ["order", "desc"],
      ["limit", `0,${max}`],
    ])) ?? [];
  const heads = rows
    .filter((row): row is Json[] => Array.isArray(row))
    .map((row) => {
      const id = asString(row[0]);
      const folder = asString(row[1]);
      const receivedTs = Math.floor((typeof row[4] === "number" ? row[4] : Number(row[4]) || 0) / 1000);
      const pair: Json[] = Array.isArray(row[2]) && Array.isArray(row[2][0]) ? row[2][0] : [];
      return { id, folder, receivedTs, name: asString(pair[0]) ?? "", addr: asString(pair[1]) ?? "", subject: asString(row[3]) ?? "" };
    })
    .filter((h): h is typeof h & { id: string; folder: string } => !!h.id && !!h.folder && h.receivedTs >= sinceTs);

  const cached = new Map((await db.mails.where("source").equals("ox").toArray()).map((m) => [m.id, m.body]));
  return mapLimit(heads, 4, async (h): Promise<MailItem> => {
    const key = `ox:${h.folder}/${h.id}`;
    let text = normalizeBody(cached.get(key) ?? "");
    if (!text) {
      try {
        text = await body(h.folder, h.id);
      } catch (e) {
        console.warn(`Mail ${h.id} ohne Inhalt`, e);
      }
    }
    return {
      id: key,
      source: "ox",
      sender: h.name || h.addr,
      senderAddr: h.addr,
      subject: h.subject,
      receivedTs: h.receivedTs,
      body: text,
      url: `https://webmail.stud.hwr-berlin.de/appsuite/#!!&app=io.ox/mail&folder=${encodeURIComponent(h.folder)}&id=${encodeURIComponent(`${h.folder}/${h.id}`)}`,
      courseName: null,
    };
  });
}

/** Diagnostics for the settings page: checks Webmail login and the inbox listing. */
export async function oxCheck(): Promise<string> {
  session.oxSession = null;
  await oxLogin();
  const rows: Json[] = (await apiGet("mail", [["action", "all"], ["folder", INBOX], ["columns", "600"], ["limit", "0,5"]])) ?? [];
  return `Webmail verbunden – Posteingang lesbar (${rows.length} neueste Nachricht${rows.length === 1 ? "" : "en"} geprüft)`;
}

// ------------------------------------------------------------------ compose / send

export interface OutgoingMail {
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  /** HTML body (rich editor) – plain text is derived by Open-Xchange. */
  html: string;
  plain: boolean;
  files: Array<{ name: string; type: string; data: Uint8Array }>;
  /** "folder/id" of the mail answered or forwarded. */
  msgref?: string;
  sendtype?: 0 | 1 | 2;
}

const addrList = (xs: string[]) => xs.filter(Boolean).map((a) => {
  const m = /^(.*?)\s*<([^>]+)>$/.exec(a.trim());
  return m ? [m[1].replace(/^"|"$/g, ""), m[2]] : [null, a.trim()];
});

/** Prepared reply/forward from Open-Xchange (recipients, "Re:"/"Fwd:" subject, quoted body). */
export async function oxPrepare(mailId: string, kind: "reply" | "replyall" | "forward"): Promise<{ to: string[]; cc: string[]; subject: string; html: string; msgref: string }> {
  const m = /^ox:(.+)\/([^/]+)$/.exec(mailId);
  if (!m) throw new MailError("Keine Webmail-Nachricht");
  const action = kind === "forward" ? "forward" : "reply";
  const params: Array<[string, string]> = [["action", action], ["folder", m[1]], ["id", m[2]], ["view", "html"]];
  if (kind === "replyall") params[0] = ["action", "replyall"];
  const d: Json = await apiGet("mail", params);
  const fmt = (list: Json): string[] =>
    (Array.isArray(list) ? list : []).map((p: Json) => (Array.isArray(p) ? (p[0] ? `${p[0]} <${p[1]}>` : String(p[1] ?? "")) : "")).filter(Boolean);
  const part = ((d?.attachments as Json[]) ?? []).find((a) => typeof a.content === "string");
  return { to: fmt(d?.to), cc: fmt(d?.cc), subject: String(d?.subject ?? ""), html: part ? String(part.content) : "", msgref: `${m[1]}/${m[2]}` };
}

/** Sends (or with `draft` saves in Entwürfe) via Open-Xchange; the server files sent mails in "Gesendet". */
export async function oxSend(mail: OutgoingMail, draft = false): Promise<void> {
  const c = await session.credentials();
  const own = c.username.includes("@") ? c.username : `${c.username}@stud.hwr-berlin.de`;
  const json: Json = {
    from: [[null, own]],
    to: addrList(mail.to),
    cc: addrList(mail.cc),
    bcc: addrList(mail.bcc),
    subject: mail.subject,
    priority: "3",
    attachments: [{ content_type: mail.plain ? "text/plain" : "ALTERNATIVE", content: mail.html }],
    ...(mail.msgref ? { msgref: mail.msgref, sendtype: mail.sendtype ?? 1 } : {}),
    ...(draft ? { flags: 4 } : {}),
  };
  let retried = false;
  for (;;) {
    const sid = session.oxSession ?? (await oxLogin());
    const res = await transport().request({
      method: "POST",
      url: withQuery(`${OX_API}/mail`, [["action", "new"], ["force_json_response", "true"], ["session", sid]]),
      multipart: [
        { name: "json_0", value: JSON.stringify(json) },
        ...mail.files.map((f, i) => ({ name: `file_${i}`, filename: f.name, type: f.type || "application/octet-stream", data: f.data })),
      ],
      headers: { accept: "application/json" },
    });
    const v: Json = parseJson(res.body);
    const code = typeof v?.code === "string" ? v.code : "";
    if (!retried && (res.status === 401 || res.status === 403 || RELOGIN_CODE_RE.test(code))) {
      session.oxSession = null;
      retried = true;
      continue;
    }
    if (res.status >= 400) throw new MailError(`Webmail HTTP ${res.status}`);
    if (v?.error !== undefined) throw new MailError(`${v.error_desc ?? v.error}${code ? ` (${code})` : ""}`);
    return;
  }
}

/** Latest sent mails (folder from the Open-Xchange defaults). */
export async function oxSent(max = 30): Promise<Array<{ id: string; to: string; subject: string; ts: number }>> {
  const folders: Json = await apiGet("config/modules/mail/defaultFolder", []);
  const sent = typeof folders?.sent === "string" ? folders.sent : "default0/Sent";
  const rows: Json[] = (await apiGet("mail", [["action", "all"], ["folder", sent], ["columns", "600,601,604,607,610"], ["sort", "610"], ["order", "desc"], ["limit", `0,${max}`]])) ?? [];
  return rows.filter(Array.isArray).map((r: Json[]) => {
    const p: Json[] = Array.isArray(r[2]) && Array.isArray(r[2][0]) ? r[2][0] : [];
    return { id: `ox:${r[1]}/${r[0]}`, to: String(p[0] || p[1] || ""), subject: String(r[3] ?? ""), ts: Math.floor(Number(r[4] ?? 0) / 1000) };
  });
}
