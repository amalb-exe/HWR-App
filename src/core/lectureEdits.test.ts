import { describe, expect, it } from "vitest";
import { attendanceStats, campusChanges, freeGaps, roomInfo } from "./campus";
import { applyEdits, decodePatch, encodePatch, newEdit } from "./lectureEdits";
import { buildViews } from "./overrides";
import type { Lecture } from "./types";

const mon = Date.UTC(2027, 0, 4, 8) / 1000; // Mon 09:00 Berlin
const L = (uid: string, title: string, start: number, room = "6B.2.01"): Lecture => ({
  uid, title, lecturer: "", room, startTs: start, endTs: start + 5400, online: false, cancelled: false, info: "", meetingUrl: null,
});
const views = (ls: Lecture[]) => buildViews(ls, [], []);

describe("manual lecture edits", () => {
  const week = [L("a", "Recht", mon), L("b", "Recht", mon + 7 * 86400), L("c", "Recht", mon + 14 * 86400), L("x", "Mathe", mon)];

  it("single edit changes room and goes online with a link", () => {
    const e = { ...newEdit(views(week).find((l) => l.uid === "a")!, "one"), room: "5.201", online: true, meetingUrl: "https://meet.hwr-berlin.de/rooms/abc/join", accessCode: "1234" };
    const v = applyEdits(views(week), [e]);
    const a = v.find((l) => l.uid === "a")!;
    expect([a.effectiveRoom, a.meetingProvider, a.accessCode, a.manualEdit?.lock]).toEqual(["5.201", "bbb", "1234", true]);
    expect(v.find((l) => l.uid === "b")!.manualEdit).toBeUndefined();
  });

  it("series edit applies from the chosen date on; single edit wins; delete hides", () => {
    const vs = views(week);
    const by = (uid: string) => vs.find((l) => l.uid === uid)!;
    const series = { ...newEdit(by("b"), "series"), start: "10:00", cancelled: false };
    const one = { ...newEdit(by("c"), "one"), cancelled: true, updatedTs: series.updatedTs + 1 };
    const del = { ...newEdit(by("x"), "one"), deleted: true };
    const v = applyEdits(vs, [one, series, del]);
    expect(v.map((l) => l.uid)).toEqual(["a", "b", "c"]);
    expect(v.find((l) => l.uid === "a")!.manualEdit).toBeUndefined();
    const b = v.find((l) => l.uid === "b")!;
    expect([b.startTs - (mon + 7 * 86400), b.prevStart]).toEqual([3600, mon + 7 * 86400]);
    expect(v.find((l) => l.uid === "c")!.effectiveCancelled).toBe(true);
  });

  it("without lock a changed source wins", () => {
    const e = { ...newEdit(views(week).find((l) => l.uid === "a")!, "one", false), room: "5.201" };
    const moved = [{ ...week[0], room: "1.302" }, ...week.slice(1)];
    expect(applyEdits(views(moved), [e]).find((l) => l.uid === "a")!.effectiveRoom).toBe("1.302");
    expect(applyEdits(views(moved), [{ ...e, lock: true }]).find((l) => l.uid === "a")!.effectiveRoom).toBe("5.201");
  });

  it("patch code round trip (share link / QR)", () => {
    const e = { ...newEdit(views(week).find((l) => l.uid === "a")!, "series"), room: "5.201" };
    const p = decodePatch(`hwrapp://patch?d=${encodePatch(e)}`)!;
    expect([p.scope, p.room, p.title, p.slot, p.lock]).toEqual(["series", "5.201", "recht", "09:00", true]);
    expect(decodePatch("hwrapp://patch?d=kaputt")).toBeNull();
  });
});

describe("campus, gaps, attendance", () => {
  it("parses HWR room numbers", () => {
    expect(roomInfo("6B.2.01")).toMatchObject({ campus: "lichtenberg", house: "6B", floor: "2. Etage" });
    expect(roomInfo("Raum 6.104")).toMatchObject({ campus: "lichtenberg", house: "6", floor: "1. Etage" });
    expect(roomInfo("B 5.01")).toMatchObject({ campus: "schoeneberg", house: "B", floor: "5. Etage" });
    expect(roomInfo("Online").campus).toBeNull();
  });

  it("finds campus changes and free gaps", () => {
    const day = views([L("a", "A", mon), L("b", "B", mon + 5400 + 900, "B 5.01"), L("c", "C", mon + 5 * 3600, "B 5.01")]);
    expect(campusChanges(day).map((c) => [c.a, c.b, c.gapMin])).toEqual([["lichtenberg", "schoeneberg", 15]]);
    expect(freeGaps(day).map((g) => (g.to - g.from) / 60)).toEqual([105]);
  });

  it("absence buffer per module", () => {
    const ls = views(Array.from({ length: 10 }, (_, i) => L(`m${i}`, "Recht", mon + i * 7 * 86400)));
    const s = attendanceStats(ls, "Recht", { m0: "p", m1: "a", m2: "e" }, 80);
    expect([s.total, s.allowed, s.absent, s.remaining, Math.round((s.rate ?? 0) * 100)]).toEqual([10, 2, 1, 1, 67]);
  });
});
