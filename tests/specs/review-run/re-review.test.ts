import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed } from '../../helpers/run-deslop.ts'

const REVIEW_AND_REREVIEW_CALLS = 2
const REVIEW_AND_CHECK_REPAIR_CALLS = 3

test(
  'a second review runs only when asked and only after the first one edited files',
  t => {
    const f = createScratchRepo({ t: t })
    const s = f.load()
    s.actions = [
      {
        files: {
          'check.cjs': `${readFileSync(
            join(
              f.root,
              'check.cjs',
            ),
            'utf8',
          )}\n`,
        },
      },
      {},
    ]
    f.save({ value: s })
    passed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
          '--re-review',
        ],
      }),
    })
    const calls = f.load().calls
    assert.equal(
      calls.length,
      REVIEW_AND_REREVIEW_CALLS,
    )
    assert.match(
      calls[1].prompt,
      /This is a second review/,
    )
    assert.deepEqual(
      f.runs()[0].cost.calls.map(call => call.call),
      [
        'review',
        're-review',
      ],
    )
    f.config.reReview = true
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
    assert.equal(
      f.load().calls.length,
      REVIEW_AND_CHECK_REPAIR_CALLS,
    )
  },
)
