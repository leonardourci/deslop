import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts';
import { failed, passed } from '../../helpers/run-deslop.ts';
import { writeMachineSettings } from '../../helpers/write-machine-settings.ts';

const node = (script: string, ...args: string[]) => ['node', '-e', script, ...args];

function brokenCheck(t) {
  const f = createScratchRepo(t);
  writeFileSync(join(f.root, 'work.txt'), 'bad');
  return f;
}

test('each custom resume gets the session id the previous call returned', (t) => {
  const f = brokenCheck(t);
  const log = join(f.home, 'ids');
  const script = `const fs=require('node:fs');process.stdin.resume();process.stdin.on('end',()=>{fs.appendFileSync(${JSON.stringify(log)},process.argv[1]+'\\n');fs.appendFileSync('work.txt','!');console.log(JSON.stringify({sessionId:process.argv[1]+'-next'}))})`;
  f.config.checkFixAttempts = 2;
  f.config.reviewers.fixture = {
    command: node(script, 'initial'),
    resume: node(script, '{sessionId}'),
  };
  f.configure();
  f.commit();
  assert.equal(f.call('run', '--reviewer', 'fixture').status, 1);
  assert.equal(readFileSync(log, 'utf8'), 'initial\ninitial-next\ninitial-next-next\n');
});

test('a custom reviewer without a session id is told which commits hold its earlier edits', (t) => {
  const f = brokenCheck(t);
  const log = join(f.home, 'prompts');
  f.config.reviewers.fixture = {
    command: node(`const fs=require('node:fs');let input='';process.stdin.on('data',c=>input+=c);process.stdin.on('end',()=>{fs.appendFileSync(${JSON.stringify(log)},input);fs.appendFileSync('work.txt','!')})`),
    resume: ['unused', '{sessionId}'],
  };
  f.configure();
  f.commit();
  assert.equal(f.call('run', '--reviewer', 'fixture').status, 1);
  const [reviewFix] = f.runs()[0].commits;
  assert.match(readFileSync(log, 'utf8'), new RegExp(`prior edits were committed as ${reviewFix}`));
});

test('a hung Claude call ends the run with AGENT_TIMEOUT', (t) => {
  const f = createScratchRepo(t);
  writeFileSync(
    join(f.bin, 'claude'),
    '#!/usr/bin/env node\nprocess.stdin.resume();setInterval(()=>{},1000);',
    { mode: 0o755 },
  );
  failed(f.call('run', '--reviewer', 'claude', '--agent-timeout', '0.001'), 'AGENT_TIMEOUT');
  assert.equal(f.call('status').status, 1);
});

test('a reviewer that fails after editing stops the run instead of falling back', (t) => {
  const f = createScratchRepo(t);
  f.config.reviewers.first = { command: node("require('node:fs').writeFileSync('work.txt','partial');process.exit(1)") };
  f.configure();
  f.commit();
  writeMachineSettings(f, { reviewer: ['first', 'fixture'] });
  failed(f.call('run'), 'COMMAND');
  assert.equal(f.load().calls.length, 0);
  assert.equal(readFileSync(join(f.root, 'work.txt'), 'utf8'), 'partial');
});

test('a fallback starts without the failed reviewer findings; the last failure keeps them and says why', (t) => {
  const f = createScratchRepo(t);
  f.config.reviewers.first = { command: node("require('node:fs').appendFileSync(process.env.DESLOP_FINDINGS_FILE,'discarded\\n');console.log('rate limited');process.exit(1)") };
  f.configure();
  f.commit();
  writeMachineSettings(f, { reviewer: ['first', 'fixture'] });
  passed(f.call('run'));
  assert.equal(f.load().calls[0].findings, '');
  assert.equal(f.runs().at(-1).findings, '');
  const only = f.call('run', '--fresh', '--reviewer', 'first');
  failed(only, 'REVIEW_UNAVAILABLE');
  assert.match(only.stderr, /rate limited/);
  assert.equal(f.runs().at(-1).findings, 'discarded\n');
});
