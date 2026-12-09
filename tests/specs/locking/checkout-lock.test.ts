import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts';

test('legacy checkout locks fail closed without deleting an older writer', (t) => {
  const f = createScratchRepo(t);
  // A reaped child supplies an actual dead pid rather than guessing an unused one.
  const { pid } = spawnSync(process.execPath, ['-e', ''], { env: f.env });
  writeFileSync(join(f.root, '.git', 'deslop.lock'), String(pid));
  writeFileSync(join(f.root, '.git', 'deslop.lock.reclaim'), String(pid));
  const result = f.call('run', '--reviewer', 'fixture');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /LEGACY_LOCK/);
  assert.equal(readFileSync(join(f.root, '.git', 'deslop.lock'), 'utf8'), String(pid));
  assert.equal(f.load().calls.length, 0);
});
