import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { failed } from '../../helpers/run-deslop.ts'

test(
  'dirty work is refused in one line before any agent call and default branches are refused',
  t => {
    const f = createScratchRepo({ t: t })
    writeFileSync(
      join(
        f.root,
        'untracked',
      ),
      'dirty',
    )
    const result = f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    })
    assert.equal(
      result.stderr.trim(),
      'commit or stash your changes first',
    )
    assert.equal(
      f.load().calls.length,
      0,
    )
    rmSync(join(
      f.root,
      'untracked',
    ))
    f.git({
      args: [
        'switch',
        'main',
      ],
    })
    failed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
      code: 'BRANCH',
    })
  },
)
test(
  'work that becomes dirty before the lock is acquired is refused before review',
  t => {
    const f = createScratchRepo({ t: t })
    rmSync(join(
      f.bin,
      'git',
    ))
    writeFileSync(
      join(
        f.bin,
        'git',
      ),
      `#!/usr/bin/env node
const fs=require('node:fs'),cp=require('node:child_process');
const args=process.argv.slice(2),counter=${JSON.stringify(join(
  f.home,
  'status-count',
))};
if(args[0]==='status') {
  const count=fs.existsSync(counter)?Number(fs.readFileSync(counter))+1:1;
  fs.writeFileSync(counter,String(count));
  if(count===2)fs.writeFileSync('untracked','concurrent edit');
}
const result=cp.spawnSync(${JSON.stringify(f.gitBin)},args,{stdio:'inherit'});process.exit(result.status??1);
`,
      { mode: 0o755 },
    )
    const result = f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    })
    assert.notEqual(
      result.status,
      0,
    )
    assert.match(
      result.stderr,
      /commit or stash your changes first/,
    )
    assert.equal(
      f.load().calls.length,
      0,
    )
    assert.equal(
      readFileSync(
        join(
          f.root,
          'untracked',
        ),
        'utf8',
      ),
      'concurrent edit',
    )
    assert.equal(
      existsSync(join(
        f.root,
        '.deslop',
      )),
      false,
    )
  },
)
