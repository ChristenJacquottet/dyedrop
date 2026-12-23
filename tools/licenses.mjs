import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findUv, run, watchDir } from './lib.mjs';

const allowed = new Set([
  'MIT',
  'MIT-0',
  'MIT-CMU',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'ISC',
  'MPL-2.0',
  'Zlib',
  'CC0-1.0',
  'Unlicense',
  'PSF-2.0',
  'Python-2.0',
  'PostgreSQL',
]);
const aliases = {
  'MIT License': 'MIT',
  'Apache Software License': 'Apache-2.0',
  'Mozilla Public License 2.0 (MPL 2.0)': 'MPL-2.0',
};
// Exact-version metadata normalization, reviewed from the installed license texts.
const reviewed = {
  'Jinja2@3.1.6': 'BSD-3-Clause',
  'colorama@0.4.6': 'BSD-3-Clause',
  'pg8000@1.31.6': 'BSD-3-Clause',
  'python-dateutil@2.9.0.post0': 'Apache-2.0 AND BSD-3-Clause',
};

export function allowedExpression(expression, additional = []) {
  if (typeof expression !== 'string') return false;
  const tokens = expression.match(/\(|\)|[^\s()]+/g) || [];
  let position = 0;
  function atom() {
    const token = tokens[position++];
    if (token !== '(') return allowed.has(token) || additional.includes(token);
    const result = or();
    if (tokens[position++] !== ')') throw new Error('Unbalanced expression');
    return result;
  }
  function and() {
    let result = atom();
    while (tokens[position] === 'AND') {
      position++;
      const next = atom();
      result = result && next;
    }
    return result;
  }
  function or() {
    let result = and();
    while (tokens[position] === 'OR') {
      position++;
      const next = and();
      result = result || next;
    }
    return result;
  }
  try {
    const result = or();
    return position === tokens.length && result;
  } catch {
    return false;
  }
}

function scan() {
  const packages = new Map();
  // pnpm's lock-aware inventory includes transitive symlinked packages that the
  // legacy read-installed dependency of license-checker does not traverse.
  const inventory = run('pnpm', ['licenses', 'list', '-r', '--json']);
  if (!inventory.ok) throw new Error(inventory.stderr);
  for (const entries of Object.values(JSON.parse(inventory.stdout))) {
    for (const item of entries) {
      for (const version of item.versions) packages.set(`${item.name}@${version}`, item.license);
    }
  }
  for (const start of ['.', 'apps/studio', 'apps/web', 'packages/schemas', 'packages/colorway']) {
    const result = run('pnpm', ['exec', 'license-checker', '--start', start, '--json']);
    if (!result.ok) throw new Error(result.stderr);
    for (const [name, info] of Object.entries(JSON.parse(result.stdout))) packages.set(name, info.licenses);
  }
  // license-checker labels private workspace roots UNLICENSED regardless of their manifest.
  // Verify our own explicit declarations against the repository license, without exemptions for dependencies.
  if (!readFileSync('LICENSE', 'utf8').includes('Apache License'))
    throw new Error('Missing repository license');
  for (const start of ['.', 'apps/studio', 'apps/web', 'packages/schemas', 'packages/colorway']) {
    const manifest = JSON.parse(readFileSync(join(start, 'package.json'), 'utf8'));
    if (manifest.license !== 'Apache-2.0') throw new Error(`Unexpected workspace license: ${start}`);
    packages.set(`${manifest.name}@${manifest.version || '0.0.0'}`, manifest.license);
  }
  const uv = findUv();
  if (!uv) throw new Error('uv is required for license checks');
  const python = run(uv, [
    'run',
    '--project',
    'services/worker',
    '--locked',
    'pip-licenses',
    '--with-system',
    '--format=json',
    '--with-license-file',
    '--no-license-path',
  ]);
  if (!python.ok) throw new Error(python.stderr);
  for (const item of JSON.parse(python.stdout)) {
    const name = `${item.Name}@${item.Version}`;
    if (item.Name !== 'dyedrop-worker' && (!item.LicenseText || item.LicenseText === 'UNKNOWN'))
      throw new Error(`Missing installed license text: ${name}`);
    packages.set(name, reviewed[name] || aliases[item.License] || item.License);
  }
  const dataExceptions = {
    'caniuse-lite@1.0.30001823': 'CC-BY-4.0',
    'spdx-exceptions@2.5.0': 'CC-BY-3.0',
    'spdx-ranges@2.1.1': '(MIT AND CC-BY-3.0)',
  };
  const failures = [...packages].filter(
    ([name, license]) =>
      !allowedExpression(license, dataExceptions[name] === license ? ['CC-BY-3.0', 'CC-BY-4.0'] : []),
  );
  mkdirSync(watchDir(), { recursive: true });
  writeFileSync(
    join(watchDir(), 'licenses.json'),
    JSON.stringify(
      { date: new Date().toISOString(), packages: Object.fromEntries(packages), failures },
      null,
      2,
    ),
  );
  if (failures.length) throw new Error(`Disallowed/unknown licenses: ${JSON.stringify(failures)}`);
  console.log(
    `License check passed (${packages.size} installed package versions; reports in .watch/licenses.json)`,
  );
}
if (process.argv[1] === fileURLToPath(import.meta.url)) scan();
