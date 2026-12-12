// HWR App 24/7 device sync on Cloudflare Workers + D1. Same API as proxy/server.js › /api/sync/*:
// devices register with their HWR login (checked once against Moodle, never stored) and get a
// bearer token; state is a key/value map, last writer wins per key by client timestamp.

const MAX_BODY = 4 * 1024 * 1024;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 HWR-App-Sync/1";
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, PATCH, DELETE, OPTIONS",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-max-age": "86400",
};

class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...CORS } });
const clip = (v, n) => String(v ?? "").slice(0, n);

async function sha256(s) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function newToken() {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function readJson(req) {
  const text = await req.text();
  if (text.length > MAX_BODY) throw new HttpError(413, "Sync-Daten zu groß");
  try {
    return JSON.parse(text || "{}");
  } catch {
    throw new HttpError(400, "Ungültiges JSON");
  }
}

async function rateLimit(db, key, max, windowMs) {
  const now = Date.now();
  const row = await db.prepare("SELECT start, n FROM attempts WHERE k = ?").bind(key).first();
  if (!row || now - row.start > windowMs) {
    await db.prepare("INSERT OR REPLACE INTO attempts (k, start, n) VALUES (?, ?, 1)").bind(key, now).run();
    return;
  }
  if (row.n + 1 > max) throw new HttpError(429, "Zu viele Versuche – bitte später erneut");
  await db.prepare("UPDATE attempts SET n = n + 1 WHERE k = ?").bind(key).run();
}

/** HWR login check via Moodle's login form (redirect to testsession/dashboard = success). */
async function verifyMoodleLogin(username, password) {
  const url = "https://moodle.hwr-berlin.de/login/index.php";
  const r1 = await fetch(url, { redirect: "manual", headers: { "user-agent": UA } });
  const cookie = (r1.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  const token = (await r1.text()).match(/name="logintoken"\s+value="([^"]+)"/)?.[1];
  const form = new URLSearchParams({ anchor: "", username, password });
  if (token) form.set("logintoken", token);
  const r2 = await fetch(url, {
    method: "POST",
    redirect: "manual",
    headers: { "user-agent": UA, "content-type": "application/x-www-form-urlencoded", cookie },
    body: form,
  });
  const loc = r2.headers.get("location") ?? "";
  return r2.status >= 300 && r2.status < 400 && (loc.includes("testsession=") || !loc.includes("/login/index.php"));
}

const publicDevice = (d, selfId) => ({
  id: d.id, name: d.name, os: d.os, createdAt: d.created_at, lastSeen: d.last_seen, lastSync: d.last_sync, current: d.id === selfId,
});

async function authDevice(req, db) {
  const m = /^Bearer\s+([A-Za-z0-9_-]{20,})$/.exec(req.headers.get("authorization") ?? "");
  const device = m ? await db.prepare("SELECT * FROM devices WHERE token_hash = ?").bind(await sha256(m[1])).first() : null;
  if (!device) throw new HttpError(401, "Dieses Gerät ist nicht (mehr) angemeldet", { revoked: true });
  device.last_seen = Date.now();
  await db.prepare("UPDATE devices SET last_seen = ? WHERE id = ?").bind(device.last_seen, device.id).run();
  return device;
}

async function handle(req, env) {
  const db = env.DB;
  const { pathname } = new URL(req.url);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (pathname === "/api/sync/health") return json(200, { ok: true, service: "hwr-app-sync", time: Date.now() });

  if (req.method === "POST" && pathname === "/api/sync/register") {
    await rateLimit(db, `reg:${req.headers.get("cf-connecting-ip") ?? "?"}`, 10, 10 * 60_000);
    const { username, password, name, os } = await readJson(req);
    if (!username || !password) throw new HttpError(400, "Zugangsdaten fehlen");
    if (!(await verifyMoodleLogin(String(username), String(password)))) throw new HttpError(403, "HWR-Anmeldung fehlgeschlagen");
    const user = String(username).trim().toLowerCase();
    const token = newToken();
    const now = Date.now();
    const id = crypto.randomUUID();
    await db.batch([
      db.prepare("INSERT OR IGNORE INTO accounts (user, rev) VALUES (?, 0)").bind(user),
      db.prepare("INSERT INTO devices (id, user, token_hash, name, os, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(id, user, await sha256(token), clip(name, 60) || "Gerät", clip(os, 60), now, now),
    ]);
    return json(200, { deviceId: id, token });
  }

  const device = await authDevice(req, db);

  if (req.method === "GET" && pathname === "/api/sync/devices") {
    const { results } = await db.prepare("SELECT * FROM devices WHERE user = ? ORDER BY created_at").bind(device.user).all();
    return json(200, results.map((d) => publicDevice(d, device.id)));
  }
  if (req.method === "PATCH" && pathname === "/api/sync/devices/self") {
    const { name, os } = await readJson(req);
    if (name) device.name = clip(name, 60);
    if (os) device.os = clip(os, 60);
    await db.prepare("UPDATE devices SET name = ?, os = ? WHERE id = ?").bind(device.name, device.os, device.id).run();
    return json(200, publicDevice(device, device.id));
  }
  const del = pathname.match(/^\/api\/sync\/devices\/([0-9a-f-]{36})$/);
  if (req.method === "DELETE" && del) {
    const r = await db.prepare("DELETE FROM devices WHERE id = ? AND user = ?").bind(del[1], device.user).run();
    if (!r.meta.changes) throw new HttpError(404, "Gerät nicht gefunden");
    return json(200, { ok: true });
  }
  if (req.method === "POST" && pathname === "/api/sync/exchange") {
    const { since, changes } = await readJson(req);
    const entries = Object.entries(changes ?? {}).filter(
      ([k, e]) => /^[a-z0-9_]{1,64}$/.test(k) && e && typeof e === "object",
    );
    let rev = (await db.prepare("SELECT rev FROM accounts WHERE user = ?").bind(device.user).first())?.rev ?? 0;
    if (entries.length) {
      rev = (await db.prepare("UPDATE accounts SET rev = rev + 1 WHERE user = ? RETURNING rev").bind(device.user).first()).rev;
      await db.batch(
        entries.map(([k, e]) =>
          db
            .prepare(
              `INSERT INTO state (user, key, v, ts, rev, by) VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT (user, key) DO UPDATE SET v = excluded.v, ts = excluded.ts, rev = excluded.rev, by = excluded.by
               WHERE excluded.ts > state.ts`,
            )
            .bind(device.user, k, e.v === null || e.v === undefined ? null : String(e.v), Number(e.ts) || 0, rev, device.id),
        ),
      );
    }
    await db.prepare("UPDATE devices SET last_sync = ? WHERE id = ?").bind(Date.now(), device.id).run();
    // Newer entries from other devices, plus the current value of every key this device sent
    // (so a change that lost against a newer one is corrected right away).
    const sent = entries.map(([k]) => k);
    const { results } = await db
      .prepare(`SELECT key, v, ts, rev, by FROM state WHERE user = ? AND ((rev > ? AND by != ?) OR key IN (${sent.map(() => "?").join(",") || "''"}))`)
      .bind(device.user, Number(since) || 0, device.id, ...sent)
      .all();
    const out = {};
    const sentTs = Object.fromEntries(entries.map(([k, e]) => [k, Number(e.ts) || 0]));
    for (const r of results) {
      const fromOthers = r.by !== device.id && r.rev > (Number(since) || 0);
      if (fromOthers || (r.key in sentTs && r.ts > sentTs[r.key])) out[r.key] = { v: r.v, ts: r.ts };
    }
    return json(200, { rev, changes: out });
  }
  throw new HttpError(404, "Unbekannter Endpunkt");
}

export default {
  async fetch(req, env) {
    try {
      return await handle(req, env);
    } catch (e) {
      if (e instanceof HttpError) return json(e.status, { error: e.message, ...(e.extra ?? {}) });
      console.error(e);
      return json(500, { error: "Interner Fehler des Sync-Servers" });
    }
  },
};
