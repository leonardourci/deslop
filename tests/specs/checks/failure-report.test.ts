import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts';

test('failure excerpts cap long lines and identify individual tests', (t) => {
  const f = createScratchRepo(t);
  f.config.checkFixAttempts = 0;
  f.config.commands.tests = `node -e "console.error('not ok 1 - first\\nnot ok 2 - second\\n'+ 'x'.repeat(2000));process.exit(1)"`;
  f.configure();
  f.commit();
  assert.equal(f.call('run', '--reviewer', 'fixture').status, 1);
  const failures = f.runs()[0].checks[0].failures;
  assert.deepEqual(
    failures.map((x) => x.test),
    ['first', 'second'],
  );
  assert.ok(
    failures.every((x) =>
      x.excerpt.split('\n').every((line) => line.length <= 1000),
    ),
  );
});
