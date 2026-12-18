// Token saved by connect_eclass, kept on this computer only, in a file only the user can read.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

type Store = { sites: Record<string, { token: string; user?: string; savedAt: string }> };

export function credentialsPath(): string {
  if (process.env.ECLASS_CREDENTIALS_FILE) return process.env.ECLASS_CREDENTIALS_FILE;
  if (process.platform === "darwin") return join(homedir(), "Library/Application Support/eclass-mcp/credentials.json");
  if (process.platform === "win32") return join(process.env.APPDATA ?? join(homedir(), "AppData/Roaming"), "eclass-mcp/credentials.json");
  return join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "eclass-mcp/credentials.json");
}

function read(): Store {
  try {
    const s = JSON.parse(readFileSync(credentialsPath(), "utf8"));
    return s && typeof s.sites === "object" ? s : { sites: {} };
  } catch {
    return { sites: {} };
  }
}

function write(s: Store) {
  const p = credentialsPath();
  mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
  writeFileSync(p, JSON.stringify(s, null, 2), { mode: 0o600 });
  try { chmodSync(p, 0o600); } catch { /* not supported on this filesystem */ }
}

export function loadToken(site: string): string | undefined {
  return read().sites[site]?.token || undefined;
}

export function saveToken(site: string, token: string, user?: string) {
  const s = read();
  s.sites[site] = { token, user, savedAt: new Date().toISOString() };
  write(s);
}

/** Returns true if a saved token was removed. */
export function deleteToken(site: string): boolean {
  const s = read();
  if (!s.sites[site]) return false;
  delete s.sites[site];
  if (existsSync(credentialsPath())) write(s);
  return true;
}
