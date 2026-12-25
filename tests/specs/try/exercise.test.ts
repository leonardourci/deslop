import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed, failed } from '../../helpers/run-deslop.ts'

const REVIEW_AND_TRY_CALLS = 2

test(
  'the try step exercises the change after green checks, fixes what breaks and honors the intent override',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.kinds[0].try = 'code'
    f.config.tryNotes = 'node app.cjs serves port 5173'
    f.configure()
    writeFileSync(
      join(
        f.root,
        'search.txt',
      ),
      'search',
    )
    f.commit()
    const s = f.load()
    s.actions = [
      {},
      {
        files: { 'search.txt': 'accent-safe' },
        findings: 'tried search with "é"; it threw; fixed\n',
      },
    ]
    f.save({ value: s })
    const first = f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    })
    passed({ result: first })
    assert.match(
      first.stdout,
      /try: code \(kind\), \d+s/,
    )
    let calls = f.load().calls
    assert.equal(
      calls.length,
      REVIEW_AND_TRY_CALLS,
    )
    assert.ok(calls[1].args.includes('--resume'))
    assert.match(
      calls[1].prompt,
      /Try mode: code\./,
    )
    assert.doesNotMatch(
      calls[1].prompt,
      /headless browser/,
    )
    assert.match(
      calls[1].prompt,
      /node app\.cjs serves port 5173/,
    )
    assert.ok(calls[1].prompt.includes(calls[1].tryDir))
    assert.equal(
      existsSync(calls[1].tryDir),
      false,
    )
    assert.deepEqual(
      calls[1].tryEnv,
      [
        calls[1].tryDir,
        calls[1].tryDir,
        'protocol.allow=never',
        '1',
      ],
    )
    assert.equal(
      f.git({
        args: [
          'log',
          '-1',
          '--format=%s',
        ],
      }),
      'deslop: fix try findings',
    )
    let data = f.runs().at(-1)
    assert.deepEqual(
      data.checks.map(check => check.ok),
      [
        true,
        true,
      ],
    )
    assert.equal(
      data.try.mode,
      'code',
    )
    assert.match(
      data.findings,
      /tried search/,
    )
    passed({ result: f.call({ args: ['status'] }) })

    const intent = join(
      f.home,
      'intent.md',
    )
    writeFileSync(
      intent,
      'Asked: accent-safe search.\n\n## How to try this\n\nTry: ui\n<!-- placeholder -->\nType é in the search box.\n\n<details>\n<summary>Intentional slop</summary>\n\n- none\n\n</details>\n',
    )
    const next = f.load()
    next.actions = [
      {},
      { unfixed: 'search still crashes on é' },
    ]
    f.save({ value: next })
    const red = f.call({
      args: [
        'run',
        '--fresh',
        '--intent',
        intent,
        '--reviewer',
        'fixture',
      ],
    })
    assert.equal(
      red.status,
      1,
    )
    assert.match(
      red.stdout,
      /check: try fail/,
    )
    assert.match(
      red.stdout,
      /unfixed:\nsearch still crashes on é/,
    )
    calls = f.load().calls
    assert.match(
      calls.at(-1).prompt,
      /Try mode: ui\./,
    )
    assert.match(
      calls.at(-1).prompt,
      /headless browser/,
    )
    assert.match(
      calls.at(-1).prompt,
      /Never click, open or navigate to a link whose scheme is not http or https \(mailto:, tel:/,
    )
    assert.match(
      calls.at(-1).prompt,
      /How to try this, from the intent:\nType é in the search box\.\n/,
    )
    data = f.runs().at(-1)
    assert.equal(
      data.try.source,
      'intent',
    )
    assert.equal(
      data.checks.at(-1).name,
      'try',
    )
    assert.equal(
      f.call({ args: ['status'] }).status,
      1,
    )

    writeFileSync(
      intent,
      '## How to try this\nTry: code\n',
    )
    const leftover = f.load()
    leftover.actions = [
      {},
      { files: { 'test-results/shot.png': 'png' } },
    ]
    f.save({ value: leftover })
    failed({
      result: f.call({
        args: [
          'run',
          '--intent',
          intent,
          '--reviewer',
          'fixture',
        ],
      }),
      code: 'TRY_FILES',
    })
    assert.equal(
      f.call({ args: ['status'] }).status,
      1,
    )
    rmSync(
      join(
        f.root,
        'test-results',
      ),
      { recursive: true },
    )

    writeFileSync(
      intent,
      '## How to try this\nTry: none\n',
    )
    const before = f.load().calls.length
    passed({
      result: f.call({
        args: [
          'run',
          '--intent',
          intent,
          '--reviewer',
          'fixture',
        ],
      }),
    })
    assert.equal(
      f.load().calls.length,
      before + 1,
    )
    writeFileSync(
      intent,
      '## How to try this\nTry: maybe\n',
    )
    failed({
      result: f.call({
        args: [
          'run',
          '--intent',
          intent,
          '--reviewer',
          'fixture',
        ],
      }),
      code: 'USAGE',
    })
    assert.equal(
      f.load().calls.length,
      before + 1,
    )
  },
)
