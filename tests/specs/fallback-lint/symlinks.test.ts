import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { passed } from '../../helpers/run-deslop.ts';
import { lintFixture, lintCheck } from '../../helpers/enable-fallback-lint.ts';

test('fallback lint never reads files reached through a directory symlink', (t) => {
  const f = lintFixture(t);
  f.configure();
  mkdirSync(join(f.root, 'linked'));
  writeFileSync(join(f.root, 'linked', 'outside.js'), 'export const value = 1;');
  f.commit();
  f.git('branch', 'review-base');
  writeFileSync(join(f.home, 'outside.js'), 'const unused = 1;');
  rmSync(join(f.root, 'linked'), { recursive: true });
  symlinkSync(f.home, join(f.root, 'linked'));
  f.commit();
  passed(f.call('run', '--base', 'review-base', '--reviewer', 'fixture'));
  assert.equal(lintCheck(f), undefined);
});
