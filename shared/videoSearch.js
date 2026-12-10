// Keyless learning-video search for YouTube and Studyflix (no API key).
// Shared by the UniManager server (proxy/server.js), the Windows app (HTML fetched by Rust) and the
// mobile apps (HTML fetched natively); parsing lives only here. Plain JS so Node runs it unchanged.

/** @typedef {"youtube" | "studyflix"} VideoSite */
/** @typedef {{ title: string, url: string, source: VideoSite, channel?: string, duration?: string, thumbnail?: string }} VideoHit */

/** Search page of a site for a query (fixed templates – nothing else is ever fetched). */
export function searchPageUrl(site, query) {
  const q = encodeURIComponent(String(query).trim().slice(0, 100));
  return site === "youtube" ? `https://www.youtube.com/results?search_query=${q}&hl=de&gl=DE` : `https://studyflix.de/suche?query=${q}`;
}

/** Headers for the search pages; the consent cookie skips YouTube's EU cookie wall (rejecting tracking). */
export const SEARCH_HEADERS = {
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  "accept-language": "de-DE,de;q=0.9",
  cookie: "SOCS=CAI; CONSENT=PENDING+987",
};

function decodeEntities(s) {
  return String(s)
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** Extracts the JSON object assigned to `var ytInitialData = …;` by bracket matching. */
function initialData(html) {
  const marker = html.indexOf("ytInitialData");
  if (marker < 0) return null;
  const start = html.indexOf("{", marker);
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) {
      try {
        return JSON.parse(html.slice(start, i + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** @returns {VideoHit[]} */
export function parseYoutube(html, max = 3) {
  const data = initialData(html);
  if (!data) return [];
  /** @type {VideoHit[]} */
  const out = [];
  const stack = [data];
  while (stack.length && out.length < max) {
    const node = stack.pop();
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
      continue;
    }
    if (!node || typeof node !== "object") continue;
    const v = node.videoRenderer;
    if (v && typeof v.videoId === "string" && /^[\w-]{11}$/.test(v.videoId)) {
      const title = v.title?.runs?.map((r) => r.text).join("") ?? v.title?.simpleText;
      if (title && !v.upcomingEventData) {
        out.push({
          title,
          url: `https://www.youtube.com/watch?v=${v.videoId}`,
          source: "youtube",
          channel: v.ownerText?.runs?.[0]?.text,
          duration: v.lengthText?.simpleText,
          thumbnail: `https://i.ytimg.com/vi/${v.videoId}/mqdefault.jpg`,
        });
      }
      continue;
    }
    const values = Object.values(node);
    for (let i = values.length - 1; i >= 0; i--) stack.push(values[i]);
  }
  return out;
}

/** @returns {VideoHit[]} */
export function parseStudyflix(html, max = 3) {
  /** @type {VideoHit[]} */
  const out = [];
  for (const m of html.matchAll(/<a class="video-card[^"]*" href="(\/[a-z0-9-]+\/[a-z0-9-]+-\d+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const inner = m[2];
    const title = /<div class="title[^"]*">([^<]+)/.exec(inner)?.[1]?.trim();
    if (!title) continue;
    const subject = /<div class="subtitle[^"]*">([^<]+)/.exec(inner)?.[1]?.trim();
    out.push({
      title: decodeEntities(title),
      url: `https://studyflix.de${m[1]}`,
      source: "studyflix",
      channel: subject ? decodeEntities(subject) : undefined,
      duration: /Dauer:\s*([\d:]+)/.exec(inner)?.[1],
      thumbnail: /<img[^>]*src="(https:\/\/assets\.studyflix\.de\/[^"]+)"/.exec(inner)?.[1],
    });
    if (out.length >= max) break;
  }
  return out;
}

/** @returns {VideoHit[]} */
export function parseSearchPage(site, html, max = 3) {
  return site === "youtube" ? parseYoutube(html, max) : parseStudyflix(html, max);
}

/** "Elastizitaeten" → "Elastizitäten" (second try for searches without umlauts). */
export function withUmlauts(q) {
  return q.replace(/ae/g, "ä").replace(/oe/g, "ö").replace(/ue/g, "ü").replace(/Ae/g, "Ä").replace(/Oe/g, "Ö").replace(/Ue/g, "Ü");
}
