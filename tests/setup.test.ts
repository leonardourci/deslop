import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { initAnswers } from '../src/prompt.ts';
import { fixture } from './fixtures.ts';
const pass = (r) => assert.equal(r.status, 0, r.stdout + r.stderr);

test('init on a terminal asks for commands, checks, scope and the template', async () => {
  const input = Object.assign(new PassThrough(), { isTTY: true });
  const output = new PassThrough();
  output.resume();
  const answers = initAnswers({
    input,
    output,
  });
  for (const line of ['', 'lint=npm run lint', 'tests=npm test', '', 'CI, Lint', 'repo', 'n'])
    input.write(`${line}\n`);
  assert.deepEqual(await answers, {
    command: ['lint=npm run lint', 'tests=npm test'],
    check: ['CI', 'Lint'],
    machine: false,
    noPrTemplate: true,
  });
  const partialInput = new PassThrough();
  const partial = initAnswers({
    input: partialInput,
    output,
    check: ['CI'],
    machine: true,
  });
  partialInput.end('tests=npm test\n\n');
  assert.deepEqual(await partial, {
    command: ['tests=npm test'],
    check: ['CI'],
    machine: true,
    noPrTemplate: true,
  });
});

test('a machine-only config with no CI checks runs with local proof and no template', (t) => {
  const f = fixture(t);
  rmSync(join(f.root, 'deslop.config.json'));
  f.commit();
  f.push();
  const init = f.call('init', '--machine', '--command', 'tests=node check.cjs');
  pass(init);
  assert.match(init.stdout, /checks: none, so proof stays a local git note/);
  assert.equal(existsSync(join(f.root, '.github')), false);
  const repos = join(f.home, '.deslop', 'repos');
  const config = JSON.parse(readFileSync(join(repos, readdirSync(repos)[0], 'config.json'), 'utf8'));
  assert.deepEqual(config.kinds.at(-1).checks, []);
  assert.match(f.call('init', '--command', 'tests=npm test').stderr, /Config already exists/);
  const run = f.call('run', '--reviewer', 'codex');
  pass(run);
  assert.match(run.stdout, /proof: local git note/);
  assert.match(run.stdout, /agents: run deslop help/);
  assert.equal(f.load().github.some((args) => args.includes('--method')), false);
});

test('an existing Intentional slop section is not added twice', (t) => {
  const f = fixture(t);
  rmSync(join(f.root, 'deslop.config.json'));
  f.commit();
  const template = join(f.root, '.github', 'pull_request_template.md');
  const existing = '## Intent\n\n<details>\n<summary>Intentional slop</summary>\n\n</details>\n';
  mkdirSync(join(f.root, '.github'));
  writeFileSync(template, existing);
  pass(f.call('init', '--command', 'tests=npm test'));
  const merged = readFileSync(template, 'utf8');
  assert.ok(merged.startsWith(existing));
  assert.equal(merged.match(/Intentional slop/g).length, 1);
  assert.match(merged, /<summary>deslop \(for agents\)<\/summary>[\s\S]*### Intent/);
});

test('a PR body suggestion rides in the review and fills the deslop block; apply edits the PR', (t) => {
  const f = fixture(t);
  f.config.prBody = 'apply';
  f.configure();
  f.commit();
  f.push();
  const body = '## What and why\n\nFix the check.\n\n<!-- deslop:begin -->\n<!-- deslop:end -->\n\n<!-- e2e:v1 {"passed":true} -->\n';
  const s = f.load();
  s.pr = {
    state: 'OPEN',
    baseRefName: 'main',
    number: 9,
    body,
  };
  s.actions = [
    {
      findings: 'Fixed: work.txt:1 nothing\n<!-- deslop:pr-body -->\nEarlier draft\n<!-- deslop:pr-body:end -->\n<!-- deslop:pr-body -->\n## What and why\n\nFix the check.\n\n## Evidence\n\nnpm test -> pass\n\n<!-- deslop:begin -->\n<!-- deslop:end -->\n<!-- deslop:pr-body:end -->\n',
    },
  ];
  f.save(s);
  const run = f.call('run', '--reviewer', 'fixture');
  pass(run);
  assert.match(f.load().calls[0].prompt, /The intent above is this PR's body/);
  const record = f.runs()[0];
  assert.doesNotMatch(record.findings, /deslop:pr-body/);
  assert.doesNotMatch(record.findings, /Earlier draft/);
  assert.match(record.prBody.suggested, /## Evidence\n\nnpm test -> pass/);
  assert.match(record.prBody.suggested, /<!-- deslop:begin -->\nchecks: Tests pass\nquestions: none open\ncost: [^\n]+\nrun: [\w-]+ at \w{12}, verdict passed\n<!-- deslop:end -->/);
  assert.match(record.prBody.suggested, /<!-- deslop:end -->\n\n<!-- e2e:v1 \{"passed":true\} -->$/);
  assert.equal(record.prBody.applied, true);
  assert.ok(f.load().github.some((args) => args[0] === 'pr' && args[1] === 'edit' && args.includes('--body-file')));
  assert.match(run.stdout, /pr body: applied/);
});

test('a second review runs only when asked and only after the first one edited files', (t) => {
  const f = fixture(t);
  const s = f.load();
  s.actions = [{ files: { 'check.cjs': `${readFileSync(join(f.root, 'check.cjs'), 'utf8')}\n` } }, {}];
  f.save(s);
  pass(f.call('run', '--reviewer', 'fixture', '--re-review'));
  const calls = f.load().calls;
  assert.equal(calls.length, 2);
  assert.match(calls[1].prompt, /This is a second review/);
  assert.deepEqual(f.runs()[0].cost.calls.map((call) => call.call), ['review', 're-review']);
  f.config.reReview = true;
  f.configure();
  f.commit();
  pass(f.call('run', '--reviewer', 'fixture'));
  assert.equal(f.load().calls.length, 3);
});
