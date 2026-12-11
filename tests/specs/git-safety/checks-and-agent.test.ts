import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { failed } from '../../helpers/run-deslop.ts'

test(
  'checks cannot change configured hooks or enable an existing hook',
  t => {
    const f = createScratchRepo({ t: t })
    const hooks = join(
      f.home,
      'custom-hooks',
    )
    mkdirSync(hooks)
    const hook = join(
      hooks,
      'pre-commit',
    )
    writeFileSync(
      hook,
      '#!/bin/sh\nexit 0\n',
      { mode: 0o644 },
    )
    f.git({
      args: [
        'config',
        'core.hooksPath',
        hooks,
      ],
    })
    const operation = `require('node:fs').writeFileSync(${JSON.stringify(hook)}, 'changed')`
    const helper = join(
      f.home,
      'change-hook.cjs',
    )
    writeFileSync(
      helper,
      operation,
    )
    f.config.commands.tests = `node ${JSON.stringify(helper)}`
    f.configure()
    f.commit()
    failed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
      code: 'CHECK_GIT',
    })
    assert.deepEqual(
      f.runs()[0].commits,
      [],
    )
    assert.equal(
      f.call({ args: ['status'] }).status,
      1,
    )
  },
)
test(
  'checks cannot create worktree-specific git config after it is enabled',
  t => {
    const f = createScratchRepo({ t: t })
    f.git({
      args: [
        'config',
        'extensions.worktreeConfig',
        'true',
      ],
    })
    f.config.commands.tests = 'git config --worktree core.fileMode false'
    f.configure()
    f.commit()
    failed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
      code: 'CHECK_GIT',
    })
    assert.deepEqual(
      f.runs()[0].commits,
      [],
    )
    assert.equal(
      f.call({ args: ['status'] }).status,
      1,
    )
  },
)
test(
  'checks cannot switch to the default branch at the same commit',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.commands.tests = 'git branch -f main HEAD && git switch main'
    f.configure()
    f.commit()
    const result = f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    })
    failed({
      result: result,
      code: 'CHECK_GIT',
    })
    assert.equal(
      f.runs()[0].verdict,
      'failed',
    )
    assert.deepEqual(
      f.runs()[0].commits,
      [],
    )
    assert.equal(
      f.call({ args: ['status'] }).status,
      1,
    )
    assert.equal(
      f.load().github.some(args => args.includes('--method')),
      false,
    )
  },
)
test(
  'checks changing this checkout index are refused without proof',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.commands.tests = 'git rm --cached work.txt'
    f.configure()
    f.commit()
    failed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
      code: 'CHECK_GIT',
    })
    assert.equal(
      f.runs()[0].verdict,
      'failed',
    )
    assert.equal(
      f.call({ args: ['status'] }).status,
      1,
    )
  },
)
test(
  'an agent trying to commit is detected and cannot receive a marker or push',
  t => {
    const f = createScratchRepo({ t: t })
    const s = f.load()
    s.actions = [{ git: true }]
    f.save({ value: s })
    failed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
      code: 'AGENT_GIT',
    })
    assert.equal(
      f.runs()[0].verdict,
      'failed',
    )
    assert.equal(
      f.runs()[0].commits.length,
      0,
    )
    assert.equal(
      f.call({ args: ['status'] }).status,
      1,
    )
    assert.equal(
      f.load().github.some(args => args.includes('--method')),
      false,
    )
  },
)
test(
  'a concurrent HEAD change between final checks and proof cannot receive a marker',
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
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const args=process.argv.slice(2), real=${JSON.stringify(f.gitBin)}, root=${JSON.stringify(f.root)}, counter=${JSON.stringify(join(
  f.home,
  'statuses-after-checks',
))}, repos=${JSON.stringify(join(
  f.home,
  '.deslop',
  'repos',
))};
if(args[0]==='status') { const reviews=fs.existsSync(repos)&&path.join(repos,fs.readdirSync(repos)[0],'reviews','change'); if(reviews&&fs.existsSync(reviews)) { const names=fs.readdirSync(reviews).filter(name=>name.endsWith('.json')); const record=names[0]&&path.join(reviews,names[0]); const text=record?fs.readFileSync(record,'utf8'):''; if(text.startsWith('{')&&JSON.parse(text).checks.some(check=>check.ok)) { if(!fs.existsSync(counter)){fs.writeFileSync(counter,'changed');cp.execFileSync(real,['commit','--allow-empty','-m','concurrent commit'],{cwd:root});} } } }
const result=cp.spawnSync(real,args,{stdio:'inherit'});process.exit(result.status??1);
`,
      { mode: 0o755 },
    )
    failed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
      code: 'HEAD_CHANGED',
    })
    assert.equal(
      f.runs()[0].verdict,
      'failed',
    )
    assert.equal(
      f.call({ args: ['status'] }).status,
      1,
    )
  },
)

test(
  'worktree config enabled with any true spelling is guarded',
  t => {
    const f = createScratchRepo({ t: t })
    f.git({
      args: [
        'config',
        'extensions.worktreeConfig',
        'yes',
      ],
    })
    f.config.commands.tests = 'git config --worktree unrelated.value changed'
    f.configure()
    f.commit()
    failed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
      code: 'CHECK_GIT',
    })
  },
)
