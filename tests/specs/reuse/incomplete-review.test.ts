import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { failed, passed } from '../../helpers/run-deslop.ts'
import { note } from '../../helpers/read-proof-note.ts'

const REVIEWS_AFTER_A_RERUN = 2

const run = ({ f }: { f: ReturnType<typeof createScratchRepo> }) => f.call({
  args: [
    'run',
    '--reviewer',
    'codex',
  ],
})

test(
  'a passed note that names no complete review is not proof and is not reused',
  t => {
    const f = createScratchRepo({ t: t })
    passed({ result: run({ f }) })
    const head = f.git({
      args: [
        'rev-parse',
        'HEAD',
      ],
    })
    const {
      reviewedBy,
      ...older
    } = note({
      f,
      head,
    })
    assert.deepEqual(
      reviewedBy,
      {
        provider: 'codex',
        basis: 'opened: work.txt',
      },
    )
    f.git({
      args: [
        'notes',
        '--ref=deslop',
        'add',
        '-f',
        '-m',
        JSON.stringify(older),
        head,
      ],
    })
    assert.match(
      f.call({ args: ['status'] }).stdout,
      /marker: missing or stale/,
    )
    const rerun = run({ f })
    passed({ result: rerun })
    assert.doesNotMatch(
      rerun.stdout,
      /reused from/,
    )
    assert.equal(
      f.load().calls.length,
      REVIEWS_AFTER_A_RERUN,
    )
  },
)

test(
  'a run that ended while waiting for CI is reused only when its review was complete',
  t => {
    const f = createScratchRepo({ t: t })
    f.push()
    const state = f.load()
    state.checks[0].conclusion = 'action_required'
    f.save({ value: state })
    const ended = run({ f })
    failed({
      result: ended,
      code: 'CI_STATE',
    })
    const file = ended.stdout.match(/^details: (.+)$/m)[1]
    const {
      reviewedBy,
      ...older
    } = JSON.parse(readFileSync(
      file,
      'utf8',
    ))
    assert.deepEqual(
      reviewedBy,
      {
        provider: 'codex',
        basis: 'opened: work.txt',
      },
    )
    assert.ok(older.keptReview)
    writeFileSync(
      file,
      JSON.stringify(older),
    )
    f.save({
      value: {
        ...f.load(),
        checks: [
          {
            ...state.checks[0],
            conclusion: 'success',
          },
        ],
      },
    })
    const rerun = run({ f })
    passed({ result: rerun })
    assert.doesNotMatch(
      rerun.stdout,
      /reused from/,
    )
    assert.equal(
      f.load().calls.length,
      REVIEWS_AFTER_A_RERUN,
    )
  },
)
