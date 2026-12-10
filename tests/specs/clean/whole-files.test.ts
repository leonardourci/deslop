import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts';
import { passed, failed } from '../../helpers/run-deslop.ts';

const finding = 'work.txt:1 had bad content; fixed\n';

test('clean reviews whole files by path with the same checks, commits and proof as run', (t) => {
  const f = createScratchRepo(t);
  mkdirSync(join(f.root, 'lib'));
  writeFileSync(join(f.root, 'lib', 'old.txt'), 'old');
  writeFileSync(join(f.root, 'lib', 'old.js'), '// existing comment\nexport const count = 1; // inline comment\n');
  writeFileSync(join(f.root, '.gitignore'), 'lib/*.log\n');
  f.git('add', '.');
  f.git('commit', '-m', 'add lib');
  f.git('switch', 'main');
  failed(f.call('clean', 'lib', '--reviewer', 'fixture'), 'BRANCH');
  f.git('switch', 'change');
  writeFileSync(join(f.root, 'lib', 'cache.log'), 'ignored');
  failed(f.call('clean', '--reviewer', 'fixture'), 'USAGE');
  failed(f.call('clean', '..', '--reviewer', 'fixture'), 'USAGE');
  failed(f.call('clean', 'missing', '--reviewer', 'fixture'), 'NO_CHANGES');
  const s = f.load();
  s.actions = [
    {
      files: { 'lib/old.txt': 'tidy' },
      findings: finding,
    },
  ];
  f.save(s);
  const result = spawnSync(process.execPath, [f.cli, 'clean', '.', '../base.txt', '--reviewer', 'fixture'], {
    cwd: join(f.root, 'lib'),
    env: f.env,
    encoding: 'utf8',
  });
  passed(result);
  const prompt = f.load().calls.at(-1).prompt;
  assert.match(prompt, /Files to review and fix in full[^\n]*\nbase\.txt\nlib\/old\.js\nlib\/old\.txt\nProject root:/);
  assert.match(prompt, /Comment lines to resolve[^\n]*\nlib\/old\.js:1: \/\/ existing comment\nlib\/old\.js:2: \/\/ inline comment\nResolve each entry/);
  assert.doesNotMatch(prompt, /diff --git/);
  assert.equal(f.git('log', '-1', '--format=%s'), 'deslop: fix review findings');
  assert.equal(readFileSync(join(f.root, 'lib', 'old.txt'), 'utf8'), 'tidy');
  const data = f.runs().at(-1);
  assert.equal(data.mode, 'clean');
  assert.deepEqual(data.paths, ['lib', 'base.txt']);
  assert.equal(data.checks[0].ok, true);
  const status = f.call('status');
  passed(status);
  assert.match(status.stdout, /scope: deslop clean lib base\.txt/);
});
