import { describe, expect, it } from "vitest";
import { addDaysKey, makeTopic, planIcs, schedule, topicsFromLines, weekdayOfKey, type StudyPlan } from "./studyPlan";

const plan = (over: Partial<StudyPlan> = {}): StudyPlan => ({
  id: "p1",
  courseId: 1,
  courseName: "BWL",
  title: "BWL",
  examDate: "2027-02-15", // Monday
  startDate: "2027-02-01", // Monday
  hoursPerDay: 2,
  studyDays: [0, 1, 2, 3, 4],
  reviewDays: 2,
  topics: [makeTopic("A", 4), makeTopic("B", 2), makeTopic("C", 2)],
  createdAt: 0,
  mode: "manuell",
  ...over,
});

describe("dates", () => {
  it("does calendar arithmetic without DST surprises", () => {
    expect(addDaysKey("2027-03-27", 2)).toBe("2027-03-29");
    expect(weekdayOfKey("2027-02-01")).toBe(0);
    expect(weekdayOfKey("2027-02-07")).toBe(6);
  });
});

describe("manual topics", () => {
  it("parses titles with optional hours", () => {
    const t = topicsFromLines("- Elastizitäten; 3\nMarktformen (1,5h)\nKostenrechnung – 2 Std\nBilanz");
    expect(t.map((x) => [x.title, x.hours])).toEqual([
      ["Elastizitäten", 3],
      ["Marktformen", 1.5],
      ["Kostenrechnung", 2],
      ["Bilanz", 2],
    ]);
  });
});

describe("scheduler", () => {
  it("fills study days in order and keeps the last days for revision", () => {
    const r = schedule(plan(), "2027-01-20");
    // 10 weekdays from 1.2. to 12.2.; 2 review days → 8 learning days × 2 h = 16 h ≥ 8 h needed
    expect(r.availableHours).toBe(16);
    expect(r.scale).toBe(1);
    expect(r.days[0]).toEqual({ date: "2027-02-01", sessions: [{ topicId: expect.any(String), title: "A", hours: 2, kind: "lernen" }] });
    expect(r.days[1].sessions[0].title).toBe("A");
    expect(r.days[2].sessions[0].title).toBe("B");
    expect(r.finishDate).toBe("2027-02-04");
    // one visible buffer day, the remaining 3 learning days stay free
    expect(r.days[4].sessions[0].kind).toBe("puffer");
    expect(r.freeDays).toBe(3);
    expect(r.days.slice(-2).every((d) => d.sessions.every((s) => s.kind === "wiederholung"))).toBe(true);
    expect(r.days.slice(-2).map((d) => d.date)).toEqual(["2027-02-11", "2027-02-12"]);
    expect(r.days.every((d) => weekdayOfKey(d.date) < 5)).toBe(true);
    expect(r.days.some((d) => d.date >= "2027-02-15")).toBe(false);
  });

  it("weights focus topics and shortens when time is short", () => {
    const p = plan({ hoursPerDay: 1, reviewDays: 0, topics: [makeTopic("A", 10, { focus: true }), makeTopic("B", 5)] });
    const r = schedule(p, "2027-01-20");
    expect(r.neededHours).toBe(20);
    expect(r.availableHours).toBe(10);
    expect(r.scale).toBe(0.5);
    expect(r.warning).toMatch(/Zu wenig Zeit/);
    const total = r.days.flatMap((d) => d.sessions).reduce((s, x) => s + x.hours, 0);
    expect(total).toBeLessThanOrEqual(10);
  });

  it("skips finished topics and starts today when the start date passed", () => {
    const p = plan({ topics: [makeTopic("A", 2, { done: true }), makeTopic("B", 2)] });
    const r = schedule(p, "2027-02-08");
    expect(r.days[0].date).toBe("2027-02-08");
    expect(r.days[0].sessions[0].title).toBe("B");
  });

  it("explains impossible plans", () => {
    expect(schedule(plan({ examDate: "2027-01-01" }), "2027-01-20").warning).toMatch(/nicht in der Zukunft/);
  });

  it("exports the plan as all-day calendar events", () => {
    const p = plan();
    const ics = planIcs(p, schedule(p, "2027-01-20"));
    expect(ics).toContain("DTSTART;VALUE=DATE:20270201");
    expect(ics).toContain("SUMMARY:Prüfung: BWL");
  });
});
