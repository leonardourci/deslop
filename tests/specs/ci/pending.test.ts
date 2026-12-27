import type { TestContext } from 'node:test'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { failed, passed } from '../../helpers/run-deslop.ts'
import { fastForwardCiWaits } from '../../helpers/fast-forward-ci-waits.ts'
import { successes } from '../../helpers/read-published-successes.ts'

const FIRST_JOB_MINUTES = 12
const REPLACED_AFTER_MINUTES = 2
const TWO_HOURS_MS = 7_200_000

const queued = {
  id: 1,
  name: 'Scope',
  status: 'queued',
}

const success = ({
  id,
  name,
}: {
  id: number
  name: string
}) => ({
  id,
  name,
  status: 'completed',
  conclusion: 'success',
})

function pushedRepo({
  t,
  state,
  asleepMs,
  speed = 10,
}: {
  t: TestContext
  state: object
  asleepMs?: number
  speed?: number
}) {
  const f = createScratchRepo({ t: t })
  f.config.kinds[0].checks = [
    'Scope',
    'Tests',
  ]
  f.configure()
  f.commit()
  f.push()
  fastForwardCiWaits({
    f,
    speed,
    asleepMs,
  })
  f.save({
    value: {
      ...f.load(),
      ...state,
    },
  })

  return f
}

const run = ({ f }: { f: ReturnType<typeof createScratchRepo> }) => f.call({
  args: [
    'run',
    '--reviewer',
    'fixture',
  ],
})

const statuses = ({ f }: { f: ReturnType<typeof createScratchRepo> }) =>
  f.load().github.flat().filter(arg => /^(state|description)=/.test(arg))

test(
  'a check that only appears after another one finishes is waited for',
  t => {
    const f = pushedRepo({
      t,
      state: {
        checks: [queued],
        checksLater: [
          {
            minute: FIRST_JOB_MINUTES,
            checks: [
              success({
                id: 1,
                name: 'Scope',
              }),
              success({
                id: 2,
                name: 'Tests',
              }),
            ],
          },
        ],
      },
    })
    passed({ result: run({ f }) })
  },
)

test(
  'checks are still waited for after the computer slept for two hours',
  t => {
    const f = pushedRepo({
      t,
      asleepMs: TWO_HOURS_MS,
      state: {
        checks: [queued],
        checksLater: [
          {
            minute: FIRST_JOB_MINUTES,
            checks: [
              success({
                id: 1,
                name: 'Scope',
              }),
              success({
                id: 2,
                name: 'Tests',
              }),
            ],
          },
        ],
      },
    })
    passed({ result: run({ f }) })
  },
)

test(
  'a cancelled check is followed to the run that replaces it',
  t => {
    const f = pushedRepo({
      t,
      state: {
        checks: [
          success({
            id: 1,
            name: 'Scope',
          }),
          {
            id: 2,
            name: 'Tests',
            status: 'completed',
            conclusion: 'cancelled',
          },
        ],
        checksLater: [
          {
            minute: REPLACED_AFTER_MINUTES,
            checks: [
              success({
                id: 1,
                name: 'Scope',
              }),
              success({
                id: 3,
                name: 'Tests',
              }),
            ],
          },
        ],
      },
    })
    passed({ result: run({ f }) })
  },
)

test(
  'a cancelled check can be replaced after another job on the commit finishes',
  t => {
    const f = pushedRepo({
      t,
      state: {
        checks: [
          success({
            id: 1,
            name: 'Scope',
          }),
          {
            id: 2,
            name: 'Tests',
            status: 'completed',
            conclusion: 'cancelled',
          },
          {
            id: 3,
            name: 'Other job',
            status: 'queued',
          },
        ],
        checksLater: [{
          minute: FIRST_JOB_MINUTES,
          checks: [
            success({
              id: 1,
              name: 'Scope',
            }),
            success({
              id: 4,
              name: 'Tests',
            }),
            success({
              id: 3,
              name: 'Other job',
            }),
          ],
        }],
      },
    })
    passed({ result: run({ f }) })
  },
)

for (const {
  name,
  checks,
  waiting,
} of [
    {
      name: 'still queued when the wait ends',
      checks: [queued],
      waiting: 'Scope (queued), Tests (waiting)',
    },
    {
      name: 'cancelled and never replaced',
      checks: [
        success({
          id: 1,
          name: 'Scope',
        }),
        {
          id: 2,
          name: 'Tests',
          status: 'completed',
          conclusion: 'cancelled',
        },
      ],
      waiting: 'Tests (cancelled)',
    },
  ]) {
  test(
    `checks ${name} leave a pending status that the next run turns green without a review`,
    t => {
      const f = pushedRepo({
        t,
        state: { checks },
      })
      const ended = run({ f })
      failed({
        result: ended,
        code: 'CI_PENDING',
      })
      assert.ok(ended.stderr.includes(`: ${waiting}. Nothing failed.`))
      assert.match(
        ended.stdout,
        /^verdict: pending\n(?:.*\n)*check: Tests pending$/m,
      )
      assert.deepEqual(
        statuses({ f }),
        [
          'state=pending',
          'description=Review complete, checks still running',
        ],
      )
      f.save({
        value: {
          ...f.load(),
          checks: [
            success({
              id: 4,
              name: 'Scope',
            }),
            success({
              id: 5,
              name: 'Tests',
            }),
          ],
        },
      })
      const rerun = run({ f })
      passed({ result: rerun })
      assert.match(
        rerun.stdout,
        /cost: 0 agent calls/,
      )
      assert.equal(
        f.load().calls.length,
        1,
      )
      assert.equal(
        successes({ f }).length,
        1,
      )
    },
  )
}

test('a configured CI wait limit expires queued checks and a later run can recover', t => {
  const f = pushedRepo({
    t,
    speed: 1,
    state: {
      checks: [queued],
      checksLater: [{
        minute: REPLACED_AFTER_MINUTES,
        checks: [
          success({
            id: 1,
            name: 'Scope',
          }),
          success({
            id: 2,
            name: 'Tests',
          }),
        ],
      }],
    },
  })
  f.config.ciTimeoutMinutes = 1
  f.configure()
  f.commit()
  f.git({
    args: [
      'push',
      'origin',
      'HEAD',
    ],
  })
  failed({
    result: run({ f }),
    code: 'CI_PENDING',
  })
  assert.equal(
    f.load().calls.length,
    1,
  )
  f.save({
    value: {
      ...f.load(),
      checks: [
        success({
          id: 1,
          name: 'Scope',
        }),
        success({
          id: 2,
          name: 'Tests',
        }),
      ],
    },
  })
  passed({ result: run({ f }) })
  assert.equal(
    f.load().calls.length,
    1,
  )
})
