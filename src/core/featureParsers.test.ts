import { beforeEach, describe, expect, it, vi } from "vitest";
import { isCorrect, mergeBank, parseReviewQuestion, rightAnswerTexts } from "../lib/quiz";
import { balance, monthCsv, workedMin } from "../lib/praxis";
import { textPdf } from "../lib/pdfText";
import { streak } from "../lib/studyLog";
import { silentWindows } from "../lib/watchers";
import type { SamPage } from "./scrapers/sam";
import { dueAlert, extractDeadlines, freeRooms, openRegistrations, roomSlots } from "./samWatch";

// ------------------------------------------------------------------ Moodle auth fallback

const state = vi.hoisted(() => ({ secrets: new Map<string, string>(), requests: [] as string[], tokenFails: true }));
vi.mock("./credentials", () => ({
  loadSecret: async (id: string) => state.secrets.get(id) ?? null,
  saveSecret: async (id: string, v: string) => void (v ? state.secrets.set(id, v) : state.secrets.delete(id)),
}));
vi.mock("./transport", () => ({
  transport: () => ({
    request: async (r: { url: string }) => {
      state.requests.push(r.url);
      if (r.url.includes("login/token.php")) {
        if (state.tokenFails) throw new Error("Netzwerkfehler: error sending request for url (https://moodle.hwr-berlin.de/login/token.php)");
        return { status: 200, url: r.url, headers: {}, body: '{"token":"t123"}' };
      }
      return { status: 200, url: r.url, headers: {}, body: "{}" };
    },
  }),
}));
vi.mock("./platform", async (orig) => ({ ...(await orig<object>()) }));

describe("Moodle access without token.php", () => {
  beforeEach(async () => {
    const { session } = await import("./session");
    session.reset();
    state.secrets.clear();
    state.requests.length = 0;
    vi.spyOn(session, "credentials").mockResolvedValue({ username: "s_test", password: "x" } as never);
  });

  it("network error at token.php → web session, no error, no retry storm", async () => {
    const { moodleAccess } = await import("./scrapers/moodle");
    await expect(moodleAccess()).resolves.toBe("web");
    await expect(moodleAccess()).resolves.toBe("web");
    expect(state.requests.filter((u) => u.includes("token.php"))).toHaveLength(1);
  });

  it("active web session skips token.php on the critical path; saved token is reused", async () => {
    const { session } = await import("./session");
    const { moodleAccess } = await import("./scrapers/moodle");
    session.sesskey = "abc";
    await expect(moodleAccess()).resolves.toBe("web");
    state.secrets.set("moodleAutoToken", "saved");
    session.wsToken = null;
    await expect(moodleAccess()).resolves.toBe("ws");
  });
});

// ------------------------------------------------------------------ quiz review parser

const mc = `<div class="que multichoice"><div class="qtext"><p>Was ist ein Kaufvertrag?</p></div>
<div class="answer"><div class="r0"><input type="radio"><div class="flex-fill">a. Ein Schuldverhältnis</div></div>
<div class="r1"><input type="radio"><div class="flex-fill">b. Ein Realakt</div></div></div>
<div class="rightanswer">Die richtige Antwort ist: Ein Schuldverhältnis</div></div>`;
const tf = `<div class="qtext">BGB gilt.</div><div class="rightanswer">Die richtige Antwort ist 'Wahr'.</div>`;
const match = `<div class="qtext">Ordne zu</div><table class="answer"><tr><td class="text">§ 433</td><td><select><option>Auswählen …</option><option>Kauf</option><option>Miete</option></select></td></tr>
<tr><td class="text">§ 535</td><td></td></tr></table><div class="rightanswer">Die richtige Antwort ist: § 433 → Kauf, § 535 → Miete</div>`;

describe("quiz trainer", () => {
  it("parses single choice, true/false and matching from attempt reviews", () => {
    const q = parseReviewQuestion({ type: "multichoice", html: mc, slot: 1 }, "Recht", "Test 1")!;
    expect([q.type, q.options, q.answer]).toEqual(["single", ["Ein Schuldverhältnis", "Ein Realakt"], [0]]);
    expect(parseReviewQuestion({ type: "truefalse", html: tf, slot: 2 }, "Recht", "T")!.answer).toEqual([0]);
    const m = parseReviewQuestion({ type: "match", html: match, slot: 3 }, "Recht", "T")!;
    expect([m.options, m.answer, m.choices]).toEqual([["§ 433", "§ 535"], ["Kauf", "Miete"], ["Kauf", "Miete"]]);
    expect(parseReviewQuestion({ type: "description", html: mc, slot: 4 }, "Recht", "T")).toBeNull();
  });

  it("grades answers and keeps stats when merging", () => {
    const q = parseReviewQuestion({ type: "multichoice", html: mc, slot: 1 }, "Recht", "Test 1")!;
    expect([isCorrect(q, [0]), isCorrect(q, [1])]).toEqual([true, false]);
    const open = { ...q, type: "open" as const, answer: ["Angebot und Annahme begründen den Vertrag"] };
    expect(isCorrect(open, ["Durch Angebot und Annahme entsteht der Vertrag"])).toBe(true);
    const merged = mergeBank([{ ...q, stats: { ok: 3, bad: 1 } }], [q]);
    expect(merged[0].stats).toEqual({ ok: 3, bad: 1 });
    expect(rightAnswerTexts("<div class='rightanswer'>Die richtigen Antworten sind: A, B</div>")).toEqual(["A", "B"]);
  });
});

// ------------------------------------------------------------------ S.A.M. evaluations

const page = (lines: string[]): SamPage =>
  ({ url: "", title: "", loginRequired: false, nav: [], tabs: [], items: [], empty: [], pagination: null, filters: null, sections: [], tables: [{ columns: [], rows: lines.map((t) => ({ href: null, cells: [{ text: t, href: null }] })) }] }) as SamPage;

describe("S.A.M. watchers", () => {
  it("finds free rooms from VVZ rows with minutes until next booking", () => {
    const slots = roomSlots([page(["Recht | Mo 09:45-11:15 | 6B.2.01", "BWL | Mo 12:00 - 13:30 | 6B.2.01; Mi 08:00-09:30 | 6A.409", "Mathe | Mo 08:00-11:15 | B 5.01"])]);
    expect(slots).toHaveLength(4);
    expect(freeRooms(slots, 0, 11 * 60 + 20, "lichtenberg")).toEqual([
      { room: "6A.409", freeMin: null },
      { room: "6B.2.01", freeMin: 40 },
    ]);
    expect(freeRooms(slots, 0, 10 * 60, "lichtenberg")).toEqual([{ room: "6A.409", freeMin: null }]);
  });

  it("extracts registration/withdrawal deadlines and open mandatory modules", () => {
    const d = extractDeadlines(page(["Rücktritt von der Prüfung möglich bis 15.01.2027, 23:59 Uhr", "Anmeldezeitraum 01.12.2026 - 10.12.2026", "Klausur Recht 20.01.2027"]), "Prüfungen");
    expect(d.map((x) => [x.kind, new Date(x.ts * 1000).toISOString()])).toEqual([
      ["ruecktritt", "2027-01-15T22:59:00.000Z"],
      ["anmeldung", "2026-12-10T22:59:00.000Z"],
    ]);
    expect(openRegistrations(page(["Pflichtmodul Statistik | nicht angemeldet", "Wahlmodul X | nicht angemeldet"]))).toHaveLength(1);
    const ts = 1_000_000;
    expect([dueAlert(ts, ts - 70 * 3600, []), dueAlert(ts, ts - 70 * 3600, [72]), dueAlert(ts, ts - 5 * 3600, [72, 24]), dueAlert(ts, ts + 1, [])]).toEqual([72, null, 6, null]);
  });
});

// ------------------------------------------------------------------ practice hub, streaks, silent windows, PDF

describe("helpers", () => {
  it("practice phase: worked time, flexitime balance, CSV", () => {
    const log = { "2027-03-01": { start: "08:00", end: "17:00", pause: 30, note: "Controlling" }, "2027-03-02": { start: "09:00", end: "16:00", pause: 30, note: "Meeting; \"Jour fixe\"" } };
    expect(workedMin(log["2027-03-01"])).toBe(510);
    expect(balance(log, 8)).toBe(510 + 390 - 960);
    expect(monthCsv(log, "2027-03").split("\n")[2]).toBe('"02.03.2027";"09:00";"16:00";"30";"6:30";"Meeting; ""Jour fixe"""');
  });

  it("study streaks", () => {
    expect(streak({ "2027-03-01": 30, "2027-03-02": 10, "2027-03-04": 60, "2027-03-05": 20 }, "2027-03-05")).toEqual({ current: 2, best: 2 });
    expect(streak({ "2027-03-04": 60 }, "2027-03-05")).toEqual({ current: 1, best: 1 });
  });

  it("silent windows: in-person only, 2 min early, back-to-back merged", () => {
    const base = { title: "x", effectiveCancelled: false, online: false, meetingLink: null } as never as Parameters<typeof silentWindows>[0][number];
    const t = 2_000_000_000;
    const w = silentWindows([{ ...base, startTs: t, endTs: t + 5400 }, { ...base, startTs: t + 5400 + 900, endTs: t + 9000 + 900 }, { ...base, online: true, startTs: t + 20000, endTs: t + 25000 }], t - 100);
    expect(w).toEqual([{ start: t - 120, end: t + 9900 }]);
  });

  it("writes a valid PDF", async () => {
    const pdf = await textPdf("Tätigkeitsnachweis", ["Zeile ä"]).text();
    expect(pdf.startsWith("%PDF-1.4")).toBe(true);
    expect(pdf).toMatch(/\/Count 1/);
    expect(pdf.trimEnd().endsWith("%%EOF")).toBe(true);
  });
});
