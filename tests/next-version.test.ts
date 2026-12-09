import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixture } from './fixtures.ts';

const script = fileURLToPath(new URL('../.github/next-version.ts', import.meta.url));

function history(t: TestContext, tag?: string) {
  const f = fixture(t);
  if (tag) f.git('tag', tag);
  const commit = (...messages: string[]) => {
    for (const message of messages) f.git('commit', '--allow-empty', '-m', message);
  };
  const next = () => execFileSync(process.execPath, [script], {
    cwd: f.root,
    env: f.env,
    encoding: 'utf8'
  }).trim();
  return {
    root: f.root,
    git: f.git,
    commit,
    next
  };
}

const cases: [string, string[], string, string][] = [
  ['feat only', ['feat: add', 'feat(cli): add more'], '0.2.0', '1.5.0'],
  ['scoped feat', ['feat(cli): add more'], '0.2.0', '1.5.0'],
  ['fix only', ['fix: repair', 'ci: tune', 'feature: not a type', 'docs: explain feat: and BREAKING CHANGE: markers'], '0.1.10', '1.4.8'],
  ['breaking bang', ['refactor(config)!: drop a key'], '0.2.0', '2.0.0'],
  ['unscoped breaking bang', ['fix!: drop a key'], '0.2.0', '2.0.0'],
  ['breaking footer', ['fix: rename\n\nBREAKING CHANGE: the flag is gone'], '0.2.0', '2.0.0'],
  ['hyphenated breaking footer', ['chore: bump\n\nBREAKING-CHANGE: needs Node 24'], '0.2.0', '2.0.0'],
  ['no commits since the tag', [], '0.1.10', '1.4.8'],
];

for (const [name, messages, belowOne, fromOne] of cases) {
  test(`next version: ${name}`, (t) => {
    for (const [tag, expected] of [['v0.1.9', belowOne], ['v1.4.7', fromOne]]) {
      const repo = history(t, tag);
      repo.commit(...messages);
      assert.equal(repo.next(), expected, `after ${tag}`);
    }
  });
}

test('next version: reads a merge commit through to the commits it brings in', (t) => {
  const repo = history(t, 'v0.1.9');
  repo.git('switch', '-c', 'topic');
  repo.commit('feat: add', 'fix: repair');
  repo.git('switch', 'change');
  repo.git('merge', '--no-ff', '-m', 'Merge pull request #1 from fixture/topic', 'topic');
  assert.equal(repo.next(), '0.2.0');
});

test('next version: only commits after the highest stable tag count', (t) => {
  const repo = history(t);
  repo.commit('feat!: already released');
  repo.git('tag', 'v0.2.0');
  for (const tag of ['v0.1.9', 'v9.0.0-rc.1', 'v0.1.0-abc']) repo.git('tag', tag, 'HEAD~1');
  repo.commit('fix: repair');
  assert.equal(repo.next(), '0.2.1');
});

test('next version: with no previous tag, bumps package.json by the whole history', (t) => {
  const repo = history(t);
  writeFileSync(join(repo.root, 'package.json'), JSON.stringify({ version: '0.1.0' }));
  assert.equal(repo.next(), '0.1.1');
  repo.commit('feat: add');
  assert.equal(repo.next(), '0.2.0');
});
