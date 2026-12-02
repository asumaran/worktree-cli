import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * Multiplexer dispatcher tests: which integration `wt` calls for a worktree,
 * and the precedence between the kill-switch, the per-invocation override and
 * the stored setting.
 */

vi.mock('../src/config.js', () => ({
    MULTIPLEXERS: ['auto', 'herdr', 'rex', 'none'],
    getMultiplexer: vi.fn(),
}));
vi.mock('../src/utils/herdr.js', () => ({ openInHerdr: vi.fn() }));
vi.mock('../src/utils/rex.js', () => ({ openInRex: vi.fn() }));

import { getMultiplexer } from '../src/config.js';
import { openInHerdr } from '../src/utils/herdr.js';
import { openInRex } from '../src/utils/rex.js';
import { openInMultiplexer, resolveMultiplexer } from '../src/utils/multiplexer.js';

const ENV_KEYS = ['WT_DISABLE_HERDR', 'WT_MULTIPLEXER', 'REX_BLOCK'] as const;

describe('multiplexer dispatcher', () => {
    const saved: Record<string, string | undefined> = {};

    beforeEach(() => {
        vi.clearAllMocks();
        // The suite itself may run inside Rex or with the kill-switch set.
        for (const key of ENV_KEYS) {
            saved[key] = process.env[key];
            delete process.env[key];
        }
        vi.mocked(getMultiplexer).mockReturnValue('auto');
    });

    afterEach(() => {
        for (const key of ENV_KEYS) {
            if (saved[key] === undefined) delete process.env[key];
            else process.env[key] = saved[key];
        }
    });

    it('auto picks Rex inside a Rex terminal', async () => {
        process.env.REX_BLOCK = 'block:abc';

        await openInMultiplexer('/wt/repo/feature');

        expect(openInRex).toHaveBeenCalledWith('/wt/repo/feature');
        expect(openInHerdr).not.toHaveBeenCalled();
    });

    it('auto keeps the historical herdr call everywhere else', async () => {
        await openInMultiplexer('/wt/repo/feature');

        expect(openInHerdr).toHaveBeenCalledWith('/wt/repo/feature');
        expect(openInRex).not.toHaveBeenCalled();
    });

    it('a stored choice wins over the terminal it runs in', () => {
        process.env.REX_BLOCK = 'block:abc';
        vi.mocked(getMultiplexer).mockReturnValue('herdr');
        expect(resolveMultiplexer()).toBe('herdr');

        delete process.env.REX_BLOCK;
        vi.mocked(getMultiplexer).mockReturnValue('rex');
        expect(resolveMultiplexer()).toBe('rex');
    });

    it('WT_MULTIPLEXER overrides the stored choice for one invocation', () => {
        vi.mocked(getMultiplexer).mockReturnValue('herdr');
        process.env.WT_MULTIPLEXER = 'REX';
        expect(resolveMultiplexer()).toBe('rex');
    });

    it('ignores an unknown WT_MULTIPLEXER value', () => {
        vi.mocked(getMultiplexer).mockReturnValue('rex');
        process.env.WT_MULTIPLEXER = 'tmux';
        expect(resolveMultiplexer()).toBe('rex');
    });

    it('calls nothing when the multiplexer is none', async () => {
        process.env.REX_BLOCK = 'block:abc';
        vi.mocked(getMultiplexer).mockReturnValue('none');

        await openInMultiplexer('/wt/repo/feature');

        expect(openInRex).not.toHaveBeenCalled();
        expect(openInHerdr).not.toHaveBeenCalled();
    });

    it('WT_DISABLE_HERDR=1 turns every integration off, even an explicit Rex', async () => {
        process.env.WT_DISABLE_HERDR = '1';
        process.env.WT_MULTIPLEXER = 'rex';
        process.env.REX_BLOCK = 'block:abc';

        await openInMultiplexer('/wt/repo/feature');

        expect(resolveMultiplexer()).toBe('none');
        expect(openInRex).not.toHaveBeenCalled();
        expect(openInHerdr).not.toHaveBeenCalled();
    });
});
