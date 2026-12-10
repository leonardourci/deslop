import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts';
import { passed } from '../../helpers/run-deslop.ts';

test('status rejects malformed checks without crashing', (t) => {
  const f = createScratchRepo(t),
    head = f.git('rev-parse', 'HEAD');
  for (const checks of [[null], {}, [{ ok: false }]]) {
    const marker = {
      version: 1,
      head,
      verdict: 'passed',
      checks,
    };
    f.git(
      'notes',
      '--ref=deslop',
      'add',
      '-f',
      '-m',
      JSON.stringify(marker),
      head,
    );
    const result = f.call('status', '--publish');
    assert.equal(result.status, 1);
    assert.match(result.stdout, /marker: missing or stale/);
    assert.doesNotMatch(result.stderr, /TypeError/);
  }
  assert.equal(
    f.load().github.some((args) => args.includes('--method')),
    false,
  );
});
test('status refuses copied notes and dirty work', (t) => {
  const f = createScratchRepo(t);
  passed(f.call('run', '--reviewer', 'fixture'));
  const head = f.git('rev-parse', 'HEAD'),
    note = JSON.parse(f.git('notes', '--ref=deslop', 'show', head));
  f.git(
    'notes',
    '--ref=deslop',
    'add',
    '-f',
    '-m',
    JSON.stringify({
      ...note,
      head: 'different',
    }),
    head,
  );
  assert.equal(f.call('status').status, 1);
  f.git('notes', '--ref=deslop', 'add', '-f', '-m', JSON.stringify(note), head);
  writeFileSync(join(f.root, 'dirty.txt'), 'dirty');
  assert.equal(f.call('status').status, 1);
});
