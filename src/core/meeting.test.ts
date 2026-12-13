import { describe, expect, it } from "vitest";
import { buildViews, classify, moodleLinkOverrides } from "./overrides";
import type { Lecture, LectureOverride } from "./types";
import { findMeeting } from "./util";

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
