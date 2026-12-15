import { describe, expect, it } from "vitest";
import { makeBackup, parseBackup } from "./backup";

describe("JSON backup", () => {
  it("round-trips allowed keys and validates the schema", () => {
    const b = makeBackup({ study_plans: "[1]", theme: "dark", sync_endpoint: "https://x" }, [
      { id: 3, module: "Recht", ects: 5, exam_date: null, exam_kind: "Klausur", grade: 2.3, weight: 1, semester: "1", notes: "" },
    ]);
    expect(Object.keys(b.settings).sort()).toEqual(["study_plans", "theme"]);
    const { backup, ignored } = parseBackup(JSON.stringify({ ...b, settings: { ...b.settings, secret_token: "x" } }));
    expect(backup.exams[0]).not.toHaveProperty("id");
    expect(ignored).toEqual(["secret_token"]);
    expect(() => parseBackup("{}")).toThrow(/HWR App/);
    expect(() => parseBackup(JSON.stringify({ ...b, schema: 99 }))).toThrow(/neueren Version/);
  });
});
