import type { TestContext } from 'node:test'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { answer } from '../../helpers/answer-question.ts'
import { asked, passed } from '../../helpers/run-deslop.ts'

const USAGE_LIMIT = 'You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at Dec 21st, 2026 7:05 PM.'
const RECORDED_CODEX_ANSWER = [
  {
    type: 'thread.started',
    thread_id: '01a289b1-1d50-7992-a97c-a97af0657262',
  },
  { type: 'turn.started' },
  {
    type: 'error',
    message: USAGE_LIMIT,
  },
  {
    type: 'turn.failed',
    error: { message: USAGE_LIMIT },
  },
]

function codexWithoutQuota({
  t,
  worksFor,
}: {
  t: TestContext
  worksFor: number
}) {
  const f = createScratchRepo({ t: t })
  const agent = join(
    f.home,
    'agent.cjs',
  )
  writeFileSync(
    join(
      f.bin,
      'codex',
    ),
    `#!/usr/bin/env node
const fs = require('node:fs');
const calls = JSON.parse(fs.readFileSync(process.env.DESLOP_TEST_STATE)).calls.length;
if (calls < ${worksFor}) {
  require(${JSON.stringify(agent)});
} else {
  process.stdin.resume();
  process.stdin.on('end', () => {
    fs.writeFileSync('work.txt', 'half a fix');
    fs.writeFileSync('left-over.txt', '');
    fs.appendFileSync(process.env.DESLOP_FINDINGS_FILE, 'half a finding');
    console.log(${JSON.stringify(RECORDED_CODEX_ANSWER.map(event => JSON.stringify(event)).join('\n'))});
    process.exit(1);
  });
}
`,
    { mode: 0o755 },
  )

  return f
}

const run = ({ f }: { f: ReturnType<typeof createScratchRepo> }) => f.call({
  args: [
    'run',
    '--reviewer',
    'codex',
  ],
})

test(
  'a reviewer without quota is replaced at once, and nothing of its half review stays',
  t => {
    const f = codexWithoutQuota({
      t,
      worksFor: 0,
    })
    const result = run({ f })
    passed({ result })
    assert.ok(result.stdout.includes(`review: codex did not complete: ${USAGE_LIMIT}`))
    assert.match(
      result.stdout,
      /^review: claude, complete/m,
    )
    assert.equal(
      f.load().calls[0].findings,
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
    assert.equal(
      existsSync(join(
        f.root,
        'left-over.txt',
      )),
      false,
    )
  },
)

test(
  'a reviewer that runs out of quota during a check fix hands the fix to the other one',
  t => {
    const f = codexWithoutQuota({
      t,
      worksFor: 1,
    })
    writeFileSync(
      join(
        f.root,
        'work.txt',
      ),
      'bad',
    )
    f.commit()
    f.save({
      value: {
        ...f.load(),
        actions: [
          { findings: 'Fixed: check.cjs:1 an earlier finding\n' },
          { edit: 'good' },
        ],
      },
    })
    const result = run({ f })
    passed({ result })
    assert.ok(result.stdout.includes(`check-fix 1: codex did not complete: ${USAGE_LIMIT}`))
    assert.match(
      result.stdout,
      /^review: codex, complete/m,
    )
    const [
      ,
      fix,
    ] = f.load().calls
    assert.ok(fix.args.includes('--session-id'))
    assert.match(
      fix.prompt,
      /^Fresh fallback call[\s\S]*an earlier finding/,
    )
  },
)

test(
  'a failed try reviewer does not leave an unfixed result for its replacement',
  t => {
    const f = createScratchRepo({ t })
    f.config.kinds[0].try = 'code'
    f.configure()
    f.commit()
    f.save({
      value: {
        ...f.load(),
        actions: [
          {},
          {
            unfixed: 'unfinished attempt',
            exit: 1,
          },
          {},
        ],
      },
    })
    passed({ result: run({ f }) })
  },
)

test(
  'a reviewer without quota is replaced while answers are applied, and patches applied before it stay',
  t => {
    const f = codexWithoutQuota({
      t,
      worksFor: 1,
    })
    const read = ({ name }: { name: string }) => readFileSync(
      join(
        f.root,
        name,
      ),
      'utf8',
    )
    f.save({
      value: {
        ...f.load(),
        actions: [
          {
            files: { 'new.js': 'from a patch\n' },
            findings: 'Question [later] base.txt:1: Update the base value?\n',
          },
          { files: { 'base.txt': 'updated' } },
        ],
      },
    })
    asked({ result: run({ f }) })
    const book = readFileSync(
      f.questions(),
      'utf8',
    )
    const patched = Number(book.match(/## Q(\d+) [^\n]*\nFile: new\.js/)[1])
    const asking = Number(book.match(/## Q(\d+) [^\n]*\nFile: base\.txt/)[1])
    answer({
      f,
      number: patched,
      text: 'apply',
    })
    answer({
      f,
      number: asking,
      text: 'yes, update it',
    })
    const result = f.call({
      args: [
        'answer',
        '--reviewer',
        'codex',
      ],
    })
    passed({ result })
    assert.ok(result.stdout.includes(`answer: codex did not complete: ${USAGE_LIMIT}`))
    assert.deepEqual(
      [
        read({ name: 'new.js' }),
        read({ name: 'base.txt' }),
        read({ name: 'work.txt' }),
      ],
      [
        'from a patch\n',
        'updated',
        'good',
      ],
    )
    assert.equal(
      existsSync(join(
        f.root,
        'left-over.txt',
      )),
      false,
    )
  },
)
