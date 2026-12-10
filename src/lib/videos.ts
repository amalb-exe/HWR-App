// Learning videos for study topics:
// - always: search links (YouTube, Studyflix)
// - Studyflix matches via the UniManager server (/api/videos/studyflix)
// - YouTube matches via the YouTube Data API with the user's own key (optional)
// - AI: Claude's web search restricted to youtube.com and studyflix.de (optional)

import { loadSecret } from "../core/credentials";
import { syncServer } from "../core/deviceSync";
import { aiJson } from "./ai";
import type { StudyTopic, VideoLink } from "./studyPlan";

export function searchLinks(query: string): VideoLink[] {
  const q = encodeURIComponent(query);
  return [
    { title: "Auf YouTube suchen", url: `https://www.youtube.com/results?search_query=${q}`, source: "suche" },
    { title: "Auf Studyflix suchen", url: `https://studyflix.de/suche?query=${q}`, source: "suche" },
  ];
}

const decodeHtml = (s: string) =>
  s
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

export async function studyflixVideos(query: string, max = 2): Promise<VideoLink[]> {
  const server = await syncServer();
  if (!server) return [];
  const res = await fetch(`${server}/api/videos/studyflix?q=${encodeURIComponent(query)}`);
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `Studyflix-Suche: HTTP ${res.status}`);
  const items = (await res.json()) as Array<{ title: string; subtitle?: string; duration?: string; url: string; thumbnail?: string }>;
  return items.slice(0, max).map((v) => ({
    title: v.subtitle ? `${v.title} (${v.subtitle})` : v.title,
    url: v.url,
    source: "studyflix",
    duration: v.duration,
    thumbnail: v.thumbnail,
  }));
}

export async function youtubeVideos(query: string, max = 2): Promise<VideoLink[]> {
  const key = await loadSecret("youtubeKey");
  if (!key) return [];
  const params = new URLSearchParams({
    part: "snippet",
    type: "video",
    maxResults: String(max),
    relevanceLanguage: "de",
    regionCode: "DE",
    safeSearch: "strict",
    videoEmbeddable: "true",
    q: query,
    key,
  });
  const res = await fetch(`https://www.googleapis.com/youtube/v3/search?${params}`);
  const json = (await res.json().catch(() => ({}))) as {
    error?: { message?: string };
    items?: Array<{ id: { videoId?: string }; snippet: { title: string; channelTitle: string; thumbnails?: { medium?: { url: string } } } }>;
  };
  if (!res.ok) throw new Error(`YouTube-API: ${json.error?.message ?? `HTTP ${res.status}`}`);
  return (json.items ?? [])
    .filter((i) => i.id.videoId)
    .map((i) => ({
      title: decodeHtml(i.snippet.title),
      url: `https://www.youtube.com/watch?v=${i.id.videoId}`,
      source: "youtube" as const,
      channel: decodeHtml(i.snippet.channelTitle),
      thumbnail: i.snippet.thumbnails?.medium?.url,
    }));
}

/** Concrete videos from Studyflix (server) and YouTube (API key) plus the search links. */
export async function findVideos(query: string): Promise<{ videos: VideoLink[]; errors: string[] }> {
  const errors: string[] = [];
  const settled = await Promise.allSettled([studyflixVideos(query), youtubeVideos(query)]);
  const concrete: VideoLink[] = [];
  for (const s of settled) {
    if (s.status === "fulfilled") concrete.push(...s.value);
    else errors.push(s.reason instanceof Error ? s.reason.message : String(s.reason));
  }
  return { videos: [...concrete, ...searchLinks(query)], errors };
}

// ------------------------------------------------------------------ AI web search

const VIDEO_HOSTS = ["youtube.com", "studyflix.de"];

/** Only real video pages on the allowed platforms (no search pages or other sites). */
export function validVideoUrl(raw: string): VideoLink["source"] | null {
  try {
    const u = new URL(raw);
    const host = u.hostname.replace(/^www\.|^m\./, "");
    if (u.protocol !== "https:") return null;
    if (host === "youtu.be" && u.pathname.length > 1) return "youtube";
    if (host === "youtube.com" && ((u.pathname === "/watch" && u.searchParams.get("v")) || /^\/shorts\/[\w-]+/.test(u.pathname))) return "youtube";
    if (host === "studyflix.de" && /^\/[a-z-]+\/[a-z0-9-]+-\d+\/?$/.test(u.pathname)) return "studyflix";
    return null;
  } catch {
    return null;
  }
}

const AI_SYSTEM = `Du suchst passende deutschsprachige Lernvideos für Studierende.
Suche mit der Websuche auf YouTube und Studyflix nach Erklärvideos zu den genannten Themen. Bevorzuge kurze, seriöse Erklärvideos (Studyflix, Hochschul- und bekannte Lernkanäle).
Gib je Thema bis zu zwei Videos an. Verwende ausschließlich URLs, die in deinen Suchergebnissen vorkommen; erfinde keine.
Antworte am Ende nur mit JSON in dieser Form:
{"videos":[{"topicId":"…","title":"…","url":"https://…","source":"youtube"}]}`;

export async function aiVideos(topics: Pick<StudyTopic, "id" | "title" | "query">[]): Promise<Map<string, VideoLink[]>> {
  const list = topics.slice(0, 8);
  const r = await aiJson<{ videos?: Array<{ topicId: string; title: string; url: string }> }>({
    system: AI_SYSTEM,
    user: `Themen:\n${list.map((t) => `- topicId=${t.id}: ${t.title} (Suchbegriff: ${t.query})`).join("\n")}`,
    effort: "medium",
    webSearch: { allowedDomains: VIDEO_HOSTS, maxUses: Math.min(10, list.length * 2) },
  });
  const out = new Map<string, VideoLink[]>();
  const ids = new Set(list.map((t) => t.id));
  for (const v of r.videos ?? []) {
    const source = validVideoUrl(v.url);
    if (!source || !ids.has(v.topicId)) continue;
    const cur = out.get(v.topicId) ?? [];
    if (cur.length < 2 && !cur.some((c) => c.url === v.url)) cur.push({ title: v.title || "Lernvideo", url: v.url, source });
    out.set(v.topicId, cur);
  }
  return out;
}
