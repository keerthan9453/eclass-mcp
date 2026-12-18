// `eclass-mcp setup`: get a Moodle mobile token without DevTools and save it to the Claude Desktop config.
//
// How it works (macOS): eClass hands the mobile token to a `moodlemobile://token=...` link. We briefly
// register a tiny helper app for that link type, open the eClass launch page in the user's browser,
// and the helper writes the link to a private temp file. We decode it, verify it, check it works,
// save it, and remove the helper. The token is never printed.
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { APP_NAME, BUNDLE_ID, LSREGISTER, run, decodeLaunchLink, siteInfo, installCatcher, setDefaultHandler, moodleAppInstalled, openInBrowser, SETUP_DIR, removeStaleHelpers, openInSameTab, waitForFile, } from "./catcher.js";
export { decodeLaunchLink, siteInfo };
const say = (s = "") => process.stdout.write(s + "\n");
export const defaultConfigPath = () => join(homedir(), "Library/Application Support/Claude/claude_desktop_config.json");
/** Add or update the `eclass` server in a Claude Desktop config, keeping everything else. */
export async function saveToClaudeConfig(path, token, site) {
    let cfg = {};
    if (existsSync(path)) {
        const raw = (await readFile(path, "utf8")).trim();
        if (raw) {
            try {
                cfg = JSON.parse(raw);
            }
            catch {
                throw new Error(`${path} is not valid JSON; fix it or remove it, then run setup again.`);
            }
        }
        await copyFile(path, path + ".bak");
        await chmod(path + ".bak", 0o600);
    }
    else {
        await mkdir(dirname(path), { recursive: true });
    }
    const existed = !!cfg.mcpServers?.eclass;
    const prev = cfg.mcpServers?.eclass ?? {};
    const env = { ...(prev.env ?? {}), ECLASS_WS_TOKEN: token };
    if (site !== "https://eclass.yorku.ca")
        env.ECLASS_BASE_URL = site;
    cfg.mcpServers = {
        ...(cfg.mcpServers ?? {}),
        eclass: { command: prev.command ?? "npx", args: prev.args ?? ["-y", "github:keerthan9453/eclass-mcp"], env },
    };
    await writeFile(path, JSON.stringify(cfg, null, 2), { mode: 0o600 });
    await chmod(path, 0o600);
    return existed;
}
export async function runSetup(argv) {
    const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
    const site = (arg("--site") ?? process.env.ECLASS_BASE_URL ?? "https://eclass.yorku.ca").replace(/\/$/, "");
    const configPath = arg("--config") ?? process.env.ECLASS_SETUP_CONFIG ?? defaultConfigPath();
    const passport = process.env.ECLASS_SETUP_PASSPORT ?? randomBytes(8).toString("hex");
    const testLink = process.env.ECLASS_SETUP_TEST_LINK; // lets the test suite skip the browser step
    say("eClass MCP setup\n");
    if (!testLink && process.platform !== "darwin") {
        say("Automatic setup currently works on macOS only.");
        say("Follow the manual steps instead: https://github.com/keerthan9453/eclass-mcp#manual-token-windows-linux");
        return 1;
    }
    let work, app, hadMoodleApp = false;
    try {
        let link;
        if (testLink) {
            link = testLink;
        }
        else {
            await removeStaleHelpers();
            work = SETUP_DIR();
            await mkdir(work, { recursive: true });
            const inbox = join(work, "link.txt");
            const cleanupOnCtrlC = async () => {
                if (app)
                    await run(LSREGISTER, ["-u", app]).catch(() => undefined);
                await rm(work, { recursive: true, force: true }).catch(() => undefined);
                say("\nSetup cancelled.");
                process.exit(130);
            };
            process.once("SIGINT", cleanupOnCtrlC);
            hadMoodleApp = await moodleAppInstalled();
            if (hadMoodleApp)
                say("Note: the Moodle app is installed. If it opens instead of the setup helper, close it and run setup again.\n");
            app = await installCatcher(work, inbox);
            const launch = `${site}/admin/tool/mobile/launch.php?service=moodle_mobile_app&passport=${passport}&urlscheme=moodlemobile`;
            // Step 1: sign in first, so the token link isn't lost in the Passport York login redirects.
            const [used, bundleId] = await openInBrowser(`${site}/my/`, arg("--browser"));
            const nice = used[0].toUpperCase() + used.slice(1);
            say(`Step 1. eClass is opening in ${nice}. Sign in with Passport York until you see your Dashboard.`);
            if (used === "safari")
                say("        Safari usually can't hand the token over. If step 2 fails, install Chrome, Brave or Firefox and run setup again.");
            const rl = createInterface({ input: process.stdin, output: process.stdout });
            await rl.question("        Keep that tab in front, then press Return here... ");
            rl.close();
            // Step 2: load the token link in the same signed-in tab.
            say(`\nStep 2. Loading the token link in your signed-in ${nice} tab.`);
            const sameTab = await openInSameTab(used, launch);
            if (!sameTab)
                await run("open", ["-b", bundleId, launch]).catch(() => undefined);
            say(`        When ${nice} asks to open "${APP_NAME}", click Open (or Allow).`);
            if (sameTab)
                say("        (If macOS asks whether Terminal may control " + nice + ", click OK.)");
            say("        If nothing happens, paste this link into the signed-in eClass tab:");
            say(`        ${launch}`);
            say("        Waiting up to 2 minutes...\n");
            const fromThisRun = (l) => {
                try {
                    if (decodeLaunchLink(l, site, passport).signatureOk)
                        return true;
                }
                catch { /* malformed */ }
                say("        Ignored a moodlemobile:// link that did not come from this setup run. Still waiting...");
                return false;
            };
            link = await waitForFile(inbox, 2 * 60_000, async (sec) => {
                if (sec === 30) {
                    // Re-check: make sure our helper is still the one macOS hands the link to.
                    say("        No token yet after 30 seconds. Re-registering the helper and checking again...");
                    await run(LSREGISTER, ["-f", app]).catch(() => undefined);
                    await setDefaultHandler(BUNDLE_ID);
                    say("        Paste the link above into the signed-in tab now, and click Open when asked.\n");
                }
                if (sec === 75)
                    say("        Still waiting. If the browser shows an error instead of asking to open \"" + APP_NAME + "\",\n" +
                        "        press Ctrl+C and run setup again with another browser, e.g. --browser chrome.\n");
            }, fromThisRun);
            process.removeListener("SIGINT", cleanupOnCtrlC);
        }
        const { token, signatureOk } = decodeLaunchLink(link, site, passport);
        if (!signatureOk)
            throw new Error("The link was not created for this setup run (signature mismatch), so it was not trusted. Run setup again.");
        const info = await siteInfo(site, token);
        say(`✓ Token works: signed in to ${info.sitename} as ${info.fullname}.`);
        const updated = await saveToClaudeConfig(configPath, token, site);
        say(`✓ ${updated ? "Updated" : "Added"} the "eclass" server in ${configPath}${existsSync(configPath + ".bak") ? " (backup saved as .bak)" : ""}.`);
        say("\nDone. Quit Claude completely (Cmd+Q) and reopen it, then ask: \"Run check_connection on eclass\".");
        say("Your token was not shown. Keep that config file private.");
        return 0;
    }
    catch (e) {
        say(`\n✗ Setup failed: ${e.message}`);
        say("Manual steps: https://github.com/keerthan9453/eclass-mcp#manual-token-windows-linux");
        return 1;
    }
    finally {
        if (app) {
            await run(LSREGISTER, ["-u", app]).catch(() => undefined);
            if (hadMoodleApp)
                await setDefaultHandler("com.moodle.moodlemobile");
        }
        if (work)
            await rm(work, { recursive: true, force: true });
    }
}
