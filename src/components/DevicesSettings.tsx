import { Laptop, Loader2, Monitor, RefreshCw, Smartphone, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { DeviceInfo } from "../core/deviceSync";
import { settingEntries } from "../core/sync";
import { api, errorMessage } from "../lib/api";
import { fmtDateTime, fmtRelative } from "../lib/format";
import { useNow } from "../lib/platform";
import { useData } from "../lib/store";
import { syncDevicesNow, useAutoSyncStatus } from "../lib/autoSync";
import { Badge, Button, cx, inputClass } from "./ui";

function DeviceIcon({ os }: { os: string }) {
  if (/ios|android/i.test(os)) return <Smartphone className="h-5 w-5" />;
  if (/app/i.test(os)) return <Monitor className="h-5 w-5" />;
  return <Laptop className="h-5 w-5" />;
}

/** Multi-device sync: enable, list active devices, rename this one, revoke others remotely. */
export default function DevicesSettings({ onSelfRevoked }: { onSelfRevoked: () => void }) {
  const { showToast, reload } = useData();
  const now = useNow();
  const [registered, setRegistered] = useState<boolean | null>(null);
  const [server, setServer] = useState("");
  const [devices, setDevices] = useState<DeviceInfo[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [reachable, setReachable] = useState<boolean | null>(null);
  const live = useAutoSyncStatus();

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const list = await api.devices.list();
      setDevices(list);
      setName(list.find((d) => d.current)?.name ?? "");
    } catch (e) {
      setError(errorMessage(e));
      if (!(await api.devices.isRegistered())) setRegistered(false);
    }
  }, []);

  useEffect(() => {
    (async () => {
      const reg = await api.devices.isRegistered();
      setRegistered(reg);
      setServer((await api.devices.server()) ?? "");
      if (reg) await refresh();
      setReachable(await api.devices.health());
    })();
  }, [refresh]);

  async function enable() {
    setBusy(true);
    setError(null);
    try {
      await api.devices.enable(server);
      setRegistered(true);
      await refresh();
      await reload();
      showToast("Geräte-Sync aktiviert");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function syncNow() {
    setBusy(true);
    try {
      const applied = await syncDevicesNow();
      await refresh();
      await reload();
      showToast(
        applied.length ? `${applied.length} Änderung(en) von anderen Geräten übernommen` : "Alles auf dem neuesten Stand",
        settingEntries(applied, Math.floor(Date.now() / 1000)),
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function rename() {
    if (!name.trim()) return;
    try {
      await api.devices.rename(name.trim());
      await refresh();
      showToast("Gerätename gespeichert");
    } catch (e) {
      showToast(errorMessage(e));
    }
  }

  async function revoke(d: DeviceInfo) {
    const question = d.current
      ? "Dieses Gerät aus dem Konto entfernen? Es wird danach abgemeldet."
      : `„${d.name}“ entfernen? Das Gerät wird beim nächsten Kontakt abgemeldet und kann nicht mehr synchronisieren.`;
    if (!window.confirm(question)) return;
    try {
      await api.devices.revoke(d.id);
      if (d.current) {
        onSelfRevoked();
        return;
      }
      await refresh();
      showToast(`„${d.name}“ wurde entfernt`);
    } catch (e) {
      showToast(errorMessage(e));
    }
  }

  if (registered === null) return <div className="p-4 text-sm text-slate-500">Lade …</div>;

  if (!registered) {
    return (
      <div className="space-y-3 p-4">
        <p className="text-sm text-slate-600 dark:text-neutral-300">
          Stundenplan, Wecker und Einstellungen auf allen deinen Geräten gleich halten. Die Geräte werden über deinen HWR-Login deinem Konto
          zugeordnet; das Kennwort wird nur zur Prüfung verwendet und auf dem Server nicht gespeichert.
        </p>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-neutral-300">Sync-Endpunkt (dauerhaft, z. B. Cloudflare Worker)</span>
          <input
            className={inputClass}
            inputMode="url"
            autoCapitalize="none"
            placeholder="https://hwr-app-sync.<name>.workers.dev"
            value={server}
            onChange={(e) => setServer(e.target.value)}
          />
        </label>
        {error && <div className="rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</div>}
        <Button variant="primary" onClick={enable} disabled={busy || !server.trim()}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} Geräte-Sync aktivieren
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-3 p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <label className="block flex-1">
          <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-neutral-300">Name dieses Geräts</span>
          <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} onBlur={rename} maxLength={60} />
        </label>
        <Button onClick={syncNow} disabled={busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Jetzt abgleichen
        </Button>
      </div>
      {error && <div className="rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</div>}
      <ul className="divide-y divide-slate-900/5 rounded-2xl border border-slate-900/10 dark:divide-white/5 dark:border-white/10">
        {(devices ?? []).map((d) => (
          <li key={d.id} className="flex items-center gap-3 px-3 py-2.5">
            <span className="text-slate-500">
              <DeviceIcon os={d.os} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                <span className="truncate">{d.name}</span>
                {d.current && <Badge tone="blue">Dieses Gerät</Badge>}
              </div>
              <div className="text-xs text-slate-500 dark:text-neutral-400" title={`Hinzugefügt ${fmtDateTime(Math.floor(d.createdAt / 1000))}`}>
                {d.os || "unbekannt"} · {d.lastSync ? `Sync ${fmtRelative(Math.min(Math.floor(d.lastSync / 1000), now), now)}` : "noch nie synchronisiert"}
              </div>
            </div>
            <Button variant="ghost" onClick={() => revoke(d)} title="Gerät entfernen" aria-label={`${d.name} entfernen`}>
              <Trash2 className="h-4 w-4 text-red-600" />
            </Button>
          </li>
        ))}
        {devices && devices.length === 0 && <li className="px-3 py-2.5 text-sm text-slate-500">Keine Geräte.</li>}
      </ul>
      <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-neutral-400">
        <span
          className={cx(
            "h-2 w-2 rounded-full",
            live.state === "syncing" ? "animate-pulse bg-blue-500" : live.state === "ok" || (live.state === "idle" && reachable) ? "bg-green-500" : live.state === "offline" || reachable === false ? "bg-amber-500" : live.state === "error" ? "bg-red-500" : "bg-slate-400",
          )}
        />
        <span>
          {live.state === "syncing"
            ? "Gleicht ab …"
            : live.state === "offline" || reachable === false
              ? "Offline – Änderungen werden später übertragen"
              : live.state === "error"
                ? `Fehler: ${live.error}`
                : live.at
                  ? `Synchron · ${fmtRelative(Math.min(Math.floor(live.at / 1000), now), now)}`
                  : "Verbunden"}
          {live.pending && live.state !== "syncing" ? " · Änderungen ausstehend" : ""}
        </span>
        <span className="min-w-0 truncate">· {server}</span>
        <button
          className="font-medium text-blue-600 hover:underline dark:text-blue-400"
          onClick={async () => {
            if (!window.confirm("Verbindung zu diesem Sync-Endpunkt auf diesem Gerät trennen und einen anderen eintragen? Deine Daten bleiben erhalten.")) return;
            await api.devices.forgetLocal();
            setDevices(null);
            setError(null);
            setRegistered(false);
          }}
        >
          Endpunkt ändern
        </button>
      </div>
    </div>
  );
}
