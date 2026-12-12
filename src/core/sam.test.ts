import { describe, expect, it } from "vitest";
import { parseSamPage } from "./scrapers/sam";

const START = `<html><head><title>Startseite</title></head><body>
<nav id="top-navigation"><a href="https://sam.hwr-berlin.de/de/mein-studium/timetable.php">Stundenplan</a>
<a href="https://sam.hwr-berlin.de/de/profil/finanzstatus.php">Finanzstatus</a><a href="https://sam.hwr-berlin.de/?logout">Ausloggen</a></nav>
<main><a name="Update"></a><section><div class="container"><p>&nbsp;</p></div></section>
<a name="Aktuelle Aktivitäten"></a><section class="news"><ul class="nav nav-tabs" role="tablist">
<li><a href="https://sam.hwr-berlin.de/#meetings" aria-controls="meetings"><h3>Nächste Termine</h3> <span class="badge">0</span></a></li>
<li><a href="https://sam.hwr-berlin.de/#messages" aria-controls="messages"><h3>Neuigkeiten</h3> <span class="badge">1</span></a></li></ul>
<div class="tab-content"><div role="tabpanel" class="tab-pane active" id="meetings"><div class="list-group"><div class="list-group-item"><div class="media"><div class="media-body"><div class="text-center">Es wurden keine Termine gefunden</div></div></div></div></div></div>
<div role="tabpanel" class="tab-pane" id="messages"><div class="list-group"><div class="list-group-item media"><div class="media-body">
<p>von S.A.M. Info | 01.12.2026</p><h4 class="media-heading">Rückmeldung</h4><div><p>Bitte <strong>rechtzeitig</strong> zurückmelden.</p></div>
<a class="btn btn-default pull-right" href="https://sam.hwr-berlin.de/de/news.php?p_id=9&amp;action=newsResponsive.newsResponsiveDetailPage&amp;newsId=4">Neuigkeit lesen</a></div></div></div></div></div></section>
<a name="Hinweise"></a><section><div class="container"><div>FAQs in der <a href="https://sam-knowledge.hwr-berlin.de/">Knowledge Base</a></div></div></section></main></body></html>`;

const TABLE = `<html><body><main><h1>Vorlesungsverzeichnis</h1>
<form id="f" action="" method="get"><input type="text" name="search-text" placeholder="Suche"><select name="term" title="Semester"><option value="1" selected>WiSe</option><option value="2">SoSe</option></select></form>
<table class="table table-update"><thead><tr><td data-column="offer-number">Angebotsnummer</td><td data-column="series-label">Bezeichnung</td><td data-column="credits">Credits</td></tr></thead>
<tbody><tr><td data-column="offer-number"><a href="?p_id=40&amp;action=course.courseDetailPage&amp;courseLectureSeriesId=1">WI-M01</a></td><td data-column="series-label">Mathematik I</td><td data-column="credits">5</td></tr></tbody></table>
<div class="simo-pagination"><div class="simo-pagination__count"><b class="paginator-count">1167</b> Ergebnisse</div><ul class="simo-pagination__pages"><li><a class="btn btn-icon active">1</a></li><li><a href="?page=2&amp;paginationSize=50" class="btn btn-icon">2</a></li><li><a href="?page=24&amp;paginationSize=50" class="btn btn-icon"><i class="fa-regular fa-chevrons-right"></i></a></li></ul>
<div class="simo-pagination__results">Ergebnisse pro Seite: <ul class="dropdown-menu"><li><a href="?page=1&amp;paginationSize=10">10</a></li><li><a href="?page=1&amp;paginationSize=100">100</a></li></ul></div></div>
</main></body></html>`;

describe("S.A.M. page parser", () => {
  it("reads dashboard tabs with counters, news items, empty states and sections", () => {
    const p = parseSamPage(START, "https://sam.hwr-berlin.de/");
    expect(p.loginRequired).toBe(false);
    expect(p.tabs).toEqual([
      { id: "meetings", label: "Nächste Termine", count: 0 },
      { id: "messages", label: "Neuigkeiten", count: 1 },
    ]);
    expect(p.empty).toEqual([{ group: "meetings", text: "Es wurden keine Termine gefunden" }]);
    expect(p.items).toHaveLength(1);
    expect(p.items[0]).toMatchObject({ group: "messages", title: "Rückmeldung", meta: "von S.A.M. Info | 01.12.2026", linkLabel: "Neuigkeit lesen" });
    expect(p.items[0].href).toContain("newsId=4");
    expect(p.items[0].html).toContain("<strong>rechtzeitig</strong>");
    expect(p.sections.map((s) => s.title)).toEqual(["Hinweise"]);
    expect(p.nav.map((n) => n.label)).toEqual(["Stundenplan", "Finanzstatus", "Ausloggen"]);
  });

  it("reads academyFIVE tables, pagination and filter forms", () => {
    const p = parseSamPage(TABLE, "https://sam.hwr-berlin.de/de/vorlesungsverzeichnis.php");
    expect(p.title).toBe("Vorlesungsverzeichnis");
    expect(p.tables[0].columns.map((c) => c.key)).toEqual(["offer-number", "series-label", "credits"]);
    expect(p.tables[0].rows[0].cells.map((c) => c.text)).toEqual(["WI-M01", "Mathematik I", "5"]);
    expect(p.tables[0].rows[0].href).toBe("https://sam.hwr-berlin.de/de/vorlesungsverzeichnis.php?p_id=40&action=course.courseDetailPage&courseLectureSeriesId=1");
    expect(p.pagination?.count).toBe(1167);
    expect(p.pagination?.pages.map((x) => [x.label, x.active, !!x.href])).toEqual([
      ["1", true, false],
      ["2", false, true],
      ["»", false, true],
    ]);
    expect(p.pagination?.sizes.map((z) => z.label)).toEqual(["10", "100"]);
    expect(p.filters?.fields.map((f) => [f.name, f.kind, f.value])).toEqual([
      ["term", "select", "1"],
      ["search-text", "text", ""],
    ]);
  });

  it("detects the login page", () => {
    expect(parseSamPage('<main><input id="username-input"></main>', "https://sam.hwr-berlin.de/").loginRequired).toBe(true);
  });
});
