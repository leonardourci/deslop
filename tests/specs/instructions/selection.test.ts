import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoKey } from '../../../src/config.ts';
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts';
import { passed } from '../../helpers/run-deslop.ts';

test('repo instructions replace one default skill and can disable the others', (t) => {
  const f = createScratchRepo(t);
  writeFileSync(join(f.root, 'review.md'), 'Repo-specific correctness rules');
  f.config.instructions = {
    'review-code': 'review.md',
    'audit-tests': false,
    'kill-ai-slop': false,
  };
  f.configure();
  f.commit();
  passed(f.call('run', '--reviewer', 'fixture'));
  const prompt = f.load().calls[0].prompt.split('\n\nBranch diff')[0];
  assert.match(prompt, /Repo-specific correctness rules/);
  assert.doesNotMatch(prompt, /audit-tests:|kill-ai-slop:|regression coverage|Judge coverage/);
});
test('repo skills named like shipped ones replace them, below the instructions map', (t) => {
  const f = createScratchRepo(t);
  const skill = (folder, name, text) => {
    mkdirSync(join(f.root, folder, 'skills', name), { recursive: true });
    writeFileSync(join(f.root, folder, 'skills', name, 'SKILL.md'), text);
  };
  skill('.agents', 'kill-ai-slop', 'Agents cleanup rules');
  skill('.claude', 'kill-ai-slop', 'Claude cleanup rules');
  skill('.claude', 'review-code', 'Claude correctness rules');
  skill('.agents', 'audit-tests', 'Agents test rules');
  skill('.agents', 'review-code', 'Ignored correctness rules');
  writeFileSync(join(f.root, '.gitignore'), '.agents/skills/review-code/\n');
  writeFileSync(join(f.root, 'tests.md'), 'Mapped test rules');
  f.config.instructions = { 'audit-tests': 'tests.md' };
  f.configure();
  f.commit();
  passed(f.call('run', '--reviewer', 'fixture'));
  const prompt = f.load().calls[0].prompt.split('\n\nBranch diff')[0];
  assert.match(prompt, /review-code:\nClaude correctness rules/);
  assert.match(prompt, /audit-tests:\nMapped test rules/);
  assert.match(prompt, /kill-ai-slop:\nAgents cleanup rules/);
  assert.doesNotMatch(prompt, /Claude cleanup rules|Agents test rules|Ignored correctness rules|# Kill AI slop/);
});
test('machine skill overrides win over repo settings without changing the tree', (t) => {
  const f = createScratchRepo(t);
  writeFileSync(join(f.root, 'repo.md'), 'Repo cleanup rules');
  f.config.instructions = {
    'review-code': false,
    'kill-ai-slop': 'repo.md',
  };
  f.configure();
  f.commit();
  const localSkill = (repo, name, text) => {
    const folder = join(f.home, '.deslop', 'repos', repo, 'skills', name);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'SKILL.md'), text);
  };
  const repo = repoKey({ root: realpathSync(f.root) });
  localSkill(repo, 'kill-ai-slop', 'Per-repo cleanup rules');
  localSkill(repo, 'review-code', 'Per-repo correctness rules');
  localSkill('other', 'kill-ai-slop', 'Other repo cleanup rules');
  writeFileSync(join(f.home, 'local-review.md'), 'Machine correctness rules');
  const overrides = join(f.home, 'instructions.json');
  writeFileSync(
    overrides,
    JSON.stringify({
      'review-code': 'local-review.md',
      'audit-tests': false,
    }),
  );
  f.env.DESLOP_INSTRUCTIONS = overrides;
  passed(f.call('run', '--reviewer', 'fixture'));
  const prompt = f.load().calls[0].prompt.split('\n\nBranch diff')[0];
  assert.match(prompt, /review-code:\nMachine correctness rules/);
  assert.match(prompt, /kill-ai-slop:\nPer-repo cleanup rules/);
  assert.doesNotMatch(prompt, /Repo cleanup rules|Other repo cleanup rules|Per-repo correctness rules|audit-tests:/);
  assert.equal(f.git('status', '--porcelain'), '');
});
