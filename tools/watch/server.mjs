// The watch page: one read-only server that shows local progress and measurements.
//
//   node tools/watch/server.mjs [--port 8791] [--bind 127.0.0.1] [--no-demo-build] [--demo-dir DIR]
//
//   /               the page (tools/watch/index.html)
//   /api/state      tasks, branches, events, runs, artifacts, checks, GPU, journals
//   /artifacts/...  reported files (images, videos, JSON), with byte ranges
//   /demo/...       the built studio (apps/studio/dist), rebuilt when main moves
//
// It answers GET and HEAD only. Optional demo builds write only ignored build output.

import { spawn } from 'node:child_process';
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { hostname } from 'node:os';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { executable, git, mainCheckout, readTasks, run, taskIdFromBranch, watchDir } from '../lib.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const PORT = Number(option('port', process.env.DYEDROP_WATCH_PORT ?? 8791));
const BIND = option('bind', '127.0.0.1');
const BUILD_DEMO = !args.includes('--no-demo-build');

const MAIN = mainCheckout();
const WATCH = watchDir();
const ARTIFACTS = join(WATCH, 'artifacts');
// The browser suite passes its own build, so a linked worktree never tests the main checkout's.
const DEMO = resolve(option('demo-dir', join(MAIN, 'apps', 'studio', 'dist')));
const PAGE = fileURLToPath(new URL('./index.html', import.meta.url));
const EVENT_TAIL_BYTES = 4 * 1024 * 1024;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.spz': 'application/octet-stream',
  '.bin': 'application/octet-stream',
  '.ply': 'application/octet-stream',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
};

// ---- state -----------------------------------------------------------------

function readEvents() {
  const file = join(WATCH, 'events.jsonl');
  if (!existsSync(file)) return [];
  const text = readFileSync(file, 'utf8').slice(-EVENT_TAIL_BYTES);
  const events = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const event = JSON.parse(line);
      if (event && typeof event.kind === 'string') events.push(event);
    } catch {}
  }
  return events;
}

function branches() {
  const main = git(['rev-parse', '--verify', '--quiet', 'main'], MAIN) ? 'main' : 'HEAD';
  const rows = git(
    [
      'for-each-ref',
      '--format=%(refname:short)\t%(committerdate:iso-strict)\t%(subject)',
      'refs/heads',
      'refs/remotes/origin',
    ],
    MAIN,
  );
  const seen = new Set();
  const list = [];
  for (const row of rows.split('\n').filter(Boolean)) {
    const [name, when, subject] = row.split('\t');
    const short = name.replace(/^origin\//, '');
    if (short === 'main' || short === 'HEAD' || name === 'origin' || seen.has(short)) continue;
    seen.add(short);
    list.push({
      name: short,
      task: taskIdFromBranch(short),
      when,
      subject,
      ahead: Number(git(['rev-list', '--count', `${main}..${name}`], MAIN) || 0),
    });
  }
  return list.sort((a, b) => (a.when < b.when ? 1 : -1));
}

function worktrees() {
  return git(['worktree', 'list', '--porcelain'], MAIN)
    .split('\n')
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length));
}

function journals() {
  const found = {};
  for (const tree of worktrees()) {
    const dir = join(tree, 'journal');
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.md') || name === 'README.md') continue;
      const file = join(dir, name);
      const modified = statSync(file).mtimeMs;
      const id = name.replace(/\.md$/, '');
      if (!found[id] || found[id].modified < modified) {
        found[id] = { modified, text: readFileSync(file, 'utf8').slice(-20000) };
      }
    }
  }
  return found;
}

function artifacts() {
  const list = [];
  const walk = (dir, prefix) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(join(dir, entry.name), path);
      else {
        const stats = statSync(join(dir, entry.name));
        list.push({ path, task: path.split('/')[0], bytes: stats.size, modified: stats.mtimeMs });
      }
    }
  };
  walk(ARTIFACTS, '');
  return list.sort((a, b) => b.modified - a.modified).slice(0, 120);
}

let gpuCache = { at: 0, value: [] };
function gpus() {
  if (Date.now() - gpuCache.at < 5000) return gpuCache.value;
  const result = run('nvidia-smi', [
    '--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu',
    '--format=csv,noheader,nounits',
  ]);
  const value = result.ok
    ? result.stdout
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          const [name, util, used, total, temp] = line.split(',').map((item) => item.trim());
          return {
            name,
            util: Number(util),
            used_mb: Number(used),
            total_mb: Number(total),
            temp_c: Number(temp),
          };
        })
    : [];
  gpuCache = { at: Date.now(), value };
  return value;
}

function runsFrom(events) {
  const runs = {};
  for (const event of events) {
    if (event.sample || event.kind !== 'metric' || !event.run || !event.values) continue;
    const entry = (runs[event.run] ??= { task: event.task, last: event.ts, metrics: {} });
    entry.last = event.ts;
    for (const [key, value] of Object.entries(event.values)) {
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      const series = (entry.metrics[key] ??= []);
      series.push([event.step ?? series.length, value]);
      if (series.length > 2000) series.splice(0, series.length - 2000);
    }
  }
  return runs;
}

/** Questions and blockers stay open until the same task reports `resolved` or `done`. */
function openQuestions(events) {
  const open = new Map();
  for (const event of events) {
    if (event.kind === 'question' || event.kind === 'blocked') open.set(`${event.task}:${event.msg}`, event);
    if (event.kind === 'resolved' || event.kind === 'done') {
      for (const key of [...open.keys()]) if (key.startsWith(`${event.task}:`)) open.delete(key);
    }
  }
  return [...open.values()];
}

function taskBoard(events, branchList) {
  const cards = readTasks(MAIN);
  const done = new Set(cards.filter((card) => card.status === 'done').map((card) => card.id));
  const lastEvent = {};
  for (const event of events) if (event.kind !== 'metric') lastEvent[event.task] = event;
  return cards.map((card) => {
    const branch = branchList.find((item) => item.task === card.id);
    const waiting = (card.depends_on ?? []).filter((id) => !done.has(id));
    let state = 'ready';
    if (card.status === 'done') state = 'done';
    else if (branch) state = 'active';
    else if (card.status === 'needs-human') state = 'needs you';
    else if (waiting.length) state = 'waiting';
    return {
      id: card.id,
      title: card.title,
      track: card.track,
      wave: card.wave,
      state,
      waiting,
      branch: branch?.name ?? null,
      last: lastEvent[card.id] ?? null,
    };
  });
}

function lastCheck() {
  try {
    return JSON.parse(readFileSync(join(WATCH, 'check.json'), 'utf8'));
  } catch {
    return null;
  }
}

const demo = { building: false, commit: null, built_at: null, error: null };

function buildState() {
  const events = readEvents();
  const branchList = branches();
  return {
    generated: new Date().toISOString(),
    host: hostname(),
    head: git(['log', '-1', '--format=%h %s', 'main'], MAIN) || git(['log', '-1', '--format=%h %s'], MAIN),
    commits: git(['log', '-12', '--format=%h\t%cI\t%s', 'main'], MAIN)
      .split('\n')
      .filter(Boolean)
      .map((row) => {
        const [hash, when, subject] = row.split('\t');
        return { hash, when, subject };
      }),
    tasks: taskBoard(events, branchList),
    branches: branchList,
    questions: openQuestions(events),
    events: events
      .filter((event) => event.kind !== 'metric')
      .slice(-80)
      .reverse(),
    runs: runsFrom(events),
    artifacts: artifacts(),
    journals: journals(),
    check: lastCheck(),
    gpus: gpus(),
    demo: { ...demo, available: existsSync(join(DEMO, 'index.html')) },
  };
}

let stateCache = { at: 0, body: '' };
function stateJson() {
  if (Date.now() - stateCache.at > 2000) {
    stateCache = { at: Date.now(), body: JSON.stringify(buildState()) };
  }
  return stateCache.body;
}

// ---- demo build ------------------------------------------------------------

function maybeBuildDemo() {
  if (!BUILD_DEMO || demo.building) return;
  const head = git(['rev-parse', 'HEAD'], MAIN);
  if (demo.commit === head && existsSync(join(DEMO, 'index.html'))) return;
  if (!existsSync(join(MAIN, 'apps', 'studio', 'package.json'))) return;
  demo.building = true;
  const child = spawn(executable('pnpm'), ['--filter', '@dyedrop/studio', 'build'], {
    cwd: MAIN,
    shell: false,
    stdio: 'ignore',
  });
  child.on('exit', (code) => {
    demo.building = false;
    demo.commit = head;
    demo.built_at = new Date().toISOString();
    demo.error = code === 0 ? null : `build exited with code ${code}`;
  });
  child.on('error', (error) => {
    demo.building = false;
    demo.commit = head;
    demo.error = String(error);
  });
}

// ---- http ------------------------------------------------------------------

function sendFile(request, response, file) {
  let stats;
  try {
    stats = statSync(file);
  } catch {
    stats = null;
  }
  if (!stats?.isFile()) {
    response.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
    return;
  }
  const headers = {
    'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'Cache-Control': 'no-store',
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
  };
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? '');
  let start = 0;
  let end = stats.size - 1;
  let status = 200;
  if (range && (range[1] || range[2])) {
    start = range[1] ? Number(range[1]) : Math.max(0, stats.size - Number(range[2]));
    end = range[1] && range[2] ? Math.min(Number(range[2]), end) : end;
    if (start > end || start >= stats.size) {
      response.writeHead(416, { 'Content-Range': `bytes */${stats.size}` }).end();
      return;
    }
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${stats.size}`;
  }
  headers['Content-Length'] = end - start + 1;
  response.writeHead(status, headers);
  if (request.method === 'HEAD' || stats.size === 0) response.end();
  else createReadStream(file, { start, end }).pipe(response);
}

/** Resolve `relative` inside `base`, or null if it would escape. */
function inside(base, relative) {
  const target = resolve(base, normalize(relative).replace(/^([/\\])+/, ''));
  return target === base || target.startsWith(base + sep) ? target : null;
}

const server = createServer((request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  let path;
  try {
    path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  } catch {
    response.writeHead(400).end();
    return;
  }
  if (path === '/' || path === '/index.html') return sendFile(request, response, PAGE);
  if (path === '/api/state') {
    const body = stateJson();
    response.writeHead(200, { 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store' });
    response.end(request.method === 'HEAD' ? undefined : body);
    return;
  }
  if (path === '/demo') {
    response.writeHead(302, { Location: '/demo/' }).end();
    return;
  }
  for (const [prefix, base] of [
    ['/artifacts/', ARTIFACTS],
    ['/demo/', DEMO],
  ]) {
    if (!path.startsWith(prefix)) continue;
    const relative = path.slice(prefix.length) || 'index.html';
    const file = inside(base, relative);
    if (file) return sendFile(request, response, file);
  }
  response.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
});

server.listen(PORT, BIND, () => {
  console.log(`Dyedrop watch page: http://${BIND === '0.0.0.0' ? hostname() : BIND}:${PORT}/`);
  console.log(`  repository ${MAIN}`);
  console.log(`  watch data ${WATCH}`);
  maybeBuildDemo();
  setInterval(maybeBuildDemo, 60_000).unref();
});
