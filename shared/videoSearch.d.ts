export type VideoSite = "youtube" | "studyflix";
export interface VideoHit {
  title: string;
  url: string;
  source: VideoSite;
  channel?: string;
  duration?: string;
  thumbnail?: string;
}
export function searchPageUrl(site: VideoSite, query: string): string;
export const SEARCH_HEADERS: Record<string, string>;
export function parseYoutube(html: string, max?: number): VideoHit[];
export function parseStudyflix(html: string, max?: number): VideoHit[];
export function parseSearchPage(site: VideoSite, html: string, max?: number): VideoHit[];
export function withUmlauts(q: string): string;
