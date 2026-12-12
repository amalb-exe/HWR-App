// Safe rendering of foreign HTML (e-mails, S.A.M. pages): allow-list of tags, no scripts, styles,
// event handlers or remote images; links only http(s)/mailto and opened outside the app.

const ALLOWED = new Set([
  "a", "b", "strong", "i", "em", "u", "s", "small", "sub", "sup", "br", "p", "div", "span", "blockquote", "pre", "code",
  "ul", "ol", "li", "dl", "dt", "dd", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption",
]);
const DROP_WITH_CONTENT = new Set(["script", "style", "head", "title", "noscript", "iframe", "object", "embed", "svg", "math", "template", "form", "button", "input", "select", "textarea"]);

function safeHref(raw: string | null, base?: string): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim(), base);
    return ["http:", "https:", "mailto:"].includes(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
}

/** Returns sanitised HTML. `base` resolves relative links (e.g. https://sam.hwr-berlin.de/). */
export function sanitizeHtml(html: string, base?: string): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const clean = (node: Node, out: HTMLElement) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === Node.TEXT_NODE) {
        out.appendChild(document.createTextNode(child.textContent ?? ""));
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const el = child as Element;
      const tag = el.tagName.toLowerCase();
      if (DROP_WITH_CONTENT.has(tag)) continue;
      if (tag === "img") {
        const alt = el.getAttribute("alt");
        if (alt) out.appendChild(document.createTextNode(`[${alt}]`));
        continue;
      }
      if (!ALLOWED.has(tag)) {
        clean(el, out); // unwrap unknown tags, keep their text
        continue;
      }
      const copy = document.createElement(tag);
      if (tag === "a") {
        const href = safeHref(el.getAttribute("href"), base);
        if (href) {
          copy.setAttribute("href", href);
          copy.setAttribute("target", "_blank");
          copy.setAttribute("rel", "noopener noreferrer nofollow");
        }
      }
      if (tag === "td" || tag === "th") {
        for (const a of ["colspan", "rowspan"]) {
          const v = el.getAttribute(a);
          if (v && /^\d{1,2}$/.test(v)) copy.setAttribute(a, v);
        }
      }
      clean(el, copy);
      out.appendChild(copy);
    }
  };
  const root = document.createElement("div");
  clean(doc.body, root);
  return root.innerHTML;
}

/** Decodes entities like &#39; or &amp; in plain text. */
export function decodeEntities(text: string): string {
  const t = document.createElement("textarea");
  t.innerHTML = text;
  return t.value;
}

/** Plain text → safe HTML with line breaks and clickable links. */
export function textToHtml(text: string): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  return esc(decodeEntities(text))
    .replace(/\b(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]])/g, '<a href="$1" target="_blank" rel="noopener noreferrer nofollow">$1</a>')
    .replace(/\r?\n/g, "<br>");
}
