import { describe, expect, it } from "vitest";
import { diffLectureEntries, entryText } from "./sync";
import type { Lecture } from "./types";

const L = (uid: string, start: number, extra: Partial<Lecture> = {}): Lecture => ({
  uid, title: "Mathe", lecturer: "", room: "6B.2.01", startTs: start, endTs: start + 5400, online: false, cancelled: false, info: "", meetingUrl: null, ...extra,
});

describe("timetable change entries", () => {
  const t = Date.UTC(2027, 0, 4, 8) / 1000;
  it("reports room changes, moves, new and removed lectures with before/after", () => {
    const old = [L("a", t), L("b", t + 86_400, { title: "BWL" }), L("c", t + 2 * 86_400, { title: "Recht" })];
    const next = [L("a", t, { room: "5A.0.03" }), L("b2", t + 86_400 + 7200, { title: "BWL" }), L("d", t + 3 * 86_400, { title: "Neu" })];
    const e = diffLectureEntries(old, next, t - 3600);
    expect(e.map((x) => [x.kind, x.area])).toEqual([
      ["geändert", "Stundenplan"],
      ["entfernt", "Stundenplan"],
      ["neu", "Stundenplan"],
      ["geändert", "Stundenplan"],
    ]);
    const room = e.find((x) => x.title.endsWith("Raum"))!;
    expect([room.before, room.after]).toEqual(["6B.2.01", "5A.0.03"]);
    expect(entryText(e[0])).toMatch(/→/);
  });
});
