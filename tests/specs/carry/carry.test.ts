import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed } from '../../helpers/run-deslop.ts'
import { mergeMain } from '../../helpers/merge-main.ts'
import { successes } from '../../helpers/read-published-successes.ts'

const PR = '7'
const SHORT_COMMIT = 7

const head = ({ f }: { f: ReturnType<typeof createScratchRepo> }) => f.git({
  args: [
    'rev-parse',
    'HEAD',
  ],
})

const publish = ({ f }: { f: ReturnType<typeof createScratchRepo> }) => {
  for (const ref of [
    'main:refs/heads/main',
    'change:refs/heads/change',
    `change:refs/pull/${PR}/head`,
  ]) {
    f.git({
      args: [
        'push',
        '--force',
        'origin',
        ref,
      ],
    })
  }
}

const carryAfter = ({
  t,
  change,
  reviewed = 'Reviewed by codex (gpt-6.1-terra), complete; checks passed',
  prepare,
  checks,
}: {
  t: TestContext
  change({ f }: { f: ReturnType<typeof createScratchRepo> }): void
  reviewed?: string
  prepare?({ f }: { f: ReturnType<typeof createScratchRepo> }): void
  checks?: {
    id: number
    name: string
    status: string
    conclusion: string
  }[]
}) => {
  const f = createScratchRepo({ t: t })
  prepare?.({ f })
  f.push()
  const first = head({ f })
  change({ f })
  publish({ f })
  const current = head({ f })
  f.save({
    value: {
      ...f.load(),
      ...(checks ? { checks } : {}),
      pr: {
        headRefOid: current,
        baseRefName: 'main',
        commits: [
          { oid: first },
          { oid: current },
        ],
      },
      statuses: reviewed ? [
        {
          context: 'deslop',
          state: 'success',
          description: reviewed,
        },
      ] : [],
    },
  })
  const result = f.call({
    args: [
      'carry',
      '--pr',
      PR,
    ],
  })
  passed({ result })

  return {
    f,
    first,
    current,
    result,
  }
}

test(
  'a merge of main carries the deslop status of the earlier head with the same changes',
  t => {
    const {
      f,
      first,
      current,
      result,
    } = carryAfter({
      t,
      change: ({ f }) => mergeMain({
        f,
        options: {
          file: 'other.txt',
          content: 'from main',
        },
      }),
    })
    assert.match(
      result.stdout,
      new RegExp(`carry: from ${first}`),
    )
    const posted = successes({ f })
    assert.equal(
      posted.length,
      1,
    )
    assert.ok(posted[0].some(arg => arg.endsWith(`/statuses/${current}`)))
    assert.ok(posted[0].includes(`description=Carried from ${first.slice(
      0,
      SHORT_COMMIT,
    )}: same changes, reviewed by codex (gpt-6.1-terra), complete; checks passed`))
  },
)

test(
  'a status that names no complete review carries nothing',
  t => {
    const {
      f,
      result,
    } = carryAfter({
      t,
      reviewed: 'Reviewed and checks passed',
      change: ({ f }) => mergeMain({
        f,
        options: {
          file: 'other.txt',
          content: 'from main',
        },
      }),
    })
    assert.match(
      result.stdout,
      /carry: none/,
    )
    assert.equal(
      successes({ f }).length,
      0,
    )
  },
)

test(
  'a failing check selected by a non-ASCII path prevents carry',
  t => {
    const {
      f,
      result,
    } = carryAfter({
      t,
      prepare: ({ f }) => {
        f.git({
          args: [
            'mv',
            'work.txt',
            'café.txt',
          ],
        })
        f.commit()
        f.config.kinds = [
          {
            name: 'accented',
            match: ['café.txt'],
            commands: [],
            checks: ['Tests'],
          },
          {
            name: 'other',
            match: ['**'],
            commands: [],
            checks: [],
          },
        ]
        f.configure()
        f.commit()
      },
      checks: [{
        id: 1,
        name: 'Tests',
        status: 'completed',
        conclusion: 'failure',
      }],
      change: ({ f }) => mergeMain({
        f,
        options: {
          file: 'other.txt',
          content: 'from main',
        },
      }),
    })
    assert.match(
      result.stdout,
      /CI not green/,
    )
    assert.equal(
      successes({ f }).length,
      0,
    )
  },
)

test(
  'a head whose own changes differ carries nothing',
  t => {
    const {
      f,
      result,
    } = carryAfter({
      t,
      change: ({ f }) => {
        writeFileSync(
          join(
            f.root,
            'work.txt',
          ),
          'good, and more',
        )
        f.commit()
      },
    })
    assert.match(
      result.stdout,
      /carry: none/,
    )
    assert.equal(
      successes({ f }).length,
      0,
    )
  },
)

test(
  'an earlier head without a passed deslop status carries nothing',
  t => {
    const {
      f,
      result,
    } = carryAfter({
      t,
      reviewed: '',
      change: ({ f }) => mergeMain({
        f,
        options: {
          file: 'other.txt',
          content: 'from main',
        },
      }),
    })
    assert.match(
      result.stdout,
      /carry: none/,
    )
    assert.equal(
      successes({ f }).length,
      0,
    )
  },
)
