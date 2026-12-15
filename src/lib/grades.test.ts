import { describe, expect, it } from "vitest";
import { gradeRows, neededAverage, summarize } from "./grades";

const cell = (text: string) => ({ text, href: null });
const table = {
  columns: [{ key: "modul", label: "Modul" }, { key: "note", label: "Note" }, { key: "ects", label: "ECTS" }],
  rows: [
    ["Mathe", "1,3", "6"],
    ["Recht", "2,7", "6"],
    ["Projekt", "bestanden", "4"],
    ["Statistik", "5,0", "6"],
  ].map((r) => ({ cells: r.map(cell), href: null })),
};

describe("grades", () => {
  it("weights by ECTS and computes the needed average", () => {
    const rows = gradeRows(table)!;
    const s = summarize(rows);
    expect(s.average).toBeCloseTo(2.0);
    expect(s.earnedEcts).toBe(16);
    expect(s.gradedEcts).toBe(12);
    // 12 ECTS at 2.0, 12 more ECTS → 1.5 overall needs 1.0
    expect(neededAverage(s, 1.5, 12)).toBeCloseTo(1.0);
  });
});
