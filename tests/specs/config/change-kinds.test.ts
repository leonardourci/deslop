import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed } from '../../helpers/run-deslop.ts'

test('each file takes its first matching kind; commands, CI checks and instructions are unioned', t => {
  const f = createScratchRepo({ t: t })
  writeFileSync(
    join(
      f.root,
      'review.md',
    ),
    'Repo-specific review',
  )
  f.config.commands = {
    tests: 'node check.cjs',
    lint: 'node -e ""',
    never: 'node -e "process.exit(1)"',
  }
  f.config.instructions = { code: 'review.md' }
  f.config.kinds = [
    {
      name: 'docs',
      match: ['**/*.md'],
      commands: [],
      checks: [],
      instructions: ['writing'],
    },
    {
      name: 'web',
      match: ['web/**'],
      commands: [
        'lint',
        'tests',
      ],
      checks: ['UI'],
    },
    {
      name: 'code',
      match: ['**'],
      commands: ['tests'],
      checks: ['Tests'],
    },
  ]
  f.configure()
  f.commit()
  f.git({
    args: [
      'branch',
      'review-base',
    ],
  })
  mkdirSync(join(
    f.root,
    'web',
  ))
  writeFileSync(
    join(
      f.root,
      'web',
      'app.js',
    ),
    'app',
  )
  writeFileSync(
    join(
      f.root,
      'old.js',
    ),
    'old',
  )
  writeFileSync(
    join(
      f.root,
      'new.md',
    ),
    'new',
  )
  f.commit()
  passed({
    result: f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
        '--base',
        'review-base',
      ],
    }),
  })
  assert.deepEqual(
    f.runs()[0].checks.map(check => check.name).sort(),
    [
      'lint',
      'tests',
    ],
  )
  assert.match(
    f.load().calls[0].prompt,
    /Repo-specific review/,
  )
  f.push()
  const s = f.load()
  s.checks = [
    'UI',
    'Tests',
  ].map((
    name,
    id,
  ) => ({
    id,
    name,
    status: 'completed',
    conclusion: 'success',
  }))
  f.save({ value: s })
  passed({
    result: f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
        '--base',
        'review-base',
      ],
    }),
  })
  assert.deepEqual(
    f.runs().at(-1).checks.map(check => check.name).sort(),
    [
      'Tests',
      'UI',
    ],
  )
})

test('a docs-only change runs no commands', t => {
  const f = createScratchRepo({ t: t })
  f.config.kinds.unshift({
    name: 'docs',
    match: ['**/*.md'],
    commands: [],
    checks: [],
  })
  f.configure()
  f.commit()
  f.git({
    args: [
      'branch',
      'review-base',
    ],
  })
  writeFileSync(
    join(
      f.root,
      'README.md',
    ),
    'words',
  )
  f.commit()
  passed({
    result: f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
        '--base',
        'review-base',
      ],
    }),
  })
  assert.deepEqual(
    f.runs()[0].checks,
    [],
  )
})
