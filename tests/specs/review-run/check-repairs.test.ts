import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed } from '../../helpers/run-deslop.ts'

const PADDING_LINE_COUNT = 25
const REVIEW_AND_REPAIR_CALLS = 2
const FAILURE_EXCERPT_LINES = 20
const REVIEW_WITH_TWO_FOLLOWUPS = 3
const REVIEW_WITH_THREE_REPAIRS = 4

const finding = 'work.txt:1 had bad content; fixed\n'

test(
  'failed checks resume with bounded ESLint diagnostics and the full log path',
  t => {
    const f = createScratchRepo({ t: t })
    const output = [
      'Loading error reporting rules',
      ...Array(PADDING_LINE_COUNT).fill('setup output'),
      '$ eslint --fix .',
      '',
      '/project/src/app/event-log.ts',
      '  119:1  error  This line has a length of 102. Maximum allowed is 100  @stylistic/max-len',
      '',
      '✖ 1 problem (1 error, 0 warnings)',
      '',
      '[ELIFECYCLE] Command failed with exit code 1.',
      '',
      '/bin/sh failed (1): $ eslint --fix .',
      ...Array(PADDING_LINE_COUNT).fill('trailing output'),
    ].join('\n')
    writeFileSync(
      join(
        f.root,
        'check.cjs',
      ),
      `if(require('node:fs').readFileSync('work.txt','utf8')!=='good'){console.error(${JSON.stringify(output)});process.exit(1)}`,
    )
    writeFileSync(
      join(
        f.root,
        'work.txt',
      ),
      'bad',
    )
    f.commit()
    const s = f.load()
    s.actions = [
      {},
      {
        edit: 'good',
        findings: finding,
      },
    ]
    f.save({ value: s })
    writeFileSync(
      join(
        f.home,
        'intent.md',
      ),
      'Asked: make work.txt good.',
    )
    passed({
      result: f.call({
        args: [
          '--intent',
          join(
            f.home,
            'intent.md',
          ),
          '--reviewer',
          'fixture',
        ],
      }),
    })
    const calls = f.load().calls,
      data = f.runs()[0]
    assert.equal(
      calls.length,
      REVIEW_AND_REPAIR_CALLS,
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
      /src\/app\/event-log\.ts/,
    )
    assert.match(
      calls[1].prompt,
      /119:1\s+error\s+.*@stylistic\/max-len/,
    )
    assert.ok(calls[1].prompt.includes(data.checks[0].log))
    assert.match(
      calls[1].prompt,
      /^Intent supplied with this review[^\n]*\nAsked: make work\.txt good\./,
    )
    assert.equal(
      data.checks[0].ok,
      false,
    )
    assert.equal(
      data.checks[1].ok,
      true,
    )
    assert.ok(data.checks[0].failures[0].excerpt.split('\n').length <= FAILURE_EXCERPT_LINES)
    assert.match(
      data.checks[0].failures[0].excerpt,
      /src\/app\/event-log\.ts/,
    )
    assert.match(
      data.checks[0].failures[0].excerpt,
      /119:1\s+error\s+.*@stylistic\/max-len/,
    )
    assert.ok(
      readFileSync(
        data.checks[0].log,
        'utf8',
      ).split('\n').length >
      FAILURE_EXCERPT_LINES,
    )
    passed({ result: f.call({ args: ['status'] }) })
    assert.equal(
      data.commits.length,
      1,
    )
    assert.equal(
      f.git({
        args: [
          'log',
          '-1',
          '--format=%s',
        ],
      }),
      'deslop: fix failing checks',
    )
  },
)
test(
  'attempt limits return failures without proof and zero makes no check-fix call',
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
    assert.equal(
      f.runs()[0].verdict,
      'failed',
    )
    assert.equal(
      f.call({ args: ['status'] }).status,
      1,
    )
    f.config.checkFixAttempts = 2
    f.configure()
    f.commit()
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
      REVIEW_WITH_TWO_FOLLOWUPS,
    )
    assert.equal(
      f.call({ args: ['status'] }).status,
      1,
    )
  },
)
test(
  'a fix turn without edits ends red without rerunning checks',
  t => {
    const f = createScratchRepo({ t: t })
    writeFileSync(
      join(
        f.root,
        'work.txt',
      ),
      'bad',
    )
    f.commit()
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
      f.runs()[0].checks.length,
      1,
    )
  },
)
test(
  'fresh check repairs receive earlier findings and paths and append their own',
  t => {
    const f = createScratchRepo({ t: t })
    delete f.config.reviewers.fixture.resume
    f.configure()
    f.commit()
    const s = f.load()
    s.actions = [
      {
        edit: 'still bad',
        findings: 'earlier review finding\n',
      },
      {
        edit: 'good',
        findings: 'check repair\n',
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
    passed({ result: r })
    const prompt = f.load().calls[1].prompt
    assert.match(
      prompt,
      /earlier review finding/,
    )
    assert.match(
      prompt,
      /work.txt/,
    )
    assert.equal(
      (prompt.match(/Deslop owns checks, git writes and markers/g) || []).length,
      1,
    )
    assert.match(
      r.stdout,
      /findings:\nearlier review finding\ncheck repair/,
    )
    assert.match(
      r.stdout,
      /local, not pushed/,
    )
    assert.equal(
      f.runs()[0].findings,
      'earlier review finding\ncheck repair\n',
    )
    assert.deepEqual(
      f.load().calls.map(call => call.findings),
      [
        '',
        'earlier review finding\n',
      ],
    )
  },
)
test(
  'custom commands without resume get a fresh call explaining earlier commits',
  t => {
    const f = createScratchRepo({ t: t })
    delete f.config.reviewers.fixture.resume
    f.configure()
    writeFileSync(
      join(
        f.root,
        'work.txt',
      ),
      'bad',
    )
    f.commit()
    const s = f.load()
    s.actions = [
      {},
      { edit: 'good' },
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
    assert.match(
      f.load().calls[1].prompt,
      /Fresh fallback call/,
    )
    assert.deepEqual(
      f.load().calls[1].args,
      [],
    )
  },
)
test(
  'failed CI resumes the agent, pushes only its fix and waits on the new exact head',
  t => {
    const f = createScratchRepo({ t: t })
    writeFileSync(
      join(
        f.root,
        'work.txt',
      ),
      'bad',
    )
    f.commit()
    f.push()
    const initial = f.git({
      args: [
        'rev-parse',
        'HEAD',
      ],
    })
    const s = f.load()
    s.checks[0].conclusion = 'failure'
    s.actions = [
      {},
      {
        edit: 'good',
        findings: finding,
        checks: [
          {
            id: 2,
            name: 'Tests',
            status: 'completed',
            conclusion: 'success',
          },
        ],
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
    const head = f.git({
      args: [
        'rev-parse',
        'HEAD',
      ],
    })
    assert.notEqual(
      head,
      initial,
    )
    assert.deepEqual(
      f.load().calls[1].args,
      [
        '--resume',
        'session-fixture',
      ],
    )
    assert.equal(
      f.git({
        args: [
          'ls-remote',
          'origin',
          'refs/heads/change',
        ],
      }).split(/\s/)[0],
      head,
    )
    assert.ok(
      f
        .load()
        .github.some(args =>
          args.includes(
            `repos/example/project/commits/${head}/check-runs?per_page=100`,
          )),
    )
    passed({ result: f.call({ args: ['status'] }) })
  },
)

for (const scenario of [
  {
    name: 'the third check repair can pass in the same run by default',
    thirdRepair: 'good',
    verdict: 'passed',
  },
  {
    name: 'three failed repairs exhaust the default limit without leaving proof',
    thirdRepair: 'last failed repair',
    verdict: 'failed',
  },
]) {
  test(
    scenario.name,
    t => {
      const f = createScratchRepo({ t: t })
      writeFileSync(
        join(
          f.root,
          'work.txt',
        ),
        'start',
      )
      f.commit()
      const state = f.load()
      state.actions = [
        { edit: 'bad' },
        { edit: 'still bad' },
        { edit: 'also bad' },
        { edit: scenario.thirdRepair },
        { edit: 'good' },
      ]
      f.save({ value: state })
      const result = f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      })
      const status = f.call({ args: ['status'] })

      if (scenario.verdict === 'passed') {
        passed({ result })
        passed({ result: status })
      } else {
        assert.equal(
          result.status,
          1,
          result.stdout + result.stderr,
        )
        assert.equal(
          status.status,
          1,
        )
      }

      assert.equal(
        f.load().calls.length,
        REVIEW_WITH_THREE_REPAIRS,
      )
      assert.equal(
        f.runs()[0].verdict,
        scenario.verdict,
      )
    },
  )
}
