import type { Exam } from "../core/types";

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
