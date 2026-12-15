import { describe, expect, it } from "vitest";
import { buildViews, classify, computeOverrides, moodleLinkOverrides } from "./overrides";
import type { Lecture, LectureOverride } from "./types";
import { findMeeting, htmlToText } from "./util";

const L = (uid: string, title: string, start: number): Lecture => ({
  uid, title, lecturer: "Prof. Dr. Muster", room: "6B.2.01", startTs: start, endTs: start + 5400, online: false, cancelled: false, info: "", meetingUrl: null,
});

describe("meeting links", () => {
  it("finds BBB and Teams links with access codes", () => {
    const bbb = findMeeting("Link: https://meet.hwr-berlin.de/rooms/z5b-8vp-m9j-dbs/join\nZugangscode: 28hlhc\nBis morgen");
    expect(bbb).toEqual({ url: "https://meet.hwr-berlin.de/rooms/z5b-8vp-m9j-dbs/join", provider: "bbb", accessCode: "28hlhc" });
    const teams = findMeeting("Teams: https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc/0?context=x. Meeting-ID: 1 Passcode: Xy7kQ2");
    expect(teams?.provider).toBe("teams");
    expect(teams?.url).toBe("https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc/0?context=x");
    expect(teams?.accessCode).toBe("Xy7kQ2");
    expect(findMeeting("kein Link hier")).toBeNull();
  });

  it("Teams join links from HTML anchors, SafeLinks and teams.live.com", () => {
    const teams = "https://teams.microsoft.com/l/meetup-join/19%3ameeting_xyz%40thread.v2/0?context=%7b%22Tid%22%3a%221%22%7d";
    const safe = `https://eur01.safelinks.protection.outlook.com/?url=${encodeURIComponent(teams)}&amp;data=05%7C02&amp;reserved=0`;
    const body = htmlToText(`<p>Hi all,</p><p><a href="${safe}">Join the meeting now</a></p><p>Meeting-ID: 123 Kenncode: Ab12Cd</p>`);
    expect(findMeeting(body)).toEqual({ url: teams, provider: "teams", accessCode: "Ab12Cd" });
    expect(findMeeting(`Link: <https://teams.live.com/meet/9876?p=abc>`)?.url).toBe("https://teams.live.com/meet/9876?p=abc");
  });

  it("assigns a mail link via course alias and the mentioned time", () => {
    const a = Date.UTC(2027, 0, 5, 8) / 1000; // Tue 09:00 Berlin
    const b = Date.UTC(2027, 0, 5, 12, 30) / 1000; // 13:30
    const lectures = [L("a", "Business English", a), L("b", "Business English", b), L("c", "Recht", b)];
    const mail = { id: "m", source: "ox" as const, sender: "Smith, Jane", senderAddr: "jane@example.org", subject: "HWR English", receivedTs: a - 86400, url: null, courseName: null,
      body: "Our HWR English class on 05.01. at 13:30 takes place in Teams: https://teams.microsoft.com/meet/123456?p=xyz" };
    const ovs = computeOverrides(lectures, [mail]);
    expect(ovs.map((o) => [o.lectureUid, o.meetingUrl])).toEqual([["b", "https://teams.microsoft.com/meet/123456?p=xyz"]]);
  });

  it("a link-only mail provides the link without changing the status", () => {
    const s = classify("Hallo zusammen, hier der Raum für morgen: https://meet.hwr-berlin.de/b/abc-123 PIN 4711");
    expect(s?.kind).toBe("link");
    expect(s?.accessCode).toBe("4711");
  });

  it("maps Moodle course links to the module's lectures; status overrides stay", () => {
    const t = Date.UTC(2027, 0, 4, 8) / 1000;
    const lectures = [L("a", "Wirtschaftsinformatik II", t), L("b", "Wirtschaftsinformatik II", t + 7 * 86400), L("c", "Recht", t)];
    const links = [{ courseName: "WI-M05 Wirtschaftsinformatik II (WiSe 26/27)", title: "Online-Raum", url: "https://meet.hwr-berlin.de/rooms/x/join", accessCode: "abc123" }];
    const ovs = moodleLinkOverrides(lectures, links, t - 3600);
    expect(ovs.map((o) => o.lectureUid)).toEqual(["a", "b"]);
    const cancel: LectureOverride = { id: "x", lectureUid: "a", kind: "cancelled", newRoom: null, meetingUrl: null, mailId: "m", snippet: "", receivedTs: 10 };
    const v = buildViews(lectures, [...ovs, cancel], []).find((l) => l.uid === "a")!;
    expect([v.effectiveCancelled, v.meetingLink, v.meetingProvider, v.accessCode]).toEqual([true, "https://meet.hwr-berlin.de/rooms/x/join", "bbb", "abc123"]);
  });
});

describe("mail → timetable entry", () => {
  const day = Date.UTC(2027, 0, 5, 8) / 1000; // Tue 09:00 Berlin
  const lec = { ...L("x", "Makroökonomie", day), lecturer: "Prof. Dr. Keller" };
  const mail = (body: string) => ({ id: "m1", source: "ox" as const, sender: "Keller, Anna", senderAddr: "anna.keller@hwr-berlin.de", subject: "Makroökonomie morgen", receivedTs: day - 86400 + 3600, body, url: null, courseName: null });

  it("later start and new room", async () => {
    const { suggestFromMail } = await import("./overrides");
    const s = suggestFromMail(mail("Liebe Studierende, die Vorlesung beginnt morgen erst ab 09:45 in Raum 1.302."), [lec], day - 86400);
    expect(s).toMatchObject({ replaces: "x", room: "1.302", startTs: day + 2700, endTs: lec.endTs });
  });
  it("replacement date with time range", async () => {
    const { suggestFromMail } = await import("./overrides");
    const s = suggestFromMail(mail("Ersatztermin für Makroökonomie: 12.01.2027 von 14:00 bis 15:30 Uhr, Raum 6B.2.01"), [lec], day - 86400);
    expect(s).toMatchObject({ replaces: null, room: "6B.2.01", startTs: Date.UTC(2027, 0, 12, 13) / 1000, endTs: Date.UTC(2027, 0, 12, 14, 30) / 1000 });
  });
});

describe("BVG dynamic alarm", () => {
  it("moves the alarm for delays and cancellations of the planned connection", async () => {
    const { transitShift, BVG_DEFAULT } = await import("./bvg");
    const start = 10_000_000;
    const cfg = { ...BVG_DEFAULT, travelMin: 30, lines: ["U5"] };
    const dep = (min: number, extra = {}) => ({ line: "U5", product: "subway", direction: "Hönow", plannedTs: start - min * 60, ts: start - min * 60, delayMin: 0, cancelled: false, platform: null, ...extra });
    expect(transitShift([dep(40), dep(32)], cfg, start)).toBeNull();
    expect(transitShift([dep(40), dep(32, { delayMin: 7 })], cfg, start)?.min).toBe(7);
    expect(transitShift([dep(40), dep(32, { cancelled: true })], cfg, start)?.min).toBe(10);
  });
});
