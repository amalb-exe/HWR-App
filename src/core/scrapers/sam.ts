// S.A.M. – HWR Berlin student portal (academyFIVE / Simovative), https://sam.hwr-berlin.de
// Login: POST /ajax/{pageId}/LoginResponsive/LoginHandler (same HWR account). Protected pages
// answer 401 → one automatic re-login. All pages share one markup system (nav tabs with badges,
// list-group items, "table-update" tables with data-column cells, simo-pagination, filter forms,
// sections separated by <a name="…"> anchors); this module turns any page into structured data.

import { getSetting } from "../db";
import { attr, parseHtml, selectSafe, textOf, type El } from "../html";
import { AuthError, session } from "../session";
import { transport } from "../transport";
import { absolutize, collapse } from "../util";

export const SAM_BASE = "https://sam.hwr-berlin.de";

export interface SamLink {
  label: string;
  href: string;
}
export interface SamCell {
  text: string;
  href: string | null;
}
export interface SamTable {
  columns: Array<{ key: string; label: string }>;
  rows: Array<{ cells: SamCell[]; href: string | null }>;
}
export interface SamItem {
  /** Tab pane the item belongs to (e.g. "meetings", "messages"), null outside tabs. */
  group: string | null;
  title: string;
  meta: string;
  html: string;
  href: string | null;
  linkLabel: string | null;
}
export interface SamTab {
  id: string;
  label: string;
  count: number | null;
}
export interface SamField {
  name: string;
  label: string;
  kind: "select" | "text" | "checkbox";
  multiple: boolean;
  options: Array<{ value: string; label: string; selected: boolean }>;
  value: string;
}
export interface SamPage {
  url: string;
  title: string;
  loginRequired: boolean;
  nav: SamLink[];
  tabs: SamTab[];
  items: SamItem[];
  /** Empty-state texts per tab ("Es wurden keine Termine gefunden"). */
  empty: Array<{ group: string | null; text: string }>;
  tables: SamTable[];
  pagination: {
    count: number | null;
    pages: Array<{ label: string; href: string | null; active: boolean }>;
    /** "Ergebnisse pro Seite" choices. */
    sizes: Array<{ label: string; href: string | null }>;
  } | null;
  filters: { action: string; fields: SamField[] } | null;
  sections: Array<{ title: string; html: string }>;
}

const abs = (href: string | null | undefined, base: string) => {
  const u = absolutize(base, href ?? null);
  return u && !/^javascript:/i.test(u) ? u : null;
};
const hasText = (html: string) => collapse(parseHtml(html).text.replace(/ /g, " ")).length > 0;

function parseItem(el: El, group: string | null, base: string): SamItem | { empty: string } {
  const body = el.querySelector(".media-body") ?? el;
  const heading = body.querySelector(".media-heading") ?? body.querySelector("h4") ?? body.querySelector("h3");
  const metaEl = body.querySelectorAll("p").find((p) => /\||\d{1,2}\.\d{1,2}\.\d{2,4}/.test(p.text) && p.text.length < 160);
  const link = body.querySelector("a.btn") ?? el.querySelector("a.btn") ?? body.querySelectorAll("a[href]").at(-1);
  const title = heading ? textOf(heading) : "";
  const meta = metaEl ? textOf(metaEl) : "";
  if (!title && !meta && el.querySelector(".text-center")) return { empty: textOf(el) };
  let html = body.innerHTML;
  for (const drop of [heading, metaEl, link]) if (drop) html = html.replace(drop.outerHTML, "");
  return {
    group,
    title: title || textOf(body).slice(0, 80),
    meta,
    html: hasText(html) ? html : "",
    href: link ? abs(attr(link, "href"), base) : null,
    linkLabel: link ? textOf(link) || null : null,
  };
}

function parseTable(table: El, base: string): SamTable | null {
  const headRow = table.querySelector("thead tr") ?? table.querySelectorAll("tr").find((tr) => tr.querySelector("th"));
  const headCells = headRow ? headRow.querySelectorAll("td, th") : [];
  const columns = headCells.map((c, i) => ({ key: attr(c, "data-column") ?? `c${i}`, label: textOf(c) }));
  const bodyRows = (table.querySelector("tbody")?.querySelectorAll("tr") ?? table.querySelectorAll("tr")).filter((tr) => tr !== headRow);
  const rows = bodyRows
    .map((tr) => {
      const cells = tr.querySelectorAll("td, th").map((td) => {
        const a = td.querySelector("a[href]");
        return { text: collapse(td.text.replace(/ /g, " ")), href: a ? abs(attr(a, "href"), base) : null };
      });
      return { cells, href: cells.find((c) => c.href)?.href ?? null };
    })
    .filter((r) => r.cells.some((c) => c.text));
  if (rows.length === 0 && columns.length === 0) return null;
  const width = Math.max(columns.length, ...rows.map((r) => r.cells.length));
  for (let i = columns.length; i < width; i++) columns.push({ key: `c${i}`, label: "" });
  return { columns, rows };
}

/** First GET form with filter fields. Forms are cut out of the source text: on large pages the
 *  lenient parser drops <form> elements (their fields stay), so they are parsed on their own. */
function parseFilters(html: string, base: string): SamPage["filters"] {
  for (const m of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
    if (!/\bmethod\s*=\s*["']?get/i.test(m[1])) continue;
    const form = parseHtml(m[2]);
    if (form.querySelector("#username-input") || !form.querySelector("select, input[type=text], input[type=search]")) continue;
    const fields = formFields(form);
    const action = /\baction\s*=\s*["']([^"']*)["']/i.exec(m[1])?.[1] ?? "";
    if (fields.length) return { action: (action && abs(action, base)) || base, fields };
  }
  return null;
}

function formFields(form: El): SamField[] {
  const fields: SamField[] = [];
  for (const s of form.querySelectorAll("select[name]")) {
    const options = s.querySelectorAll("option").map((o) => ({ value: attr(o, "value") ?? textOf(o), label: textOf(o), selected: o.hasAttribute("selected") }));
    fields.push({
      name: attr(s, "name")!,
      label: attr(s, "title") ?? options.find((o) => o.value === "")?.label ?? attr(s, "name")!,
      kind: "select",
      multiple: s.hasAttribute("multiple"),
      options: options.filter((o) => o.label),
      value: options.find((o) => o.selected)?.value ?? "",
    });
  }
  for (const i of form.querySelectorAll("input[name]")) {
    const type = (attr(i, "type") ?? "text").toLowerCase();
    if (type === "hidden" || type === "submit") continue;
    const name = attr(i, "name")!;
    if (type === "checkbox") fields.push({ name, label: attr(i, "title") ?? name, kind: "checkbox", multiple: false, options: [], value: i.hasAttribute("checked") ? attr(i, "value") ?? "1" : "" });
    else if (type === "text" || type === "search") fields.push({ name, label: attr(i, "placeholder") ?? "Suche", kind: "text", multiple: false, options: [], value: attr(i, "value") ?? "" });
  }
  return fields;
}

const ARROWS: Array<[RegExp, string]> = [
  [/chevrons-right|angle-double-right|fast-forward/, "»"],
  [/chevrons-left|angle-double-left|fast-backward/, "«"],
  [/chevron-right|angle-right/, "›"],
  [/chevron-left|angle-left/, "‹"],
];

/** Splits <main> into the sections that follow <a name="…"> anchors (Update, Hinweise, …). */
function parseSections(main: El): SamPage["sections"] {
  const out: SamPage["sections"] = [];
  let current: { title: string; html: string } | null = null;
  for (const node of main.childNodes) {
    const el = node as El;
    if (el.rawTagName?.toLowerCase() === "a" && attr(el, "name") && !attr(el, "href")) {
      current = { title: attr(el, "name")!, html: "" };
      out.push(current);
      continue;
    }
    if (current && el.rawTagName?.toLowerCase() === "section" && !el.classList?.contains("news") && !el.classList?.contains("login")) {
      current.html += el.innerHTML.replace(/<picture\b[\s\S]*?<\/picture>|<img\b[^>]*>/gi, "");
    }
  }
  // Sections holding tables, lists, tabs or forms are already shown in structured form.
  return out.filter((s) => hasText(s.html) && !/<table|list-group|nav-tabs|simo-pagination|<form/i.test(s.html));
}

export function parseSamPage(html: string, url: string): SamPage {
  const doc = parseHtml(html);
  // <main> is parsed on its own for the same reason as the forms (see parseFilters).
  const mainHtml = /<main\b[^>]*>([\s\S]*)<\/main>/i.exec(html)?.[1];
  const main = mainHtml != null ? parseHtml(mainHtml) : (doc.querySelector("body") ?? doc);
  const loginRequired = !!doc.querySelector("#username-input") && !doc.querySelector('a[href*="logout"]');

  const navSeen = new Set<string>();
  const nav: SamLink[] = [];
  for (const a of selectSafe(doc, "nav a[href], header a[href], .navbar a[href], .dropdown-menu a[href]")) {
    const href = abs(attr(a, "href"), url);
    const label = textOf(a);
    if (!href || !label || !href.startsWith(SAM_BASE) || href.includes("#") || navSeen.has(href)) continue;
    navSeen.add(href);
    nav.push({ label, href });
  }

  const tabs: SamTab[] = selectSafe(main, "ul.nav-tabs li a").map((a) => {
    const id = attr(a, "aria-controls") ?? (attr(a, "href") ?? "").split("#")[1] ?? "";
    const badge = a.querySelector(".badge");
    const heading = a.querySelector("h3");
    const count = badge ? Number.parseInt(textOf(badge), 10) : NaN;
    return { id, label: heading ? textOf(heading) : textOf(a).replace(/\s*\d+$/, ""), count: Number.isFinite(count) ? count : null };
  });

  const items: SamItem[] = [];
  const empty: SamPage["empty"] = [];
  const panes = selectSafe(main, ".tab-pane[id]");
  const inPane = new Set<El>();
  for (const pane of panes) {
    for (const li of pane.querySelectorAll(".list-group-item")) {
      inPane.add(li);
      const r = parseItem(li, attr(pane, "id"), url);
      if ("empty" in r) empty.push({ group: attr(pane, "id"), text: r.empty });
      else items.push(r);
    }
  }
  for (const li of selectSafe(main, ".list-group-item")) {
    if (inPane.has(li)) continue;
    const r = parseItem(li, null, url);
    if ("empty" in r) empty.push({ group: null, text: r.empty });
    else items.push(r);
  }

  const tables = selectSafe(main, "table")
    .map((t) => parseTable(t, url))
    .filter((t): t is SamTable => !!t);

  const pagEl = main.querySelector(".simo-pagination");
  const pagination = pagEl
    ? {
        count: Number.parseInt(textOf(pagEl.querySelector(".paginator-count") ?? pagEl), 10) || null,
        pages: selectSafe(pagEl, pagEl.querySelector(".simo-pagination__pages") ? ".simo-pagination__pages li a" : "ul li a").map((a) => ({
          label: textOf(a) || ARROWS.find(([re]) => re.test(a.innerHTML))?.[1] || "…",
          href: abs(attr(a, "href"), url),
          active: (attr(a, "class") ?? "").includes("active"),
        })),
        sizes: selectSafe(pagEl, ".simo-pagination__results li a").map((a) => ({ label: textOf(a), href: abs(attr(a, "href"), url) })),
      }
    : null;

  let sections = parseSections(main);
  if (sections.length === 0 && tables.length === 0 && items.length === 0) {
    const h1 = main.querySelector("h1");
    sections = hasText(main.innerHTML) ? [{ title: h1 ? textOf(h1) : "", html: main.innerHTML }] : [];
  }
  const h1 = main.querySelector("h1");
  const title = h1 ? textOf(h1) : collapse(doc.querySelector("title")?.text ?? "S.A.M.");
  return { url, title, loginRequired, nav, tabs, items, empty, tables, pagination, filters: parseFilters(mainHtml ?? html, url), sections };
}

// ------------------------------------------------------------------ session

let loginInFlight: Promise<void> | null = null;

/** Logs in with the HWR account (or a different S.A.M. user name from the settings). */
export function samLogin(): Promise<void> {
  if (!loginInFlight) {
    loginInFlight = (async () => {
      const c = await session.credentials();
      const username = (await getSetting("sam_username"))?.trim() || c.username;
      const t = transport();
      const home = await t.request({ method: "GET", url: `${SAM_BASE}/` });
      const hidden = (id: string) => new RegExp(`id="${id}"[^>]*value="([^"]*)"`).exec(home.body)?.[1] ?? "1";
      const res = await t.request({
        method: "POST",
        url: `${SAM_BASE}/ajax/${encodeURIComponent(hidden("page-id"))}/LoginResponsive/LoginHandler`,
        form: [
          ["domain-id", hidden("domain-id")],
          ["password", c.password],
          ["username", username],
          ["permanent-login", "1"],
        ],
        headers: { "x-requested-with": "XMLHttpRequest", accept: "*/*" },
      });
      if (res.status === 400 || res.status === 403) throw new AuthError("S.A.M.: Benutzername oder Kennwort wurde abgelehnt");
      if (res.status >= 400) throw new Error(`S.A.M.-Anmeldung fehlgeschlagen (HTTP ${res.status})`);
    })().finally(() => {
      loginInFlight = null;
    });
  }
  return loginInFlight;
}

/** Loads and parses a S.A.M. page; logs in automatically when the session is missing. */
export async function samFetch(pathOrUrl: string): Promise<SamPage> {
  const url = absolutize(`${SAM_BASE}/`, pathOrUrl) ?? `${SAM_BASE}/`;
  if (!url.startsWith(SAM_BASE)) throw new Error("Nur Seiten von sam.hwr-berlin.de");
  for (let attempt = 0; ; attempt++) {
    const res = await transport().request({ method: "GET", url });
    const needsLogin = res.status === 401 || (res.status < 400 && res.body.includes('id="username-input"') && !res.body.includes("logout"));
    if (needsLogin) {
      if (attempt > 0) throw new AuthError("S.A.M.: Anmeldung nicht möglich");
      await samLogin();
      continue;
    }
    if (res.status >= 400) throw new Error(`S.A.M.: HTTP ${res.status}`);
    return parseSamPage(res.body, res.url || url);
  }
}

export async function samLogout(): Promise<void> {
  await transport()
    .request({ method: "GET", url: `${SAM_BASE}/?logout` })
    .catch(() => undefined);
}
