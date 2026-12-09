import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts';
import { passed, failed } from '../../helpers/run-deslop.ts';

test('skill copy starts a repo override from the shipped skill and never overwrites one', (t) => {
  const f = createScratchRepo(t);
  const target = join(f.root, '.agents', 'skills', 'kill-ai-slop', 'SKILL.md');
  passed(f.call('skill', 'copy', 'kill-ai-slop'));
  assert.equal(
    readFileSync(target, 'utf8'),
    readFileSync(new URL('../../../skills/kill-ai-slop/SKILL.md', import.meta.url), 'utf8'),
  );
  writeFileSync(target, 'Edited rules');
  failed(f.call('skill', 'copy', 'kill-ai-slop'), 'SKILL_EXISTS');
  assert.equal(readFileSync(target, 'utf8'), 'Edited rules');
  mkdirSync(join(f.root, '.claude', 'skills', 'review-code'), { recursive: true });
  writeFileSync(join(f.root, '.claude', 'skills', 'review-code', 'SKILL.md'), 'Claude rules');
  failed(f.call('skill', 'copy', 'review-code'), 'SKILL_EXISTS');
  assert.equal(existsSync(join(f.root, '.agents', 'skills', 'review-code')), false);
  failed(f.call('skill', 'copy', 'unknown'), 'USAGE');
  failed(f.call('skill', 'paste', 'review-code'), 'USAGE');
});
