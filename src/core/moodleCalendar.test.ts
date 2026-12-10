import { describe, expect, it } from "vitest";
import { calendarExtras, calendarTasks, normalizeCalendarUrl } from "./moodleCalendar";
import type { Task } from "./types";

describe("normalizeCalendarUrl", () => {
  const base = "https://moodle.hwr-berlin.de/calendar/export_execute.php?userid=1&authtoken=abc";

  it("upgrades monthnow to recentupcoming and accepts webcal", () => {
    const u = new URL(normalizeCalendarUrl(`${base.replace("https", "webcal")}&preset_what=all&preset_time=monthnow`));
    expect(u.protocol).toBe("https:");
    expect(u.searchParams.get("preset_time")).toBe("recentupcoming");
  });

  it("rejects foreign hosts and non-calendar URLs", () => {
    expect(() => normalizeCalendarUrl("https://example.com/calendar/export_execute.php?userid=1&authtoken=a")).toThrow();
    expect(() => normalizeCalendarUrl("https://moodle.hwr-berlin.de/my/")).toThrow();
  });
});

describe("calendarTasks", () => {
  const ics = [
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT",
    "UID:100001@moodle.hwr-berlin.de",
    "SUMMARY:Gruppeneinteilung Projekt &amp\\; Vortrag Anmeldung ist fällig",
    "DESCRIPTION:",
    "CATEGORIES:WI-XX/1-M10-Demo-WiSe-2026",
    "DTSTART:20261215T210000Z",
    "DTEND:20261215T210000Z",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");

  it("decodes Moodle's HTML entities and uses CATEGORIES as course", () => {
    const [t] = calendarTasks(ics);
    expect(t.name).toBe("Gruppeneinteilung Projekt & Vortrag Anmeldung ist fällig");
    expect(t.courseName).toBe("WI-XX/1-M10-Demo-WiSe-2026");
    expect(t.dueTs).toBe(Date.UTC(2026, 11, 15, 21) / 1000);
    expect(t.id).toBe("cal:100001@moodle.hwr-berlin.de");
  });

  it("skips events that the Moodle sync already knows", () => {
    const events = calendarTasks(ics);
    const synced: Task = { ...events[0], id: "assign:9", name: "Gruppeneinteilung Projekt & Vortrag Anmeldung" };
    expect(calendarExtras(events, [synced])).toEqual([]);
    expect(calendarExtras(events, [])).toHaveLength(1);
  });
});
