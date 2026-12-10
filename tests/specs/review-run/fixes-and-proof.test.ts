import { test } from 'node:test';
import assert from 'node:assert/strict';
import { symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts';
import { passed } from '../../helpers/run-deslop.ts';

const finding = 'work.txt:1 had bad content; fixed\n';

test('commits review edits before checks and marks the final local commit without any PR', (t) => {
  const f = createScratchRepo(t);
  const s = f.load();
  s.actions = [
    {
      edit: 'good',
      findings: finding,
    },
  ];
  f.save(s);
  writeFileSync(join(f.root, 'work.txt'), 'bad');
  f.commit();
  const initial = f.git('rev-parse', 'HEAD');
  const result = f.call('run', '--reviewer', 'fixture');
  passed(result);
  const head = f.git('rev-parse', 'HEAD'),
    data = f.runs()[0];
  assert.notEqual(head, initial);
  assert.deepEqual(data.commits, [head]);
  assert.equal(data.findings, finding);
  assert.equal(data.verdict, 'passed');
  assert.ok(!Number.isNaN(Date.parse(data.date)));
  assert.match(result.stdout, /findings:\nwork.txt:1 had bad content; fixed/);
  assert.equal(data.checks[0].ok, true);
  assert.match(
    f.git('log', '-1', '--format=%s'),
    /^deslop: fix review findings$/,
  );
  assert.equal(
    JSON.parse(f.git('notes', '--ref=deslop', 'show', head)).head,
    head,
  );
  assert.equal(f.git('status', '--porcelain'), '');
  passed(f.call('status'));
  const state = f.load();
  assert.equal(state.calls.length, 1);
  assert.ok(
    state.calls[0].prompt.includes(
      JSON.parse(f.git('notes', '--ref=deslop', 'show', head)).run,
    ),
  );
  assert.match(state.calls[0].prompt, /No check results are supplied/);
  assert.match(state.calls[0].prompt, /never demand/);
  assert.equal(
    state.github.some((args) => args.includes('--method')),
    false,
  );
  writeFileSync(join(f.root, 'new.txt'), 'new');
  f.commit();
  assert.equal(f.call('status').status, 1);
});
test('new normal test files are created, checked, committed and listed in the run record', (t) => {
  const f = createScratchRepo(t);
  f.config.commands.tests = 'node --test new-regression.test.cjs';
  f.configure();
  f.commit();
  const s = f.load();
  s.actions = [
    {
      newFile: {
        path: 'new-regression.test.cjs',
        content:
          "require('node:test').test('coverage',()=>require('node:assert/strict').equal(2,2));",
      },
      findings: finding,
    },
  ];
  f.save(s);
  passed(f.call('run', '--reviewer', 'fixture'));
  assert.deepEqual(f.runs()[0].newFiles, ['new-regression.test.cjs']);
  assert.equal(
    f.git('ls-files', '--error-unmatch', 'new-regression.test.cjs'),
    'new-regression.test.cjs',
  );
  assert.equal(f.runs()[0].checks[0].ok, true);
  passed(f.call('status'));
});
test('findings in any form never gate checks or proof', (t) => {
  const f = createScratchRepo(t);
  const s = f.load();
  const text = `Unfixed: ${'not JSON, still a finding\n'.repeat(30)}`;
  s.actions = [{ findings: text }];
  f.save(s);
  const long = f.call('run', '--reviewer', 'fixture');
  passed(long);
  assert.equal(f.runs()[0].findings, text);
  assert.match(long.stdout, /findings: 30 lines; read findings in .*\.deslop\/repos\/repo-\w{8}\/reviews\/change\/\d{4}-\d\d-\d\d-1\.json/);
  passed(f.call('status'));
});
test('a dangling hook does not block review or proof', (t) => {
  const f = createScratchRepo(t);
  symlinkSync(join(f.home, 'missing-hook'), join(f.root, '.git/hooks/pre-commit'));
  const result = f.call('run', '--reviewer', 'fixture');
  passed(result);
  assert.match(result.stdout, /findings: none/);
  assert.equal(f.runs()[0].findings, '');
  passed(f.call('status'));
});
test('enabled worktree config without a file does not block review or proof', (t) => {
  const f = createScratchRepo(t);
  f.git('config', 'extensions.worktreeConfig', 'true');
  passed(f.call('run', '--reviewer', 'fixture'));
  assert.equal(f.runs()[0].checks[0].ok, true);
  passed(f.call('status'));
});
