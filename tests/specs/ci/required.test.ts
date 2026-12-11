import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { failed, passed } from '../../helpers/run-deslop.ts'
import { successes } from '../../helpers/read-published-successes.ts'

const REVIEW_AND_REPAIR_CALLS = 2

for (const publishLocal of [
  false,
  true,
]) {
  test(
    `ciRequired still checks CI under --local with publishLocal=${publishLocal}`,
    t => {
      const f = createScratchRepo({ t: t })
      f.config.publishLocal = publishLocal
      f.config.kinds[0].ciRequired = true
      f.config.checkFixAttempts = 0
      f.configure()
      f.commit()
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
      assert.equal(
        r.status,
        1,
        r.stdout + r.stderr,
      )
      assert.equal(
        f.call({ args: ['status'] }).status,
        1,
      )
      assert.equal(
        successes({ f: f }).length,
        0,
      )
      assert.deepEqual(
        f.runs()[0].checks.map(c => c.name),
        [
          'tests',
          'Tests',
        ],
      )
    },
  )
}

test(
  'ciRequired local fixes stay local and publish nothing until pushed',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.publishLocal = true
    f.config.kinds[0].ciRequired = true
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
    const remote = f.git({
      args: [
        'rev-parse',
        'HEAD',
      ],
    })
    const s = f.load()
    s.actions = [{ edit: 'good' }]
    f.save({ value: s })
    const r = f.call({
      args: [
        'run',
        '--local',
        '--reviewer',
        'fixture',
      ],
    })
    assert.equal(
      r.status,
      1,
    )
    assert.match(
      r.stderr,
      /push.*rerun/i,
    )
    assert.notEqual(
      f.git({
        args: [
          'rev-parse',
          'HEAD',
        ],
      }),
      remote,
    )
    assert.equal(
      f.git({
        args: [
          'ls-remote',
          'origin',
          'refs/heads/change',
        ],
      }).split(/\s/)[0],
      remote,
    )
    assert.equal(
      f.load().github.some(args => args.includes('--method')),
      false,
    )
    assert.equal(
      f.call({ args: ['status'] }).status,
      1,
    )
  },
)
test(
  'pushed ciRequired runs repair local failures before waiting for CI',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.kinds[0].ciRequired = true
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
    const state = f.load()
    state.actions = [
      {},
      { edit: 'good' },
    ]
    f.save({ value: state })
    passed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    const calls = f.load().calls
    assert.equal(
      calls.length,
      REVIEW_AND_REPAIR_CALLS,
    )
    assert.match(
      calls[1].prompt,
      /FAIL work/,
    )
    assert.deepEqual(
      f.runs()[0].checks.map(check => [
        check.name,
        check.ok,
      ]),
      [
        [
          'tests',
          false,
        ],
        [
          'tests',
          true,
        ],
        [
          'Tests',
          true,
        ],
      ],
    )
  },
)
test(
  'only ciRequired kinds are checked alongside local commands',
  t => {
    const f = createScratchRepo({ t: t })
    writeFileSync(
      join(
        f.root,
        'optional.txt',
      ),
      'optional',
    )
    f.config.kinds = [
      {
        name: 'optional',
        match: ['optional.txt'],
        commands: [],
        checks: ['Optional'],
      },
      {
        ...f.config.kinds[0],
        ciRequired: true,
      },
    ]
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
    assert.deepEqual(
      f.runs()[0].checks.map(c => c.name),
      [
        'tests',
        'Tests',
      ],
    )
    assert.equal(
      successes({ f: f }).length,
      0,
    )
  },
)
test(
  'unpushed required CI ends red even when local publication is enabled',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.publishLocal = true
    f.config.kinds[0].ciRequired = true
    f.configure()
    f.commit()
    const r = f.call({
      args: [
        'run',
        '--local',
        '--reviewer',
        'fixture',
      ],
    })
    assert.equal(
      r.status,
      1,
    )
    assert.match(
      r.stderr,
      /push.*rerun/i,
    )
    assert.equal(
      f.call({ args: ['status'] }).status,
      1,
    )
    assert.equal(
      successes({ f: f }).length,
      0,
    )
  },
)

for (const passName of [
  'initial',
  'proof',
]) {
  test(
    `${passName} local failures resume repair before required CI`,
    t => {
      const f = createScratchRepo({ t: t })
      f.config.kinds[0].ciRequired = true

      if (passName === 'proof') {
        writeFileSync(
          join(
            f.root,
            'format.cjs',
          ),
          "const fs=require('node:fs');if(fs.existsSync('formatted.txt') && !fs.existsSync('failed-once.txt')){fs.writeFileSync('work.txt','bad');fs.writeFileSync('failed-once.txt','yes')}fs.writeFileSync('formatted.txt','formatted')",
        )
        f.config.commands.format = 'node format.cjs'
        f.config.kinds[0].commands = [
          'format',
          'tests',
        ]
      }

      writeFileSync(
        join(
          f.root,
          'work.txt',
        ),
        passName === 'proof' ? 'good' : 'bad',
      )
      f.configure()
      f.commit()
      f.push()
      const s = f.load()
      s.checks[0].conclusion = 'skipped'
      s.actions = [
        {},
        { edit: 'good' },
      ]
      f.save({ value: s })

      const result = f.call({
        args: [
          'run',
          '--local',
          '--reviewer',
          'fixture',
        ],
      })
      const calls = f.load().calls
      assert.equal(
        calls.length,
        REVIEW_AND_REPAIR_CALLS,
        result.stdout + result.stderr,
      )
      assert.deepEqual(
        calls[1].args,
        [
          '--resume',
          'session-fixture',
        ],
      )
      assert.match(
        calls[1].prompt,
        /FAIL work/,
      )
      assert.equal(
        readFileSync(
          join(
            f.root,
            'work.txt',
          ),
          'utf8',
        ),
        'good',
      )
      assert.equal(
        result.status,
        1,
      )
      assert.match(
        result.stderr,
        /CI_REQUIRED/,
      )
      assert.match(
        result.stderr,
        /push.*rerun/,
      )
      assert.equal(
        f
          .load()
          .github.some(args =>
            args.some(arg => arg.includes('/check-runs?'))),
        false,
      )
      const data = f.runs()[0]
      assert.equal(
        data.checks.at(-1).ok,
        true,
      )
      assert.equal(
        f.git({
          args: [
            'show',
            '-s',
            '--format=%s',
            data.commits.at(-1),
          ],
        }),
        'deslop: fix failing checks',
      )

      if (passName === 'proof') {
        assert.equal(
          f.git({
            args: [
              'show',
              '-s',
              '--format=%s',
              data.commits[0],
            ],
          }),
          'deslop: node format.cjs',
        )
        assert.equal(
          f.git({
            args: [
              'diff-tree',
              '--no-commit-id',
              '--name-only',
              '-r',
              data.commits[0],
            ],
          }),
          'formatted.txt',
        )
      }
    },
  )
}

test(
  'CI_REQUIRED names the remote branch it looked for and says the review did not fail',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.kinds[0].ciRequired = true
    f.configure()
    f.commit()
    f.push()
    const pushed = f.git({
      args: [
        'rev-parse',
        'HEAD',
      ],
    })
    writeFileSync(
      join(
        f.root,
        'later.txt',
      ),
      'not pushed',
    )
    f.commit()
    const r = f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    })
    failed({
      result: r,
      code: 'CI_REQUIRED',
    })
    assert.match(
      r.stderr,
      new RegExp(`refs/heads/change on origin is at ${pushed}`),
    )
    assert.match(
      r.stderr,
      /review did not fail/,
    )
  },
)
