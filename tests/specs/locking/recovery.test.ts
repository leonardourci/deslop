import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts';
import { failed, passed } from '../../helpers/run-deslop.ts';

// A reaped child supplies an actual dead pid rather than guessing an unused one.
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid;
const lockFile = (f) => join(f.root, '.git', 'deslop.lock');
function abandonedLock(f) {
  mkdirSync(lockFile(f));
  writeFileSync(join(lockFile(f), `${deadPid()}-dead`), '');
}

test('a lock left by a dead run, even an empty one, is recovered', (t) => {
  const f = createScratchRepo(t);
  abandonedLock(f);
  const recovered = f.call('run', '--reviewer', 'fixture');
  passed(recovered);
  assert.match(recovered.stderr, /Recovered deslop lock from dead owner/);
  mkdirSync(lockFile(f));
  passed(f.call('run', '--reviewer', 'fixture'));
});

test('runs racing to recover a stale lock admit exactly one', { skip: process.platform === 'win32' }, async (t) => {
  const f = createScratchRepo(t);
  const gate = join(f.home, 'gate');
  const s = f.load();
  s.actions = [{ block: gate }];
  f.save(s);
  abandonedLock(f);
  const results = await Promise.all(Array.from({ length: 6 }, () => new Promise<{
    status: number;
    stderr: string;
  }>((resolve) => {
    const child = spawn(process.execPath, [f.cli, 'run', '--detach', '--reviewer', 'fixture'], {
      cwd: f.root,
      env: f.env,
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('close', (status) => resolve({
      status,
      stderr,
    }));
  })));
  // Release the winner before asserting, so a failure cannot leave it blocked.
  writeFileSync(gate, '');
  f.call('stop');
  assert.equal(results.filter((result) => result.status === 0).length, 1, JSON.stringify(results));
  for (const result of results.filter((result) => result.status !== 0))
    assert.match(result.stderr, /RUN_IN_PROGRESS/);
});

test('a legacy lock rewritten by an older writer during inspection is left alone', (t) => {
  const f = createScratchRepo(t);
  writeFileSync(lockFile(f), String(deadPid()));
  const preload = join(f.home, 'older-writer.cjs');
  writeFileSync(
    preload,
    `const fs=require('node:fs'),list=fs.readdirSync;
fs.readdirSync=(...args)=>{try{return list(...args)}catch(error){if(String(args[0]).endsWith('deslop.lock'))fs.writeFileSync(args[0],'4242');throw error}};
require('node:module').syncBuiltinESMExports();`,
  );
  f.env.NODE_OPTIONS = `--require=${preload}`;
  failed(f.call('run', '--reviewer', 'fixture'), 'LEGACY_LOCK');
  assert.equal(readFileSync(lockFile(f), 'utf8'), '4242');
  assert.equal(f.load().calls.length, 0);
});
