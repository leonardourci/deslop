import type { TestContext } from 'node:test'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed } from '../../helpers/run-deslop.ts'
import { fastForwardCiWaits } from '../../helpers/fast-forward-ci-waits.ts'

const LOOKUP_WHILE_WAITING = 2
const success = {
  id: 1,
  name: 'Tests',
  status: 'completed',
  conclusion: 'success',
}

function pushedRepo({ t }: { t: TestContext }) {
  const f = createScratchRepo({ t: t })
  f.config.checkFixAttempts = 0
  f.configure()
  f.commit()
  f.push()
  fastForwardCiWaits({ f: f })

  return f
}

const ciLog = ({ f }: { f: ReturnType<typeof createScratchRepo> }) => readFileSync(
  f.runs()[0].checks[0].log,
  'utf8',
)

for (const [
  title,
  checks,
  state,
] of [
    [
      'the newest run of a name decides, so a rerun in progress is not green',
      [
        success,
        {
          id: 2,
          name: 'Tests',
          status: 'in_progress',
        },
      ],
      /Tests: in_progress/,
    ],
    [
      'a CI check that never appears is never a pass',
      [],
      /Tests: missing/,
    ],
  ] as const) {
  test(
    title,
    t => {
      const f = pushedRepo({ t: t })
      const s = f.load()
      s.checks = checks
      f.save({ value: s })
      const result = f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      })
      assert.equal(
        result.status,
        1,
        result.stdout + result.stderr,
      )
      assert.match(
        ciLog({ f: f }),
        state,
      )
      assert.equal(
        f.call({ args: ['status'] }).status,
        1,
      )
    },
  )
}

for (const state of [
  'failure',
  'pending',
]) {
  test(
    `a same-name commit status ${state} is not hidden by a successful check run`,
    t => {
      const f = pushedRepo({ t: t })
      const s = f.load()
      s.statuses = [
        {
          id: 3,
          context: 'Tests',
          state,
        },
        {
          id: 1,
          context: 'Tests',
          state: 'success',
        },
      ]
      f.save({ value: s })
      const result = f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      })
      assert.equal(
        result.status,
        1,
        result.stdout + result.stderr,
      )
      assert.deepEqual(
        f.runs()[0].checks.map(check => check.ok),
        [
          true,
          false,
        ],
      )
    },
  )
}

test(
  'a transient check-runs error is retried',
  t => {
    const f = pushedRepo({ t: t })
    const s = f.load()
    s.transientPoll = true
    f.save({ value: s })
    passed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
    })
  },
)

for (const persistent of [
  false,
  true,
]) {
  test(
    `repository lookup ${persistent ? 'outages end with a local hint' : 'failures are retried'} during CI waiting`,
    t => {
      const f = pushedRepo({ t: t })
      const s = f.load()
      s.repoOutage = persistent ? 'always' : LOOKUP_WHILE_WAITING
      f.save({ value: s })
      const result = f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      })

      if (!persistent) {
        passed({ result: result })

        return
      }

      assert.equal(
        result.status,
        1,
        result.stdout,
      )
      assert.match(
        result.stderr,
        /GitHub unreachable; rerun with --local/,
      )
      assert.match(
        result.stderr,
        /HTTP 502/,
      )
    },
  )
}

for (const conclusion of [
  'success',
  'failure',
]) {
  test(`a newer cancelled duplicate does not hide a ${conclusion} on the same commit`, t => {
    const f = pushedRepo({ t })
    f.save({
      value: {
        ...f.load(),
        checks: [
          {
            ...success,
            conclusion: conclusion === 'success' ? 'failure' : 'success',
          },
          {
            ...success,
            id: 2,
            conclusion,
          },
          {
            id: 3,
            name: 'Tests',
            status: 'completed',
            conclusion: 'cancelled',
          },
        ],
      },
    })
    const result = f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    })
    assert.equal(
      result.status,
      conclusion === 'success' ? 0 : 1,
      result.stdout + result.stderr,
    )
    assert.match(
      ciLog({ f }),
      new RegExp(`Tests: ${conclusion}`),
    )
    assert.equal(
      f.runs()[0].checks[0].pending,
      undefined,
    )
    assert.equal(
      f.runs()[0].checks[0].ok,
      conclusion === 'success',
    )
  })
}
