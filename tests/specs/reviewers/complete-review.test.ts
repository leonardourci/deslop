import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { failed, passed } from '../../helpers/run-deslop.ts'
import { successes } from '../../helpers/read-published-successes.ts'

const CALLS_UNTIL_BOTH_STOPPED = 3
const CALLS_AFTER_A_NEW_RUN = 4
const RECORDED_INCOMPLETE_ANSWER = 'The review is incomplete. I couldn’t read the existing findings file or the surrounding repository files with the available tools without running commands, which you prohibited. I made no lasting edits and ran no checks.'

const run = ({
  f,
  reviewer = 'codex',
}: {
  f: ReturnType<typeof createScratchRepo>
  reviewer?: string
}) => f.call({
  args: [
    'run',
    '--reviewer',
    reviewer,
    '--reviewer-model',
    'first-model',
  ],
})

const answer = ({
  f,
  actions,
}: {
  f: ReturnType<typeof createScratchRepo>
  actions: object[]
}) => f.save({
  value: {
    ...f.load(),
    actions,
  },
})

for (const {
  name,
  first,
  reason,
} of [
    {
      name: 'only says in its last message that it is incomplete',
      first: {
        message: RECORDED_INCOMPLETE_ANSWER,
        complete: '',
      },
      reason: 'it left no "Review complete" line in the findings file',
    },
    {
      name: 'says neither what it opened nor why the diff was enough',
      first: { complete: 'Review complete: yes' },
      reason: 'it did not say which files it opened or why the diff was enough',
    },
    {
      name: 'names no file after saying it opened some',
      first: { complete: 'Review complete: yes, opened:' },
      reason: 'opened:',
    },
    {
      name: 'adds a condition to its yes',
      first: { complete: 'Review complete: yes, except the files I could not open' },
      reason: 'except the files I could not open',
    },
    {
      name: 'continues writing after saying it is complete',
      first: { complete: 'Review complete: yes, opened: work.txt\nI could not finish the remaining files' },
      reason: 'opened: work.txt',
    },
  ]) {
  test(
    `a reviewer that ${name} is replaced by the other one`,
    t => {
      const f = createScratchRepo({ t: t })
      f.push()
      answer({
        f: f,
        actions: [
          {
            ...first,
            edit: 'half a fix',
            findings: 'Question [blocker] work.txt:1: from the unfinished review?\n',
          },
          { findings: 'Fixed: work.txt:1 the second reviewer looked\n' },
        ],
      })
      const result = run({ f })
      passed({ result: result })
      const { calls } = f.load()
      assert.deepEqual(
        calls.map(({ model }) => model),
        [
          'first-model',
          '',
        ],
      )
      assert.ok(calls[1].args.includes('--session-id'))
      assert.equal(
        calls[1].findings,
        '',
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
      assert.ok(result.stdout.includes(`review: codex (first-model) did not complete: ${reason}`))
      assert.match(
        result.stdout,
        /^review: claude, complete/m,
      )
      assert.equal(
        f.runs()[0].findings,
        'Fixed: work.txt:1 the second reviewer looked\n',
      )
      assert.match(
        f.runs()[0].incompleteReviews[0].findings,
        /from the unfinished review/,
      )
      assert.ok(successes({ f })[0].includes('description=Reviewed by claude, complete; checks passed'))
      assert.match(
        f.call({ args: ['status'] }).stdout,
        /^review: claude, complete/m,
      )
    },
  )
}

test(
  'a reviewer that stops early goes on in the same session, and its earlier work stays',
  t => {
    const f = createScratchRepo({ t: t })
    answer({
      f: f,
      actions: [
        {
          edit: 'half a fix',
          findings: 'Fixed: work.txt:1 the first half\n',
          complete: 'Review complete: no, the output was cut off',
        },
        {
          edit: 'good',
          findings: 'Fixed: check.cjs:1 the second half\n',
        },
      ],
    })
    const result = run({ f })
    passed({ result })
    const [
      ,
      continued,
      ...others
    ] = f.load().calls
    assert.deepEqual(
      others,
      [],
    )
    assert.ok(continued.args.includes('session-fixture'))
    assert.equal(
      continued.model,
      'first-model',
    )
    assert.match(
      continued.prompt,
      /not complete: the output was cut off/,
    )
    assert.equal(
      continued.findings,
      'Fixed: work.txt:1 the first half\n',
    )
    assert.equal(
      f.runs()[0].findings,
      'Fixed: work.txt:1 the first half\nFixed: check.cjs:1 the second half\n',
    )
    assert.match(
      result.stdout,
      /^review: codex \(first-model\), complete/m,
    )
    assert.match(
      result.stdout,
      /\(2 calls\)/,
    )
  },
)

test(
  'a reviewer that stops twice is replaced by the other one',
  t => {
    const f = createScratchRepo({ t: t })
    answer({
      f: f,
      actions: [
        { complete: 'Review complete: no, the shell was refused' },
        { complete: 'Review complete: no, the shell was refused again' },
      ],
    })
    const result = run({ f })
    passed({ result })
    assert.ok(result.stdout.includes('review: codex (first-model) did not complete: the shell was refused again'))
    assert.match(
      result.stdout,
      /^review: claude, complete/m,
    )
  },
)

test(
  'two reviewers that do not complete stop the run without proof, and nothing is reused later',
  t => {
    const f = createScratchRepo({ t: t })
    f.push()
    answer({
      f: f,
      actions: [
        { complete: '' },
        { complete: 'Review complete: no, a file was refused' },
        { complete: 'Review complete: no, the diff was cut off' },
      ],
    })
    const result = run({ f })
    failed({
      result: result,
      code: 'REVIEW_INCOMPLETE',
    })
    assert.match(
      result.stderr,
      /No complete review, so nothing was approved\. codex \(first-model\): it left no "Review complete" line in the findings file; claude: the diff was cut off/,
    )
    assert.equal(
      f.load().calls.length,
      CALLS_UNTIL_BOTH_STOPPED,
    )
    assert.deepEqual(
      successes({ f }),
      [],
    )
    assert.equal(
      f.call({ args: ['status'] }).status,
      1,
    )
    passed({ result: run({ f }) })
    assert.equal(
      f.load().calls.length,
      CALLS_AFTER_A_NEW_RUN,
    )
  },
)

test(
  'an incomplete review stops the run when no other reviewer is installed',
  t => {
    const f = createScratchRepo({ t: t })
    rmSync(join(
      f.bin,
      'claude',
    ))
    answer({
      f: f,
      actions: [{ complete: '' }],
    })
    failed({
      result: run({ f }),
      code: 'REVIEW_INCOMPLETE',
    })
    assert.equal(
      f.load().calls.length,
      1,
    )
  },
)
