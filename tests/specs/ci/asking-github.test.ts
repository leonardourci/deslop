import type { TestContext } from 'node:test'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed } from '../../helpers/run-deslop.ts'
import { fastForwardCiWaits } from '../../helpers/fast-forward-ci-waits.ts'
import { githubAnswers } from '../../helpers/read-github-answers.ts'
import { started, until } from '../../helpers/watch-detached-run.ts'
import { successes } from '../../helpers/read-published-successes.ts'

const OK = 200
const UNCHANGED = 304
const FORBIDDEN = 403
const TOO_MANY_REQUESTS = 429
const FINISH_MINUTE = 10
const REFUSED_MINUTES = 50
const LONG_RUN_MINUTES = 40
const PULL_REQUEST = 7
const running = {
  id: 1,
  name: 'Tests',
  status: 'in_progress',
}
const success = {
  id: 1,
  name: 'Tests',
  status: 'completed',
  conclusion: 'success',
}

function waitingRun({
  t,
  state,
}: {
  t: TestContext
  state: Record<string, unknown>
}) {
  const f = createScratchRepo({ t })
  f.config.checkFixAttempts = 0
  f.configure()
  f.commit()
  f.push()
  fastForwardCiWaits({
    f,
    speed: 1,
  })
  f.save({
    value: {
      ...f.load(),
      ...state,
    },
  })
  const result = f.call({
    args: [
      'run',
      '--reviewer',
      'fixture',
    ],
  })

  return {
    f,
    result,
    refusals: githubAnswers({ f }).filter(({ status }) => [
      FORBIDDEN,
      TOO_MANY_REQUESTS,
    ].includes(status)),
  }
}

test(
  'a check that finishes is noticed at the next question, and unchanged answers are not counted',
  t => {
    const {
      f,
      result,
    } = waitingRun({
      t,
      state: {
        checks: [running],
        checksLater: [{
          minute: FINISH_MINUTE,
          checks: [success],
        }],
      },
    })
    passed({ result })
    const unchanged = Array(FINISH_MINUTE - 1).fill(UNCHANGED)
    const statuses = ({ read }: { read: string }) => githubAnswers({ f })
      .filter(({ url }) => url.includes(read))
      .map(({ status }) => status)
      .slice(
        0,
        FINISH_MINUTE + 1,
      )
    assert.deepEqual(
      statuses({ read: '/check-runs?' }),
      [
        OK,
        ...unchanged,
        OK,
      ],
    )
    assert.deepEqual(
      statuses({ read: '/statuses?' }),
      [
        OK,
        ...unchanged,
        UNCHANGED,
      ],
    )
  },
)

test(
  'a required status on the second page of answers counts',
  t => {
    const { result } = waitingRun({
      t,
      state: {
        checks: [],
        statuses: [{
          id: 2,
          context: 'Other',
          state: 'success',
        }],
        statusesPage2: [{
          id: 1,
          context: 'Tests',
          state: 'success',
        }],
      },
    })
    passed({ result })
  },
)

test('a new second page is followed when the first page is unchanged', t => {
  const { result } = waitingRun({
    t,
    state: {
      checks: [],
      statuses: [
        { id: 2, context: 'Other', state: 'success' },
      ],
      statusesPage2: [
        { id: 1, context: 'Tests', state: 'success' },
      ],
      statusesPage2After: 1,
    },
  })
  passed({ result })
})

for (const [
  title,
  refusal,
] of [
    [
      'the hourly limit',
      { status: FORBIDDEN },
    ],
    [
      'a 403 that names a wait',
      {
        status: FORBIDDEN,
        retryAfter: true,
      },
    ],
    [
      'a 429 that names a wait',
      {
        status: TOO_MANY_REQUESTS,
        retryAfter: true,
      },
    ],
  ] as const) {
  test(
    `${title} is waited out once and leaves the CI wait its full time`,
    t => {
      const {
        f,
        result,
        refusals,
      } = waitingRun({
        t,
        state: {
          refusal: {
            ...refusal,
            call: '/check-runs?',
            minutes: REFUSED_MINUTES,
          },
          checks: [],
          checksLater: [
            {
              minute: 1,
              checks: [running],
            },
            {
              minute: LONG_RUN_MINUTES,
              checks: [success],
            },
          ],
        },
      })
      passed({ result })
      assert.equal(
        refusals.length,
        1,
      )
      assert.match(
        result.stderr,
        /GitHub refused: rate limit; asking again at \d{4}-/,
      )
      assert.equal(
        f.runs()[0].published,
        true,
      )
    },
  )
}

test(
  'a refused pull request lookup still reviews against the pull request',
  t => {
    const {
      f,
      result,
    } = waitingRun({
      t,
      state: {
        refusal: {
          call: 'baseRefName',
          minutes: 2,
        },
        pr: {
          number: PULL_REQUEST,
          state: 'OPEN',
          baseRefName: 'main',
          body: 'Explain the change',
        },
      },
    })
    passed({ result })
    assert.equal(
      f.runs()[0].pr,
      PULL_REQUEST,
    )
  },
)

test(
  'a refused status is posted once GitHub answers again',
  t => {
    const {
      f,
      result,
      refusals,
    } = waitingRun({
      t,
      state: {
        refusal: {
          call: '--method',
          minutes: REFUSED_MINUTES,
        },
      },
    })
    passed({ result })
    assert.equal(
      refusals.length,
      1,
    )
    assert.equal(
      f.runs()[0].published,
      true,
    )
    assert.ok(successes({ f }).length)
  },
)

test(
  'deslop stop ends a run that is waiting out a refusal',
  { skip: process.platform === 'win32' },
  async t => {
    const f = createScratchRepo({ t })
    f.push()
    f.save({
      value: {
        ...f.load(),
        refusal: {
          call: '/check-runs?',
          minutes: REFUSED_MINUTES,
        },
      },
    })
    const {
      file,
      run,
    } = started({
      output: f.call({
        args: [
          'run',
          '--detach',
          '--reviewer',
          'fixture',
        ],
      }).stdout,
    })
    await until({
      directories: [
        f.home,
        dirname(file),
      ],
      signal: t.signal,
      condition: () => {
        assert.equal(
          run().status,
          'running',
          JSON.stringify(run()),
        )

        return existsSync(join(
          f.home,
          'gh-answers.log',
        )) && githubAnswers({ f }).some(({ status }) => status === FORBIDDEN)
      },
    })
    passed({ result: f.call({ args: ['stop'] }) })
    assert.equal(
      run().status,
      'stopped',
    )
  },
)
