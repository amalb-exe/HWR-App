import { Download, Loader2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { errorMessage } from "../lib/api";
import { useData } from "../lib/store";
import { APP_VERSION, CAN_SELF_UPDATE, checkForUpdate, installUpdate, takeUpdatedFrom, type UpdateInfo } from "../lib/updates";

const ACTION: Record<UpdateInfo["kind"], string> = {
  installer: "Installieren",
  portable: "Herunterladen",
  macos: "Installieren",
  android: "APK laden",
  ios: "Ansehen",
};

/** Event the settings page uses to show a manually found update here. */
export const UPDATE_EVENT = "hwr-app:update";

/** Subtle hint "Version x verfügbar"; checks GitHub Releases shortly after start and every 6 h. */
export default function UpdateBanner() {
  const { showToast } = useData();
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState(() => localStorage.getItem("update_dismissed"));

  useEffect(() => {
    if (takeUpdatedFrom()) showToast(`Die HWR App wurde auf Version ${APP_VERSION} aktualisiert`);
    const shown = (e: Event) => {
      setDismissed(null);
      setUpdate((e as CustomEvent<UpdateInfo>).detail);
    };
    window.addEventListener(UPDATE_EVENT, shown);
    if (!CAN_SELF_UPDATE) return () => window.removeEventListener(UPDATE_EVENT, shown);
    let alive = true;
    const run = () =>
      void checkForUpdate().then((u) => {
        if (!alive || !u) return;
        setUpdate(u);
        // Installed Windows app: download in the background, install silently, restart.
        if (u.kind === "installer" && u.asset && localStorage.getItem("auto_update") !== "0") {
          setBusy(true);
          showToast(`Version ${u.version} wird installiert – die HWR App startet gleich neu`);
          installUpdate(u).catch((e) => {
            setBusy(false);
            showToast(`Update fehlgeschlagen: ${errorMessage(e)}`);
          });
        }
      }, () => undefined);
    const first = window.setTimeout(run, 10_000);
    const timer = window.setInterval(run, 6 * 3600_000);
    return () => {
      alive = false;
      window.clearTimeout(first);
      window.clearInterval(timer);
      window.removeEventListener(UPDATE_EVENT, shown);
    };
  }, [showToast]);

  if (!update || dismissed === update.version) return null;

  async function install() {
    setBusy(true);
    try {
      await installUpdate(update!);
    } catch (e) {
      showToast(`Update fehlgeschlagen: ${errorMessage(e)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="glass animate-fade-up mb-3 flex min-w-0 items-center gap-2 rounded-2xl px-3 py-2 text-sm">
      <Download className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
      <span className="min-w-0 flex-1">
        Version {update.version} ist verfügbar <span className="text-slate-500 dark:text-neutral-400">(installiert: {APP_VERSION})</span>
      </span>
      <button onClick={install} disabled={busy} className="flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 font-semibold text-blue-600 hover:bg-blue-600/10 dark:text-blue-400">
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        {busy ? "Wird geladen …" : ACTION[update.kind]}
      </button>
      <button
        aria-label="Ausblenden"
        className="shrink-0 rounded-lg p-1 text-slate-400 hover:bg-slate-900/5 dark:hover:bg-white/10"
        onClick={() => {
          localStorage.setItem("update_dismissed", update.version);
          setDismissed(update.version);
        }}
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
