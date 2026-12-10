import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts';
import { passed } from '../../helpers/run-deslop.ts';
import { note } from '../../helpers/read-proof-note.ts';

function instructionRepo(t) {
  const f = createScratchRepo(t);
  f.config.kinds[0].try = 'code';
  f.configure();
  mkdirSync(join(f.root, '.agents'));
  mkdirSync(join(f.root, '.codex'));
  writeFileSync(join(f.root, '.agents', 'changed.md'), 'before');
  writeFileSync(join(f.root, '.agents', 'unchanged.md'), 'keep');
  writeFileSync(join(f.root, '.codex/config.toml'), 'before');
  writeFileSync(join(f.root, '.gitignore'), '.agents/ignored.md\nprivate*\n');
  f.commit();
  f.git('branch', 'review-base');
  writeFileSync(join(f.root, '.agents', 'changed.md'), 'after');
  writeFileSync(join(f.root, '.codex/config.toml'), 'after');
  f.commit();
  writeFileSync(join(f.root, '.agents', 'ignored.md'), 'private');
  writeFileSync(join(f.root, 'private[prod]*?.json'), 'secret');
  const root = f.git('rev-parse', '--show-toplevel');
  return {
    f,
    at: (path: string) => join(root, path),
  };
}
const review = (f, reviewer: string) => {
  passed(f.call('run', '--base', 'review-base', '--reviewer', reviewer));
  return f.load().calls.map((call) => call.args);
};

test('Claude may write only instruction files in the diff, never git or hidden files', (t) => {
  const {
    f,
    at
  } = instructionRepo(t);
  const [first, trying] = review(f, 'claude').map(
    (args) => JSON.parse(args[args.indexOf('--settings') + 1]).permissions,
  );
  assert.ok(first.allow.includes(`Write(/${note(f, 'HEAD').run})`));
  assert.ok(first.allow.includes(`Edit(/${at('.agents/changed.md')})`));
  assert.ok(first.allow.includes(`Write(/${at('tests')}/**)`));
  assert.ok(first.deny.includes(`Edit(/${at('.agents/unchanged.md')})`));
  assert.ok(first.deny.includes(`Write(/${at('.agents/ignored.md')})`));
  assert.ok(first.deny.includes(`Edit(/${at('.git')}/**)`));
  assert.ok(first.deny.includes(`Write(/${at('.git')}/**)`));
  assert.ok(first.deny.includes(`Read(/${at('private')}\\[prod\\]\\*\\?.json)`));
  assert.ok(first.deny.includes('Bash'));
  assert.ok(!trying.deny.includes('Bash'));
  assert.ok(trying.deny.includes('Bash(git:*)'));
  assert.ok(trying.deny.includes('Bash(gh:*)'));
  assert.ok(trying.deny.includes(`Write(/${at('.git')}/**)`));
  const { tryDir } = f.load().calls[1];
  assert.ok(trying.allow.includes(`Write(/${tryDir}/**)`));
});

test('Codex gets the same write boundaries as a filesystem profile', (t) => {
  const {
    f,
    at
  } = instructionRepo(t);
  const [first, trying] = review(f, 'codex').map((args) =>
    args.find((arg) => arg.startsWith('permissions.deslop.filesystem=')),
  );
  const rule = (path: string, access: string) => `${JSON.stringify(path)}=${JSON.stringify(access)}`;
  for (const [path, access] of [
    [note(f, 'HEAD').run, 'write'],
    [at('.agents/changed.md'), 'write'],
    [at('.agents/unchanged.md'), 'read'],
    [at('.agents/ignored.md'), 'deny'],
    [at('.codex/config.toml'), 'read'],
    [at('.git'), 'read'],
  ])
    assert.ok(first.includes(rule(path, access)), `${path} should be ${access}`);
  assert.ok(trying.includes(rule(f.load().calls[1].tryDir, 'write')));
  assert.ok(trying.includes(rule(':tmpdir', 'write')));
  assert.ok(trying.includes(rule(at('.deslop'), 'deny')));
  assert.ok(trying.includes(rule(at('.git'), 'read')));
  assert.ok(!trying.includes(JSON.stringify(at('.agents/ignored.md'))));
});
