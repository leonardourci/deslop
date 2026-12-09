import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts';
import { passed } from '../../helpers/run-deslop.ts';

const write = (f, path: string) => {
  mkdirSync(dirname(join(f.root, path)), { recursive: true });
  writeFileSync(join(f.root, path), 'content\n');
};
// Reviews only what `changed` adds on top of what `existing` committed, and returns the skills used.
function skillsFor(t, {
  existing = [],
  changed,
}: {
  existing?: string[];
  changed: string[];
}) {
  const f = createScratchRepo(t);
  // A command named "tests" would itself mark the repo as tested.
  f.config.commands = {};
  f.config.kinds[0].commands = [];
  f.config.kinds = [
    {
      name: 'docs',
      match: ['**/*.md'],
      commands: [],
      checks: [],
    },
    {
      name: 'tests',
      match: ['**/*.test.js', 'checks/**/*.py'],
      commands: [],
      checks: [],
    },
    ...f.config.kinds,
  ];
  f.configure();
  for (const path of existing) write(f, path);
  f.commit();
  f.git('branch', 'review-base');
  for (const path of changed) write(f, path);
  f.commit();
  passed(f.call('run', '--reviewer', 'fixture', '--base', 'review-base'));
  const instructions = f.load().calls[0].prompt.split('\nInstructions:\n')[1].split('\n\nBranch diff')[0];
  return ['review-code', 'audit-tests', 'kill-ai-slop'].filter((name) => instructions.includes(`${name}:\n`));
}

test('a code diff in a repo without tests gets correctness and cleanup, not a test audit', (t) => {
  assert.deepEqual(skillsFor(t, { changed: ['src/app.js'] }), ['review-code', 'kill-ai-slop']);
});

test('changed or existing test files add the test audit', (t) => {
  for (const scenario of [
    { changed: ['src/app.test.js'] },
    { changed: ['tests/test_behavior.py'] },
    ...['src/__tests__/behavior.js', 'tests/test_behavior.py', 'checks/behavior.py'].map((path) => ({
      existing: [path],
      changed: ['src/app.js'],
    })),
  ])
    assert.deepEqual(skillsFor(t, scenario), ['review-code', 'audit-tests', 'kill-ai-slop'], JSON.stringify(scenario));
});

test('a prose-only diff gets cleanup alone, even when the repo has tests', (t) => {
  assert.deepEqual(skillsFor(t, {
    existing: ['src/app.test.js'],
    changed: ['README.md'],
  }), ['kill-ai-slop']);
});
