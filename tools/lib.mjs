// Shared helpers for the repo tools. Node standard library only.

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WINDOWS = process.platform === 'win32';

export function executable(command) {
  if (!WINDOWS || command !== 'pnpm') return command;
  // pnpm 12 ships a native executable behind npm's .cmd shim. Invoke it directly,
  // preserving argument boundaries and avoiding cmd.exe interpolation.
  const locations =
    spawnSync('where.exe', ['pnpm'], { encoding: 'utf8' }).stdout?.trim().split(/\r?\n/) || [];
  for (const location of locations) {
    const binary = join(dirname(location), 'node_modules', 'pnpm', 'pnpm.exe');
    if (existsSync(binary)) return binary;
    if (location.endsWith('.exe') && existsSync(location)) return location;
  }
  throw new Error('pnpm 12 native executable not found; install the pinned pnpm version with npm');
}

/** Run a command; returns { ok, stdout, stderr }. Never throws on a non-zero exit. */
export function run(command, args, options = {}) {
  const result = spawnSync(executable(command), args, {
    cwd: ROOT,
    encoding: 'utf8',
    shell: false,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', ...options.env },
    ...options,
  });
  return {
    ok: result.status === 0,
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: (result.stderr ?? '') + (result.error ? String(result.error) : ''),
  };
}

export function git(args, cwd = ROOT) {
  const result = run('git', args, { cwd, shell: false });
  return result.ok ? result.stdout.trim() : '';
}

/** Path to uv, or null. The installer puts it in ~/.local/bin, which may not be on PATH yet. */
export function findUv() {
  if (run('uv', ['--version']).ok) return 'uv';
  const local = join(homedir(), '.local', 'bin', WINDOWS ? 'uv.exe' : 'uv');
  return existsSync(local) ? local : null;
}

/** The main checkout: the directory that holds the shared .git directory. */
export function mainCheckout() {
  const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir']);
  return common ? dirname(common) : ROOT;
}

/** Where watch events and artifacts go. Shared by every worktree. */
export function watchDir() {
  return process.env.DYEDROP_WATCH_DIR || join(mainCheckout(), '.watch');
}

/** Local stack configuration file, falling back to the shared main checkout in worktrees. */
export function localEnvFile() {
  const local = join(ROOT, 'infra/.env.local');
  if (existsSync(local)) return local;
  const shared = join(mainCheckout(), 'infra/.env.local');
  return existsSync(shared) ? shared : local;
}

/**
 * Task cards: tasks/<id>-<slug>.md with a small front matter block of `key: value`
 * lines, where a value is a string or an inline list `[a, b]`.
 */
export function readTasks(root = ROOT) {
  const dir = join(root, 'tasks');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => /^[a-z]-\d\d-.*\.md$/.test(name))
    .sort()
    .map((name) => parseTask(readFileSync(join(dir, name), 'utf8'), name));
}

export function parseTask(text, file) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!match) throw new Error(`${file}: missing front matter`);
  const task = { file, body: match[2].trim() };
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim()) continue;
    const pair = /^([a-z_]+):\s*(.*)$/.exec(line);
    if (!pair) throw new Error(`${file}: can't read front matter line "${line}"`);
    const value = pair[2].trim();
    task[pair[1]] = value.startsWith('[')
      ? value
          .slice(1, -1)
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)
      : value;
  }
  return task;
}

/** Task id from a branch such as claude/s-01-spark-renderer, or null. */
export function taskIdFromBranch(branch) {
  const match = /^(?:origin\/)?(?:claude|codex)\/([a-z]-\d\d)(?:-|$)/.exec(branch);
  return match ? match[1] : null;
}

/** Does `path` fall under the glob `pattern`? Supports `**`, `*` and literal prefixes. */
export function matchesGlob(path, pattern) {
  const regex = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '<any>')
    .replace(/\*/g, '[^/]*')
    .replace(/<any>/g, '.*');
  return new RegExp(`^${regex}$`).test(path);
}
