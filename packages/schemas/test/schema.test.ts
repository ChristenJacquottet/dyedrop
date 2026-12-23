import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { ERROR_CODES } from '../src/index.js';

const schema = JSON.parse(readFileSync(new URL('../dyedrop.schema.json', import.meta.url), 'utf8'));
const ajv = new Ajv2020({ strict: true, allErrors: true });
addFormats(ajv);
ajv.addSchema(schema);
const validator = (name: string) => {
  const v = ajv.getSchema(`${schema.$id}#/$defs/${name}`);
  if (!v) throw new Error(`No schema named ${name}`);
  return v;
};

describe('contracts', () => {
  it('accepts the colorway example from the spec', () => {
    const ok = validator('ColorwaySpec')({
      version: 1,
      parts: { upper: { hex: '#1C4E80', lightness: 'match' } },
    });
    expect(ok).toBe(true);
  });

  it('rejects a colorway with a malformed color', () => {
    expect(validator('ColorwaySpec')({ version: 1, parts: { upper: { hex: 'blue' } } })).toBe(false);
  });

  it('accepts the demo product manifest', () => {
    const product = JSON.parse(
      readFileSync(new URL('../fixtures/product.example.json', import.meta.url), 'utf8'),
    );
    const validate = validator('Product');
    expect(validate(product), JSON.stringify(validate.errors)).toBe(true);
  });

  it('gives every error code a user message without internal vocabulary', () => {
    for (const [code, info] of Object.entries(ERROR_CODES)) {
      expect(code).toMatch(/^[EW]_[A-Z_]+$/);
      expect(info.message).not.toMatch(/gaussian|(?<!\.)splat\b|sfm|colmap/i);
    }
  });
});
