import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Rex integration tests.
 *
 * `execa` is mocked with a tiny in-memory Rex server, so the helper runs
 * without a real Rex install. The JSON shapes are the ones rex
 * 0.1.0-preview.25 prints; if a later release changes them, these fixtures are
 * the place to update.
 */

vi.mock('execa', () => ({ execa: vi.fn() }));

import { execa } from 'execa';
import { openInRex } from '../src/utils/rex.js';

const REPO = '/Users/me/dev/repo';
const WORKTREE = '/Users/me/wt/repo/feature-x';

interface FakeRex {
    sessions: Array<{ session_id: string; label: string }>;
    windows: Record<string, Array<{ window_id: string; label: string }>>;
    currentSession?: string;
    /** Subcommand ("session new", "do", ...) to an error to reject with. */
    fail: Record<string, any>;
    calls: string[][];
}

describe('openInRex', () => {
    let stateDir: string;
    let fake: FakeRex;
    let warn: ReturnType<typeof vi.spyOn>;
    const savedEnv: Record<string, string | undefined> = {};

    function install(gitCommonDir: string | null = `${REPO}/.git`) {
        let next = 1;
        vi.mocked(execa).mockImplementation(((cmd: string, args: string[]) => {
            if (cmd === 'git') {
                return gitCommonDir === null
                    ? Promise.reject(new Error('not a git repo'))
                    : Promise.resolve({ stdout: gitCommonDir });
            }
            // Drop the leading `--timeout 5s`.
            const rest = args.slice(2).filter((a) => a !== '--json');
            fake.calls.push(rest);
            const sub = rest[0] === 'do' ? 'do' : `${rest[0]} ${rest[1]}`;
            if (fake.fail[sub]) return Promise.reject(fake.fail[sub]);
            const ok = (value: unknown = {}) => Promise.resolve({ stdout: JSON.stringify(value) });
            switch (sub) {
                case 'session ls':
                    return ok({ sessions: fake.sessions });
                case 'session new': {
                    const session_id = `session:new-${next++}`;
                    const window_id = `window:new-${next++}`;
                    fake.sessions.push({ session_id, label: rest[2] });
                    fake.windows[session_id] = [{ window_id, label: 'main' }];
                    return ok({ session_id, initial_windows: [{ window_id, block_ids: ['block:x'], revision: 1 }] });
                }
                case 'window ls': {
                    const session_id = rest[rest.indexOf('-s') + 1];
                    return ok({ session_id, windows: fake.windows[session_id] ?? [] });
                }
                case 'window new': {
                    const session_id = rest[rest.indexOf('-s') + 1];
                    const window_id = `window:new-${next++}`;
                    (fake.windows[session_id] ??= []).push({ window_id, label: rest[4] });
                    return ok({ window_id, block_ids: ['block:y'], revision: 2 });
                }
                case 'block inspect':
                    return ok({ session_id: fake.currentSession });
                default:
                    return ok();
            }
        }) as any);
    }

    const callsTo = (sub: string) => fake.calls.filter((c) => c.join(' ').startsWith(sub));
    const registry = async () => JSON.parse(await readFile(join(stateDir, 'rex.json'), 'utf8'));

    beforeEach(async () => {
        vi.clearAllMocks();
        stateDir = await mkdtemp(join(tmpdir(), 'wt-rex-test-'));
        for (const key of ['WT_STATE_DIR', 'REX_SERVER', 'REX_BLOCK']) {
            savedEnv[key] = process.env[key];
        }
        process.env.WT_STATE_DIR = stateDir;
        process.env.REX_SERVER = 'unix:///tmp/test.sock';
        process.env.REX_BLOCK = 'block:caller';
        fake = { sessions: [], windows: {}, fail: {}, calls: [] };
        warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        install();
    });

    afterEach(async () => {
        for (const [key, value] of Object.entries(savedEnv)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
        warn.mockRestore();
        await rm(stateDir, { recursive: true, force: true });
    });

    it('creates the repo session and the worktree tab, then focuses it', async () => {
        await openInRex(WORKTREE);

        expect(callsTo('session new')).toEqual([
            ['session', 'new', 'repo', '-c', REPO, '--window', 'main'],
        ]);
        const sessionId = fake.sessions[0].session_id;
        expect(callsTo('window new')).toEqual([
            ['window', 'new', '-s', sessionId, 'feature-x', '-c', WORKTREE, '--focus=false'],
        ]);
        const tab = fake.windows[sessionId][1].window_id;
        expect(callsTo('window focus')).toEqual([['window', 'focus', '-s', sessionId, tab]]);
        // The caller is in another session, so the app is asked to show it.
        expect(callsTo('do')).toEqual([
            ['do', 'session.select', `session_id=${sessionId}`, `window_id=${tab}`],
        ]);

        const repo = (await registry()).servers['unix:///tmp/test.sock'].repos[REPO];
        expect(repo.sessionId).toBe(sessionId);
        // The session's first tab belongs to the main checkout.
        expect(repo.windows).toEqual({ [REPO]: fake.windows[sessionId][0].window_id, [WORKTREE]: tab });
    });

    it('limits every rex call so a stuck server cannot hang wt', async () => {
        await openInRex(WORKTREE);

        const rexCalls = vi.mocked(execa).mock.calls.filter(([cmd]) => cmd === 'rex');
        expect(rexCalls.length).toBeGreaterThan(0);
        for (const [, args] of rexCalls) {
            expect((args as string[]).slice(0, 2)).toEqual(['--timeout', '5s']);
        }
    });

    it('adopts an existing session labelled after the repo', async () => {
        fake.sessions.push({ session_id: 'session:existing', label: 'repo' });
        fake.windows['session:existing'] = [{ window_id: 'window:w1', label: 'main' }];

        await openInRex(WORKTREE);

        expect(callsTo('session new')).toEqual([]);
        expect(callsTo('window new')[0].slice(0, 5)).toEqual(['window', 'new', '-s', 'session:existing', 'feature-x']);
    });

    it('does not adopt a same-named session registered to another repo', async () => {
        fake.sessions.push({ session_id: 'session:other', label: 'repo' });
        await writeFile(join(stateDir, 'rex.json'), JSON.stringify({
            version: 1,
            servers: { 'unix:///tmp/test.sock': { repos: { '/Users/me/other/repo': { sessionId: 'session:other', windows: {} } } } },
        }));

        await openInRex(WORKTREE);

        expect(callsTo('session new')).toHaveLength(1);
        expect((await registry()).servers['unix:///tmp/test.sock'].repos[REPO].sessionId).not.toBe('session:other');
    });

    it('reuses the registered tab instead of duplicating it, even after a rename', async () => {
        await openInRex(WORKTREE);
        const sessionId = fake.sessions[0].session_id;
        // Something else (a metadata hook, the user) renames the tab.
        fake.windows[sessionId][1].label = 'SYF-1 · reminders';
        fake.calls = [];

        await openInRex(WORKTREE);

        expect(callsTo('session new')).toEqual([]);
        expect(callsTo('window new')).toEqual([]);
        expect(callsTo('window focus')).toEqual([
            ['window', 'focus', '-s', sessionId, fake.windows[sessionId][1].window_id],
        ]);
    });

    it('recreates the tab when the registered one was closed', async () => {
        await openInRex(WORKTREE);
        const sessionId = fake.sessions[0].session_id;
        const closed = fake.windows[sessionId].pop()!.window_id;
        fake.calls = [];

        await openInRex(WORKTREE);

        expect(callsTo('window new')).toHaveLength(1);
        const repo = (await registry()).servers['unix:///tmp/test.sock'].repos[REPO];
        expect(repo.windows[WORKTREE]).not.toBe(closed);
    });

    it('recreates the session when the registered one is gone', async () => {
        await openInRex(WORKTREE);
        fake.sessions = [];
        fake.windows = {};
        fake.calls = [];

        await openInRex(WORKTREE);

        expect(callsTo('session new')).toHaveLength(1);
        expect(callsTo('window new')).toHaveLength(1);
    });

    it('uses the main tab for the main checkout', async () => {
        await openInRex(REPO);

        const sessionId = fake.sessions[0].session_id;
        expect(callsTo('window new')).toEqual([]);
        expect(callsTo('window focus')).toEqual([
            ['window', 'focus', '-s', sessionId, fake.windows[sessionId][0].window_id],
        ]);
    });

    it('does not ask the app to switch when the caller is already in the session', async () => {
        fake.sessions.push({ session_id: 'session:existing', label: 'repo' });
        fake.currentSession = 'session:existing';

        await openInRex(WORKTREE);

        expect(callsTo('do')).toEqual([]);
        expect(warn).not.toHaveBeenCalled();
    });

    it('hints at Remote Control when the app refuses the switch, without failing', async () => {
        fake.fail.do = Object.assign(new Error('Command failed'), {
            stderr: 'Error: Rex.app is not accepting actions. Turn on Remote Control in its Settings under General.',
        });

        await expect(openInRex(WORKTREE)).resolves.toBeUndefined();

        expect(String(warn.mock.calls[0][0])).toContain('Remote Control');
        // The tab was still created and registered.
        expect((await registry()).servers['unix:///tmp/test.sock'].repos[REPO].windows[WORKTREE]).toBeTruthy();
    });

    it('stays silent when rex is not installed', async () => {
        vi.mocked(execa).mockImplementation(((cmd: string) => {
            if (cmd === 'git') return Promise.resolve({ stdout: `${REPO}/.git` });
            return Promise.reject(Object.assign(new Error('spawn rex ENOENT'), { code: 'ENOENT' }));
        }) as any);

        await expect(openInRex(WORKTREE)).resolves.toBeUndefined();
        expect(warn).not.toHaveBeenCalled();
    });

    it('warns quietly and never throws when rex fails (server down, timeout)', async () => {
        fake.fail['session ls'] = Object.assign(new Error('boom'), { shortMessage: 'Command failed: rex session ls' });

        await expect(openInRex(WORKTREE)).resolves.toBeUndefined();

        expect(String(warn.mock.calls[0][0])).toContain('rex integration skipped');
        expect(callsTo('session new')).toEqual([]);
    });

    it('skips when the repository root cannot be resolved', async () => {
        install(null);

        await openInRex(WORKTREE);

        expect(vi.mocked(execa).mock.calls.some(([cmd]) => cmd === 'rex')).toBe(false);
        expect(String(warn.mock.calls[0][0])).toContain('rex integration skipped');
    });
});
