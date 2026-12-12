import { describe, expect, it } from "vitest";
import type { MailItem } from "../core/types";
import { bulkSenders, cleanBody, extractiveTldr, lecturerSurnames, ruleTriage, type TriageContext } from "./mailTriage";

const mail = (over: Partial<MailItem>): MailItem => ({
  id: over.id ?? "ox:1",
  source: "ox",
  sender: "Unbekannt",
  senderAddr: "x@example.org",
  subject: "",
  receivedTs: 1_800_000_000,
  body: "",
  url: null,
  courseName: null,
  ...over,
});

const ctx = (over: Partial<TriageContext> = {}): TriageContext => ({ lecturers: [], bulkSenders: new Set(), ...over });

describe("rule triage", () => {
  it("rates lecturer mails with a deadline as important", () => {
    const r = ruleTriage(
      mail({
        sender: "Prof. Dr. Erika Beispiel",
        senderAddr: "erika.beispiel@hwr-berlin.de",
        subject: "Abgabe Hausarbeit",
        body: "Liebe Studierende,\nbitte reichen Sie die Hausarbeit bis zum 15.01.2027 um 12 Uhr in Moodle ein.\nViele Grüße\nErika Beispiel",
      }),
      ctx({ lecturers: lecturerSurnames(["Prof. Dr. Erika Beispiel, Dr. Max Muster"]) }),
    );
    expect(r.important).toBe(true);
    expect(r.category).toBe("dozent");
  });

  it("rates the examination office as important", () => {
    const r = ruleTriage(mail({ sender: "Prüfungsamt FB2", senderAddr: "pruefungsamt-fb2@hwr-berlin.de", subject: "Prüfungsanmeldung WiSe" }), ctx());
    expect(r.important).toBe(true);
    expect(r.category).toBe("verwaltung");
  });

  it("rates recurring newsletters as unimportant even if they mention a 'Frist'", () => {
    const r = ruleTriage(
      mail({
        sender: "AStA der HWR",
        senderAddr: "newsletter@asta.hwr-berlin.de",
        subject: "AStA-Newsletter Dezember",
        body: "Bewerbungsfrist für das Sommerfest-Team! Party am Freitag. Abmelden: https://example.org",
      }),
      ctx(),
    );
    expect(r.important).toBe(false);
    expect(["newsletter", "rundmail"]).toContain(r.category);
  });

  it("detects mass mailings by repetition", () => {
    const mails = ["Tipp 1", "Tipp 2", "Tipp 3"].map((subject, i) => mail({ id: `ox:${i}`, senderAddr: "events@hwr-berlin.de", subject }));
    expect(bulkSenders(mails).has("events@hwr-berlin.de")).toBe(true);
    expect(bulkSenders([mail({ subject: "Frage" }), mail({ subject: "Re: Frage" }), mail({ subject: "AW: Frage" })]).size).toBe(0);
  });

  it("treats lecture changes as important", () => {
    const r = ruleTriage(mail({ subject: "Vorlesung morgen", body: "Die Vorlesung am Dienstag entfällt leider." }), ctx());
    expect(r.important).toBe(true);
    expect(r.reason).toBe("Änderung einer Veranstaltung");
  });
});

describe("extractive TL;DR", () => {
  it("drops greeting, quotes and signature", () => {
    expect(cleanBody("Hallo zusammen,\nInhalt.\n> zitiert\nViele Grüße\nName")).toEqual(["Inhalt."]);
  });

  it("keeps the sentences with dates, deadlines and requests", () => {
    const tldr = extractiveTldr({
      subject: "Klausur",
      body:
        "Liebe Studierende,\n" +
        "ich hoffe, Sie hatten schöne Feiertage. Das Wetter war ja sehr wechselhaft in den letzten Wochen. " +
        "Die Klausur findet am 3. Februar um 10:00 Uhr in Raum 6B.2.01 statt. " +
        "Bitte melden Sie sich bis zum 20.01. im Prüfungsportal an. " +
        "Bringen Sie einen Taschenrechner mit.\n" +
        "Mit freundlichen Grüßen\nProf. Muster",
    });
    expect(tldr.length).toBeGreaterThanOrEqual(2);
    expect(tldr.length).toBeLessThanOrEqual(3);
    expect(tldr.join(" ")).toContain("3. Februar um 10:00 Uhr");
    expect(tldr.join(" ")).toContain("bis zum 20.01.");
    expect(tldr.join(" ")).not.toContain("Wetter");
  });

  it("falls back to the subject for empty mails", () => {
    expect(extractiveTldr({ subject: "Nur ein Betreff", body: "" })).toEqual(["Nur ein Betreff"]);
  });
});

describe("webmail text normalisation", () => {
  it("turns Open-Xchange display text into plain text", async () => {
    const { normalizeBody } = await import("../core/scrapers/oxMail");
    const t = normalizeBody("Kind regards,<br><br>Canice<br>Here&#39;s the link: <a href=\"https://x.org\">Join</a>");
    expect(t).not.toMatch(/<br>|&#39;|<a /);
    expect(t).toContain("Here's the link");
    expect(t).toContain("Canice");
  }, 20_000); // first call loads the HTML parser – slow on busy CI runners
});
