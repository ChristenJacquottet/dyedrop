import assert from 'node:assert/strict';
import test from 'node:test';
import { validateCommitIdentity, validateMessage } from '../commit-message.mjs';
import { inspectFile } from '../guard.mjs';
import { allowedExpression } from '../licenses.mjs';

test('blocks media, credentials and private keys; permits an env template', () => {
  assert.throws(() => inspectFile('samples/capture.mp4', ''), /artifact/);
  assert.throws(() => inspectFile('.env.local', ''), /artifact/);
  assert.throws(() => inspectFile('key.txt', `-----BEGIN ${'PRIVATE KEY'}-----`), /secret/);
  assert.doesNotThrow(() => inspectFile('.env.example', 'DATABASE_URL='));
});
test('license expressions fail closed and respect conjunctions', () => {
  assert.equal(allowedExpression('MIT OR Apache-2.0'), true);
  assert.equal(allowedExpression('(MIT OR GPL-3.0) AND BSD-3-Clause'), true);
  assert.equal(allowedExpression('MIT AND AGPL-3.0'), false);
  assert.equal(allowedExpression('UNKNOWN'), false);
  assert.equal(allowedExpression('MIT something'), false);
  assert.equal(allowedExpression('MIT AND'), false);
});
test('rejects project credentials and literal database passwords, including in templates', () => {
  for (const prefix of ['sk_' + 'live_', 'sk_' + 'test_', 'rk_' + 'live_', 'wh' + 'sec_'])
    assert.throws(() => inspectFile('config.txt', prefix + 'a'.repeat(24)), /secret/);
  const token = ['ey' + 'JhbGciOiJIUzI1NiJ9', 'ey' + 'Jyb2xlIjoic2VydmljZV9yb2xlIn0', 'signature'].join('.');
  assert.throws(() => inspectFile('config.txt', token), /secret/);
  assert.throws(() => inspectFile('key.txt', `-----BEGIN ${'ENCRYPTED PRIVATE KEY'}-----`), /secret/);
  assert.throws(() => inspectFile('.env.example', 'postgres' + 'ql://user:password@host/db'), /secret/);
  assert.doesNotThrow(() =>
    inspectFile('code.mjs', 'postgres' + 'ql://user:$' + '{settings.PASSWORD}@host/db'),
  );
});
test('blocks model archives and oversized files with bounded fixture and demo-asset exceptions', () => {
  for (const extension of ['webm', 'gif', 'npz', 'bin', 'gguf', 'glb', 'pkl', 'zip', 'spz'])
    assert.throws(() => inspectFile(`samples/output.${extension}`, ''), /artifact/);
  assert.throws(() => inspectFile('.claude/settings.json', '{}'), /artifact/);
  assert.doesNotThrow(() => inspectFile('apps/studio/public/demos/sneaker/splat.spz', '', 500_000));
  assert.doesNotThrow(() => inspectFile('apps/studio/public/demos/sneaker/splat.lite.spz', '', 220_000));
  assert.doesNotThrow(() => inspectFile('apps/studio/public/demos/sneaker/parts.bin', '', 90_000));
  assert.doesNotThrow(() => inspectFile('apps/studio/public/demos/sneaker/parts.lite.bin', '', 45_000));
  assert.doesNotThrow(() => inspectFile('apps/studio/public/demos/bottle/splat.spz', '', 400_000));
  assert.doesNotThrow(() => inspectFile('apps/studio/public/demos/bottle/splat.lite.spz', '', 180_000));
  assert.doesNotThrow(() => inspectFile('apps/studio/public/demos/bottle/parts.bin', '', 80_000));
  assert.doesNotThrow(() => inspectFile('apps/studio/public/demos/bottle/parts.lite.bin', '', 40_000));
  assert.doesNotThrow(() => inspectFile('docs/assets/hero-dye-cycle.gif', '', 1_400_000));
  assert.throws(() => inspectFile('apps/studio/public/demos/unapproved/splat.spz', '', 100_000), /artifact/);
  assert.throws(() => inspectFile('apps/studio/public/demos/unapproved/parts.bin', '', 10_000), /artifact/);
  assert.throws(() => inspectFile('apps/studio/public/demos/sneaker/extra.spz', '', 100_000), /artifact/);
  assert.throws(() => inspectFile('docs/assets/unapproved.gif', '', 100_000), /artifact/);
  assert.throws(() => inspectFile('docs/assets/hero-dye-cycle.gif', '', 2 * 1024 ** 2 + 1), /Oversized/);
  assert.throws(() => inspectFile('large.txt', '', 2 * 1024 ** 2 + 1), /Oversized/);
  assert.doesNotThrow(() => inspectFile('packages/schemas/fixtures/okshift-parity.v1.json', '', 3_018_567));
  assert.throws(
    () => inspectFile('packages/schemas/fixtures/okshift-parity.v1.json', '', 4 * 1024 ** 2 + 1),
    /Oversized/,
  );
});
test('requires conventional subjects and rejects attribution trailers', () => {
  validateMessage('fix(worker): preserve matching partial work');
  validateMessage('docs: update CLAUDE.md pointer');
  validateMessage('fix: correct Codex command example');
  assert.throws(() => validateMessage('random changes'));
  assert.throws(() => validateMessage(`fix: worker\n\nCo-${'authored-by'}: OpenAI`));
  assert.throws(() => validateMessage(`fix: worker\n\nClaude-${'Session'}: example`));
  assert.throws(() =>
    validateMessage(`fix: worker\n\nCo-${'authored-by'}: Unknown Person <person@example.test>`),
  );
  assert.throws(() => validateMessage('fix: worker\n\nGenerated with Gemini'));
  assert.throws(() => validateMessage('fix: worker\n\nGenerated with Antigravity'));
  assert.throws(() => validateMessage(`fix: worker\n\nSigned-${'off-by'}: Claude <noreply@anthropic.com>`));
  validateMessage(`build(deps): bump vite\n\nSigned-${'off-by'}: dependabot[bot] <support@github.com>`);
});
test('rejects agent identities in commit author and committer metadata', () => {
  validateCommitIdentity(
    'Christen Jacquottet',
    '42827074+ChristenJacquottet@users.noreply.github.com',
    'Christen Jacquottet',
    '42827074+ChristenJacquottet@users.noreply.github.com',
  );
  validateCommitIdentity(
    'dependabot[bot]',
    '49699333+dependabot[bot]@users.noreply.github.com',
    'GitHub',
    'noreply@github.com',
  );
  assert.throws(() => validateCommitIdentity('Claude', 'noreply@anthropic.com', 'User', 'user@example.test'));
  assert.throws(() => validateCommitIdentity('User', 'user@example.test', 'Codex', 'codex@openai.com'));
  assert.throws(() => validateCommitIdentity('User', 'user@example.test', 'Antigravity', 'bot@example.test'));
});
