import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fixture } from './fixtures.ts';

const posix = { skip: process.platform === 'win32' };

function running(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
async function until(condition: () => boolean) {
  while (!condition()) await delay(20);
}
function started(output: string) {
  const file = output.match(/^run file: (.+)$/m)?.[1];
  assert.ok(file, output);
  return {
    file,
    run: () => JSON.parse(readFileSync(file, 'utf8')),
  };
}

test('a detached run survives its caller dying and reports progress and its verdict in its run file', posix, async (t) => {
  const f = fixture(t);
  const gate = join(f.home, 'gate');
  const s = f.load();
  s.actions = [{ block: gate }];
  f.save(s);
  const caller = spawn(
    process.execPath,
    [
      '-e',
      `const r=require('node:child_process').spawnSync(process.execPath,${JSON.stringify([f.cli, 'run', '--detach', '--reviewer', 'fixture'])},{encoding:'utf8'});process.stdout.write(r.stdout+r.stderr+'caller done\\n');setInterval(()=>{},1000)`,
    ],
    {
      cwd: f.root,
      env: f.env,
      detached: true,
    },
  );
  t.after(() => {
    if (caller.exitCode === null && caller.signalCode === null) process.kill(-caller.pid, 'SIGKILL');
  });
  let output = '';
  caller.stdout.on('data', (chunk) => (output += chunk));
  await until(() => {
    assert.equal(caller.exitCode, null, output);
    assert.equal(caller.signalCode, null, output);
    return output.includes('caller done');
  });
  const {
    file,
    run
  } = started(output);
  const { pid } = run();
  t.after(() => {
    if (running(pid)) process.kill(pid, 'SIGTERM');
  });
  assert.equal(run().status, 'running');
  process.kill(-caller.pid, 'SIGKILL');
  await until(() => {
    assert.equal(run().status, 'running', JSON.stringify(run()));
    return existsSync(`${gate}.ready`);
  });
  assert.equal(run().step, 'review');
  const competing = f.call('run', '--detach', '--reviewer', 'fixture');
  assert.notEqual(competing.status, 0);
  assert.match(competing.stderr, /RUN_IN_PROGRESS/);
  assert.match(f.call('status').stdout, new RegExp(`^run: running at review, ${run().id}\\nrun file: ${file}$`, 'm'));
  writeFileSync(gate, '');
  await until(() => run().status !== 'running');
  assert.equal(run().status, 'passed');
  assert.equal(f.runs()[0].verdict, 'passed');
  assert.equal(run().record.endsWith('.json'), true);
  const status = f.call('status');
  assert.equal(status.status, 0, status.stdout + status.stderr);
  assert.match(status.stdout, /^run: passed at proof, /m);
});

test('stop ends the current run during a check: no repair call, no proof, lock released', posix, async (t) => {
  const f = fixture(t);
  const gate = join(f.home, 'gate');
  writeFileSync(
    join(f.root, 'check.cjs'),
    `const fs=require('node:fs');
const gate=${JSON.stringify(gate)};
fs.writeFileSync(gate+'.pid',String(process.pid));
fs.renameSync(gate+'.pid',gate+'.ready');
setInterval(()=>{if(fs.existsSync(gate))process.exit(0)},20)`,
  );
  f.commit();
  const detached = f.call('run', '--detach', '--reviewer', 'fixture');
  assert.equal(detached.status, 0, detached.stdout + detached.stderr);
  const { run } = started(detached.stdout);
  const { pid } = run();
  t.after(() => {
    if (running(pid)) process.kill(pid, 'SIGTERM');
  });
  await until(() => {
    assert.equal(run().status, 'running', JSON.stringify(run()));
    return existsSync(`${gate}.ready`);
  });
  const check = Number(readFileSync(`${gate}.ready`, 'utf8'));
  assert.equal(run().step, 'checks');
  const stopped = f.call('stop');
  assert.equal(stopped.status, 0, stopped.stdout + stopped.stderr);
  assert.match(stopped.stdout, new RegExp(`^run: stopped at checks, ${run().id}`));
  assert.equal(running(check), false);
  assert.equal(run().error.code, 'STOPPED');
  assert.equal(f.runs()[0].verdict, 'stopped');
  assert.equal(f.load().calls.length, 1);
  assert.equal(f.git('notes', '--ref=deslop', 'list'), '');
  assert.equal(f.call('stop').stdout.trim(), 'run: none in progress');
  writeFileSync(gate, '');
  const rerun = f.call('run', '--reviewer', 'fixture');
  assert.equal(rerun.status, 0, rerun.stdout + rerun.stderr);
});

test('a detached run that cannot start reports why and leaves no run behind', (t) => {
  const f = fixture(t);
  const missing = f.call('run', '--detach', '--reviewer', 'missing');
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /missing/);
  assert.equal(f.call('status').stdout.split('\n')[0], 'run: none');

  const missingIntent = f.call('run', '--detach', '--reviewer', 'fixture', '--intent', 'missing-intent.md');
  assert.notEqual(missingIntent.status, 0);
  assert.match(missingIntent.stderr, /Cannot read --intent file/);

  writeFileSync(join(f.root, 'untracked'), 'dirty');
  const result = f.call('run', '--detach', '--reviewer', 'fixture');
  assert.notEqual(result.status, 0);
  assert.equal(result.stderr.trim(), 'commit or stash your changes first');
  assert.match(f.call('status').stdout, /^run: failed at starting,/);
});
