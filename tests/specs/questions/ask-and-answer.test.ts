import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed, asked } from '../../helpers/run-deslop.ts'
import { answer } from '../../helpers/answer-question.ts'

const OPEN_QUESTIONS_EXIT_CODE = 2

test(
  'an edit to a file the PR does not touch becomes a question, and "apply" applies it',
  t => {
    const f = createScratchRepo({ t: t })
    const s = f.load()
    s.actions = [{ files: { 'base.txt': 'edited by the agent' } }]
    f.save({ value: s })
    const run = f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    })
    asked({ result: run })
    assert.match(
      run.stdout,
      /reverted: base\.txt \(review\): the PR does not touch this file; Q1/,
    )
    assert.match(
      run.stdout,
      /questions: 0 blocker, 1 later -> .*questions\.md/,
    )
    assert.equal(
      readFileSync(
        join(
          f.root,
          'base.txt',
        ),
        'utf8',
      ),
      'base',
    )
    const questions = readFileSync(
      f.questions(),
      'utf8',
    )
    assert.match(
      questions,
      /^## Q1 \[later\] open\nFile: base\.txt\n/m,
    )
    assert.match(
      questions,
      /^Patch: .*\.patch$/m,
    )
    assert.equal(
      f.call({ args: ['status'] }).status,
      OPEN_QUESTIONS_EXIT_CODE,
    )
    assert.equal(
      f.runs()[0].questions.open,
      1,
    )

    answer({
      f: f,
      number: 1,
      text: 'apply',
    })
    passed({
      result: f.call({
        args: [
          'answer',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    assert.equal(
      f.load().calls.length,
      1,
    )
    assert.equal(
      readFileSync(
        join(
          f.root,
          'base.txt',
        ),
        'utf8',
      ),
      'edited by the agent',
    )
    assert.equal(
      f.git({
        args: [
          'log',
          '-1',
          '--format=%s',
        ],
      }),
      'deslop: apply answers',
    )
    assert.match(
      readFileSync(
        f.questions(),
        'utf8',
      ),
      /^## Q1 \[later\] applied$/m,
    )
    passed({ result: f.call({ args: ['status'] }) })
  },
)
test(
  'a blocker turns the status red until the owner keeps it, and answers need a reviewed head',
  t => {
    const f = createScratchRepo({ t: t })
    f.push()
    const s = f.load()
    s.actions = [
      {
        findings: 'Fixed: work.txt:1 nothing to fix\n- Question [blocker] work.txt:1: Reset every link on logout, or clear only the session?\n  Options: A) keep the reset B) clear only the session\n  Recommendation: B, the reset drops links the user still owns.\n',
      },
    ]
    f.save({ value: s })
    asked({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    const posted = () => f.load().github.filter(args => args.includes('--method'))
    assert.ok(posted().some(args => args.includes('state=failure') && args.includes('description=1 blocker question open; run deslop answer')))
    const questions = readFileSync(
      f.questions(),
      'utf8',
    )
    assert.match(
      questions,
      /^## Q1 \[blocker\] open\nFile: work\.txt:1\n/m,
    )
    assert.match(
      questions,
      /^Options: A\) keep the reset B\) clear only the session$/m,
    )
    assert.match(
      f.runs()[0].findings,
      /Fixed: work\.txt:1/,
    )
    asked({
      result: f.call({
        args: [
          'status',
          '--publish',
        ],
      }),
    })

    answer({
      f: f,
      number: 1,
      text: 'keep it',
    })
    f.git({
      args: [
        'commit',
        '--allow-empty',
        '-m',
        'unreviewed empty commit',
      ],
    })
    const unchangedDiff = f.call({
      args: [
        'answer',
        '--reviewer',
        'fixture',
      ],
    })
    assert.equal(
      unchangedDiff.status,
      1,
    )
    assert.match(
      unchangedDiff.stderr,
      /code: ANSWER_STALE/,
    )
    f.git({
      args: [
        'reset',
        '--hard',
        'HEAD~1',
      ],
    })

    writeFileSync(
      join(
        f.root,
        'later.txt',
      ),
      'hand change',
    )
    f.commit()
    const stale = f.call({
      args: [
        'answer',
        '--reviewer',
        'fixture',
      ],
    })
    assert.equal(
      stale.status,
      1,
    )
    assert.match(
      stale.stderr,
      /code: ANSWER_STALE/,
    )
    f.git({
      args: [
        'reset',
        '--hard',
        'HEAD~1',
      ],
    })

    passed({
      result: f.call({
        args: [
          'answer',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    assert.equal(
      f.load().calls.length,
      1,
    )
    assert.ok(posted().at(-1)
      .includes('state=success'))
    assert.match(
      readFileSync(
        f.questions(),
        'utf8',
      ),
      /^## Q1 \[blocker\] kept$/m,
    )
    passed({ result: f.call({ args: ['status'] }) })
    passed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
          '--fresh',
        ],
      }),
    })
    assert.match(
      f.load().calls.at(-1).prompt,
      /Never ask any of these again[\s\S]*## Q1 \[blocker\] kept/,
    )
  },
)
test(
  'other answers go to one agent call that may edit the question file',
  t => {
    const f = createScratchRepo({ t: t })
    const s = f.load()
    s.actions = [
      { findings: 'Question [later] check.cjs:1: Print the failing value too?\n' },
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
    ]
    f.save({ value: s })
    asked({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    answer({
      f: f,
      number: 1,
      text: 'Keep the exit code and print the failing value.',
    })
    passed({
      result: f.call({
        args: [
          'answer',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    const [
      ,
      call,
    ] = f.load().calls
    assert.match(
      call.prompt,
      /Q1 \(check\.cjs:1\): Print the failing value too\?\nOptions: none given\nOwner's answer: Keep the exit code and print the failing value\./,
    )
    assert.equal(
      f.git({
        args: [
          'log',
          '-1',
          '--format=%s',
        ],
      }),
      'deslop: apply answers',
    )
    assert.match(
      readFileSync(
        f.questions(),
        'utf8',
      ),
      /^## Q1 \[later\] applied$/m,
    )
  },
)
test(
  'an answer call that changes nothing in the question file leaves the question open',
  t => {
    const f = createScratchRepo({ t: t })
    const s = f.load()
    s.actions = [
      { findings: 'Question [later] check.cjs:1: Print the failing value too?\n' },
      {},
    ]
    f.save({ value: s })
    asked({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    answer({
      f: f,
      number: 1,
      text: 'Yes, print it.',
    })
    asked({
      result: f.call({
        args: [
          'answer',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    assert.match(
      readFileSync(
        f.questions(),
        'utf8',
      ),
      /^## Q1 \[later\] open$/m,
    )
    assert.match(
      f.runs().at(-1).findings,
      /Q1 stays open: the answer call changed nothing in check\.cjs/,
    )
  },
)
test(
  'a blocker answered "keep it" with a reason, or "applied", closes without a code change and clears the status',
  t => {
    const answers = [
      {
        text: 'keep it. The condition no longer holds.',
        state: 'kept',
      },
      {
        text: 'applied. Option B is in a later commit.',
        state: 'applied',
      },
    ]

    for (const {
      text,
      state,
    } of answers) {
      const f = createScratchRepo({ t })
      const s = f.load()
      s.actions = [
        { findings: 'Question [blocker] check.cjs:1: Print the failing value too?\n' },
        {},
      ]
      f.save({ value: s })
      asked({
        result: f.call({
          args: [
            'run',
            '--reviewer',
            'fixture',
          ],
        }),
      })
      answer({
        f,
        number: 1,
        text,
      })
      const reviewCalls = f.load().calls.length
      passed({
        result: f.call({
          args: [
            'answer',
            '--reviewer',
            'fixture',
          ],
        }),
      })
      assert.equal(
        f.load().calls.length,
        reviewCalls,
      )
      assert.match(
        readFileSync(
          f.questions(),
          'utf8',
        ),
        new RegExp(
          `^## Q1 \\[blocker\\] ${state}$`,
          'm',
        ),
      )
      assert.equal(
        f.call({ args: ['status'] }).status,
        0,
      )
    }
  },
)
test(
  'an applied answer grants no extra file access when another answer needs an agent',
  t => {
    const f = createScratchRepo({ t })
    const s = f.load()
    s.actions = [
      { findings: 'Question [blocker] base.txt:1: Update the base value?\nQuestion later work.txt:1: Add a final line?\n' },
      {
        files: {
          'base.txt': 'unrequested edit',
          'work.txt': 'good\nextra line\n',
        },
      },
    ]
    f.save({ value: s })
    asked({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    answer({
      f,
      number: 1,
      text: 'applied',
    })
    answer({
      f,
      number: 2,
      text: 'Keep items in order and add the extra line.',
    })
    f.call({
      args: [
        'answer',
        '--reviewer',
        'fixture',
      ],
    })
    const questions = readFileSync(
      f.questions(),
      'utf8',
    )
    assert.match(
      questions,
      /^## Q1 \[blocker\] applied$/m,
    )
    assert.match(
      questions,
      /^## Q2 \[later\] applied$/m,
    )
    assert.equal(
      readFileSync(
        join(
          f.root,
          'base.txt',
        ),
        'utf8',
      ),
      'base',
    )
  },
)
test(
  'answers right after a red run verify the exact head and write proof only when it passes',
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
    const s = f.load()
    s.actions = [
      { findings: 'Question [blocker] work.txt:1: Should work.txt say good?\n' },
      { edit: 'good' },
    ]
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
    answer({
      f: f,
      number: 1,
      text: 'keep it',
    })
    assert.equal(
      f.call({
        args: [
          'answer',
          '--reviewer',
          'fixture',
        ],
      }).status,
      1,
    )
    assert.equal(
      f.call({ args: ['status'] }).status,
      1,
    )
    writeFileSync(
      f.questions(),
      readFileSync(
        f.questions(),
        'utf8',
      ).replace(
        '[blocker] kept',
        '[blocker] open',
      ),
    )
    answer({
      f: f,
      number: 1,
      text: 'Yes, make it good.',
    })
    passed({
      result: f.call({
        args: [
          'answer',
          '--reviewer',
          'fixture',
        ],
      }),
    })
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
    assert.match(
      readFileSync(
        f.questions(),
        'utf8',
      ),
      /^## Q1 \[blocker\] applied$/m,
    )
    passed({ result: f.call({ args: ['status'] }) })
  },
)
test(
  'an answer batch that fails partway is rolled back and its questions stay open',
  t => {
    const f = createScratchRepo({ t: t })
    const s = f.load()
    s.actions = [
      {
        files: { 'base.txt': 'edited by the agent' },
        findings: 'Question [later] check.cjs:1: Print the failing value too?\n',
      },
      { exit: 3 },
      { exit: 3 },
    ]
    f.save({ value: s })
    asked({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    const before = readFileSync(
      f.questions(),
      'utf8',
    )
    assert.match(
      before,
      /^## Q1 \[later\] open\nFile: check\.cjs:1$/m,
    )
    assert.match(
      before,
      /^## Q2 \[later\] open\nFile: base\.txt$/m,
    )
    answer({
      f: f,
      number: 1,
      text: 'Yes, print it.',
    })
    answer({
      f: f,
      number: 2,
      text: 'apply',
    })
    const answered = readFileSync(
      f.questions(),
      'utf8',
    )
    const failed = f.call({
      args: [
        'answer',
        '--reviewer',
        'fixture',
      ],
    })
    assert.equal(
      failed.status,
      1,
      failed.stdout,
    )
    assert.equal(
      readFileSync(
        join(
          f.root,
          'base.txt',
        ),
        'utf8',
      ),
      'base',
    )
    assert.equal(
      f.git({
        args: [
          'status',
          '--porcelain',
        ],
      }),
      '',
    )
    assert.equal(
      readFileSync(
        f.questions(),
        'utf8',
      ),
      answered,
    )
  },
)
