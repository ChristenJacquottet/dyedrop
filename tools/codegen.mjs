// Generates TypeScript types and Python models from packages/schemas.
//   node tools/codegen.mjs          rewrite the generated files
//   node tools/codegen.mjs --check  fail if a generated file is stale

import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compile } from 'json-schema-to-typescript';
import { findUv, ROOT, run } from './lib.mjs';

const SCHEMA = join(ROOT, 'packages/schemas/dyedrop.schema.json');
const ERRORS = join(ROOT, 'packages/schemas/error-codes.json');
const OUT_TS = 'packages/schemas/src/generated.ts';
const OUT_PY = 'services/worker/dyedrop_worker/contracts.py';
const OUT_PY_ERRORS = 'services/worker/dyedrop_worker/error_codes.py';
const BANNER = 'Generated from packages/schemas by `just codegen`. Do not edit.';

const check = process.argv.includes('--check');
const outputs = new Map();

async function typescript() {
  const schema = JSON.parse(readFileSync(SCHEMA, 'utf8'));
  const code = await compile(schema, 'DyedropContracts', {
    bannerComment: `// ${BANNER}`,
    unreachableDefinitions: true,
    additionalProperties: false,
    style: { singleQuote: true, printWidth: 100 },
  });
  outputs.set(OUT_TS, code.replace(/\r\n/g, '\n'));
}

function pythonLiteral(value, indent = '') {
  if (value === null) return 'None';
  if (typeof value === 'string') return JSON.stringify(value);
  const inner = `${indent}    `;
  const lines = Object.entries(value).map(
    ([key, item]) => `${inner}${JSON.stringify(key)}: ${pythonLiteral(item, inner)},`,
  );
  return `{\n${lines.join('\n')}\n${indent}}`;
}

function pythonErrors() {
  const codes = JSON.parse(readFileSync(ERRORS, 'utf8'));
  outputs.set(
    OUT_PY_ERRORS,
    `# ${BANNER}\n\nERROR_CODES: dict[str, dict[str, str | None]] = ${pythonLiteral(codes)}\n`,
  );
}

function pythonModels() {
  const uv = findUv();
  if (!uv) {
    throw new Error('uv is required to generate and verify Python contracts');
  }
  const out = join(mkdtempSync(join(tmpdir(), 'dyedrop-codegen-')), 'contracts.py');
  const result = run(uv, [
    'run',
    '--project',
    'services/worker',
    '--locked',
    'datamodel-codegen',
    '--input',
    SCHEMA,
    '--input-file-type',
    'jsonschema',
    '--output',
    out,
    '--output-model-type',
    'pydantic_v2.BaseModel',
    '--target-python-version',
    '3.12',
    '--use-standard-collections',
    '--use-union-operator',
    '--use-annotated',
    '--field-constraints',
    '--set-default-enum-member',
    '--disable-timestamp',
    '--custom-file-header',
    `# ${BANNER}`,
  ]);
  if (!result.ok) {
    console.error(result.stderr || result.stdout);
    process.exit(1);
  }
  outputs.set(OUT_PY, readFileSync(out, 'utf8').replace(/\r\n/g, '\n'));
}

await typescript();
pythonErrors();
pythonModels();

const stale = [];
for (const [path, content] of outputs) {
  const file = join(ROOT, path);
  let current = null;
  try {
    current = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  } catch {}
  if (current === content) continue;
  if (check) stale.push(path);
  else {
    writeFileSync(file, content);
    console.log(`wrote ${path}`);
  }
}
if (stale.length) {
  console.error(`Stale generated files: ${stale.join(', ')}. Run \`just codegen\`.`);
  process.exit(1);
}
