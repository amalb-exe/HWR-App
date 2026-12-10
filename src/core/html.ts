// Thin wrapper around node-html-parser: a pure-JS DOM that works in the page, the
// service worker (no DOMParser there) and Node-based tests alike.

import { HTMLElement, NodeType, parse } from "node-html-parser";
import { collapse, htmlToText } from "./util";

export type El = HTMLElement;

export function parseHtml(html: string): El {
  return parse(html, {
    comment: false,
    blockTextElements: { script: true, noscript: true, style: true, pre: true },
  });
}

export function tagName(el: El): string {
  return (el.rawTagName ?? "").toLowerCase();
}

export function children(el: El): El[] {
  return el.childNodes.filter((n): n is El => n.nodeType === NodeType.ELEMENT_NODE) as El[];
}

export function attr(el: El, name: string): string | null {
  const v = el.getAttribute(name);
  return v === undefined ? null : v;
}

/** Single-line text of an element. */
export function textOf(el: El): string {
  return collapse(el.text);
}

/** Multi-line text of an element (block breaks preserved). */
export function blockText(el: El): string {
  return htmlToText(el.innerHTML);
}

export function selectSafe(root: El, selector: string): El[] {
  try {
    return root.querySelectorAll(selector);
  } catch {
    return [];
  }
}
