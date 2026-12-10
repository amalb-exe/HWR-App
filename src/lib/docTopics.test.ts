import { describe, expect, it } from "vitest";
import type { DocTextRow } from "../core/db";
import type { FileItem } from "../core/types";
import { autoTopics, cleanDocTitle, orgFromTopics, seqNumber, stem, topicsFromAi } from "./docTopics";

let n = 0;
const file = (filename: string, section = "Allgemeines", extra: Partial<FileItem> = {}): FileItem => ({
  id: `f${++n}`,
  courseId: 1,
  courseName: "BWL",
  section,
  moduleName: filename,
  filename,
  mimetype: "application/pdf",
  size: 1000,
  url: "https://moodle.hwr-berlin.de/x",
  timeModified: 0,
  cachedTs: null,
  access: "ws",
  ...extra,
});

describe("sequence numbers", () => {
  it("reads common lecture naming schemes and ignores years/copies", () => {
    expect(seqNumber("Prg_part6_2022.pdf")).toBe(6);
    expect(seqNumber("Ue_part6_20.pdf")).toBe(6);
    expect(seqNumber("4a Elastizitäten-ausführlich-2.pdf")).toBe(4);
    expect(seqNumber("Aufgaben ohne Lösungen Teil 2.pdf")).toBe(2);
    expect(seqNumber("0 Formelsammlung - Mathematik 1.pdf")).toBe(0);
    expect(seqNumber("Klausur 2024.pdf")).toBeNull();
    expect(seqNumber("Handout.pdf")).toBeNull();
  });

  it("removes lecture numbering from document titles", () => {
    expect(cleanDocTitle("Elastizitäten - Vorlesung 3")).toBe("Elastizitäten");
    expect(cleanDocTitle("VL 4: Marktformen WS 2026/27")).toBe("Marktformen");
    expect(cleanDocTitle("Vorlesung 3")).toBeNull();
  });

  it("stems German plurals", () => {
    expect(stem("elastizitäten")).toBe(stem("elastizität"));
    expect(stem("funktionen")).toBe("funktion");
  });
});

describe("automatic topics", () => {
  it("uses meaningful Moodle sections", () => {
    const files = [file("a.pdf", "Preiselastizität"), file("b.pdf", "Preiselastizität"), file("c.pdf", "Marktformen"), file("d.pdf", "Allgemeines")];
    const g = autoTopics(files);
    expect(g.map((x) => x.title)).toEqual(["Preiselastizität", "Marktformen", "Allgemeine Unterlagen"]);
    expect(g[0].source).toBe("abschnitt");
  });

  it("groups lectures and exercises of the same part", () => {
    const files = [
      file("3 Wirtschaftswissenschaftliche Funktionen-2.pdf"),
      file("4a Elastizitäten-ausführlich-2.pdf"),
      file("4b Elastizität kurz-2.pdf"),
      file("Uebung 4 Elastizität.pdf"),
      file("Formelsammlung.pdf"),
    ];
    const g = autoTopics(files);
    expect(g.map((x) => x.title)).toEqual(["3 · Wirtschaftswissenschaftliche", "4 · Elastizität", "Weitere Unterlagen"]);
    expect(g[1].fileIds).toHaveLength(3);
  });

  it("prefers analysed document titles for series", () => {
    const a = file("VL_part1.pdf");
    const b = file("VL_part2.pdf");
    const texts = new Map<string, DocTextRow>([
      [a.id, { fileId: a.id, courseId: 1, title: "Einführung in Java", headings: [], excerpt: "", pages: 30, extractedAt: 1, error: null }],
    ]);
    const g = autoTopics([a, b], texts);
    expect(g[0].title).toBe("1 · Einführung in Java");
  });

  it("falls back to shared keywords", () => {
    const files = [file("Kostenrechnung Grundlagen.pdf"), file("Kostenrechnung Übung.pdf"), file("Bilanzierung Skript.pdf"), file("Bilanzierung Fälle.pdf"), file("Organisation.pdf")];
    const g = autoTopics(files);
    expect(g.map((x) => x.title).sort()).toEqual(["Bilanzierung", "Kostenrechnung", "Weitere Unterlagen"].sort());
  });

  it("applies stored AI topics and collects new files", () => {
    const [a, b, c] = [file("a.pdf"), file("b.pdf"), file("c.pdf")];
    const g = topicsFromAi({ fileKey: "x", at: 1, topics: [{ title: "Thema", summary: "S", fileIds: [a.id, b.id, "weg"] }] }, [a, b, c]);
    expect(g.map((x) => [x.title, x.fileIds.length])).toEqual([
      ["Thema", 2],
      ["Neu hinzugekommen", 1],
    ]);
  });

  it("seeds manual folders from topics", () => {
    const [a, b] = [file("a.pdf"), file("b.pdf")];
    const org = orgFromTopics([{ id: "t", title: "Thema", source: "reihe", fileIds: [a.id, b.id] }]);
    expect(org.folders).toHaveLength(1);
    expect(org.assign[a.id]).toBe(org.folders[0].id);
  });
});
