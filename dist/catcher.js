// Shared macOS "moodlemobile://" link catcher, used by `eclass-mcp setup` and the connect_eclass tools.
//
// eClass hands the mobile token to a `moodlemobile://token=...` link. We briefly register a tiny helper app
// for that link type; it writes the link to a private file that we read. The token is never printed.
import { spawn, execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
export const run = promisify(execFile);
export const BUNDLE_ID = "io.github.keerthan9453.eclassmcp.login";
export const APP_NAME = "eClass MCP Login";
export const LSREGISTER = "/System/Library/Frameworks/CoreServices.framework/Versions/A/Frameworks/LaunchServices.framework/Versions/A/Support/lsregister";
/** Decode `moodlemobile://token=BASE64` → token. Signature = md5(siteurl + passport). */
export function decodeLaunchLink(link, site, passport) {
    const b64 = link.trim().split("token=").pop() ?? "";
    const parts = Buffer.from(b64, "base64").toString("utf8").split(":::");
    const token = parts[1] ?? "";
    if (!/^[A-Za-z0-9_-]{16,}$/.test(token))
        throw new Error("The link did not contain a valid token.");
    const expected = createHash("md5").update(site.replace(/\/$/, "") + passport).digest("hex");
    return { token, signatureOk: parts[0] === expected };
}
/** Ask eClass who this token belongs to (via curl, which York's firewall accepts). */
export function siteInfo(site, token) {
    return new Promise((resolve, reject) => {
        const q = (v) => `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
        const cfg = `url = ${q(site.replace(/\/$/, "") + "/webservice/rest/server.php")}\n` +
            `data = ${q(new URLSearchParams({ wstoken: token, wsfunction: "core_webservice_get_site_info", moodlewsrestformat: "json" }).toString())}\n`;
        const c = spawn("curl", ["-sS", "--max-time", "20", "-K", "-"]);
        let out = "", err = "";
        c.stdout.on("data", (d) => (out += d));
        c.stderr.on("data", (d) => (err += d));
        c.on("error", reject);
        c.on("close", (code) => {
            if (code !== 0)
                return reject(new Error(`Could not reach eClass: ${err.trim()}`));
            try {
                const j = JSON.parse(out);
                if (j.exception)
                    return reject(new Error(`eClass rejected the token (${j.errorcode}).`));
                resolve(j);
            }
            catch {
                reject(new Error("eClass did not return JSON (a firewall or login page may be in the way)."));
            }
        });
        c.stdin.end(cfg);
    });
}
// ---- macOS link catcher ----
export async function installCatcher(work, inbox) {
    const app = join(work, `${APP_NAME}.app`);
    const script = join(work, "catcher.applescript");
    const esc = (s) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    await writeFile(script, `on open location theURL
  set fh to open for access (POSIX file "${esc(inbox)}") with write permission
  set eof fh to 0
  write theURL to fh
  close access fh
end open location
on run
end run
`);
    await run("osacompile", ["-o", app, script]);
    const plist = join(app, "Contents/Info.plist");
    const pb = (cmd) => run("/usr/libexec/PlistBuddy", ["-c", cmd, plist]).catch(() => undefined);
    await pb(`Set :CFBundleIdentifier ${BUNDLE_ID}`);
    await pb(`Add :CFBundleIdentifier string ${BUNDLE_ID}`);
    await pb("Delete :CFBundleURLTypes");
    await pb("Add :CFBundleURLTypes array");
    await pb("Add :CFBundleURLTypes:0 dict");
    await pb(`Add :CFBundleURLTypes:0:CFBundleURLName string ${APP_NAME}`);
    await pb("Add :CFBundleURLTypes:0:CFBundleURLSchemes array");
    await pb("Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string moodlemobile");
    await pb("Add :LSUIElement bool true");
    await run("codesign", ["--force", "--deep", "-s", "-", app]).catch(() => undefined); // re-sign after editing
    await run(LSREGISTER, ["-f", app]);
    await setDefaultHandler(BUNDLE_ID);
    return app;
}
export function setDefaultHandler(bundleId) {
    const js = `ObjC.import("CoreServices"); $.LSSetDefaultHandlerForURLScheme($("moodlemobile"), $("${bundleId}"));`;
    return run("osascript", ["-l", "JavaScript", "-e", js]).catch(() => undefined);
}
export async function moodleAppInstalled() {
    const r = await run("mdfind", ["kMDItemCFBundleIdentifier == 'com.moodle.moodlemobile'"]).catch(() => ({ stdout: "" }));
    return !!r.stdout.trim();
}
// Safari refuses to follow a server redirect to a custom link type ("address is invalid"),
// so prefer another installed browser. Returns the browser name used.
export const BROWSERS = [
    ["chrome", "com.google.Chrome"], ["brave", "com.brave.Browser"], ["firefox", "org.mozilla.firefox"],
    ["edge", "com.microsoft.edgemac"], ["arc", "company.thebrowser.Browser"], ["vivaldi", "com.vivaldi.Vivaldi"],
    ["opera", "com.operasoftware.Opera"], ["safari", "com.apple.Safari"],
];
export async function openInBrowser(url, choice) {
    const list = choice ? BROWSERS.filter(([n]) => n === choice.toLowerCase()) : BROWSERS;
    if (choice && !list.length)
        throw new Error(`Unknown --browser "${choice}". Use one of: ${BROWSERS.map(([n]) => n).join(", ")}.`);
    for (const [name, id] of list) {
        try {
            await run("open", ["-b", id, url]);
            return [name, id];
        }
        catch { /* not installed, try next */ }
    }
    throw new Error(choice ? `${choice} does not seem to be installed.` : "No supported browser found.");
}
// Fixed place for the helper, so a run that was interrupted can't leave a second copy catching the link.
export const SETUP_DIR = () => join(homedir(), "Library/Application Support/eclass-mcp/setup");
/** Remove helpers left by earlier interrupted runs (old versions used temp folders). */
export async function removeStaleHelpers() {
    const dirs = [SETUP_DIR()];
    for (const n of await readdir(tmpdir()).catch(() => []))
        if (n.startsWith("eclass-mcp-setup-"))
            dirs.push(join(tmpdir(), n));
    for (const d of dirs) {
        const app = join(d, `${APP_NAME}.app`);
        if (existsSync(app))
            await run(LSREGISTER, ["-u", app]).catch(() => undefined);
        await rm(d, { recursive: true, force: true }).catch(() => undefined);
    }
}
// AppleScript names for browsers whose current tab we can point at a URL.
export const TAB_SCRIPT = {
    chrome: (u) => `tell application "Google Chrome" to set URL of active tab of front window to "${u}"`,
    brave: (u) => `tell application "Brave Browser" to set URL of active tab of front window to "${u}"`,
    edge: (u) => `tell application "Microsoft Edge" to set URL of active tab of front window to "${u}"`,
    vivaldi: (u) => `tell application "Vivaldi" to set URL of active tab of front window to "${u}"`,
    safari: (u) => `tell application "Safari" to set URL of current tab of front window to "${u}"`,
};
/** Load url in the browser's current (signed-in) tab. Returns false if that isn't possible. */
export async function openInSameTab(browser, url) {
    const script = TAB_SCRIPT[browser];
    if (!script)
        return false;
    try {
        await run("osascript", ["-e", script(url)]);
        return true;
    }
    catch {
        return false;
    }
}
export async function waitForFile(path, ms, onTick, accept = () => true) {
    const start = Date.now(), end = start + ms;
    let lastTick = 0;
    while (Date.now() < end) {
        const sec = Math.floor((Date.now() - start) / 1000);
        if (onTick && sec !== lastTick) {
            lastTick = sec;
            await onTick(sec);
        }
        if (existsSync(path)) {
            const t = (await readFile(path, "utf8")).trim();
            if (t.includes("token=")) {
                if (accept(t))
                    return t;
                await rm(path, { force: true }); // not from this run: discard and keep waiting
            }
        }
        await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error(`Timed out after ${Math.round(ms / 1000)} seconds without receiving the eClass link.`);
}
