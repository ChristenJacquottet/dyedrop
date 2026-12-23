import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { run } from './lib.mjs';

const forbiddenPath =
  /(?:^|\/)(?:\.claude|\.env(?:\..+)?|\.venv|node_modules|\.watch|captures|weights|runs|out)(?:\/|$)|\.(?:mp4|mov|webm|gif|ply|spz|splat|ksplat|sog|pt|pth|ckpt|safetensors|onnx|npy|npz|bin|gguf|glb|pkl|pickle|zip|7z|rar)$/i;
// Explicitly allowlisted rights-cleared procedural demo bundles and README showcase GIF.
const allowedDemoAssets = new Set([
  'apps/studio/public/demos/sneaker/splat.spz',
  'apps/studio/public/demos/sneaker/splat.lite.spz',
  'apps/studio/public/demos/sneaker/parts.bin',
  'apps/studio/public/demos/sneaker/parts.lite.bin',
  'apps/studio/public/demos/bottle/splat.spz',
  'apps/studio/public/demos/bottle/splat.lite.spz',
  'apps/studio/public/demos/bottle/parts.bin',
  'apps/studio/public/demos/bottle/parts.lite.bin',
  'docs/assets/hero-dye-cycle.gif',
]);
const secret =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-(?:proj-)?[A-Za-z0-9_-]{20,}|(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|whsec_[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/;

function inspectSize(path, bytes) {
  const limit = path === 'packages/schemas/fixtures/okshift-parity.v1.json' ? 4 * 1024 ** 2 : 2 * 1024 ** 2;
  if (bytes > limit) throw new Error(`Oversized file: ${path}`);
}

export function inspectFile(path, content, bytes = Buffer.byteLength(content)) {
  inspectSize(path, bytes);
  if (!path.endsWith('.env.example') && !allowedDemoAssets.has(path) && forbiddenPath.test(path))
    throw new Error(`Forbidden artifact: ${path}`);
  if (secret.test(content)) throw new Error(`Possible secret in ${path}; inspect locally`);
  for (const match of content.matchAll(/\bpostgres(?:ql)?:\/\/[^\s/:@]+:([^@\s/]+)@/gi)) {
    // Source templates contain expressions, not resolved credentials.
    if (!/^\$\{[A-Za-z_][A-Za-z0-9_.]*\}$/.test(match[1]))
      throw new Error(`Possible database secret in ${path}; inspect locally`);
  }
}

export function guard(staged = false) {
  const listing = run(
    'git',
    staged
      ? ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']
      : ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
  );
  if (!listing.ok) throw new Error(listing.stderr);
  const paths = [...new Set(listing.stdout.split('\0').filter(Boolean))];
  for (const path of paths) {
    const size = staged ? run('git', ['cat-file', '-s', `:${path}`]) : null;
    if (size && !size.ok) throw new Error(`Cannot inspect staged file: ${path}`);
    const bytes = staged ? Number(size.stdout.trim()) : statSync(path).size;
    inspectSize(path, bytes);
    const blob = staged ? run('git', ['show', `:${path}`]) : null;
    if (blob && !blob.ok) throw new Error(`Cannot read staged file: ${path}`);
    const content = staged ? blob.stdout : readFileSync(path, 'utf8');
    inspectFile(path, content, bytes);
  }
  const whitespace = run('git', ['diff', ...(staged ? ['--cached'] : []), '--check']);
  if (!whitespace.ok) throw new Error(whitespace.stdout || whitespace.stderr);
  console.log(`Guard passed (${paths.length} ${staged ? 'staged' : 'repository'} files)`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) guard(process.argv.includes('--staged'));
