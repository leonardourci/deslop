import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts';
import { passed } from '../../helpers/run-deslop.ts';
import { successes } from '../../helpers/read-published-successes.ts';

for (const publishLocal of [false, true])
  test(`local success publication is ${publishLocal ? 'enabled' : 'disabled by default'}`, (t) => {
    const f = createScratchRepo(t);
    if (publishLocal) {
      f.config.publishLocal = true;
      f.configure();
      f.commit();
    }
    f.push();
    const s = f.load();
    s.checks[0].conclusion = 'failure';
    f.save(s);
    const r = f.call('run', '--local', '--reviewer', 'fixture');
    passed(r);
    passed(f.call('status'));
    assert.equal(successes(f).length, publishLocal ? 1 : 0);
    if (!publishLocal) assert.match(r.stdout, /local publication.*disabled/i);
    const publish = f.call('status', '--publish');
    assert.equal(publish.status, publishLocal ? 0 : 1);
    assert.equal(successes(f).length, publishLocal ? 2 : 0);
  });
test('status publication validates CI on the exact local-proof commit', (t) => {
  const f = createScratchRepo(t);
  f.push();
  passed(f.call('run', '--local', '--reviewer', 'fixture'));
  assert.equal(successes(f).length, 0);
  passed(f.call('status', '--publish'));
  assert.equal(successes(f).length, 1);
  const head = f.git('rev-parse', 'HEAD');
  assert.ok(
    f
      .load()
      .github.some((args) =>
        args.includes(
          `repos/example/project/commits/${head}/check-runs?per_page=100`,
        ),
      ),
  );
});
test('status --publish cannot bypass ciRequired after CI turns red', (t) => {
  const f = createScratchRepo(t);
  f.config.publishLocal = true;
  f.config.kinds[0].ciRequired = true;
  f.configure();
  f.commit();
  f.push();
  passed(f.call('run', '--local', '--reviewer', 'fixture'));
  const count = successes(f).length;
  const s = f.load();
  s.checks[0].conclusion = 'failure';
  f.save(s);
  const r = f.call('status', '--publish');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /CI not green/);
  assert.equal(successes(f).length, count);
});
test('status publication preserves the explicit review base check selection', (t) => {
  const f = createScratchRepo(t);
  f.config.kinds = [
    {
      name: 'docs',
      match: ['*.md'],
      commands: [],
      checks: ['Docs'],
    },
    f.config.kinds[0],
  ];
  f.configure();
  f.commit();
  f.push();
  f.git('branch', 'parent');
  writeFileSync(join(f.root, 'README.md'), 'docs');
  f.commit();
  f.git('push', 'origin', 'HEAD:refs/heads/change');
  const s = f.load();
  s.checks = [
    {
      id: 1,
      name: 'Docs',
      status: 'completed',
      conclusion: 'success',
    },
  ];
  f.save(s);
  passed(f.call('run', '--base', 'parent', '--local', '--reviewer', 'fixture'));
  passed(f.call('status', '--publish'));
  assert.equal(successes(f).length, 1);
});
for (const state of ['failure', 'pending'])
  test(`same-name status ${state} blocks publication despite a successful check run`, (t) => {
    const f = createScratchRepo(t);
    f.push();
    passed(f.call('run', '--local', '--reviewer', 'fixture'));
    const s = f.load();
    s.statuses = [{
      id: 1,
      context: 'Tests',
      state
    }];
    f.save(s);
    const result = f.call('status', '--publish');
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /CI not green/);
    assert.equal(successes(f).length, 0);
  });
test('CI and publication use origin instead of an inherited gh default', (t) => {
  const f = createScratchRepo(t);
  f.push();
  const s = f.load();
  s.defaultRepo = 'wrong/project';
  s.origin = f.git('remote', 'get-url', 'origin');
  f.save(s);
  passed(f.call('run', '--reviewer', 'fixture'));
  const calls = f.load().github;
  assert.ok(calls.some(args => args.includes('repos/example/project/commits/' + f.git('rev-parse', 'HEAD') + '/check-runs?per_page=100')));
  assert.ok(calls.some(args => args.includes('repos/example/project/statuses/' + f.git('rev-parse', 'HEAD'))));
  assert.ok(calls.filter(args => args[0] === 'repo').every(args => args[2] === s.origin));
});
