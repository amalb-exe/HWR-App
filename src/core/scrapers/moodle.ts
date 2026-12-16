// Moodle adapter (moodle.hwr-berlin.de).
// Primary: official web services with a `moodle_mobile_app` token (structured JSON).
// Fallback (token service disabled): session-cookie AJAX (`lib/ajax/service.php`) plus
// HTML scraping of course pages with Moodle 3.x and 4.x selector generations.

import { loadSecret, saveSecret } from "../credentials";
import { attr, blockText, parseHtml, selectSafe, textOf, type El } from "../html";
import { MOODLE_BASE, session, AuthError } from "../session";
import { transport } from "../transport";
import type { Course, FileItem, MailItem, Task } from "../types";
import {
  findMeeting,
  absolutize,
  collapse,
  extension,
  filenameFromUrl,
  htmlToText,
  mimeFromFilename,
  nowTs,
  parseMoodleDatetime,
  stableId,
} from "../util";

export type Access = "ws" | "web";

export interface Activity {
  cmid: number;
  modname: string;
  name: string;
  url: string;
  section: string;
  dueTs: number | null;
  completed: boolean;
  fileExt: string | null;
  /** 0 open, 1 done, 2 passed, 3 failed (Moodle completion state); null = no tracking. */
  completion?: number | null;
  /** Access restriction text (lock icon) or null. */
  locked?: string | null;
}

/** Meeting link found in a course (URL/BigBlueButton activity or a description text). */
export interface MeetingRef {
  courseName: string;
  title: string;
  url: string;
  accessCode: string | null;
}

export interface MoodleSnapshot {
  courses: Course[];
  files: FileItem[];
  tasks: Task[];
  announcements: MailItem[];
  warnings: string[];
  /** Courses whose content was fetched completely (others keep their cached files). */
  completeCourses: number[];
  meetingLinks: MeetingRef[];
}

export class MoodleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MoodleError";
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const CMID_RE = /\/mod\/([a-z_]+)\/view\.php\?(?:[^#]*&)?id=(\d+)/;
const COURSE_ID_RE = /\/course\/view\.php\?(?:[^#]*&)?id=(\d+)/;
const ICON_EXT_RE = /\/f\/([a-z]+)(?:-\d+)?/;
const DUE_LINE_RE = /(fällig|due|schließt|closes|abgabe|abgabetermin|endet|bis)/i;

const SECTION_SELECTORS = ["li.section", '[data-for="section"]', "div.section", 'li[id^="section-"]'];
const SECTION_TITLE_SELECTORS = ['[data-for="section_title"]', ".sectionname", "h3", "h4"];
const ACTIVITY_SELECTOR = 'li.activity, [data-for="cmitem"]';
const ACTIVITY_LINK_SELECTOR = 'a.aalink, .activityname a, .activityinstance a, a[href*="/mod/"]';
const DATES_SELECTOR = '[data-region="activity-dates"], .activity-dates, .activitydates, .description .activity-information';
const COMPLETED_SELECTOR =
  '[data-region="completion-info"] .btn-success, [data-region="completion-info"] .badge.bg-success, [data-region="completion-info"] .alert-success, .completion-info .badge-success, .completion-dropdown .btn-success, img[src*="completion-auto-y"], img[src*="completion-manual-y"]';

const ICON_KIND_EXT: Record<string, string> = {
  pdf: "pdf",
  powerpoint: "pptx",
  document: "docx",
  spreadsheet: "xlsx",
  archive: "zip",
  image: "png",
  text: "txt",
  video: "mp4",
  audio: "mp3",
};

const str = (v: Json): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const num = (v: Json): number | null => {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v))) return Number(v);
  return null;
};
const plain = (s: string) => collapse(htmlToText(s));

/** Flattens JSON args into Moodle REST form params: `a[0]=1`, `b[key]=x`. */
export function flattenArgs(prefix: string, value: Json, out: Array<[string, string]> = []): Array<[string, string]> {
  if (value === null || value === undefined) return out;
  if (Array.isArray(value)) value.forEach((v, i) => flattenArgs(`${prefix}[${i}]`, v, out));
  else if (typeof value === "object") {
    for (const [k, v] of Object.entries(value)) flattenArgs(prefix ? `${prefix}[${k}]` : k, v, out);
  } else if (typeof value === "boolean") out.push([prefix, value ? "1" : "0"]);
  else out.push([prefix, String(value)]);
  return out;
}

export function cmidFromUrl(url: string): { modname: string; cmid: number } | null {
  const m = CMID_RE.exec(url);
  return m ? { modname: m[1], cmid: Number(m[2]) } : null;
}

const taskId = (modname: string, cmid: number) => `${modname}-cm:${cmid}`;

// ------------------------------------------------------------------ transport

/** A token the user entered (Moodle › Profil › Sicherheitsschlüssel) was rejected → fall back to token.php. */
let ownTokenRejected = false;

/** After the user changed their own token: try it again. */
export function resetOwnToken(): void {
  ownTokenRejected = false;
}

/** token.php failed (network/WAF/SSO): no new attempt for this long – the web session is used instead. */
const TOKEN_RETRY_S = 6 * 3600;
let tokenFailedAt = 0;
let tokenProbe: Promise<string | null> | null = null;

/** Token without network: the user's own one or the one saved from an earlier token.php. */
async function knownToken(): Promise<string | null> {
  if (session.wsToken) return session.wsToken;
  const own = ownTokenRejected ? null : await loadSecret("moodleToken").catch(() => null);
  const token = own ?? (await loadSecret("moodleAutoToken").catch(() => null));
  if (token) session.wsToken = token;
  return token;
}

async function wsToken(): Promise<string | null> {
  const known = await knownToken();
  if (known) return known;
  if (session.wsUnavailable || nowTs() - tokenFailedAt < TOKEN_RETRY_S) return null;
  tokenProbe ??= fetchToken().finally(() => (tokenProbe = null));
  return tokenProbe;
}

/** One token.php attempt; any failure (network, SSO page, disabled service) → web session, no error. */
async function fetchToken(): Promise<string | null> {
  const c = await session.credentials();
  let v: Json = {};
  try {
    const res = await transport().request({
      method: "POST",
      url: `${MOODLE_BASE}/login/token.php`,
      form: [
        ["username", c.username],
        ["password", c.password],
        ["service", "moodle_mobile_app"],
      ],
    });
    v = JSON.parse(res.body || "{}");
  } catch (e) {
    console.info("Moodle token.php nicht erreichbar – nutze Web-Sitzung", e);
    tokenFailedAt = nowTs();
    return null;
  }
  if (typeof v?.token === "string") {
    session.wsToken = v.token;
    await saveSecret("moodleAutoToken", v.token).catch(() => undefined);
    return v.token;
  }
  // invalidlogin here also happens for SSO accounts whose web login works – not an auth error.
  console.info(`Moodle-Webservice nicht verfügbar (${str(v?.errorcode)}), nutze Web-Sitzung`);
  session.wsUnavailable = true;
  return null;
}

export async function moodleAccess(): Promise<Access> {
  if (await knownToken()) return "ws";
  // Web session already active: use it right away, ask token.php in the background for later.
  if (session.sesskey) {
    void wsToken().catch(() => null);
    return "web";
  }
  return (await wsToken().catch(() => null)) ? "ws" : "web";
}

async function wsCall(fn: string, args: Json): Promise<Json> {
  let retried = false;
  for (;;) {
    const token = await wsToken();
    if (!token) throw new MoodleError("Webservice nicht verfügbar");
    const form: Array<[string, string]> = [
      ["wstoken", token],
      ["wsfunction", fn],
      ["moodlewsrestformat", "json"],
      ...flattenArgs("", args),
    ];
    const res = await transport().request({ method: "POST", url: `${MOODLE_BASE}/webservice/rest/server.php`, form });
    if (res.status >= 400) throw new MoodleError(`${fn}: HTTP ${res.status}`);
    const v: Json = JSON.parse(res.body || "null");
    if (v && typeof v === "object" && !Array.isArray(v) && "exception" in v) {
      if ((v.errorcode === "invalidtoken" || v.errorcode === "accessexception") && !retried) {
        if (session.wsToken && session.wsToken === (await loadSecret("moodleToken").catch(() => null))) {
          ownTokenRejected = true;
          console.warn("Eigener Moodle-Token abgelehnt – hole einen Token über die Anmeldung");
        } else await saveSecret("moodleAutoToken", "").catch(() => undefined);
        session.wsToken = null;
        retried = true;
        continue;
      }
      throw new MoodleError(`${fn}: ${str(v.message) || str(v.errorcode)}`);
    }
    return v;
  }
}

async function ajaxCall(method: string, args: Json): Promise<Json> {
  let retried = false;
  for (;;) {
    const sesskey = await session.currentSesskey();
    const res = await transport().request({
      method: "POST",
      url: `${MOODLE_BASE}/lib/ajax/service.php?sesskey=${encodeURIComponent(sesskey)}&info=${encodeURIComponent(method)}`,
      json: [{ index: 0, methodname: method, args }],
    });
    if (res.status >= 400) throw new MoodleError(`${method}: HTTP ${res.status}`);
    const v: Json = JSON.parse(res.body || "null");
    const first: Json = Array.isArray(v) ? v[0] : null;
    const failed = first?.error === true || (v && !Array.isArray(v) && v.error);
    if (failed) {
      const code = str(first?.exception?.errorcode ?? v?.errorcode);
      if (["servicerequireslogin", "invalidsesskey", "requireloginerror"].includes(code) && !retried) {
        session.sesskey = null;
        await session.moodleLogin();
        retried = true;
        continue;
      }
      throw new MoodleError(`${method}: ${str(first?.exception?.message ?? v?.error) || code}`);
    }
    return first?.data;
  }
}

const call = (access: Access, fn: string, args: Json): Promise<Json> =>
  access === "ws" ? wsCall(fn, args).catch((e) => (e instanceof AuthError ? Promise.reject(e) : ajaxCall(fn, args))) : ajaxCall(fn, args);

/** Moodle function via token web service; if that fails, seamlessly via the session AJAX endpoint. */
export async function moodleCall(fn: string, args: Json): Promise<Json> {
  if ((await moodleAccess()) === "web") return ajaxCall(fn, args);
  try {
    return await wsCall(fn, args);
  } catch (e) {
    if (e instanceof AuthError) throw e;
    console.info(`${fn}: Webservice fehlgeschlagen, nutze Web-Sitzung`, e);
    return ajaxCall(fn, args);
  }
}

export const moodleWsToken = (): Promise<string | null> => wsToken();

// ------------------------------------------------------------------ courses

export async function fetchCourses(access: Access, onlyCurrent: boolean): Promise<Course[]> {
  const now = nowTs();
  const toCourse = (c: Json): Course | null => {
    const id = num(c.id);
    if (id == null) return null;
    return { id, fullname: plain(str(c.fullname)), shortname: plain(str(c.shortname)), url: `${MOODLE_BASE}/course/view.php?id=${id}` };
  };
  let courses: Course[] = [];
  let viaWs = access === "ws";
  if (viaWs) {
    try {
    const info = await wsCall("core_webservice_get_site_info", {});
    const userid = num(info.userid);
    if (userid == null) throw new MoodleError("Keine Benutzer-ID");
    const list: Json[] = (await wsCall("core_enrol_get_users_courses", { userid })) ?? [];
    courses = list
      .filter((c) => {
        if (!onlyCurrent) return true;
        const end = num(c.enddate) ?? 0;
        const start = num(c.startdate) ?? 0;
        return (end === 0 || end > now - 45 * 86_400) && (start === 0 || start < now + 60 * 86_400);
      })
      .map(toCourse)
      .filter((c): c is Course => !!c);
    } catch (e) {
      if (e instanceof AuthError) throw e;
      console.info("Kursliste per Webservice fehlgeschlagen, nutze Web-Sitzung", e);
      viaWs = false;
    }
  }
  if (!viaWs) {
    try {
      const data = await ajaxCall("core_course_get_enrolled_courses_by_timeline_classification", {
        offset: 0,
        limit: 0,
        classification: onlyCurrent ? "inprogress" : "all",
        sort: "fullname",
      });
      courses = ((data?.courses as Json[]) ?? []).map(toCourse).filter((c): c is Course => !!c);
    } catch (e) {
      console.warn("Kursliste per AJAX fehlgeschlagen, lese HTML", e);
      courses = parseCourseLinks((await session.get(`${MOODLE_BASE}/my/courses.php`)).body);
    }
  }
  const seen = new Set<number>();
  return courses.filter((c) => !seen.has(c.id) && seen.add(c.id));
}

// ------------------------------------------------------------------ contents

async function courseContentsWs(course: Course, links: MeetingRef[]): Promise<FileItem[]> {
  const sections: Json[] = (await wsCall("core_course_get_contents", { courseid: course.id })) ?? [];
  const files: FileItem[] = [];
  for (const section of sections) {
    const sectionName = plain(str(section.name)) || "Allgemein";
    for (const mod of (section.modules as Json[]) ?? []) {
      const modname = str(mod.modname);
      const text = `${htmlToText(str(mod.description))}\n${modname === "url" ? str((mod.contents as Json[])?.[0]?.fileurl) : ""}`;
      const found = findMeeting(text);
      if (found) links.push({ courseName: course.fullname, title: plain(str(mod.name)), url: found.url, accessCode: found.accessCode });
      else if (modname === "bigbluebuttonbn" && str(mod.url)) {
        links.push({ courseName: course.fullname, title: plain(str(mod.name)), url: str(mod.url), accessCode: findMeeting(`x ${text}`)?.accessCode ?? null });
      }
      if (!["resource", "folder", "page", "label"].includes(modname)) continue;
      const cmid = num(mod.id) ?? 0;
      const moduleName = plain(str(mod.name));
      for (const c of (mod.contents as Json[]) ?? []) {
        if (str(c.type) !== "file") continue;
        const filename = str(c.filename);
        if (!filename || (modname === "page" && filename === "index.html")) continue;
        const filepath = str(c.filepath);
        files.push({
          id: stableId(["ws", String(cmid), filepath, filename]),
          courseId: course.id,
          courseName: course.fullname,
          section: sectionName,
          moduleName,
          filename,
          mimetype: str(c.mimetype) || mimeFromFilename(filename),
          size: num(c.filesize) ?? 0,
          url: str(c.fileurl),
          timeModified: num(c.timemodified) ?? 0,
          cachedTs: null,
          access: "ws",
        });
      }
    }
  }
  return files;
}

async function courseContentsWeb(course: Course): Promise<{ files: FileItem[]; activities: Activity[] }> {
  const page = await session.get(course.url);
  const activities = parseCoursePage(page.body, page.url);
  const files: FileItem[] = [];
  for (const act of activities) {
    if (act.modname === "resource") {
      const filename = act.fileExt && extension(act.name) !== act.fileExt ? `${act.name}.${act.fileExt}` : act.name;
      files.push({
        id: stableId(["web", String(act.cmid)]),
        courseId: course.id,
        courseName: course.fullname,
        section: act.section,
        moduleName: act.name,
        filename,
        mimetype: mimeFromFilename(filename),
        size: 0,
        url: `${MOODLE_BASE}/mod/resource/view.php?id=${act.cmid}&redirect=1`,
        timeModified: 0,
        cachedTs: null,
        access: "web",
      });
    } else if (act.modname === "folder") {
      try {
        const folder = await session.get(act.url);
        for (const [filename, url] of parseFolderPage(folder.body, folder.url)) {
          files.push({
            id: stableId(["web", String(act.cmid), filename]),
            courseId: course.id,
            courseName: course.fullname,
            section: act.section,
            moduleName: act.name,
            filename,
            mimetype: mimeFromFilename(filename),
            size: 0,
            url,
            timeModified: 0,
            cachedTs: null,
            access: "web",
          });
        }
      } catch (e) {
        console.warn(`Ordner ${act.url} nicht lesbar`, e);
      }
    }
  }
  return { files, activities };
}

// ------------------------------------------------------------------ tasks

async function tasksWs(courses: Course[]): Promise<Task[]> {
  const horizonPast = nowTs() - 60 * 86_400;
  const ids = courses.map((c) => c.id);
  const names = new Map(courses.map((c) => [c.id, c.fullname]));
  const tasks: Task[] = [];

  const assigns = await wsCall("mod_assign_get_assignments", { courseids: ids });
  for (const course of (assigns?.courses as Json[]) ?? []) {
    const courseId = num(course.id) ?? 0;
    for (const a of (course.assignments as Json[]) ?? []) {
      const due = num(a.duedate) || null;
      if (due != null && due < horizonPast) continue;
      const assignId = num(a.id);
      const cmid = num(a.cmid);
      if (assignId == null || cmid == null) continue;
      let submitted = false;
      try {
        const st = await wsCall("mod_assign_get_submission_status", { assignid: assignId });
        submitted = st?.lastattempt?.submission?.status === "submitted" || st?.lastattempt?.teamsubmission?.status === "submitted";
      } catch (e) {
        console.warn(`Abgabestatus ${assignId}`, e);
      }
      tasks.push({
        id: taskId("assign", cmid),
        courseId,
        courseName: names.get(courseId) ?? "",
        kind: "assign",
        name: plain(str(a.name)),
        dueTs: due,
        url: `${MOODLE_BASE}/mod/assign/view.php?id=${cmid}`,
        submitted,
        description: htmlToText(str(a.intro)).slice(0, 2000),
      });
    }
  }

  try {
    const q = await wsCall("mod_quiz_get_quizzes_by_courses", { courseids: ids });
    for (const quiz of (q?.quizzes as Json[]) ?? []) {
      const close = num(quiz.timeclose) || null;
      if (close != null && close < horizonPast) continue;
      const quizId = num(quiz.id);
      const cmid = num(quiz.coursemodule);
      if (quizId == null || cmid == null) continue;
      const courseId = num(quiz.course) ?? 0;
      let submitted = false;
      try {
        const at = await wsCall("mod_quiz_get_user_attempts", { quizid: quizId, status: "all" });
        submitted = ((at?.attempts as Json[]) ?? []).some((x) => x.state === "finished");
      } catch {
        submitted = false;
      }
      tasks.push({
        id: taskId("quiz", cmid),
        courseId,
        courseName: names.get(courseId) ?? "",
        kind: "quiz",
        name: plain(str(quiz.name)),
        dueTs: close,
        url: `${MOODLE_BASE}/mod/quiz/view.php?id=${cmid}`,
        submitted,
        description: htmlToText(str(quiz.intro)).slice(0, 2000),
      });
    }
  } catch (e) {
    console.warn("Tests nicht abrufbar", e);
  }
  return tasks;
}

function tasksFromActivities(course: Course, activities: Activity[]): Task[] {
  return activities
    .filter((a) => ["assign", "quiz", "workshop", "lesson", "h5pactivity"].includes(a.modname))
    .map((a) => ({
      id: taskId(a.modname, a.cmid),
      courseId: course.id,
      courseName: course.fullname,
      kind: a.modname,
      name: a.name,
      dueTs: a.dueTs,
      url: a.url,
      submitted: a.completed,
      description: "",
    }));
}

async function mergeActionEvents(access: Access, courses: Course[], tasks: Task[]): Promise<void> {
  const data = await call(access, "core_calendar_get_action_events_by_timesort", { timesortfrom: nowTs() - 21 * 86_400, limitnum: 50 });
  const known = new Set(courses.map((c) => c.id));
  const index = new Map(tasks.map((t, i) => [t.id, i]));
  for (const ev of (data?.events as Json[]) ?? []) {
    const url = str(ev.url);
    const modname = str(ev.modulename);
    const courseId = num(ev.course?.id) ?? 0;
    const parsed = cmidFromUrl(url);
    const id = parsed ? taskId(parsed.modname, parsed.cmid) : `event:${str(ev.id)}`;
    const due = num(ev.timesort);
    const existing = index.get(id);
    if (existing !== undefined) {
      // A pending action event means the activity is not done yet.
      tasks[existing].submitted = false;
      tasks[existing].dueTs ??= due;
      continue;
    }
    if (known.size > 0 && courseId !== 0 && !known.has(courseId)) continue;
    tasks.push({
      id,
      courseId,
      courseName: plain(str(ev.course?.fullname)),
      kind: modname || "event",
      name: plain(str(ev.name)),
      dueTs: due,
      url: url || `${MOODLE_BASE}/calendar/view.php?view=upcoming`,
      submitted: false,
      description: htmlToText(str(ev.description)).slice(0, 2000),
    });
    index.set(id, tasks.length - 1);
  }
}

// ------------------------------------------------------------------ announcements

async function announcements(access: Access, courses: Course[], sinceTs: number): Promise<MailItem[]> {
  const names = new Map(courses.map((c) => [c.id, c.fullname]));
  const forums: Json[] = (await call(access, "mod_forum_get_forums_by_courses", { courseids: courses.map((c) => c.id) })) ?? [];
  const items: MailItem[] = [];
  for (const forum of forums) {
    if (str(forum.type) !== "news") continue;
    const forumId = num(forum.id);
    if (forumId == null) continue;
    const courseId = num(forum.course) ?? 0;
    let discussions: Json;
    try {
      discussions = await call(access, "mod_forum_get_forum_discussions", { forumid: forumId, page: 0, perpage: 10 });
    } catch {
      discussions = await call(access, "mod_forum_get_forum_discussions_paginated", {
        forumid: forumId,
        sortby: "timemodified",
        sortdirection: "DESC",
        page: 0,
        perpage: 10,
      });
    }
    for (const d of (discussions?.discussions as Json[]) ?? []) {
      const created = num(d.created) ?? num(d.timemodified) ?? 0;
      if (created < sinceTs) continue;
      const discussion = str(d.discussion);
      items.push({
        id: `moodle:${discussion}`,
        source: "moodle",
        sender: plain(str(d.userfullname)),
        senderAddr: "",
        subject: plain(str(d.subject)) || plain(str(d.name)),
        receivedTs: created,
        body: htmlToText(str(d.message)),
        url: `${MOODLE_BASE}/mod/forum/discuss.php?d=${discussion}`,
        courseName: names.get(courseId) ?? null,
      });
    }
  }
  return items;
}

// ------------------------------------------------------------------ orchestration

export async function moodleSnapshot(onlyCurrent: boolean, sinceTs: number, progress: (msg: string) => void): Promise<MoodleSnapshot> {
  const access = await moodleAccess();
  const courses = await fetchCourses(access, onlyCurrent);
  const snap: MoodleSnapshot = { courses, files: [], tasks: [], announcements: [], warnings: [], completeCourses: [], meetingLinks: [] };

  for (const [i, course] of courses.entries()) {
    progress(`Kurs ${i + 1}/${courses.length}: ${course.fullname}`);
    try {
      const viaWs = access === "ws" ? await courseContentsWs(course, snap.meetingLinks).catch((e) => (console.info(`Kurs ${course.id}: Webservice fehlgeschlagen, lese Kursseite`, e), null)) : null;
      if (viaWs) {
        snap.files.push(...viaWs);
      } else {
        const { files, activities } = await courseContentsWeb(course);
        snap.files.push(...files);
        snap.tasks.push(...tasksFromActivities(course, activities));
      }
      snap.completeCourses.push(course.id);
    } catch (e) {
      snap.warnings.push(`Kurs „${course.fullname}“: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  progress("Aufgaben und Fristen …");
  if (access === "ws") {
    try {
      snap.tasks = await tasksWs(courses);
    } catch (e) {
      snap.warnings.push(`Aufgaben: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  try {
    await mergeActionEvents(access, courses, snap.tasks);
  } catch (e) {
    snap.warnings.push(`Kalender: ${e instanceof Error ? e.message : String(e)}`);
  }
  const seen = new Set<string>();
  snap.tasks = snap.tasks.filter((t) => !seen.has(t.id) && seen.add(t.id));

  progress("Kursankündigungen …");
  try {
    snap.announcements = await announcements(access, courses, sinceTs);
  } catch (e) {
    snap.warnings.push(`Ankündigungen: ${e instanceof Error ? e.message : String(e)}`);
  }
  return snap;
}

/** Download URL for a stored file; `token` = authenticated by WS token, not by session cookie. */
export async function authorizedFileUrl(file: FileItem): Promise<{ url: string; token: boolean }> {
  if (file.access === "ws") {
    const token = await wsToken();
    if (token) return { url: `${file.url}${file.url.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}`, token: true };
    return { url: file.url.replace("/webservice/pluginfile.php", "/pluginfile.php"), token: false };
  }
  return { url: file.url, token: false };
}

export function invalidateWsToken(): void {
  session.wsToken = null;
  // The saved token.php token is stale too; the user's own token is handled by the rejection logic.
  void saveSecret("moodleAutoToken", "").catch(() => undefined);
}

// ------------------------------------------------------------------ HTML parsers

export function parseCourseLinks(html: string): Course[] {
  const out: Course[] = [];
  for (const a of selectSafe(parseHtml(html), 'a[href*="/course/view.php?id="]')) {
    const m = COURSE_ID_RE.exec(attr(a, "href") ?? "");
    const id = m ? Number(m[1]) : NaN;
    const name = textOf(a);
    if (!name || Number.isNaN(id) || id === 1) continue;
    out.push({ id, fullname: name, shortname: name, url: `${MOODLE_BASE}/course/view.php?id=${id}` });
  }
  return out;
}

function firstText(el: El, selectors: string[]): string | null {
  for (const s of selectors) {
    const found = selectSafe(el, s)[0];
    const t = found ? textOf(found) : "";
    if (t) return t;
  }
  return null;
}

function activityName(el: El, link: El): string {
  const inst = selectSafe(el, ".instancename")[0];
  if (inst) {
    const full = textOf(inst);
    const hidden = selectSafe(inst, ".accesshide").map(textOf).join(" ");
    const name = hidden && full.endsWith(hidden) ? full.slice(0, -hidden.length).trim() : full;
    if (name) return name;
  }
  return attr(el, "data-activityname") ?? textOf(link);
}

function parseActivity(el: El, section: string, base: string): Activity | null {
  const link = selectSafe(el, ACTIVITY_LINK_SELECTOR)[0];
  if (!link) return null;
  const href = absolutize(base, attr(link, "href"));
  if (!href) return null;
  const parsed = cmidFromUrl(href);
  if (!parsed) return null;

  let dueTs: number | null = null;
  for (const d of selectSafe(el, DATES_SELECTOR)) {
    const text = blockText(d);
    for (const line of text.split("\n").filter((l) => DUE_LINE_RE.test(l))) {
      dueTs = parseMoodleDatetime(line);
      if (dueTs != null) break;
    }
    dueTs ??= parseMoodleDatetime(text);
    if (dueTs != null) break;
  }
  const iconKind = selectSafe(el, "img.activityicon, img.iconlarge, img.icon")
    .map((i) => ICON_EXT_RE.exec(attr(i, "src") ?? "")?.[1])
    .find((k): k is string => !!k);

  return {
    cmid: parsed.cmid,
    modname: parsed.modname,
    name: activityName(el, link),
    url: href,
    section,
    dueTs,
    completed: selectSafe(el, COMPLETED_SELECTOR).length > 0,
    fileExt: iconKind ? (ICON_KIND_EXT[iconKind] ?? null) : null,
    completion: num(attr(selectSafe(el, "span.completioninfo[data-value], [data-region=completioninfo][data-value]")[0] ?? el, "data-value")),
    locked: selectSafe(el, ".fa-lock, .availabilityinfo.isrestricted").length ? collapse(selectSafe(el, ".availabilityinfo")[0] ? textOf(selectSafe(el, ".availabilityinfo")[0]) : "Eingeschränkt") : null,
  };
}

export function parseCoursePage(html: string, base: string): Activity[] {
  const doc = parseHtml(html);
  const activities: Activity[] = [];
  let found = false;
  for (const sectionSelector of SECTION_SELECTORS) {
    const sections = selectSafe(doc, sectionSelector);
    if (sections.length === 0) continue;
    found = true;
    sections.forEach((s, i) => {
      const name = firstText(s, SECTION_TITLE_SELECTORS) ?? attr(s, "aria-label") ?? (i === 0 ? "Allgemein" : `Abschnitt ${i}`);
      for (const a of selectSafe(s, ACTIVITY_SELECTOR)) {
        const act = parseActivity(a, name, base);
        if (act) activities.push(act);
      }
    });
    break;
  }
  if (!found) {
    for (const a of selectSafe(doc, ACTIVITY_SELECTOR)) {
      const act = parseActivity(a, "Allgemein", base);
      if (act) activities.push(act);
    }
  }
  const seen = new Set<number>();
  return activities.filter((a) => !seen.has(a.cmid) && seen.add(a.cmid));
}

export function parseFolderPage(html: string, base: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const seen = new Set<string>();
  for (const a of selectSafe(parseHtml(html), 'a[href*="pluginfile.php"]')) {
    const url = absolutize(base, attr(a, "href"));
    if (!url || seen.has(url)) continue;
    const fromUrl = filenameFromUrl(url);
    const filename = fromUrl && extension(fromUrl) ? fromUrl : textOf(a);
    if (!filename) continue;
    seen.add(url);
    out.push([filename, url]);
  }
  return out;
}

/** Real file link on a resource page that embeds the file instead of redirecting. */
export function findEmbeddedFile(html: string, base: string): string | null {
  const doc = parseHtml(html);
  const candidates: Array<[string, string]> = [
    ['object[data*="pluginfile.php"]', "data"],
    ['iframe[src*="pluginfile.php"]', "src"],
    ['embed[src*="pluginfile.php"]', "src"],
    ['.resourceworkaround a[href*="pluginfile.php"]', "href"],
    ['a[href*="pluginfile.php"]', "href"],
  ];
  for (const [selector, attribute] of candidates) {
    const v = selectSafe(doc, selector).map((e) => attr(e, attribute)).find((x): x is string => !!x);
    if (v) return absolutize(base, v);
  }
  return null;
}
