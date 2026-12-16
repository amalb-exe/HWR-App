// B1: live check for meeting links shortly before an online lecture (lecturers often publish the
// BBB room only ~5 min before the start). Found links are stored locally ("live_links").

import { courseFor } from "./campus";
import { db, getSetting, setSetting } from "./db";
import { parseJsonMap, type LiveLinks } from "./lectureEdits";
import { liveCandidates, type LiveCandidate } from "./moodleCourse";
import type { LectureView } from "./types";

/** Window: 15 min before until 15 min after the start. */
export const inLiveWindow = (l: LectureView, now: number) =>
  !l.effectiveCancelled && (l.effectiveOnline || l.meetingLink != null) && now >= l.startTs - 900 && now <= l.startTs + 900;

const seen = new Map<string, Set<string>>();

/** Checks the lecture's Moodle course; returns a newly found link (already stored) or null. */
export async function checkLiveLink(l: LectureView): Promise<LiveCandidate | null> {
  const course = courseFor(l.title, await db.courses.toArray());
  if (!course) return null;
  const cands = await liveCandidates(course, l.startTs - 6 * 3600);
  const known = seen.get(l.uid);
  seen.set(l.uid, new Set(cands.map((c) => c.url)));
  const direct = (c: LiveCandidate) => !c.url.includes("moodle");
  // Without a link: best candidate. With a link: only a direct link that just appeared.
  const pick = !l.meetingLink ? cands[0] : known ? cands.find((c) => direct(c) && !known.has(c.url) && c.url !== l.meetingLink) : undefined;
  if (!pick) return null;
  const now = Math.floor(Date.now() / 1000);
  const live = parseJsonMap<LiveLinks[string]>(await getSetting("live_links"));
  if (live[l.uid]?.url === pick.url) return null;
  for (const [k, v] of Object.entries(live)) if (v.ts < now - 2 * 86_400) delete live[k];
  live[l.uid] = { url: pick.url, accessCode: pick.accessCode, ts: now };
  await setSetting("live_links", JSON.stringify(live));
  return pick;
}
