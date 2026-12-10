import { describe, expect, it } from "vitest";
import { parseStudyflix, parseYoutube, searchPageUrl, withUmlauts } from "../../shared/videoSearch.js";
import { validVideoUrl } from "./videos";

describe("keyless video search", () => {
  it("parses YouTube search results from ytInitialData", () => {
    const data = {
      contents: [
        { videoRenderer: { videoId: "ANiK5xJhXgw", title: { runs: [{ text: "Preiselastizität " }, { text: "erklärt" }] }, ownerText: { runs: [{ text: "Kanal" }] }, lengthText: { simpleText: "3:54" } } },
        { videoRenderer: { videoId: "kaputt", title: { runs: [{ text: "ungültige ID" }] } } },
        { shelf: { items: [{ videoRenderer: { videoId: "ZxKoGMvzkt8", title: { simpleText: "Zweites Video" } } }] } },
      ],
    };
    const html = `<script>var ytInitialData = ${JSON.stringify(data)};</script>`;
    expect(parseYoutube(html, 3)).toEqual([
      { title: "Preiselastizität erklärt", url: "https://www.youtube.com/watch?v=ANiK5xJhXgw", source: "youtube", channel: "Kanal", duration: "3:54", thumbnail: "https://i.ytimg.com/vi/ANiK5xJhXgw/mqdefault.jpg" },
      { title: "Zweites Video", url: "https://www.youtube.com/watch?v=ZxKoGMvzkt8", source: "youtube", channel: undefined, duration: undefined, thumbnail: "https://i.ytimg.com/vi/ZxKoGMvzkt8/mqdefault.jpg" },
    ]);
    expect(parseYoutube("<html>keine Daten</html>")).toEqual([]);
  });

  it("parses Studyflix video cards", () => {
    const html =
      '<a class="video-card svelte-x" href="/wirtschaft/preiselastizitat-1320" data-x="1"><img class="t" src="https://assets.studyflix.de/a.png" alt=""/> ' +
      '<div class="meta"><div class="title svelte-x">Preiselastizität <!--[0--><div class="subtitle svelte-x">Mikroökonomie</div></div> <div class="duration">Dauer: 05:37</div></div></a>';
    expect(parseStudyflix(html)).toEqual([
      { title: "Preiselastizität", url: "https://studyflix.de/wirtschaft/preiselastizitat-1320", source: "studyflix", channel: "Mikroökonomie", duration: "05:37", thumbnail: "https://assets.studyflix.de/a.png" },
    ]);
  });

  it("builds search URLs and validates AI links", () => {
    expect(searchPageUrl("studyflix", "Preis elastizität")).toBe("https://studyflix.de/suche?query=Preis%20elastizit%C3%A4t");
    expect(withUmlauts("Elastizitaeten")).toBe("Elastizitäten");
    expect(validVideoUrl("https://www.youtube.com/watch?v=ANiK5xJhXgw")).toBe("youtube");
    expect(validVideoUrl("https://www.youtube.com/results?search_query=x")).toBeNull();
    expect(validVideoUrl("https://studyflix.de/wirtschaft/preiselastizitat-1320")).toBe("studyflix");
    expect(validVideoUrl("https://example.com/watch?v=x")).toBeNull();
  });
});
