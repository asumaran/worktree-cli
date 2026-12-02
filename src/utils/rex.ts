import { execa } from "execa";
import chalk from "chalk";
import { basename, dirname, join } from "node:path";
import { mkdir, readFile, realpath, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";

/**
 * Rex (https://www.superlogical.com/rex) integration.
 *
 * Rex has no worktree concept. Its model is session > window (a tab) > block
 * (a pane), and its sidebar nests tabs under their session. To get the same
 * "repo with its worktrees underneath" view herdr gives, a repository maps to
 * one session and each worktree to exactly one tab in it.
 *
 * Labels can be renamed and can collide, and a terminal's cwd changes with
 * every `cd`, so neither identifies a worktree's tab. The mapping is kept in a
 * small registry file instead, holding the Rex IDs (stable, never reused) and
 * validated against the live server on every use.
 */

/** Per-call limit, so a stuck server never hangs `wt`. */
const REX_TIMEOUT = "5s";

interface RepoEntry {
    sessionId: string;
    /** Checkout path (main checkout or linked worktree) to window ID. */
    windows: Record<string, string>;
}

interface Registry {
    version: 1;
    servers: Record<string, { repos: Record<string, RepoEntry> }>;
}

function registryPath(): string {
    const base =
        process.env.WT_STATE_DIR ||
        join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "wt");
    return join(base, "rex.json");
}

async function readRegistry(): Promise<Registry> {
    try {
        const parsed = JSON.parse(await readFile(registryPath(), "utf8"));
        if (parsed?.version === 1 && parsed.servers && typeof parsed.servers === "object") {
            return parsed as Registry;
        }
    } catch {
        // Missing or unreadable registry: start over. Entries are only a cache
        // of what the server knows, so losing them just recreates tabs.
    }
    return { version: 1, servers: {} };
}

async function writeRegistry(registry: Registry): Promise<void> {
    const file = registryPath();
    await mkdir(dirname(file), { recursive: true });
    // Write-then-rename so a concurrent reader never sees a partial file.
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify(registry, null, 2)}\n`, "utf8");
    await rename(tmp, file);
}

async function rex(args: string[]): Promise<string> {
    const { stdout } = await execa("rex", ["--timeout", REX_TIMEOUT, ...args]);
    return stdout;
}

async function rexJson(args: string[]): Promise<any> {
    return JSON.parse(await rex([...args, "--json"]));
}

async function canonical(path: string): Promise<string> {
    try {
        return await realpath(path);
    } catch {
        return path;
    }
}

/**
 * Main checkout of the repository that owns `worktreePath`.
 *
 * Asked from the worktree itself rather than from the process cwd: `wt open`
 * accepts a path into another repository. Silent on failure, unlike
 * `getMainRepoRoot` in git.ts, because this integration is best-effort.
 */
async function resolveRepoRoot(worktreePath: string): Promise<string | undefined> {
    try {
        const { stdout } = await execa("git", [
            "-C",
            worktreePath,
            "rev-parse",
            "--path-format=absolute",
            "--git-common-dir",
        ]);
        const commonDir = stdout.trim();
        return commonDir ? dirname(commonDir) : undefined;
    } catch {
        return undefined;
    }
}

/** Session the calling terminal lives in, when `wt` runs inside Rex. */
async function currentSessionId(): Promise<string | undefined> {
    if (!process.env.REX_BLOCK) {
        return undefined;
    }
    try {
        return (await rexJson(["block", "inspect"]))?.session_id;
    } catch {
        return undefined;
    }
}

/**
 * Register a worktree in Rex: find or create the repository's session and the
 * worktree's tab, then focus it.
 *
 * Strictly best-effort, like the herdr integration: a missing `rex` binary is
 * silent, any other failure prints a quiet hint, and nothing here can fail
 * `wt new` / `wt open` / `wt pr`.
 *
 * @param worktreePath - Absolute path to the worktree to register
 */
export async function openInRex(worktreePath: string): Promise<void> {
    try {
        const rawRepoRoot = await resolveRepoRoot(worktreePath);
        if (!rawRepoRoot) {
            console.warn(chalk.gray("rex integration skipped: could not resolve the repository root"));
            return;
        }
        const repoRoot = await canonical(rawRepoRoot);
        const checkout = await canonical(worktreePath);
        const repoLabel = basename(repoRoot);
        const isMainCheckout = checkout === repoRoot;

        const registry = await readRegistry();
        const serverKey = process.env.REX_SERVER || "default";
        const server = (registry.servers[serverKey] ??= { repos: {} });
        let entry = server.repos[repoRoot];

        // 1. Session: the registered one if it is still alive, else an
        // unclaimed session labelled after the repo, else a new one.
        const sessions: Array<{ session_id: string; label?: string }> =
            (await rexJson(["session", "ls"]))?.sessions ?? [];
        let sessionId = sessions.find((s) => s.session_id === entry?.sessionId)?.session_id;
        if (!sessionId) {
            // A session registered to another repo with the same directory
            // name must not be adopted.
            const claimed = new Set(
                Object.entries(server.repos)
                    .filter(([root]) => root !== repoRoot)
                    .map(([, repo]) => repo.sessionId)
            );
            entry = { sessionId: "", windows: {} };
            sessionId = sessions.find(
                (s) => s.label === repoLabel && !claimed.has(s.session_id)
            )?.session_id;
            if (!sessionId) {
                const created = await rexJson([
                    "session", "new", repoLabel, "-c", repoRoot, "--window", "main",
                ]);
                sessionId = created.session_id as string;
                // The session's first tab is the main checkout's.
                const firstWindow = created.initial_windows?.[0]?.window_id;
                if (firstWindow) {
                    entry.windows[repoRoot] = firstWindow;
                }
            }
            entry.sessionId = sessionId;
            server.repos[repoRoot] = entry;
        }
        entry = server.repos[repoRoot]!;

        // 2. Tab: the registered one if it is still open, else a new one. A
        // stale entry (tab closed by hand) is simply replaced. Other IDs are
        // scoped to a session, so every call passes `-s`.
        const windows: Array<{ window_id: string }> =
            (await rexJson(["window", "ls", "-s", sessionId]))?.windows ?? [];
        const alive = new Set(windows.map((w) => w.window_id));
        for (const [path, windowId] of Object.entries(entry.windows)) {
            if (!alive.has(windowId)) {
                delete entry.windows[path];
            }
        }
        let windowId = entry.windows[checkout];
        if (!windowId) {
            const label = isMainCheckout ? "main" : basename(checkout);
            const created = await rexJson([
                "window", "new", "-s", sessionId, label, "-c", checkout, "--focus=false",
            ]);
            windowId = created.window_id as string;
            entry.windows[checkout] = windowId;
        }
        await writeRegistry(registry);

        // 3. Focus. `window focus` makes the tab the active one of its
        // session; showing another session is an app action, which Rex.app
        // only accepts with Remote Control turned on.
        await rex(["window", "focus", "-s", sessionId, windowId]);
        if ((await currentSessionId()) !== sessionId) {
            try {
                await rex(["do", "session.select", `session_id=${sessionId}`, `window_id=${windowId}`]);
            } catch (error: any) {
                const detail = String(error?.stderr || error?.shortMessage || "");
                const hint = /remote control/i.test(detail)
                    ? "turn on Remote Control in Rex's Settings (General) to jump there automatically"
                    : "switch to it from the sidebar";
                console.warn(chalk.gray(`rex: the tab is in the "${repoLabel}" session; ${hint}`));
            }
        }
    } catch (error: any) {
        // rex isn't installed at all: stay silent.
        if (error?.code === "ENOENT") {
            return;
        }
        const detail = error?.shortMessage || error?.message || "unavailable";
        console.warn(chalk.gray(`rex integration skipped: ${detail}`));
    }
}
