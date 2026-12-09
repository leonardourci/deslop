import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts';
import { passed } from '../../helpers/run-deslop.ts';
import { runOnTerminal } from '../../helpers/run-on-terminal.ts';

function unconfigured(t) {
  const f = createScratchRepo(t);
  rmSync(join(f.root, 'deslop.config.json'));
  return f;
}
const config = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const machineConfigs = (f) => {
  const repos = join(f.home, '.deslop', 'repos');
  return readdirSync(repos).map((repo) => join(repos, repo, 'config.json'));
};

test('init on a terminal asks for commands, checks, scope and the template', (t) => {
  const f = unconfigured(t);
  passed(runOnTerminal(f, {
    args: ['init'],
    input: '\nlint=npm run lint\ntests=npm test\n\nCI, Lint\nrepo\nn\n',
  }));
  const written = config(join(f.root, 'deslop.config.json'));
  assert.deepEqual(written.commands, {
    lint: 'npm run lint',
    tests: 'npm test',
  });
  assert.deepEqual(written.kinds.at(-1).checks, ['CI', 'Lint']);
  assert.equal(existsSync(join(f.root, '.github')), false);
});

test('init on a terminal does not ask what flags already answered', (t) => {
  const f = unconfigured(t);
  const result = runOnTerminal(f, {
    args: ['init', '--check', 'CI', '--machine'],
    input: 'tests=npm test\n\n',
  });
  passed(result);
  assert.doesNotMatch(result.stdout, /CI checks to wait for|keep it on this machine|PR template/);
  assert.deepEqual(config(machineConfigs(f)[0]).kinds.at(-1).checks, ['CI']);
  assert.equal(existsSync(join(f.root, '.github')), false);
});

test('machine configs of look-alike origins never collide', (t) => {
  const f = unconfigured(t);
  f.git('remote', 'add', 'origin', 'git@github.com:a-b/c.git');
  passed(f.call('init', '--machine', '--command', 'tests=npm test'));
  f.git('remote', 'set-url', 'origin', 'git@github.com:a/b-c.git');
  passed(f.call('init', '--machine', '--command', 'tests=npm test'));
  assert.equal(machineConfigs(f).filter((file) => existsSync(file)).length, 2);
});
