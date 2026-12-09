import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts';
import { passed } from '../../helpers/run-deslop.ts';

const spec = "require('node:test').test('behavior', () => {});\n";
const write = (f, files: Record<string, string>) => {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(f.root, path)), { recursive: true });
    writeFileSync(join(f.root, path), content);
  }
};
// The PR under review is whatever is committed after `before`.
function pullRequest(t, {
  before = {},
  config = {},
}: {
  before?: Record<string, string>;
  config?: object;
} = {}) {
  const f = createScratchRepo(t);
  Object.assign(f.config, {
    checkFixAttempts: 0,
    ...config,
  });
  f.configure();
  write(f, before);
  f.commit();
  f.git('branch', 'review-base');
  return f;
}
const run = (f) => f.call('run', '--base', 'review-base', '--reviewer', 'fixture');
const layout = (f) => f.runs()[0].checks.find((check) => check.name === 'deslop test layout');
function rejected(f, paths: string[]) {
  const result = run(f);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /check: deslop test layout fail/);
  const log = readFileSync(layout(f).log, 'utf8');
  assert.deepEqual(log.trim().split('\n').map((line) => line.match(/^FAIL (.+?):/)[1]).sort(), paths.sort());
  assert.equal(f.call('status').status, 1);
}

test('tests in a feature spec folder and plain helpers pass', (t) => {
  const f = pullRequest(t);
  write(f, {
    'tests/specs/login/password.test.js': spec,
    'tests/specs/login/test_reset.py': 'def test_reset():\n    pass\n',
    'tests/helpers/create-user.js': 'export const createUser = () => ({});\n',
  });
  f.commit();
  passed(run(f));
  assert.equal(layout(f).ok, true);
});

test('a new test outside a feature spec folder fails the run', (t) => {
  const f = pullRequest(t);
  const outside = {
    'tests/regressions.test.js': spec,
    'tests/specs/login.test.js': spec,
    'src/login.spec.ts': spec,
    'src/__tests__/login.js': spec,
    'app/test_login.py': 'def test_login():\n    pass\n',
  };
  write(f, outside);
  f.commit();
  rejected(f, Object.keys(outside));
});

test('editing an old test outside a spec folder fails; leaving or only moving one does not', (t) => {
  const old = {
    'src/untouched.test.js': spec,
    'src/moved.test.js': `${spec}// moved\n`,
    'src/edited.test.js': spec,
  };
  const f = pullRequest(t, { before: old });
  renameSync(join(f.root, 'src/moved.test.js'), join(f.root, 'src/renamed.test.js'));
  f.commit();
  passed(run(f));
  assert.equal(layout(f), undefined);
  write(f, { 'src/edited.test.js': `${spec}${spec}` });
  f.commit();
  const result = run(f);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(readFileSync(f.runs().at(-1).checks.at(-1).log, 'utf8'), /^FAIL src\/edited\.test\.js: a test outside/);
});

test('a helper that defines tests, or is named like one, fails', (t) => {
  const f = pullRequest(t);
  const helpers = {
    'tests/helpers/with-cases.js': "const { test } = require('node:test');\ntest('hidden', () => {});\n",
    'tests/helpers/fixtures.py': 'def test_hidden():\n    pass\n',
    'tests/helpers/login.test.js': 'export const login = 1;\n',
  };
  write(f, helpers);
  f.commit();
  rejected(f, Object.keys(helpers));
});

test('a test the review adds outside a spec folder is caught and sent back for repair', (t) => {
  const f = pullRequest(t, { config: { checkFixAttempts: 1 } });
  write(f, { 'src/login.js': 'export const login = 1;\n' });
  f.commit();
  const s = f.load();
  s.actions = [{ files: { 'src/login.test.js': spec } }, {}];
  f.save(s);
  assert.equal(run(f).status, 1);
  const repair = f.load().calls[1].prompt;
  assert.match(repair, /FAIL src\/login\.test\.js: a test outside a feature spec folder/);
});

test('testLayout moves the spec and helper folders for other layouts', (t) => {
  const f = pullRequest(t, { config: { testLayout: {
    specs: ['apps/*/tests/specs/*/**', 'tests/*/test_*.py'],
    helpers: ['apps/*/tests/support/**'],
  } } });
  write(f, {
    'apps/api/tests/specs/login/password.test.ts': spec,
    'tests/login/test_password.py': 'def test_password():\n    pass\n',
    'apps/api/tests/support/create-user.ts': 'export const createUser = 1;\n',
  });
  f.commit();
  passed(run(f));
  assert.match(f.load().calls[0].prompt, /behavior specs match apps\/\*\/tests\/specs\/\*\/\*\* or tests\/\*\/test_\*\.py; shared test helpers match apps\/\*\/tests\/support\/\*\*\./);
  write(f, { 'tests/specs/login/password.test.js': spec });
  f.commit();
  assert.equal(run(f).status, 1);
});
