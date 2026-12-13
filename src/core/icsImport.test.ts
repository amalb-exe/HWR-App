import { describe, expect, it } from "vitest";
import { alarmIcs, parseRules, planAlarms, shortcutUrl } from "./alarm";
import { analyzeIcs, filterEvents, groupKey, labelFromUrl, normalizeIcsUrl } from "./icsImport";
import { parseIcs } from "./ics";
import { lecturesFromIcs } from "./scrapers/timetable";
import type { LectureView } from "./types";

const ev = (uid: string, start: string, summary: string, extra: string[] = []) => [
  "BEGIN:VEVENT",
  `UID:${uid}`,
  `DTSTART:${start}`,
  `DTEND:${start.replace(/T(\d\d)/, (_, h) => `T${String(Number(h) + 1).padStart(2, "0")}`)}`,
  `SUMMARY:${summary}`,
  ...extra,
  "END:VEVENT",
];

const MULTI = [
  "BEGIN:VCALENDAR",
  "X-WR-CALNAME:WI Semester 1",
  ...ev("1", "20270104T080000Z", "Mathe (Kurs A)"),
  ...ev("2", "20270104T080000Z", "Mathe (Kurs B)"),
  ...ev("3", "20270105T090000Z", "BWL", ["CATEGORIES:Kurs C"]),
  ...ev("4", "20270106T100000Z", "Ringvorlesung für alle"),
  "END:VCALENDAR",
].join("\r\n");

describe("ICS import", () => {
  it("detects course groups from titles and CATEGORIES", () => {
    const a = analyzeIcs(MULTI);
    expect(a.calendarName).toBe("WI Semester 1");
    expect(a.eventCount).toBe(4);
    expect(a.groups.map((g) => g.key)).toEqual(["Kurs A", "Kurs B", "Kurs C"]);
    expect(a.ungrouped).toBe(1);
  });

  it("filters to the selected course but keeps shared events", () => {
    const titles = filterEvents(parseIcs(MULTI), ["Kurs B"]).map((e) => e.summary);
    expect(titles).toEqual(["Mathe (Kurs B)", "Ringvorlesung für alle"]);
    expect(lecturesFromIcs(MULTI, ["Kurs B"])).toHaveLength(2);
    expect(lecturesFromIcs(MULTI)).toHaveLength(4);
  });

  it("does not mistake words like 'Kursus' or rooms for groups", () => {
    expect(groupKey({ categories: [], summary: "Kursusplanung 6B.2.01", description: "" })).toBeNull();
    expect(groupKey({ categories: [], summary: "Statistik Gruppe 2", description: "" })).toBe("Gruppe 2");
  });

  it("accepts webcal and any https host", () => {
    expect(normalizeIcsUrl("webcal://calendar.google.com/x/basic.ics")).toBe("https://calendar.google.com/x/basic.ics");
    expect(() => normalizeIcsUrl("ftp://x/y.ics")).toThrow();
    expect(labelFromUrl("https://moodle.hwr-berlin.de/fb2-stundenplan/download.php?doc=/wi/semester1-kursb.ics")).toBe("Semester 1 · Kurs B");
  });
});

const view = (uid: string, start: number, extra: Partial<LectureView> = {}): LectureView => ({
  uid,
  title: `Vorlesung ${uid}`,
  lecturer: "",
  room: "6B.2.01",
  startTs: start,
  endTs: start + 5400,
  online: false,
  cancelled: false,
  info: "",
  meetingUrl: null,
  effectiveRoom: "6B.2.01",
  effectiveOnline: false,
  effectiveCancelled: false,
  moved: false,
  meetingLink: null,
  meetingProvider: null,
  accessCode: null,
  overrideInfo: null,
  ...extra,
});

describe("lecture alarm", () => {
  // Monday 2027-01-04, Berlin = UTC+1
  const mon0800 = Date.UTC(2027, 0, 4, 7, 0) / 1000;
  const now = Date.UTC(2027, 0, 3, 12) / 1000;

  it("rings lead minutes before the first lecture of each day, skipping cancelled ones", () => {
    const rules = parseRules(JSON.stringify({ enabled: true, leadMin: 90, weekdays: [0, 1, 2, 3, 4] }));
    const plan = planAlarms(
      [
        view("late", mon0800 + 3 * 3600),
        view("first", mon0800),
        view("cancelled", mon0800 + 86_400, { effectiveCancelled: true }),
        view("tue", mon0800 + 86_400 + 2 * 3600),
      ],
      rules,
      now,
    );
    expect(plan.map((a) => [a.lecture.uid, a.at])).toEqual([
      ["first", mon0800 - 90 * 60],
      ["tue", mon0800 + 86_400 + 2 * 3600 - 90 * 60],
    ]);
  });

  it("respects weekdays, online skipping and the disabled switch", () => {
    const base = { enabled: true, leadMin: 60, weekdays: [1], skipOnline: true };
    const lectures = [view("mon", mon0800), view("tueOnline", mon0800 + 86_400, { effectiveOnline: true }), view("tue", mon0800 + 86_400 + 3600)];
    expect(planAlarms(lectures, parseRules(JSON.stringify(base)), now).map((a) => a.lecture.uid)).toEqual(["tue"]);
    expect(planAlarms(lectures, parseRules(JSON.stringify({ ...base, enabled: false })), now)).toEqual([]);
  });

  it("clamps invalid rules", () => {
    expect(parseRules('{"enabled":true,"leadMin":-3}').leadMin).toBe(5);
    expect(parseRules("kaputt").enabled).toBe(false);
  });

  it("writes VALARM triggers and a Shortcuts deep link", () => {
    const ics = alarmIcs([view("first", mon0800)], parseRules('{"enabled":false,"leadMin":120}'), now);
    expect(ics).toContain("BEGIN:VALARM");
    expect(ics).toContain("TRIGGER:-PT120M");
    expect(ics).toContain("SUMMARY:Erste Vorlesung: Vorlesung first");
    expect(shortcutUrl(mon0800 - 3600)).toBe("shortcuts://run-shortcut?name=HWR%20App%20Wecker&input=text&text=07%3A00");
  });
});
