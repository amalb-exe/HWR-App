// Text extraction from course documents for topic detection and study plans.
// PDF (pdf.js, outline + per-page headings), PowerPoint (.pptx slide titles) and Word (.docx headings).
// Runs locally in the browser; nothing leaves the device here.

import JSZip from "jszip";
import { db, type DocTextRow } from "../core/db";
import { ensureCached } from "../core/files";
import type { FileItem } from "../core/types";

const MAX_PDF_PAGES = 300;
const MAX_PAGE_TEXT = 4000;
const MAX_HEADINGS = 60;
const MAX_EXCERPT = 6000;

export type ExtractKind = "pdf" | "pptx" | "docx" | "text";

export function extractKind(f: Pick<FileItem, "filename" | "mimetype">): ExtractKind | null {
  const ext = f.filename.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "pdf" || f.mimetype === "application/pdf") return "pdf";
  if (ext === "pptx") return "pptx";
  if (ext === "docx") return "docx";
  if (ext === "txt" || ext === "md") return "text";
  return null;
}

const collapse = (s: string) => s.replace(/\s+/g, " ").trim();

function decodeXml(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/** Headings that carry no topic ("Agenda", page numbers, "Vielen Dank" …). */
const NOISE_HEADING_RE = /^(agenda|inhalt|inhaltsverzeichnis|gliederung|outline|überblick|übersicht|fragen\??|vielen dank.*|danke.*|literatur(verzeichnis)?|quellen|references|\d+|seite \d+|folie \d+)$/i;

function addHeading(list: string[], raw: string): void {
  const h = collapse(raw).replace(/^[\d.)\s-]+(?=[A-Za-zÄÖÜäöü])/, "").slice(0, 120);
  if (h.length < 3 || NOISE_HEADING_RE.test(h) || list.length >= MAX_HEADINGS) return;
  if (!list.some((x) => x.toLowerCase() === h.toLowerCase())) list.push(h);
}

function meaningfulTitle(t: string | null | undefined): string | null {
  const v = collapse(t ?? "").replace(/^Microsoft (PowerPoint|Word) - /i, "").replace(/\.(pptx?|docx?|pdf)$/i, "");
  return v.length >= 3 && !/^(untitled|unbenannt|präsentation\d*|presentation\d*|folie \d+|dokument\d*)$/i.test(v) ? v : null;
}

interface Extracted {
  title: string | null;
  headings: string[];
  text: string;
  pages: number;
  /** Text per page/slide (full-text search). */
  pageTexts?: string[];
}

// ------------------------------------------------------------------ PDF

let pdfLib: Promise<typeof import("pdfjs-dist/legacy/build/pdf.mjs")> | null = null;

export function pdfjs() {
  if (!pdfLib) {
    pdfLib = import("pdfjs-dist/legacy/build/pdf.mjs").then((lib) => {
      lib.GlobalWorkerOptions.workerPort = new Worker(new URL("./pdfWorker.ts", import.meta.url), { type: "module" });
      return lib;
    });
  }
  return pdfLib;
}

async function extractPdf(blob: Blob): Promise<Extracted> {
  const lib = await pdfjs();
  const task = lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), verbosity: 0 });
  const doc = await task.promise;
  try {
    const headings: string[] = [];
    let title: string | null = null;
    try {
      const meta = await doc.getMetadata();
      title = meaningfulTitle((meta.info as { Title?: string } | undefined)?.Title);
    } catch {
      /* no metadata */
    }
    try {
      const outline = await doc.getOutline();
      for (const item of outline ?? []) {
        addHeading(headings, item.title);
        for (const sub of item.items ?? []) addHeading(headings, sub.title);
      }
    } catch {
      /* no outline */
    }
    let text = "";
    const pageTexts: string[] = [];
    const pages = Math.min(doc.numPages, MAX_PDF_PAGES);
    for (let p = 1; p <= pages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const items = content.items.filter((it): it is typeof it & { str: string; height: number; hasEOL: boolean } => "str" in it && typeof it.str === "string");
      const heights = items.map((it) => it.height).filter((h) => h > 0).sort((a, b) => a - b);
      const median = heights[Math.floor(heights.length / 2)] ?? 0;
      // The first run of clearly larger text on a page is its heading (slide title, chapter title).
      let run = "";
      for (const it of items) {
        if (median > 0 && it.height >= median * 1.25 && it.str.trim()) run += `${it.str} `;
        else if (run) break;
      }
      if (run) addHeading(headings, run);
      const pageText = items.map((it) => it.str + (it.hasEOL ? "\n" : " ")).join("");
      pageTexts.push(collapse(pageText).slice(0, MAX_PAGE_TEXT));
      if (text.length < MAX_EXCERPT) text += pageText + "\n";
      page.cleanup();
    }
    return { title: title ?? headings[0] ?? null, headings, text, pages: doc.numPages, pageTexts };
  } finally {
    await task.destroy();
  }
}

// ------------------------------------------------------------------ Office (Open XML)

async function coreTitle(zip: JSZip): Promise<string | null> {
  const core = await zip.file("docProps/core.xml")?.async("string");
  const m = core ? /<dc:title>([^<]*)<\/dc:title>/.exec(core) : null;
  return meaningfulTitle(m ? decodeXml(m[1]) : null);
}

async function extractPptx(blob: Blob): Promise<Extracted> {
  const zip = await JSZip.loadAsync(blob);
  const slides = Object.keys(zip.files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => Number(/(\d+)\.xml$/.exec(a)![1]) - Number(/(\d+)\.xml$/.exec(b)![1]));
  const headings: string[] = [];
  const pageTexts: string[] = [];
  let text = "";
  for (const name of slides) {
    const xml = await zip.file(name)!.async("string");
    const texts = (fragment: string) => [...fragment.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => decodeXml(m[1]));
    for (const shape of xml.match(/<p:sp\b[\s\S]*?<\/p:sp>/g) ?? []) {
      if (/<p:ph\b[^>]*type="(title|ctrTitle)"/.test(shape)) addHeading(headings, texts(shape).join(" "));
    }
    const slideText = texts(xml).join(" ");
    pageTexts.push(collapse(slideText).slice(0, MAX_PAGE_TEXT));
    if (text.length < MAX_EXCERPT) text += `${slideText}\n`;
  }
  return { title: (await coreTitle(zip)) ?? headings[0] ?? null, headings, text, pages: slides.length, pageTexts };
}

async function extractDocx(blob: Blob): Promise<Extracted> {
  const zip = await JSZip.loadAsync(blob);
  const xml = (await zip.file("word/document.xml")?.async("string")) ?? "";
  const headings: string[] = [];
  let text = "";
  let words = 0;
  for (const p of xml.match(/<w:p\b[\s\S]*?<\/w:p>/g) ?? []) {
    const t = [...p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => decodeXml(m[1])).join("");
    if (!t.trim()) continue;
    words += t.split(/\s+/).length;
    const style = /<w:pStyle w:val="([^"]+)"/.exec(p)?.[1] ?? "";
    if (/^(heading|berschrift|überschrift|title|titel)\d*$/i.test(style)) addHeading(headings, t);
    if (text.length < MAX_EXCERPT) text += `${t}\n`;
  }
  return { title: (await coreTitle(zip)) ?? headings[0] ?? null, headings, text, pages: Math.max(1, Math.round(words / 400)) };
}

// ------------------------------------------------------------------ public API

export async function extractText(file: FileItem, blob: Blob): Promise<Extracted> {
  switch (extractKind(file)) {
    case "pdf":
      return extractPdf(blob);
    case "pptx":
      return extractPptx(blob);
    case "docx":
      return extractDocx(blob);
    case "text": {
      const text = (await blob.text()).slice(0, MAX_EXCERPT);
      const headings: string[] = [];
      for (const line of text.split("\n")) if (/^#{1,3}\s/.test(line)) addHeading(headings, line.replace(/^#+\s*/, ""));
      return { title: headings[0] ?? null, headings, text, pages: 1 };
    }
    default:
      throw new Error("Format wird für die Themenanalyse nicht unterstützt (PDF, PPTX, DOCX, TXT)");
  }
}

export async function loadDocTexts(): Promise<Map<string, DocTextRow>> {
  return new Map((await db.docText.toArray()).map((r) => [r.fileId, r]));
}

/** Full-text hits with page number (PDF pages, slides) for the document search. */
export function searchPages(texts: Map<string, DocTextRow>, query: string, limit = 30): Array<{ fileId: string; page: number; snippet: string }> {
  const terms = query.toLowerCase().split(/\s+/).filter((t) => t.length >= 3);
  if (!terms.length) return [];
  const out: Array<{ fileId: string; page: number; snippet: string }> = [];
  for (const row of texts.values()) {
    for (const [i, page] of (row.pageTexts ?? []).entries()) {
      const lc = page.toLowerCase();
      if (!terms.every((t) => lc.includes(t))) continue;
      const at = lc.indexOf(terms[0]);
      out.push({ fileId: row.fileId, page: i + 1, snippet: `${at > 60 ? "…" : ""}${page.slice(Math.max(0, at - 60), at + 120)}…` });
      if (out.length >= limit) return out;
    }
  }
  return out;
}

/** Files of a course that still need (re-)analysis. */
export function needsAnalysis(files: FileItem[], texts: Map<string, DocTextRow>): FileItem[] {
  return files.filter((f) => {
    if (!extractKind(f)) return false;
    const row = texts.get(f.id);
    return !row || row.extractedAt < f.timeModified * 1000;
  });
}

/**
 * Downloads (and keeps offline) the course files, extracts their text and stores it.
 * Returns the number of analysed files; per-file errors are stored, not thrown.
 */
export async function analyzeFiles(files: FileItem[], onProgress?: (done: number, total: number, name: string) => void): Promise<number> {
  let done = 0;
  for (const f of files) {
    onProgress?.(done, files.length, f.filename);
    let row: DocTextRow;
    try {
      const { blob } = await ensureCached(f.id);
      const x = await extractText(f, blob);
      row = {
        fileId: f.id,
        courseId: f.courseId,
        title: x.title ?? f.filename.replace(/\.[^.]+$/, ""),
        headings: x.headings,
        excerpt: collapse(x.text).slice(0, MAX_EXCERPT),
        pages: x.pages,
        pageTexts: x.pageTexts ?? [collapse(x.text)],
        extractedAt: Date.now(),
        error: null,
      };
    } catch (e) {
      row = {
        fileId: f.id,
        courseId: f.courseId,
        title: f.filename.replace(/\.[^.]+$/, ""),
        headings: [],
        excerpt: "",
        pages: 0,
        extractedAt: Date.now(),
        error: e instanceof Error ? e.message : String(e),
      };
    }
    await db.docText.put(row);
    done++;
  }
  onProgress?.(done, files.length, "");
  return done;
}
