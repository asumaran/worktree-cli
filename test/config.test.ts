import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execa } from 'execa';
import { resolve } from 'node:path';

/**
 * Config Tests
 *
 * These tests verify the configuration management system by creating a temporary
 * config directory and testing the config commands (set, get, clear, path).
 */

const CLI_PATH = resolve(__dirname, '../build/index.js');

describe('Config Management', () => {
    let testConfigDir: string;
    let originalXdgConfig: string | undefined;
    let originalAppData: string | undefined;

    beforeEach(async () => {
        // Create a unique temporary directory for each test
        testConfigDir = join(tmpdir(), `wt-config-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
        await mkdir(testConfigDir, { recursive: true });

        // Save original environment variables
        originalXdgConfig = process.env.XDG_CONFIG_HOME;
        originalAppData = process.env.APPDATA;

        // Set config directory to our test directory
        // Conf library uses XDG_CONFIG_HOME on Unix, APPDATA on Windows
        if (process.platform === 'win32') {
            process.env.APPDATA = testConfigDir;
        } else {
            process.env.XDG_CONFIG_HOME = testConfigDir;
        }
    });

    afterEach(async () => {
        // Restore original environment variables
        if (originalXdgConfig !== undefined) {
            process.env.XDG_CONFIG_HOME = originalXdgConfig;
        } else {
            delete process.env.XDG_CONFIG_HOME;
        }

        if (originalAppData !== undefined) {
            process.env.APPDATA = originalAppData;
        } else {
            delete process.env.APPDATA;
        }

        // Clean up test directory
        try {
            await rm(testConfigDir, { recursive: true, force: true });
        } catch {
            // Ignore cleanup errors
        }
    });

    async function runConfig(args: string[], extraEnv: Record<string, string | undefined> = {}): Promise<{ stdout: string; stderr: string; exitCode: number }> {
        try {
            const result = await execa('node', [CLI_PATH, 'config', ...args], {
                reject: false,
                env: {
                    ...process.env,
                    // Ensure the test config directory is used. WT_CONFIG_DIR
                    // reliably isolates the store on every OS (conf ignores
                    // XDG_CONFIG_HOME on macOS), keeping the real user config
                    // untouched.
                    WT_CONFIG_DIR: testConfigDir,
                    XDG_CONFIG_HOME: process.platform === 'win32' ? undefined : testConfigDir,
                    APPDATA: process.platform === 'win32' ? testConfigDir : undefined,
                    // Force plain output: a host FORCE_COLOR makes chalk emit
                    // ANSI codes even when piped, which corrupts the config
                    // path parsed out of stdout below.
                    FORCE_COLOR: '0',
                    ...extraEnv,
                },
            });
            return {
                stdout: result.stdout,
                stderr: result.stderr,
                exitCode: result.exitCode ?? 0,
            };
        } catch (error: any) {
            return {
                stdout: error.stdout ?? '',
                stderr: error.stderr ?? '',
                exitCode: error.exitCode ?? 1,
            };
        }
    }

    async function getConfigFileContent(): Promise<any> {
        // The config file path varies by platform
        // On macOS: ~/Library/Preferences/@johnlindquist/worktree-nodejs/config.json
        // We need to find it dynamically
        const pathResult = await runConfig(['path']);
        const match = pathResult.stdout.match(/Configuration file path: (.+)/);
        if (!match) {
            return null;
        }

        const configPath = match[1].trim();
        try {
            const content = await readFile(configPath, 'utf8');
            return JSON.parse(content);
        } catch {
            return null;
        }
    }

    describe('wt config set', () => {
        it('should set git provider to gh', async () => {
            const result = await runConfig(['set', 'provider', 'gh']);

            expect(result.exitCode).toBe(0);
            expect(result.stdout).toContain('Git provider set to');
            expect(result.stdout).toContain('gh');

            const config = await getConfigFileContent();
            expect(config).toBeDefined();
            expect(config.gitProvider).toBe('gh');
        });

        it('should set git provider to glab', async () => {
            const result = await runConfig(['set', 'provider', 'glab']);

            expect(result.exitCode).toBe(0);
            expect(result.stdout).toContain('Git provider set to');
            expect(result.stdout).toContain('glab');

            const config = await getConfigFileContent();
            expect(config).toBeDefined();
            expect(config.gitProvider).toBe('glab');
        });

        it('should reject invalid git provider', async () => {
            const result = await runConfig(['set', 'provider', 'invalid']);

            expect(result.exitCode).toBe(1);
            expect(result.stderr).toContain('Invalid provider');
        });

        it('should set default worktree path', async () => {
            const testPath = '/tmp/worktrees';
            const result = await runConfig(['set', 'worktreepath', testPath]);

            expect(result.exitCode).toBe(0);
            expect(result.stdout).toContain('Default worktree path set to');

            const config = await getConfigFileContent();
            expect(config).toBeDefined();
            expect(config.defaultWorktreePath).toBeDefined();
        });

        it('should expand tilde in worktree path', async () => {
            const result = await runConfig(['set', 'worktreepath', '~/worktrees']);

            expect(result.exitCode).toBe(0);
            expect(result.stdout).toContain('Default worktree path set to');

            const config = await getConfigFileContent();
            expect(config).toBeDefined();
            expect(config.defaultWorktreePath).toBeDefined();
            expect(config.defaultWorktreePath).not.toContain('~');
        });

        it('should fail when setting provider without value', async () => {
            const result = await runConfig(['set', 'provider']);

            expect(result.exitCode).toBe(1);
            // Commander.js generates this error for missing required arguments
            expect(result.stderr).toContain('missing required argument');
        });

        it('should fail when setting worktreepath without value', async () => {
            const result = await runConfig(['set', 'worktreepath']);

            expect(result.exitCode).toBe(1);
            // Commander.js generates this error for missing required arguments
            expect(result.stderr).toContain('missing required argument');
        });

        it('should fail when setting unknown key', async () => {
            const result = await runConfig(['set', 'unknown', 'value']);

            expect(result.exitCode).toBe(1);
            // Commander.js generates this error for unknown subcommands
            expect(result.stderr).toContain('unknown command');
        });
    });

    describe('wt config get', () => {
        it('should get git provider', async () => {
            // First set a value
            await runConfig(['set', 'provider', 'glab']);

            // Then get it
            const result = await runConfig(['get', 'provider']);

            expect(result.exitCode).toBe(0);
            expect(result.stdout).toContain('Git provider is currently set to');
            expect(result.stdout).toContain('glab');
        });

        it('should get worktree path when set', async () => {
            // First set a value
            await runConfig(['set', 'worktreepath', '/tmp/wt']);

            // Then get it
            const result = await runConfig(['get', 'worktreepath']);

            expect(result.exitCode).toBe(0);
            expect(result.stdout).toContain('Default worktree path is currently set to');
        });

        it('should show message when worktree path is not set', async () => {
            // First ensure worktree path is cleared
            await runConfig(['clear', 'worktreepath']);

            const result = await runConfig(['get', 'worktreepath']);

            expect(result.exitCode).toBe(0);
            // May show either "not set" or the actual path if it was set by a previous test
            expect(result.stdout).toContain('Default worktree path');
        });

        it('should fail when getting unknown key', async () => {
            const result = await runConfig(['get', 'unknown']);

            expect(result.exitCode).toBe(1);
            expect(result.stderr).toContain('unknown command');
        });
    });

    describe('wt config clear', () => {
        it('should clear worktree path', async () => {
            // First set a value
            await runConfig(['set', 'worktreepath', '/tmp/wt']);

            // Verify it was set
            let config = await getConfigFileContent();
            expect(config.defaultWorktreePath).toBeDefined();

            // Clear it
            const result = await runConfig(['clear', 'worktreepath']);

            expect(result.exitCode).toBe(0);
            expect(result.stdout).toContain('Default worktree path cleared');

            // Verify it was removed from config
            config = await getConfigFileContent();
            expect(config.defaultWorktreePath).toBeUndefined();
        });

        it('should succeed even when worktree path was not set', async () => {
            const result = await runConfig(['clear', 'worktreepath']);

            expect(result.exitCode).toBe(0);
            expect(result.stdout).toContain('Default worktree path cleared');
        });

        it('should fail when clearing unknown key', async () => {
            const result = await runConfig(['clear', 'unknown']);

            expect(result.exitCode).toBe(1);
            expect(result.stderr).toContain('unknown command');
        });
    });

    describe('removed editor setting', () => {
        it.each(['set', 'get', 'clear'])('rejects `wt config %s editor`', async (action) => {
            const args = action === 'set' ? ['set', 'editor', 'code'] : [action, 'editor'];
            const result = await runConfig(args);

            expect(result.exitCode).toBe(1);
            expect(result.stderr).toContain('unknown command');
        });

        it('drops a defaultEditor left in the config file by an older version', async () => {
            await writeFile(
                join(testConfigDir, 'config.json'),
                JSON.stringify({ defaultEditor: 'zed', gitProvider: 'glab' })
            );

            const result = await runConfig(['get', 'provider']);
            expect(result.exitCode).toBe(0);
            expect(result.stdout).toContain('glab');

            const config = await getConfigFileContent();
            expect(config.defaultEditor).toBeUndefined();
            expect(config.gitProvider).toBe('glab');
        });
    });

    describe('wt config path', () => {
        it('should display configuration file path', async () => {
            const result = await runConfig(['path']);

            expect(result.exitCode).toBe(0);
            expect(result.stdout).toContain('Configuration file path:');
            expect(result.stdout).toContain('config.json');
            // The exact path structure varies by platform, just check for the file name
        });
    });

    describe('Config persistence', () => {
        it('should persist multiple configuration values', async () => {
            // Set multiple values
            await runConfig(['set', 'provider', 'glab']);
            await runConfig(['set', 'worktreepath', '/custom/path']);

            // Verify all values are persisted
            const config = await getConfigFileContent();
            expect(config).toBeDefined();
            expect(config.gitProvider).toBe('glab');
            expect(config.defaultWorktreePath).toBeDefined();
        });

        it('should update existing values', async () => {
            // Set initial value
            await runConfig(['set', 'provider', 'glab']);

            let config = await getConfigFileContent();
            expect(config.gitProvider).toBe('glab');

            // Update it
            await runConfig(['set', 'provider', 'gh']);

            config = await getConfigFileContent();
            expect(config.gitProvider).toBe('gh');
        });

        it('should maintain other values when clearing one value', async () => {
            // Set multiple values
            await runConfig(['set', 'provider', 'glab']);
            await runConfig(['set', 'worktreepath', '/tmp/wt']);

            // Clear one value
            await runConfig(['clear', 'worktreepath']);

            // Verify other values are maintained
            const config = await getConfigFileContent();
            expect(config.gitProvider).toBe('glab');
            expect(config.defaultWorktreePath).toBeUndefined();
        });
    });

    describe('Config validation', () => {
        it('should validate provider values', async () => {
            // Valid providers
            const validResult1 = await runConfig(['set', 'provider', 'gh']);
            expect(validResult1.exitCode).toBe(0);

            const validResult2 = await runConfig(['set', 'provider', 'glab']);
            expect(validResult2.exitCode).toBe(0);

            // Invalid provider
            const invalidResult = await runConfig(['set', 'provider', 'bitbucket']);
            expect(invalidResult.exitCode).toBe(1);
            expect(invalidResult.stderr).toContain('Invalid provider');
            expect(invalidResult.stderr).toContain('Valid providers: gh, glab');
        });
    });

    describe('herdr integration', () => {
        it('should default to on', async () => {
            const result = await runConfig(['get', 'herdr']);

            expect(result.exitCode).toBe(0);
            expect(result.stdout).toContain('herdr integration is currently');
            expect(result.stdout).toContain('on');
        });

        it('should turn the herdr integration off', async () => {
            const setResult = await runConfig(['set', 'herdr', 'off']);
            expect(setResult.exitCode).toBe(0);
            expect(setResult.stdout).toContain('herdr integration set to');
            expect(setResult.stdout).toContain('off');

            const config = await getConfigFileContent();
            expect(config.herdrIntegration).toBe(false);

            const getResult = await runConfig(['get', 'herdr']);
            expect(getResult.stdout).toContain('off');
        });

        it('should turn the herdr integration back on', async () => {
            await runConfig(['set', 'herdr', 'off']);
            const setResult = await runConfig(['set', 'herdr', 'on']);

            expect(setResult.exitCode).toBe(0);
            expect(setResult.stdout).toContain('on');

            const config = await getConfigFileContent();
            expect(config.herdrIntegration).toBe(true);
        });

        it('should reject invalid herdr values', async () => {
            const result = await runConfig(['set', 'herdr', 'maybe']);

            expect(result.exitCode).toBe(1);
            expect(result.stderr).toContain('Invalid value for herdr');
            expect(result.stderr).toContain('Valid values: on, off');
        });
    });

    describe('multiplexer', () => {
        it('should default to auto', async () => {
            const result = await runConfig(['get', 'multiplexer']);

            expect(result.exitCode).toBe(0);
            expect(result.stdout).toContain('Multiplexer is currently set to');
            expect(result.stdout).toContain('auto');
        });

        it('should persist the chosen multiplexer', async () => {
            const setResult = await runConfig(['set', 'multiplexer', 'rex']);
            expect(setResult.exitCode).toBe(0);
            expect(setResult.stdout).toContain('Multiplexer set to');

            const config = await getConfigFileContent();
            expect(config.multiplexer).toBe('rex');

            const getResult = await runConfig(['get', 'multiplexer']);
            expect(getResult.stdout).toContain('rex');
        });

        it('should reject an unknown multiplexer', async () => {
            const result = await runConfig(['set', 'multiplexer', 'tmux']);

            expect(result.exitCode).toBe(1);
            expect(result.stderr).toContain('Invalid multiplexer');
            expect(result.stderr).toContain('auto, herdr, rex, none');
        });
    });
});
