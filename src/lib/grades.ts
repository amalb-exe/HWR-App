import type { Exam } from "../core/types";
import type { SamTable } from "../core/scrapers/sam";

export interface GradeStats {
  totalEcts: number;
  earnedEcts: number;
  average: number | null;
}

/**
 * German grading: 1.0 best, ≤ 4.0 passed. The average is weighted by ECTS × weight factor
 * and, as in most examination regulations, truncated after the first decimal.
 */
export function gradeStats(exams: Exam[]): GradeStats {
  let totalEcts = 0;
  let earnedEcts = 0;
  let weighted = 0;
  let weights = 0;
  for (const e of exams) {
    totalEcts += e.ects;
    if (e.grade != null && e.grade <= 4.0) {
      earnedEcts += e.ects;
      weighted += e.grade * e.ects * e.weight;
      weights += e.ects * e.weight;
    }
  }
  return { totalEcts, earnedEcts, average: weights > 0 ? Math.floor((weighted / weights) * 10 + 1e-9) / 10 : null };
}


export interface GradeRow {
  label: string;
  grade: number | null;
  ects: number;
  passed: boolean;
}

const num = (s: string) => {
  const m = /(\d+(?:[.,]\d+)?)/.exec(s);
  return m ? Number(m[1].replace(",", ".")) : null;
};

/** Grade rows from an S.A.M. table that has a grade and an ECTS/credit column. */
export function gradeRows(table: SamTable): GradeRow[] | null {
  const find = (re: RegExp) => table.columns.findIndex((c) => re.test(`${c.key} ${c.label}`));
  const g = find(/note|grade|bewertung/i);
  const e = find(/ects|\bcp\b|credit|leistungspunkt|\blp\b/i);
  if (g < 0 || e < 0) return null;
  const l = Math.max(0, find(/label|bezeichnung|titel|name|modul|kurs|prüfung/i));
  const rows: GradeRow[] = [];
  for (const r of table.rows) {
    const gText = r.cells[g]?.text ?? "";
    const ects = num(r.cells[e]?.text ?? "") ?? 0;
    let grade = num(gText);
    if (grade != null && (grade < 1 || grade > 5)) grade = null;
    const failed = /nicht\s+bestanden|failed|\bnb\b/i.test(gText) || (grade != null && grade > 4);
    const passed = !failed && (grade != null || /bestanden|passed|\bbe\b|anerkannt/i.test(gText));
    if (!ects && grade == null) continue;
    rows.push({ label: r.cells[l]?.text ?? "", grade: passed ? grade : null, ects, passed });
  }
  return rows.length ? rows : null;
}

export interface GradeSummary {
  /** ECTS-weighted average of graded, passed modules (null if none). */
  average: number | null;
  gradedEcts: number;
  earnedEcts: number;
}

export function summarize(rows: GradeRow[]): GradeSummary {
  let sum = 0;
  let gradedEcts = 0;
  let earnedEcts = 0;
  for (const r of rows) {
    if (!r.passed) continue;
    earnedEcts += r.ects;
    if (r.grade != null && r.ects > 0) {
      sum += r.grade * r.ects;
      gradedEcts += r.ects;
    }
  }
  return { average: gradedEcts ? sum / gradedEcts : null, gradedEcts, earnedEcts };
}

/** Average needed over `remainingEcts` graded ECTS to end at `target` (German scale, lower is better). */
export function neededAverage(s: GradeSummary, target: number, remainingEcts: number): number | null {
  if (remainingEcts <= 0) return null;
  const current = (s.average ?? 0) * s.gradedEcts;
  return (target * (s.gradedEcts + remainingEcts) - current) / remainingEcts;
}
