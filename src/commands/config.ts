import chalk from 'chalk';
import { getGitProvider, setGitProvider, getConfigPath, getDefaultWorktreePath, setDefaultWorktreePath, clearDefaultWorktreePath, isHerdrIntegrationEnabled, setHerdrIntegration, getMultiplexer, setMultiplexer, MULTIPLEXERS, type Multiplexer } from '../config.js';

export async function configHandler(action: 'get' | 'set' | 'path' | 'clear', key?: string, value?: string) {
    try {
        switch (action) {
            case 'get':
                if (key === 'provider') {
                    const provider = getGitProvider();
                    console.log(chalk.blue(`Git provider is currently set to: ${chalk.bold(provider)}`));
                } else if (key === 'worktreepath') {
                    const worktreePath = getDefaultWorktreePath();
                    if (worktreePath) {
                        console.log(chalk.blue(`Default worktree path is currently set to: ${chalk.bold(worktreePath)}`));
                    } else {
                        console.log(chalk.blue(`Default worktree path is not set (using sibling directory behavior).`));
                    }
                } else if (key === 'herdr') {
                    const enabled = isHerdrIntegrationEnabled();
                    console.log(chalk.blue(`herdr integration is currently: ${chalk.bold(enabled ? 'on' : 'off')}`));
                } else if (key === 'multiplexer') {
                    console.log(chalk.blue(`Multiplexer is currently set to: ${chalk.bold(getMultiplexer())}`));
                } else {
                    console.error(chalk.red(`Unknown configuration key to get: ${key}`));
                    console.error(chalk.yellow(`Available keys: provider, worktreepath, herdr, multiplexer`));
                    process.exit(1);
                }
                break;
            case 'set':
                if (key === 'provider' && value) {
                    if (value !== 'gh' && value !== 'glab') {
                        console.error(chalk.red(`Invalid provider: ${value}`));
                        console.error(chalk.yellow(`Valid providers: gh, glab`));
                        process.exit(1);
                    }
                    setGitProvider(value);
                    console.log(chalk.green(`Git provider set to: ${chalk.bold(value)}`));
                } else if (key === 'worktreepath' && value) {
                    setDefaultWorktreePath(value);
                    const resolvedPath = getDefaultWorktreePath();
                    console.log(chalk.green(`Default worktree path set to: ${chalk.bold(resolvedPath)}`));
                } else if (key === 'herdr' && value) {
                    const normalized = value.toLowerCase();
                    const truthy = ['on', 'true', 'enable', 'enabled', 'yes'];
                    const falsy = ['off', 'false', 'disable', 'disabled', 'no'];
                    if (!truthy.includes(normalized) && !falsy.includes(normalized)) {
                        console.error(chalk.red(`Invalid value for herdr: ${value}`));
                        console.error(chalk.yellow(`Valid values: on, off`));
                        process.exit(1);
                    }
                    const enabled = truthy.includes(normalized);
                    setHerdrIntegration(enabled);
                    console.log(chalk.green(`herdr integration set to: ${chalk.bold(enabled ? 'on' : 'off')}`));
                } else if (key === 'multiplexer' && value) {
                    const normalized = value.toLowerCase() as Multiplexer;
                    if (!MULTIPLEXERS.includes(normalized)) {
                        console.error(chalk.red(`Invalid multiplexer: ${value}`));
                        console.error(chalk.yellow(`Valid values: ${MULTIPLEXERS.join(', ')}`));
                        process.exit(1);
                    }
                    setMultiplexer(normalized);
                    console.log(chalk.green(`Multiplexer set to: ${chalk.bold(normalized)}`));
                } else if (key === 'multiplexer') {
                    console.error(chalk.red(`You must provide a value (${MULTIPLEXERS.join(', ')}).`));
                    process.exit(1);
                } else if (key === 'provider') {
                    console.error(chalk.red(`You must provide a provider (gh or glab).`));
                    process.exit(1);
                } else if (key === 'worktreepath') {
                    console.error(chalk.red(`You must provide a path.`));
                    process.exit(1);
                } else if (key === 'herdr') {
                    console.error(chalk.red(`You must provide a value (on or off).`));
                    process.exit(1);
                } else {
                    console.error(chalk.red(`Unknown configuration key to set: ${key}`));
                    console.error(chalk.yellow(`Available keys: provider, worktreepath, herdr, multiplexer`));
                    process.exit(1);
                }
                break;
            case 'clear':
                if (key === 'worktreepath') {
                    clearDefaultWorktreePath();
                    console.log(chalk.green(`Default worktree path cleared. Will now use sibling directory behavior.`));
                } else {
                    console.error(chalk.red(`Unknown configuration key to clear: ${key}`));
                    console.error(chalk.yellow(`Available keys: worktreepath`));
                    process.exit(1);
                }
                break;
            case 'path':
                const configPath = getConfigPath();
                console.log(chalk.blue(`Configuration file path: ${configPath}`));
                break;
            default:
                console.error(chalk.red(`Unknown config action: ${action}`));
                process.exit(1);
        }
    } catch (error) {
        if (error instanceof Error) {
            console.error(chalk.red('Configuration command failed:'), error.message);
        } else {
            console.error(chalk.red('Configuration command failed:'), error);
        }
        process.exit(1);
    }
}
