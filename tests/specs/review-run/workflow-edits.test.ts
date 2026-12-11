import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed } from '../../helpers/run-deslop.ts'

test(
  'workflow changes in check repairs appear in the summary',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.checkFixAttempts = 2
    f.configure()
    writeFileSync(
      join(
        f.root,
        'work.txt',
      ),
      'bad',
    )
    mkdirSync(
      join(
        f.root,
        '.github',
        'workflows',
      ),
      { recursive: true },
    )
    writeFileSync(
      join(
        f.root,
        '.github',
        'workflows',
        'test.yml',
      ),
      'original',
    )
    f.commit()
    const s = f.load()
    s.actions = [
      {},
      {
        edit: 'still bad',
        files: { '.github/workflows/test.yml': 'workflow' },
      },
      { edit: 'good' },
    ]
    f.save({ value: s })
    const r = f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    })
    passed({ result: r })
    assert.match(
      r.stdout,
      /workflows: .github\/workflows\/test.yml/,
    )
  },
)
test(
  'workflow changes in the initial review appear in the summary and run record',
  t => {
    const f = createScratchRepo({ t: t })
    mkdirSync(
      join(
        f.root,
        '.github',
        'workflows',
      ),
      { recursive: true },
    )
    writeFileSync(
      join(
        f.root,
        '.github',
        'workflows',
        'test.yml',
      ),
      'original',
    )
    f.commit()
    const s = f.load()
    s.actions = [{ files: { '.github/workflows/test.yml': 'workflow' } }]
    f.save({ value: s })
    const result = f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    })
    passed({ result: result })
    assert.match(
      result.stdout,
      /workflows: .github\/workflows\/test.yml/,
    )
    assert.deepEqual(
      f.runs()[0].workflowEdits,
      ['.github/workflows/test.yml'],
    )
  },
)
