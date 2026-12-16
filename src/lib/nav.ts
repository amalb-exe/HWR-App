import { OPEN_COURSE_KEY, OPEN_EVENT, OPEN_FILE_KEY } from "../components/CommandPalette";

/** App-wide navigation from components without an onNavigate prop (handled in App.tsx). */
export const NAV_EVENT = "hwr-app:navigate";
export const LAST_FILE_KEY = (courseId: number) => `hwr-last-file:${courseId}`;

export function goTo(view: string): void {
  window.dispatchEvent(new CustomEvent(NAV_EVENT, { detail: view }));
}

/** Opens a course (or a file) in "Dokumente". */
export function openDocument(kind: "course" | "file", value: string): void {
  sessionStorage.setItem(kind === "course" ? OPEN_COURSE_KEY : OPEN_FILE_KEY, value);
  goTo("documents");
  window.dispatchEvent(new Event(OPEN_EVENT));
}

export const COPILOT_FILE_KEY = "hwr-copilot-file";

/** Opens the AI copilot ("Lernen") for one script. */
export function openCopilot(fileId: string): void {
  sessionStorage.setItem(COPILOT_FILE_KEY, fileId);
  goTo("learn");
}
