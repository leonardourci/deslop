import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts';
import { passed, asked } from '../../helpers/run-deslop.ts';
import { answer } from '../../helpers/answer-question.ts';

test('an edit to a file the PR does not touch becomes a question, and "apply" applies it', (t) => {
  const f = createScratchRepo(t);
  const s = f.load();
  s.actions = [{ files: { 'base.txt': 'edited by the agent' } }];
  f.save(s);
  const run = f.call('run', '--reviewer', 'fixture');
  asked(run);
  assert.match(run.stdout, /reverted: base\.txt \(review\): the PR does not touch this file; Q1/);
  assert.match(run.stdout, /questions: 0 blocker, 1 later -> .*questions\.md/);
  assert.equal(readFileSync(join(f.root, 'base.txt'), 'utf8'), 'base');
  const questions = readFileSync(f.questions(), 'utf8');
  assert.match(questions, /^## Q1 \[later\] open\nFile: base\.txt\n/m);
  assert.match(questions, /^Patch: .*\.patch$/m);
  assert.equal(f.call('status').status, 2);
  assert.equal(f.runs()[0].questions.open, 1);

  answer(f, 1, 'apply');
  passed(f.call('answer', '--reviewer', 'fixture'));
  assert.equal(f.load().calls.length, 1);
  assert.equal(readFileSync(join(f.root, 'base.txt'), 'utf8'), 'edited by the agent');
  assert.equal(f.git('log', '-1', '--format=%s'), 'deslop: apply answers');
  assert.match(readFileSync(f.questions(), 'utf8'), /^## Q1 \[later\] applied$/m);
  passed(f.call('status'));
});
test('a blocker turns the status red until the owner keeps it, and answers need a reviewed head', (t) => {
  const f = createScratchRepo(t);
  f.push();
  const s = f.load();
  s.actions = [
    {
      findings: 'Fixed: work.txt:1 nothing to fix\n- Question [blocker] work.txt:1: Reset every link on logout, or clear only the session?\n  Options: A) keep the reset B) clear only the session\n  Recommendation: B, the reset drops links the user still owns.\n',
    },
  ];
  f.save(s);
  asked(f.call('run', '--reviewer', 'fixture'));
  const posted = () => f.load().github.filter((args) => args.includes('--method'));
  assert.ok(posted().some((args) => args.includes('state=failure') && args.includes('description=1 blocker question open; run deslop answer')));
  const questions = readFileSync(f.questions(), 'utf8');
  assert.match(questions, /^## Q1 \[blocker\] open\nFile: work\.txt:1\n/m);
  assert.match(questions, /^Options: A\) keep the reset B\) clear only the session$/m);
  assert.match(f.runs()[0].findings, /Fixed: work\.txt:1/);
  asked(f.call('status', '--publish'));

  answer(f, 1, 'keep it');
  f.git('commit', '--allow-empty', '-m', 'unreviewed empty commit');
  const unchangedDiff = f.call('answer', '--reviewer', 'fixture');
  assert.equal(unchangedDiff.status, 1);
  assert.match(unchangedDiff.stderr, /code: ANSWER_STALE/);
  f.git('reset', '--hard', 'HEAD~1');

  writeFileSync(join(f.root, 'later.txt'), 'hand change');
  f.commit();
  const stale = f.call('answer', '--reviewer', 'fixture');
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /code: ANSWER_STALE/);
  f.git('reset', '--hard', 'HEAD~1');

  passed(f.call('answer', '--reviewer', 'fixture'));
  assert.equal(f.load().calls.length, 1);
  assert.ok(posted().at(-1).includes('state=success'));
  assert.match(readFileSync(f.questions(), 'utf8'), /^## Q1 \[blocker\] kept$/m);
  passed(f.call('status'));
  passed(f.call('run', '--reviewer', 'fixture', '--fresh'));
  assert.match(f.load().calls.at(-1).prompt, /Never ask any of these again[\s\S]*## Q1 \[blocker\] kept/);
});
test('other answers go to one agent call that may edit the question file', (t) => {
  const f = createScratchRepo(t);
  const s = f.load();
  s.actions = [
    { findings: 'Question [later] check.cjs:1: Print the failing value too?\n' },
    { files: { 'check.cjs': `${readFileSync(join(f.root, 'check.cjs'), 'utf8')}\n` } },
  ];
  f.save(s);
  asked(f.call('run', '--reviewer', 'fixture'));
  answer(f, 1, 'Keep the exit code and print the failing value.');
  passed(f.call('answer', '--reviewer', 'fixture'));
  const [, call] = f.load().calls;
  assert.match(call.prompt, /Q1 \(check\.cjs:1\): Print the failing value too\?\nOptions: none given\nOwner's answer: Keep the exit code and print the failing value\./);
  assert.equal(f.git('log', '-1', '--format=%s'), 'deslop: apply answers');
  assert.match(readFileSync(f.questions(), 'utf8'), /^## Q1 \[later\] applied$/m);
});
test('an answer call that changes nothing in the question file leaves the question open', (t) => {
  const f = createScratchRepo(t);
  const s = f.load();
  s.actions = [{ findings: 'Question [later] check.cjs:1: Print the failing value too?\n' }, {}];
  f.save(s);
  asked(f.call('run', '--reviewer', 'fixture'));
  answer(f, 1, 'Yes, print it.');
  asked(f.call('answer', '--reviewer', 'fixture'));
  assert.match(readFileSync(f.questions(), 'utf8'), /^## Q1 \[later\] open$/m);
  assert.match(f.runs().at(-1).findings, /Q1 stays open: the answer call changed nothing in check\.cjs/);
});
test('answers right after a red run verify the exact head and write proof only when it passes', (t) => {
  const f = createScratchRepo(t);
  f.config.checkFixAttempts = 0;
  f.configure();
  writeFileSync(join(f.root, 'work.txt'), 'bad');
  f.commit();
  const s = f.load();
  s.actions = [{ findings: 'Question [blocker] work.txt:1: Should work.txt say good?\n' }, { edit: 'good' }];
  f.save(s);
  assert.equal(f.call('run', '--reviewer', 'fixture').status, 1);
  answer(f, 1, 'keep it');
  assert.equal(f.call('answer', '--reviewer', 'fixture').status, 1);
  assert.equal(f.call('status').status, 1);
  writeFileSync(f.questions(), readFileSync(f.questions(), 'utf8').replace('[blocker] kept', '[blocker] open'));
  answer(f, 1, 'Yes, make it good.');
  passed(f.call('answer', '--reviewer', 'fixture'));
  assert.equal(readFileSync(join(f.root, 'work.txt'), 'utf8'), 'good');
  assert.match(readFileSync(f.questions(), 'utf8'), /^## Q1 \[blocker\] applied$/m);
  passed(f.call('status'));
});
test('an answer batch that fails partway is rolled back and its questions stay open', (t) => {
  const f = createScratchRepo(t);
  const s = f.load();
  s.actions = [
    {
      files: { 'base.txt': 'edited by the agent' },
      findings: 'Question [later] check.cjs:1: Print the failing value too?\n',
    },
    { exit: 3 },
  ];
  f.save(s);
  asked(f.call('run', '--reviewer', 'fixture'));
  const before = readFileSync(f.questions(), 'utf8');
  assert.match(before, /^## Q1 \[later\] open\nFile: check\.cjs:1$/m);
  assert.match(before, /^## Q2 \[later\] open\nFile: base\.txt$/m);
  answer(f, 1, 'Yes, print it.');
  answer(f, 2, 'apply');
  const answered = readFileSync(f.questions(), 'utf8');
  const failed = f.call('answer', '--reviewer', 'fixture');
  assert.equal(failed.status, 1, failed.stdout);
  assert.equal(readFileSync(join(f.root, 'base.txt'), 'utf8'), 'base');
  assert.equal(f.git('status', '--porcelain'), '');
  assert.equal(readFileSync(f.questions(), 'utf8'), answered);
});
