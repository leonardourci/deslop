import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed } from '../../helpers/run-deslop.ts'

const REVIEW_AND_REPAIR_CALLS = 2

test(
  'CI waiting replaces local commands rather than running both',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.checkFixAttempts = 0
    f.configure()
    writeFileSync(
      join(
        f.root,
        'work.txt',
      ),
      'bad',
    )
    f.commit()
    f.push()
    const result = f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    })
    assert.equal(
      result.status,
      0,
      result.stdout + result.stderr,
    )
    const data = f.runs()[0]
    assert.deepEqual(
      data.checks.map(({
        name,
        ok,
      }) => ({
        name,
        ok,
      })),
      [
        {
          name: 'Tests',
          ok: true,
        },
      ],
    )
    assert.match(
      readFileSync(
        data.checks[0].log,
        'utf8',
      ),
      /Tests: success/,
    )
    assert.equal(
      f.call({ args: ['status'] }).status,
      0,
    )
  },
)
test(
  'successful CI checks do not prevent repairing another failed check',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.kinds[0].checks = [
      'Passed',
      'Tests',
    ]
    f.configure()
    f.commit()
    f.push()
    const success = {
      id: 1,
      name: 'Passed',
      status: 'completed',
      conclusion: 'success',
    }
    const s = f.load()
    s.checks = [
      success,
      {
        id: 2,
        name: 'Tests',
        status: 'completed',
        conclusion: 'failure',
      },
    ]
    s.actions = [
      {},
      {
        edit: 'fixed',
        checks: [
          success,
          {
            id: 3,
            name: 'Tests',
            status: 'completed',
            conclusion: 'success',
          },
        ],
      },
    ]
    f.save({ value: s })
    const r = f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    })
    assert.equal(
      r.status,
      0,
      r.stdout + r.stderr,
    )
    assert.equal(
      f.load().calls.length,
      REVIEW_AND_REPAIR_CALLS,
    )
    assert.equal(
      f.call({ args: ['status'] }).status,
      0,
    )
  },
)

for (const conclusion of [
  'skipped',
  'neutral',
  'cancelled',
  'action_required',
  'stale',
]) {
  test(
    `${conclusion} CI ends red without a fix call`,
    t => {
      const f = createScratchRepo({ t: t })
      f.push()
      const s = f.load()
      s.checks[0].conclusion = conclusion
      f.save({ value: s })
      assert.equal(
        f.call({
          args: [
            'run',
            '--reviewer',
            'fixture',
          ],
        }).status,
        1,
      )
      assert.equal(
        f.load().calls.length,
        1,
      )
    },
  )
}

test(
  'commit statuses count as exact-head CI checks',
  t => {
    const f = createScratchRepo({ t: t })
    f.push()
    const s = f.load()
    s.checks = []
    s.statuses = [
      {
        id: 1,
        context: 'Tests',
        state: 'success',
      },
    ]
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
    assert.deepEqual(
      f.runs()[0].checks.map(c => [
        c.name,
        c.ok,
      ]),
      [[
        'Tests',
        true,
      ]],
    )
  },
)
test(
  'a failed remote lookup is reported when local commands replace CI',
  t => {
    const f = createScratchRepo({ t: t })
    f.push()
    f.git({
      args: [
        'remote',
        'set-url',
        'origin',
        join(
          f.home,
          'absent-remote',
        ),
      ],
    })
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
      /origin unreachable; ran local commands/,
    )
  },
)
