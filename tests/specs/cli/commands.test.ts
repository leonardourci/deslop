import { test } from 'node:test'
import assert from 'node:assert/strict'
import { symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed, failed } from '../../helpers/run-deslop.ts'

test(
  'CLI help, version and equals options work and irrelevant options fail',
  t => {
    const f = createScratchRepo({ t: t })

    for (const args of [
      ['-h'],
      ['help'],
      ['--version'],
    ]) {
      passed({ result: f.call({ args: [...args] }) })
    }

    passed({
      result: f.call({
        args: [
          'run',
          '--base=main',
          '--reviewer=fixture',
        ],
      }),
    })
    assert.equal(
      f.call({
        args: [
          'status',
          '--base=x',
        ],
      }).status,
      1,
    )
  },
)
test(
  'installed executable symlinks invoke the command and removed flags are rejected',
  t => {
    const f = createScratchRepo({ t: t })
    const bin = join(
      f.home,
      'installed',
    )
    symlinkSync(
      fileURLToPath(new URL(
        '../../../bin/deslop.js',
        import.meta.url,
      )),
      bin,
    )
    passed({
      result: spawnSync(
        process.execPath,
        [
          bin,
          'shape',
        ],
        {
          cwd: f.home,
          env: f.env,
          encoding: 'utf8',
        },
      ),
    })
    failed({
      result: f.call({
        args: [
          'run',
          '--mode',
          'local',
        ],
      }),
      code: 'USAGE',
    })
    failed({
      result: f.call({
        args: [
          'run',
          '--decline',
          'R1:reason',
        ],
      }),
      code: 'USAGE',
    })
    failed({
      result: f.call({
        args: [
          'run',
          '--skip',
          'tests',
        ],
      }),
      code: 'USAGE',
    })
  },
)
