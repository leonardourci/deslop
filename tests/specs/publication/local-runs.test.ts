import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed } from '../../helpers/run-deslop.ts'
import { successes } from '../../helpers/read-published-successes.ts'

const SUCCESS_PUBLICATIONS = 2

for (const publishLocal of [
  false,
  true,
]) {
  test(
    `local success publication is ${publishLocal ? 'enabled' : 'disabled by default'}`,
    t => {
      const f = createScratchRepo({ t: t })

      if (publishLocal) {
        f.config.publishLocal = true
        f.configure()
        f.commit()
      }

      f.push()
      const s = f.load()
      s.checks[0].conclusion = 'failure'
      f.save({ value: s })
      const r = f.call({
        args: [
          'run',
          '--local',
          '--reviewer',
          'fixture',
        ],
      })
      passed({ result: r })
      passed({ result: f.call({ args: ['status'] }) })
      assert.equal(
        successes({ f: f }).length,
        publishLocal ? 1 : 0,
      )

      if (!publishLocal) {
        assert.match(
          r.stdout,
          /local publication.*disabled/i,
        )
      }

      const publish = f.call({
        args: [
          'status',
          '--publish',
        ],
      })
      assert.equal(
        publish.status,
        publishLocal ? 0 : 1,
      )
      assert.equal(
        successes({ f: f }).length,
        publishLocal ? SUCCESS_PUBLICATIONS : 0,
      )
    },
  )
}

test(
  'status publication validates CI on the exact local-proof commit',
  t => {
    const f = createScratchRepo({ t: t })
    f.push()
    passed({
      result: f.call({
        args: [
          'run',
          '--local',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    assert.equal(
      successes({ f: f }).length,
      0,
    )
    passed({
      result: f.call({
        args: [
          'status',
          '--publish',
        ],
      }),
    })
    assert.equal(
      successes({ f: f }).length,
      1,
    )
    const head = f.git({
      args: [
        'rev-parse',
        'HEAD',
      ],
    })
    assert.ok(
      f
        .load()
        .github.some(args =>
          args.includes(
            `repos/example/project/commits/${head}/check-runs?per_page=100`,
          )),
    )
  },
)
test(
  'status --publish cannot bypass ciRequired after CI turns red',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.publishLocal = true
    f.config.kinds[0].ciRequired = true
    f.configure()
    f.commit()
    f.push()
    passed({
      result: f.call({
        args: [
          'run',
          '--local',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    const count = successes({ f: f }).length
    const s = f.load()
    s.checks[0].conclusion = 'failure'
    f.save({ value: s })
    const r = f.call({
      args: [
        'status',
        '--publish',
      ],
    })
    assert.equal(
      r.status,
      1,
    )
    assert.match(
      r.stdout,
      /CI not green/,
    )
    assert.equal(
      successes({ f: f }).length,
      count,
    )
  },
)
test(
  'status publication preserves the explicit review base check selection',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.kinds = [
      {
        name: 'docs',
        match: ['*.md'],
        commands: [],
        checks: ['Docs'],
      },
      f.config.kinds[0],
    ]
    f.configure()
    f.commit()
    f.push()
    f.git({
      args: [
        'branch',
        'parent',
      ],
    })
    writeFileSync(
      join(
        f.root,
        'README.md',
      ),
      'docs',
    )
    f.commit()
    f.git({
      args: [
        'push',
        'origin',
        'HEAD:refs/heads/change',
      ],
    })
    const s = f.load()
    s.checks = [
      {
        id: 1,
        name: 'Docs',
        status: 'completed',
        conclusion: 'success',
      },
    ]
    f.save({ value: s })
    passed({
      result: f.call({
        args: [
          'run',
          '--base',
          'parent',
          '--local',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    passed({
      result: f.call({
        args: [
          'status',
          '--publish',
        ],
      }),
    })
    assert.equal(
      successes({ f: f }).length,
      1,
    )
  },
)

for (const state of [
  'failure',
  'pending',
]) {
  test(
    `same-name status ${state} blocks publication despite a successful check run`,
    t => {
      const f = createScratchRepo({ t: t })
      f.push()
      passed({
        result: f.call({
          args: [
            'run',
            '--local',
            '--reviewer',
            'fixture',
          ],
        }),
      })
      const s = f.load()
      s.statuses = [{
        id: 1,
        context: 'Tests',
        state,
      }]
      f.save({ value: s })
      const result = f.call({
        args: [
          'status',
          '--publish',
        ],
      })
      assert.equal(
        result.status,
        1,
        result.stdout + result.stderr,
      )
      assert.match(
        result.stdout,
        /CI not green/,
      )
      assert.equal(
        successes({ f: f }).length,
        0,
      )
    },
  )
}

test(
  'CI and publication use origin instead of an inherited gh default',
  t => {
    const f = createScratchRepo({ t: t })
    f.push()
    const s = f.load()
    s.defaultRepo = 'wrong/project'
    s.origin = f.git({
      args: [
        'remote',
        'get-url',
        'origin',
      ],
    })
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
    const calls = f.load().github
    assert.ok(calls.some(args => args.includes('repos/example/project/commits/' + f.git({
      args: [
        'rev-parse',
        'HEAD',
      ],
    }) + '/check-runs?per_page=100')))
    assert.ok(calls.some(args => args.includes('repos/example/project/statuses/' + f.git({
      args: [
        'rev-parse',
        'HEAD',
      ],
    }))))
    assert.ok(calls.filter(args => args[0] === 'repo').every(args => args[2] === s.origin))
  },
)
