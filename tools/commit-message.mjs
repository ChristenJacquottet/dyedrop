import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { run } from './lib.mjs';

const AGENT_IDENTITY = /\b(?:codex|claude|chatgpt|openai|anthropic|gemini|antigravity|copilot)\b/i;

export function validateMessage(message) {
  if (!/^(feat|fix|docs|test|build|ci|chore|refactor|perf)(\([a-z0-9/-]+\))?!?: .+/.test(message)) {
    throw new Error('Use a Conventional Commit subject');
  }
  if (
    /^\s*(?:Co-authored-by|Claude-Session|Agent-Session):/im.test(message) ||
    /^\s*Signed-off-by:.*\b(?:codex|claude|chatgpt|openai|anthropic|gemini|antigravity|copilot|cursor)\b/im.test(
      message,
    ) ||
    /^.*(?:generated|authored|written|implemented|built|created)\s+(?:by|with|using)\s+.*\b(?:codex|claude|chatgpt|openai|anthropic|gemini|antigravity|gpt[- ]?\d)\b/im.test(
      message,
    )
  ) {
    throw new Error('Commit messages must omit agent attribution and session metadata');
  }
}

export function validateCommitIdentity(authorName, authorEmail, committerName, committerEmail) {
  for (const field of [authorName, authorEmail, committerName, committerEmail]) {
    if (typeof field === 'string' && AGENT_IDENTITY.test(field)) {
      throw new Error('Commit author and committer must omit agent identities');
    }
  }
}

export function validateCommitRange(revspec, { single = false } = {}) {
  const args = single ? ['rev-list', '-n', '1', revspec] : ['rev-list', '--no-merges', revspec];
  const listing = run('git', args);
  if (!listing.ok) throw new Error(listing.stderr || `Unable to list commits for ${revspec}`);
  const hashes = listing.stdout.trim().split(/\r?\n/).filter(Boolean);
  for (const hash of hashes) {
    const info = run('git', ['show', '-s', '--format=%an%x1f%ae%x1f%cn%x1f%ce%x1f%B', hash]);
    if (!info.ok) throw new Error(info.stderr || `Unable to inspect commit ${hash}`);
    const [authorName = '', authorEmail = '', committerName = '', committerEmail = '', ...rest] =
      info.stdout.split('\x1f');
    const body = rest.join('\x1f');
    try {
      validateCommitIdentity(authorName, authorEmail, committerName, committerEmail);
      validateMessage(body);
    } catch (error) {
      throw new Error(`Commit ${hash.slice(0, 7)}: ${error.message}`);
    }
  }
  console.log(`Commit hygiene passed (${hashes.length} commit(s) checked for ${revspec})`);
}

function resolveCiRange() {
  const event = process.env.GITHUB_EVENT_NAME ?? '';
  if (event === 'pull_request' && run('git', ['rev-parse', '--verify', 'HEAD^2']).ok) {
    return { revspec: 'HEAD^1..HEAD^2', single: false };
  }
  const before = (process.env.GITHUB_EVENT_BEFORE ?? '').trim();
  if (
    event === 'push' &&
    /^[0-9a-f]{40}$/i.test(before) &&
    !/^0+$/.test(before) &&
    run('git', ['cat-file', '-e', `${before}^{commit}`]).ok
  ) {
    return { revspec: `${before}..HEAD`, single: false };
  }
  return { revspec: 'HEAD', single: true };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = process.argv[2];
  if (arg === '--ci') {
    const target = resolveCiRange();
    validateCommitRange(target.revspec, { single: target.single });
  } else if (arg === '--range') {
    validateCommitRange(process.argv[3] || 'HEAD');
  } else {
    validateMessage(readFileSync(arg, 'utf8'));
  }
}
