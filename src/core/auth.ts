import { clearCredentials, loadCredentials, saveCredentials, setSessionCredentials } from "./credentials";
import { clearCache, db, getSetting, setSetting } from "./db";
import { forgetRegistration, isRegistered, register, revokeDevice, syncEndpoint } from "./deviceSync";
import { deleteWebFeed } from "./feed";
import { oxLogin } from "./scrapers/oxMail";
import { AuthError, session } from "./session";
import { transport } from "./transport";
import type { AuthStatus } from "./types";

export async function authStatus(): Promise<AuthStatus> {
  const creds = await loadCredentials().catch(() => null);
  return { loggedIn: !!creds, username: creds ? ((await getSetting("username")) ?? creds.username) : null, mailOk: null };
}

/** Validates the credentials against Moodle (required) and webmail (optional), then persists them. */
export async function login(usernameRaw: string, password: string): Promise<AuthStatus> {
  const username = usernameRaw.trim();
  if (!username || !password) throw new AuthError("Bitte Benutzername und Kennwort eingeben.");
  const creds = { username, password };

  await transport().clearCookies();
  session.reset();
  setSessionCredentials(creds);
  try {
    await session.moodleLogin();
  } catch (e) {
    setSessionCredentials(null);
    throw e;
  }
  const mailOk = await oxLogin()
    .then(() => true)
    .catch(() => false);

  await saveCredentials(creds);
  await setSetting("username", username);
  // Link this device to the account (settings/alarms follow to other devices). Optional.
  if (await syncEndpoint()) {
    await register(creds).catch((e) => console.warn("Geräte-Sync nicht verfügbar", e));
  }
  return { loggedIn: true, username, mailOk };
}

export async function logout(): Promise<void> {
  // Remove this device from the account list (best effort; works offline too).
  if (await isRegistered()) {
    const id = (await db.secrets.get("syncDeviceId"))?.value;
    if (typeof id === "string") await revokeDevice(id).catch(() => undefined);
    await forgetRegistration();
  }
  await deleteWebFeed();
  await transport().clearCookies();
  await clearCredentials();
  await clearCache();
  session.reset();
}
