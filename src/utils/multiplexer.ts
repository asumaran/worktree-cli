import { getMultiplexer, MULTIPLEXERS, type Multiplexer } from "../config.js";
import { openInHerdr } from "./herdr.js";
import { openInRex } from "./rex.js";

/**
 * Pick the terminal multiplexer a worktree gets registered in.
 *
 * Precedence:
 * 1. `WT_DISABLE_HERDR=1` turns every integration off. The name predates Rex;
 *    callers set it to mean "this worktree must not get a sidebar row", so it
 *    has to hold whichever multiplexer is active.
 * 2. `WT_MULTIPLEXER` overrides the stored setting for one invocation.
 * 3. The `multiplexer` config value (`auto` by default).
 *
 * `auto` follows the terminal `wt` runs in: Rex inside a Rex terminal
 * (`REX_BLOCK` is set there), herdr everywhere else, which is what `wt` did
 * before Rex support existed. There is no fallback from one to the other: a
 * failed call must not leave a row in both.
 */
export function resolveMultiplexer(): Exclude<Multiplexer, "auto"> {
    if (process.env.WT_DISABLE_HERDR === "1") {
        return "none";
    }
    const override = process.env.WT_MULTIPLEXER?.toLowerCase();
    const choice: Multiplexer = MULTIPLEXERS.includes(override as Multiplexer)
        ? (override as Multiplexer)
        : getMultiplexer();
    if (choice === "auto") {
        return process.env.REX_BLOCK ? "rex" : "herdr";
    }
    return choice;
}

/**
 * Register (and focus) a worktree in the active multiplexer's sidebar.
 * Best-effort: never throws and never fails the calling command.
 *
 * @param worktreePath - Absolute path to the worktree to register
 */
export async function openInMultiplexer(worktreePath: string): Promise<void> {
    switch (resolveMultiplexer()) {
        case "rex":
            await openInRex(worktreePath);
            break;
        case "herdr":
            // Still honours its own `herdr off` setting.
            await openInHerdr(worktreePath);
            break;
        case "none":
            break;
    }
}
