// Report to the watch page from any worktree.
//
//   just report start "Reading the spec"
//   just report progress "Frames stage passes on both fixtures"
//   just report metric --run draft-shoe --step 500 psnr=27.4 loss=0.031
//   just report artifact out/turntable.mp4 "First turntable render"
//   just report question "Spark can't read part labels from SOG. OK to ship a sidecar file?"
//   just report blocked "Needs the SAM 3 checkpoint downloaded on this machine"
//   just report resolved "Answered in the journal"
//   just report done "Acceptance met; PR open"
//
// The task id comes from --task, $DYEDROP_TASK, or the current branch name.

import { appendFileSync, copyFileSync, mkdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { git, taskIdFromBranch, watchDir } from '../lib.mjs';

const KINDS = ['start', 'progress', 'metric', 'artifact', 'question', 'blocked', 'resolved', 'done'];

/** Append one event to the shared events file. Used by this CLI and by tools/check.mjs. */
export function emit(event) {
  const dir = watchDir();
  mkdirSync(dir, { recursive: true });
  const line = { ts: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), ...event };
  appendFileSync(join(dir, 'events.jsonl'), `${JSON.stringify(line)}\n`);
  return line;
}

function main(argv) {
  const [kind, ...rest] = argv;
  if (!KINDS.includes(kind)) {
    console.error(
      `Usage: report <${KINDS.join('|')}> [--task id] [--run name --step n key=value ...] [file] [message]`,
    );
    process.exit(2);
  }
  const flags = {};
  const words = [];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i].startsWith('--')) flags[rest[i].slice(2)] = rest[++i];
    else words.push(rest[i]);
  }
  const cwd = process.env.INIT_CWD || process.cwd();
  const task =
    flags.task || process.env.DYEDROP_TASK || taskIdFromBranch(git(['branch', '--show-current'], cwd)) || '-';
  const event = { task, kind };

  if (kind === 'metric') {
    if (!flags.run) throw new Error('metric needs --run <name>');
    event.run = flags.run;
    if (flags.step !== undefined) event.step = Number(flags.step);
    event.values = {};
    for (const word of words) {
      const [key, value] = word.split('=');
      if (!key || !Number.isFinite(Number(value)))
        throw new Error(`metric values look like psnr=27.4, got "${word}"`);
      event.values[key] = Number(value);
    }
  } else if (kind === 'artifact') {
    const source = resolve(cwd, words.shift() ?? '');
    const relative = `${task}/${basename(source)}`;
    const target = join(watchDir(), 'artifacts', relative);
    mkdirSync(join(target, '..'), { recursive: true });
    copyFileSync(source, target);
    event.path = relative;
    if (words.length) event.msg = words.join(' ');
  } else {
    event.msg = words.join(' ');
    if (!event.msg) throw new Error(`${kind} needs a message`);
  }
  console.log(JSON.stringify(emit(event)));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
