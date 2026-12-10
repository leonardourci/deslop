import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts';
import { passed } from '../../helpers/run-deslop.ts';

const finding = 'work.txt:1 had bad content; fixed\n';

test('pushed CI runs push only review fixes and publish an exact-head status without a PR', (t) => {
  const f = createScratchRepo(t);
  writeFileSync(join(f.root, 'work.txt'), 'bad');
  f.commit();
  f.push();
  const initial = f.git('rev-parse', 'HEAD');
  const s = f.load();
  s.actions = [
    {
      edit: 'good',
      findings: finding,
    },
  ];
  f.save(s);
  passed(f.call('run', '--reviewer', 'fixture'));
  const head = f.git('rev-parse', 'HEAD');
  assert.notEqual(head, initial);
  assert.equal(
    f.git('ls-remote', 'origin', 'refs/heads/change').split(/\s/)[0],
    head,
  );
  const calls = f.load().github;
  assert.ok(
    calls.some((args) =>
      args.includes(
        `repos/example/project/commits/${head}/check-runs?per_page=100`,
      ),
    ),
  );
  assert.ok(
    calls.some(
      (args) =>
        args.includes(`repos/example/project/statuses/${head}`) &&
        args.includes('state=success'),
    ),
  );
  assert.deepEqual(
    f.runs()[0].checks.map((check) => check.name),
    ['Tests'],
  );
  const red = f.load();
  red.checks[0].conclusion = 'failure';
  f.save(red);
  assert.equal(f.call('run', '--reviewer', 'fixture').status, 1);
  assert.equal(f.call('status').status, 1);
});
test('local override keeps fix commits local even when the starting commit was pushed', (t) => {
  const f = createScratchRepo(t);
  f.push();
  const initial = f.git('rev-parse', 'HEAD');
  const s = f.load();
  s.actions = [
    {
      edit: 'good',
      findings: finding,
    },
  ];
  f.save(s);
  writeFileSync(join(f.root, 'work.txt'), 'bad');
  f.commit();
  f.git('push', 'origin', 'HEAD:refs/heads/change');
  const pushed = f.git('rev-parse', 'HEAD');
  passed(f.call('run', '--local', '--reviewer', 'fixture'));
  assert.notEqual(f.git('rev-parse', 'HEAD'), initial);
  assert.equal(
    f.git('ls-remote', 'origin', 'refs/heads/change').split(/\s/)[0],
    pushed,
  );
  assert.equal(
    f.load().github.some((args) => args.includes('state=success')),
    false,
  );
});
test('remote movement prevents pushing review fixes', (t) => {
  const f = createScratchRepo(t);
  f.push();
  const remote = join(f.home, 'remote.git'),
    base = f.git('rev-parse', 'main');
  f.config.reviewers.fixture.command = [
    'node',
    '-e',
    `process.stdin.resume();process.stdin.on('end',()=>{require('node:child_process').execFileSync('git',['--git-dir',${JSON.stringify(remote)},'update-ref','refs/heads/change',${JSON.stringify(base)}]);require('node:fs').writeFileSync('work.txt','fixed');});`,
  ];
  f.configure();
  f.commit();
  f.git('push', 'origin', 'HEAD:refs/heads/change');
  const r = f.call('run', '--reviewer', 'fixture');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /PUSH/);
  assert.equal(
    f.git('ls-remote', 'origin', 'refs/heads/change').split(/\s/)[0],
    base,
  );
});

test('a remote that moves just before the push is not overwritten', (t) => {
  const f = createScratchRepo(t);
  f.push();
  const remote = join(f.home, 'remote.git');
  const intervening = f.git('rev-parse', 'HEAD^');
  const s = f.load();
  s.actions = [{
    edit: 'good',
    findings: 'fixed\n'
  }];
  f.save(s);
  writeFileSync(join(f.root, 'work.txt'), 'bad');
  f.commit();
  f.git('push', 'origin', 'HEAD:refs/heads/change');
  rmSync(join(f.bin, 'git'));
  writeFileSync(join(f.bin, 'git'), `#!/usr/bin/env node
const cp=require('node:child_process');
const args=process.argv.slice(2);
if(args[0]==='push') cp.execFileSync(${JSON.stringify(f.gitBin)}, ['--git-dir',${JSON.stringify(remote)},'update-ref','refs/heads/change',${JSON.stringify(intervening)}]);
const r=cp.spawnSync(${JSON.stringify(f.gitBin)},args,{stdio:'inherit'});process.exit(r.status);
`, { mode: 0o755 });
  const result = f.call('run', '--reviewer', 'fixture');
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /stale info/);
  assert.equal(f.git('ls-remote', 'origin', 'refs/heads/change').split(/\s/)[0], intervening);
});
test('a branch tracking an upstream of another name is checked, pushed and published there', (t) => {
  const f = createScratchRepo(t);
  writeFileSync(join(f.root, 'work.txt'), 'bad');
  f.commit();
  f.push();
  f.git('branch', '-m', 'local-name');
  f.git('config', '--add', 'branch.local-name.merge', 'refs/heads/another-target');
  const s = f.load();
  s.actions = [
    {
      edit: 'good',
      findings: finding,
    },
  ];
  f.save(s);
  passed(f.call('run', '--reviewer', 'fixture'));
  const head = f.git('rev-parse', 'HEAD');
  assert.equal(
    f.git('ls-remote', 'origin', 'refs/heads/change').split(/\s/)[0],
    head,
  );
  assert.equal(f.git('ls-remote', 'origin', 'refs/heads/local-name'), '');
  assert.ok(f.load().github.some((args) => args[0] === 'pr' && args[2] === 'change'));
  f.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/unfetched');
  const published = f.call('status', '--publish');
  passed(published);
  assert.match(published.stdout, /status: published/);
});
test('an upstream that is the default branch is never pushed to', (t) => {
  const f = createScratchRepo(t);
  writeFileSync(join(f.root, 'work.txt'), 'bad');
  f.commit();
  f.push();
  f.git('push', '--force', 'origin', 'HEAD:refs/heads/main');
  f.git('branch', '--set-upstream-to=origin/main');
  const main = f.git('rev-parse', 'HEAD');
  const s = f.load();
  s.actions = [
    {
      edit: 'good',
      findings: finding,
    },
  ];
  f.save(s);
  passed(f.call('run', '--reviewer', 'fixture', '--base', 'HEAD~1'));
  assert.equal(
    f.git('ls-remote', 'origin', 'refs/heads/main').split(/\s/)[0],
    main,
  );
  assert.equal(
    f.git('ls-remote', 'origin', 'refs/heads/change').split(/\s/)[0],
    f.git('rev-parse', 'HEAD'),
  );
});
