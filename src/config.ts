import Conf from 'conf';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// Read package.json dynamically instead of using named imports
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const packageJsonPath = path.resolve(__dirname, '../package.json');
const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
const packageName = packageJson.name;

// Terminal multiplexers a worktree can be registered in. `auto` follows the
// terminal `wt` runs in; `none` turns every integration off.
export const MULTIPLEXERS = ['auto', 'herdr', 'rex', 'none'] as const;
export type Multiplexer = (typeof MULTIPLEXERS)[number];

// Define the structure of the configuration
interface ConfigSchema {
    gitProvider: 'gh' | 'glab';
    defaultWorktreePath?: string;
    herdrIntegration: boolean;
    multiplexer: Multiplexer;
}

// Initialize conf with a schema and project name
// Using the package name ensures a unique storage namespace
const schema = {
    gitProvider: {
        type: 'string',
        enum: ['gh', 'glab'],
        default: 'gh', // Default provider is GitHub CLI
    },
    defaultWorktreePath: {
        type: 'string',
        // No default - falls back to sibling directory behavior when not set
    },
    herdrIntegration: {
        type: 'boolean',
        // Default on: register newly created worktrees in herdr's sidebar when
        // the `herdr` CLI is available. No-op when herdr isn't installed.
        default: true,
    },
    multiplexer: {
        type: 'string',
        enum: ['auto', 'herdr', 'rex', 'none'],
        // Default auto: Rex inside a Rex terminal, herdr everywhere else.
        default: 'auto',
    },
} as const;

// Allow tests (and advanced users) to redirect the config store to an isolated
// directory. `conf` resolves to the OS config dir by default, which on macOS
// ignores XDG_CONFIG_HOME, so this env var is the reliable way to keep test
// runs from touching the real user config.
const configCwd = process.env.WT_CONFIG_DIR;

const config = new Conf<ConfigSchema>({
    projectName: packageName, // Use the actual package name
    schema,
    ...(configCwd ? { cwd: configCwd } : {}),
});

// Versions that opened an editor stored a `defaultEditor` setting. Drop it so
// the config file only holds settings wt still reads.
const legacyStore = config as unknown as Conf<Record<string, unknown>>;
if (legacyStore.has('defaultEditor')) {
    legacyStore.delete('defaultEditor');
}

// Function to get the git provider
export function getGitProvider(): 'gh' | 'glab' {
    return config.get('gitProvider');
}

// Function to set the git provider
export function setGitProvider(provider: 'gh' | 'glab'): void {
    config.set('gitProvider', provider);
}

// Function to get the path to the config file (for debugging/info)
export function getConfigPath(): string {
    return config.path;
}

// Function to get the default worktree path
export function getDefaultWorktreePath(): string | undefined {
    return config.get('defaultWorktreePath');
}

// Function to set the default worktree path
export function setDefaultWorktreePath(worktreePath: string): void {
    // Resolve to absolute path and expand ~ to home directory
    let resolvedPath: string;
    if (worktreePath.startsWith('~')) {
        const home = process.env.HOME || process.env.USERPROFILE;
        if (!home) {
            throw new Error('Cannot expand ~ in path: HOME or USERPROFILE environment variable is not set');
        }
        const rest = worktreePath.replace(/^~[\/\\]?/, '');
        resolvedPath = path.join(home, rest);
    } else {
        resolvedPath = path.resolve(worktreePath);
    }
    config.set('defaultWorktreePath', resolvedPath);
}

// Function to clear the default worktree path
export function clearDefaultWorktreePath(): void {
    config.delete('defaultWorktreePath');
}

// Function to check whether the herdr integration is enabled
export function isHerdrIntegrationEnabled(): boolean {
    return config.get('herdrIntegration');
}

// Function to enable or disable the herdr integration
export function setHerdrIntegration(enabled: boolean): void {
    config.set('herdrIntegration', enabled);
}

// Function to get the multiplexer worktrees are registered in
export function getMultiplexer(): Multiplexer {
    return config.get('multiplexer');
}

// Function to set the multiplexer worktrees are registered in
export function setMultiplexer(multiplexer: Multiplexer): void {
    config.set('multiplexer', multiplexer);
}
