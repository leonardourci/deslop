import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts';
import { passed } from '../../helpers/run-deslop.ts';

test('changed directory symlinks are reviewed without reading their targets', (t) => {
  const f = createScratchRepo(t);
  mkdirSync(join(f.root, 'linked-directory'));
  writeFileSync(join(f.root, 'linked-directory', 'inner.txt'), 'inside');
  f.commit();
  f.git('branch', 'review-base');
  writeFileSync(join(f.home, 'inner.txt'), 'outside secret');
  rmSync(join(f.root, 'linked-directory'), { recursive: true });
  symlinkSync(f.home, join(f.root, 'linked-directory'));
  f.commit();
  passed(f.call('run', '--base', 'review-base', '--reviewer', 'fixture'));
  const prompt = f.load().calls[0].prompt;
  assert.match(
    prompt,
    /linked-directory: symlink or submodule; see branch diff/,
  );
  assert.doesNotMatch(prompt, /outside secret/);
  passed(f.call('status'));
});
test('large changed files are listed with bounded additional contents', (t) => {
  const f = createScratchRepo(t);
  writeFileSync(join(f.root, 'large.txt'), 'x'.repeat(40000));
  f.commit();
  passed(f.call('run', '--reviewer', 'fixture'));
  assert.match(
    f.load().calls[0].prompt,
    /large.txt: 40000 bytes; see branch diff/,
  );
});
test('renamed files show only their changed lines, even past git rename limits', (t) => {
  const f = createScratchRepo(t);
  mkdirSync(join(f.root, 'old'));
  for (let index = 0; index < 1100; index++)
    writeFileSync(join(f.root, 'old', `file-${index}.js`), `// module ${index}\n${'export const value = 1;\n'.repeat(20)}`);
  f.git('add', '.');
  f.git('commit', '-m', 'add modules');
  f.git('switch', '-c', 'move');
  mkdirSync(join(f.root, 'new'));
  for (let index = 0; index < 1100; index++)
    renameSync(join(f.root, 'old', `file-${index}.js`), join(f.root, 'new', `file-${index}.ts`));
  writeFileSync(join(f.root, 'new', 'file-7.ts'), `// module 7\n// moved on purpose\n${'export const value = 1;\n'.repeat(20)}`);
  f.commit();
  passed(f.call('run', '--reviewer', 'fixture', '--base', 'change'));
  const { prompt } = f.load().calls[0];
  assert.match(prompt, /old\/file-3\.js -> new\/file-3\.ts: renamed, content unchanged/);
  assert.match(prompt, /^\+\/\/ moved on purpose$/m);
  assert.match(prompt, /new\/file-7\.ts:2: \/\/ moved on purpose/);
  assert.doesNotMatch(prompt, /new\/file-3\.ts:1:/);
  assert.ok(prompt.length < 200_000, `prompt has ${prompt.length} characters`);
});
test('an oversized file diff is omitted and left for the agent to read', (t) => {
  const f = createScratchRepo(t);
  writeFileSync(join(f.root, 'generated.txt'), 'line\n'.repeat(20000));
  for (let index = 0; index < 10; index++)
    writeFileSync(join(f.root, `part-${index}.txt`), 'detail\n'.repeat(3500));
  f.commit();
  passed(f.call('run', '--reviewer', 'fixture'));
  const { prompt } = f.load().calls[0];
  assert.match(prompt, /generated\.txt: \+20000 -0, diff omitted; read the file/);
  assert.doesNotMatch(prompt, /^\+line$/m);
  assert.match(prompt, /^\+detail$/m);
  assert.match(prompt, /part-9\.txt: \+3500 -0, diff omitted; read the file/);
});
