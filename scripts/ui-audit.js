/* Dev-only UI audit: DOM geometry, touch targets, layering, scroll nesting and contrast.
 * Run in the dev server's page (npm run dev), e.g. after resizing the viewport:
 *   const a = await import("/scripts/ui-audit.js"); await a.run();
 * Returns { label: { issueType: [details…] } } for every view / modal step; empty objects mean clean. */

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const INTERACTIVE = 'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], summary';

function desc(el) {
  const cls = typeof el.className === "string" ? el.className : el.className?.baseVal || "";
  const text = (el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.textContent || "").trim().replace(/\s+/g, " ");
  return `${el.tagName.toLowerCase()}.${cls.split(" ").filter(Boolean).slice(0, 4).join(".")} "${text.slice(0, 32)}"`;
}

function shown(el) {
  const r = el.getBoundingClientRect();
  if (r.width <= 1 || r.height <= 1) return null;
  for (let p = el; p; p = p.parentElement) {
    const cs = getComputedStyle(p);
    if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") return null;
  }
  return r;
}

/** Nearest ancestor that clips horizontally; null when an x-scroller comes first (content is reachable). */
function clipper(el) {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const o = getComputedStyle(p).overflowX;
    if (o === "auto" || o === "scroll") return null;
    if (o === "hidden" || o === "clip") return p;
  }
  return null;
}

function rgba(s) {
  const m = s.match(/rgba?\(([^)]+)\)/);
  if (!m) {
    const o = s.match(/oklch|oklab|color\(/) ? s : null;
    return o ? toRgbViaCanvas(o) : [0, 0, 0, 0];
  }
  const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  return [p[0], p[1], p[2], p[3] ?? 1];
}

let ctx;
function toRgbViaCanvas(color) {
  ctx ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const d = ctx.getImageData(0, 0, 1, 1).data;
  return [d[0], d[1], d[2], d[3] / 255];
}

const over = (top, bottom) => {
  const a = top[3] + bottom[3] * (1 - top[3]);
  if (!a) return [0, 0, 0, 0];
  return [0, 1, 2].map((i) => (top[i] * top[3] + bottom[i] * bottom[3] * (1 - top[3])) / a).concat(a);
};
const lum = ([r, g, b]) => {
  const c = [r, g, b].map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};

function background(el) {
  const layers = [];
  for (let p = el; p; p = p.parentElement) {
    if (getComputedStyle(p).backgroundImage !== "none" && !p.classList.contains("app-bg")) return null;
    const bg = rgba(getComputedStyle(p).backgroundColor);
    if (bg[3] > 0) layers.push(bg);
    if (bg[3] >= 0.99) break;
  }
  let base = document.documentElement.classList.contains("dark") ? [11, 11, 13, 1] : [242, 243, 247, 1];
  for (const l of layers.reverse()) base = over(l, base);
  return base;
}

function contrast(el) {
  const cs = getComputedStyle(el);
  let fg = rgba(cs.color);
  let op = 1;
  for (let p = el; p; p = p.parentElement) op *= Number(getComputedStyle(p).opacity);
  const bg = background(el);
  if (!bg) return 21;
  fg = over([fg[0], fg[1], fg[2], fg[3] * op], bg);
  const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}

/** Centre of r lies inside every scrolling/clipping ancestor (i.e. it is actually on screen). */
function inScrollView(el, r) {
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const cs = getComputedStyle(p);
    if (cs.overflowY === "visible" && cs.overflowX === "visible") continue;
    const c = p.getBoundingClientRect();
    if (x < c.left || x > c.right || y < c.top || y > c.bottom) return false;
  }
  return true;
}

/** Content dimmed on purpose (disabled sections, past lectures) is exempt from the contrast rule. */
function dimmed(el) {
  let op = 1;
  for (let p = el.parentElement; p; p = p.parentElement) op *= Number(getComputedStyle(p).opacity);
  return op <= 0.65;
}

export function auditPage() {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const mobile = vw < 768;
  const issues = {};
  const add = (type, detail) => (issues[type] ??= []).length < 12 && issues[type].push(detail);

  const doc = document.documentElement;
  if (doc.scrollWidth > vw + 1) add("page-overflow-x", `${doc.scrollWidth}px > ${vw}px`);
  for (const s of document.querySelectorAll("main, .scroll-area")) {
    // .scroll-area pins scrollLeft to 0 (main.tsx); up to 14 px come from expanded ::after hit areas.
    const slack = s.classList.contains("scroll-area") ? 14 : 1;
    if (s.scrollWidth > s.clientWidth + slack && getComputedStyle(s).overflowX !== "visible") add("scroller-overflow-x", `${desc(s)} ${s.scrollWidth}>${s.clientWidth}`);
  }

  const dialog = [...document.querySelectorAll("body > div")].find((d) => /z-\[60\]/.test(d.className) && d.children.length);
  const root = dialog ?? document.body;
  const seenContrast = new Set();

  for (const el of root.querySelectorAll("*")) {
    if (el.closest("[data-audit-skip], svg")) continue;
    const r = shown(el);
    if (!r) continue;
    const cs = getComputedStyle(el);

    // Cut off left/right: outside the viewport or outside a clipping ancestor (not an x-scroller).
    const clip = clipper(el);
    if (clip && getComputedStyle(clip).textOverflow === "ellipsis") {
      // ellipsised by the clipping parent: intended truncation
    } else if (cs.position !== "fixed" && (r.left < -1 || r.right > vw + 1) && clip !== null) add("offscreen-x", `${desc(el)} [${r.left | 0}, ${r.right | 0}]`);
    else if (clip && cs.textOverflow !== "ellipsis") {
      const c = clip.getBoundingClientRect();
      if (r.width < c.width + 2 && (r.left < c.left - 1 || r.right > c.right + 1)) add("clipped-x", `${desc(el)} in ${desc(clip).slice(0, 40)}`);
    }

    // Text spilling out of its own box (long words / URLs).
    // (an expanded ::after hit area overflows by design: half its extra width on the right)
    const hitW = parseFloat(getComputedStyle(el, "::after").width) || 0;
    const room = Math.max(el.clientWidth, (hitW + el.clientWidth) / 2);
    if (el.children.length === 0 && el.textContent.trim() && el.scrollWidth > room + 1 && cs.overflowX === "visible" && cs.display !== "inline")
      add("text-spill", `${desc(el)} ${el.scrollWidth}>${el.clientWidth}`);

    if (el.matches(INTERACTIVE)) {
      let target = el;
      if (el.matches('input[type="checkbox"], input[type="radio"]')) target = el.closest("label") ?? el;
      const tr = target.getBoundingClientRect();
      let w = tr.width;
      let h = tr.height;
      const after = getComputedStyle(target, "::after");
      if (after.content !== "none" && after.position === "absolute") {
        w = Math.max(w, parseFloat(after.width) || 0);
        h = Math.max(h, parseFloat(after.height) || 0);
      }
      if (mobile && (w < 43.5 || h < 43.5) && !el.disabled) add("touch-target", `${desc(target)} ${w | 0}×${h | 0}`);
      // Layering: visible controls must be on top at their centre (only reliable inside dialogs / at rest).
      if (dialog && tr.top >= 0 && tr.bottom <= vh && inScrollView(target, tr)) {
        const hit = document.elementFromPoint(tr.left + tr.width / 2, tr.top + tr.height / 2);
        if (hit && !target.contains(hit) && !hit.contains(target)) add("covered", `${desc(target)} by ${desc(hit)}`);
      }
      if (!el.matches("input, select, textarea") && cs.outlineStyle === "none" && !/focus(-visible)?:/.test(el.className)) {
        // focus styling is checked separately via the stylesheet rule; nothing per element
      }
    }

    // Nested vertical scrollers that both scroll.
    if (/(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1 && el.clientHeight > 40) {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const po = getComputedStyle(p).overflowY;
        if (/(auto|scroll)/.test(po) && p.scrollHeight > p.clientHeight + 1) {
          add("nested-scroll", `${desc(el)} inside ${desc(p).slice(0, 40)}`);
          break;
        }
      }
    }

    // Cards: text must keep ≥ 12 px from the card edge (consistent inner padding).
    if (el.classList.contains("glass") && el.classList.contains("rounded-2xl") && !el.closest("nav, header, aside")) {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.textContent.trim() ? 1 : 3) });
      const first = walker.nextNode();
      if (first && shown(first.parentElement)) {
        const tr = (() => {
          const range = document.createRange();
          range.selectNodeContents(first);
          return range.getBoundingClientRect();
        })();
        const gap = Math.min(tr.left - r.left, tr.top - r.top);
        if (tr.width && gap < 10) add("card-padding", `${desc(el)} text ${gap | 0}px from edge`);
      }
    }

    // Large empty panels.
    if (el.classList.contains("glass") && r.height > 110 && !el.textContent.trim() && !el.querySelector("img, canvas, svg, input, iframe, video"))
      add("empty-box", `${desc(el)} ${r.height | 0}px`);

    // Contrast for elements with their own text.
    const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (ownText && !el.closest("button:disabled, [aria-disabled='true']") && !dimmed(el)) {
      const size = parseFloat(cs.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
      const ratio = contrast(el);
      const key = `${cs.color}|${(background(el) ?? []).map((v) => Math.round(v)).join(",")}`;
      if (ratio < (large ? 3 : 4.5) && !seenContrast.has(key)) {
        seenContrast.add(key);
        add("contrast", `${desc(el)} ${ratio.toFixed(2)}:1 (${cs.color})`);
      }
    }
  }

  if (dialog) {
    const panel = dialog.firstElementChild;
    const r = panel.getBoundingClientRect();
    if (r.top < -1 || r.bottom > vh + 1) add("modal-out-of-view", `${r.top | 0}–${r.bottom | 0} of ${vh}`);
    if (r.height > vh * 0.9 + 2) add("modal-too-tall", `${r.height | 0}px > 90dvh`);
  }
  return issues;
}

function clickText(text, scope = document) {
  const all = [...scope.querySelectorAll("button, [role=tab], a, div, span")].filter((e) => e.textContent.trim() === text || e.getAttribute("aria-label") === text);
  const el = all.find((e) => e.matches("button, [role=tab], a")) ?? all.at(-1);
  if (!el) return false;
  el.click();
  return true;
}

const go = (view) => window.dispatchEvent(new CustomEvent("hwr-app:navigate", { detail: view }));
const esc = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

export const STEPS = [
  { label: "Übersicht", view: "dashboard" },
  { label: "Übersicht › Override-Editor", view: "dashboard", click: "Bearbeiten" },
  { label: "Stundenplan", view: "timetable" },
  { label: "Stundenplan › Vorlesung", view: "timetable", click: "Wirtschaftsrecht", modal: true },
  { label: "Postfach", view: "inbox" },
  { label: "Postfach › Mail", view: "inbox", click: "Klausurtermin Wirtschaftsrecht" },
  { label: "Postfach › Verfassen", view: "inbox", event: "hwr-app:compose", modal: true },
  { label: "Aufgaben", view: "tasks" },
  { label: "Kurse", view: "courses" },
  { label: "Kurse › Nachrichten", view: "courses", click: "Nachrichten" },
  { label: "Dokumente", view: "documents" },
  { label: "Dokumente › PDF-Viewer", view: "documents", click: "Skript_Wirtschaftsrecht_Vertragsrecht_Kapitel_1_bis_3_final_v2.pdf", settle: 2500 },
  { label: "Lernplan", view: "study" },
  { label: "Lernen › Copilot", view: "learn", click: "KI-Copilot" },
  { label: "Lernen › Probeklausur", view: "learn", click: "Probeklausur" },
  { label: "Lernen › Statistik", view: "learn", click: "Statistik" },
  { label: "Prüfungen", view: "exams" },
  { label: "S.A.M.", view: "sam" },
  { label: "Campus › Räume", view: "campus", click: "Freie Räume" },
  { label: "Campus › Fristen", view: "campus", click: "Fristen" },
  { label: "Campus › Drucken", view: "campus", click: "Drucken" },
  { label: "Campus › Praxis", view: "campus", click: "Praxis" },
  { label: "Einstellungen", view: "settings" },
  { label: "Mehr-Menü", view: "settings", click: "Mehr", mobileOnly: true },
];

export async function run(steps = STEPS) {
  const out = {};
  // Background tabs throttle animations; freeze them so fade-ins don't hide content from the audit.
  const freeze = document.head.appendChild(document.createElement("style"));
  freeze.textContent = "*,*::before,*::after{animation:none!important;transition:none!important}";
  for (const s of steps) {
    if (s.mobileOnly && window.innerWidth >= 768) continue;
    esc();
    go(s.view);
    await wait(700);
    if (s.click && !clickText(s.click)) {
      out[s.label] = { "step-failed": [`"${s.click}" nicht gefunden`] };
      continue;
    }
    if (s.event) window.dispatchEvent(new CustomEvent(s.event, { detail: {} }));
    await wait(s.settle ?? (s.click || s.event ? 600 : 0));
    const res = auditPage();
    if (Object.keys(res).length) out[s.label] = res;
  }
  esc();
  freeze.remove();
  return out;
}
