import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { failed, passed } from '../../helpers/run-deslop.ts'
import { writeMachineSettings } from '../../helpers/write-machine-settings.ts'

const OVERFLOW_DELAY = 2_147_483_648
const MILLISECONDS_PER_MINUTE = 60_000
const MAXIMUM_DELAY = 2_147_483_647

test('an invalid repo config is refused before any agent call', t => {
  const f = createScratchRepo({ t: t })
  const valid = structuredClone(f.config)
  const [kind] = valid.kinds

  for (const [
    change,
    message,
  ] of [
      [
        { mode: 'local' },
        /unsupported/,
      ],
      [
        { checkFixAttempts: -1 },
        /nonnegative/,
      ],
      [
        { instructions: { code: 'missing' } },
        /Missing instructions/,
      ],
      [
        { publishLocal: 'yes' },
        /publishLocal must be boolean/,
      ],
      [
        {
          kinds: [{
            ...kind,
            ciRequired: 'yes',
          }],
        },
        /ciRequired must be boolean/,
      ],
      [
        {
          kinds: [{
            ...kind,
            ciRequired: true,
            checks: [],
          }],
        },
        /ciRequired needs CI checks/,
      ],
      [
        {
          kinds: [{
            ...kind,
            try: 'browser',
          }],
        },
        /try must be none, code or ui/,
      ],
      [
        { tryNotes: '' },
        /tryNotes must be a nonempty string/,
      ],
      [
        { tryNotes: 5 },
        /tryNotes must be a nonempty string/,
      ],
      [
        { tryPaths: 'public' },
        /tryPaths must list paths inside the repository/,
      ],
      [
        { tryPaths: ['../other'] },
        /tryPaths must list paths inside the repository/,
      ],
      [
        { testLayout: { specs: [] } },
        /testLayout takes nonempty/,
      ],
      [
        { testLayout: { spec: ['x'] } },
        /testLayout takes nonempty/,
      ],
      [
        { testLayout: true },
        /testLayout takes nonempty/,
      ],
      [
        { mops: { base: 'sometimes' } },
        /Mop base must be/,
      ],
      [
        { mops: { react: 'on' } },
        /Unknown mop/,
      ],
      [
        { maxLines: 0 },
        /maxLines must be/,
      ],
      [
        { maxLines: 1.5 },
        /maxLines must be/,
      ],
      [
        { comments: 'relaxed' },
        /comments must be/,
      ],
      [
        { logging: true },
        /logging must be/,
      ],
      [
        { agentTimeoutMinutes: 0 },
        /agentTimeoutMinutes/,
      ],
      [
        { commandTimeoutMinutes: 30 },
        /commandTimeoutMinutes must map command names to minutes/,
      ],
      [
        { commandTimeoutMinutes: { tests: 0 } },
        /commandTimeoutMinutes\["tests"\] must be a positive number/,
      ],
      [
        { commandTimeoutMinutes: { browser: 30 } },
        /commandTimeoutMinutes names an unknown command: browser/,
      ],
      [
        { agentTimeoutMinutes: -1 },
        /agentTimeoutMinutes/,
      ],
      [
        { agentTimeoutMinutes: null },
        /agentTimeoutMinutes/,
      ],
      [
        { agentTimeoutMinutes: '45' },
        /agentTimeoutMinutes/,
      ],
      [
        { agentTimeoutMinutes: OVERFLOW_DELAY / MILLISECONDS_PER_MINUTE },
        /agentTimeoutMinutes/,
      ],
    ] as const) {
    writeFileSync(join(
      f.root,
      'deslop.config.json',
    ), JSON.stringify({
      ...valid,
      ...change,
    }))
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
      code: 'CONFIG',
    })
    assert.match(
      result.stderr,
      message,
    )
  }

  assert.equal(
    f.load().calls.length,
    0,
  )
})

test('invalid machine timeouts are refused and the largest repo timeout is accepted', t => {
  const f = createScratchRepo({ t: t })

  for (const minutes of [
    0,
    -1,
    null,
    '45',
    OVERFLOW_DELAY / MILLISECONDS_PER_MINUTE,
  ]) {
    writeMachineSettings({
      f: f,
      settings: { agentTimeoutMinutes: minutes },
    })
    const result = f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    })
    failed({
      result: result,
      code: 'CONFIG',
    })
    assert.match(
      result.stderr,
      /agentTimeoutMinutes/,
    )
  }

  writeMachineSettings({
    f: f,
    settings: {},
  })
  f.config.agentTimeoutMinutes = MAXIMUM_DELAY / MILLISECONDS_PER_MINUTE
  f.configure()
  f.commit()
  passed({
    result: f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    }),
  })
})
