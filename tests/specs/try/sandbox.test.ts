import type { TestContext } from 'node:test'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { running } from '../../helpers/is-process-running.ts'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { failed, passed } from '../../helpers/run-deslop.ts'

const OPEN = 0o755
const CLOSED = 0o555

function triedByClaude({ t }: { t: TestContext }) {
  const f = createScratchRepo({ t })
  f.config.kinds[0].try = 'code'
  f.configure()
  writeFileSync(
    join(
      f.root,
      '.gitignore',
    ),
    'node_modules/\nprivate/\n',
  )
  const packages = join(
    f.root,
    'app',
    'node_modules',
  )
  mkdirSync(
    packages,
    { recursive: true },
  )
  writeFileSync(
    join(
      packages,
      'installed.js',
    ),
    '',
  )
  writeFileSync(
    join(
      f.root,
      'app',
      'package.json',
    ),
    '{}',
  )
  mkdirSync(join(
    f.root,
    'private',
  ))
  writeFileSync(
    join(
      f.root,
      'private',
      'notes.txt',
    ),
    '',
  )
  f.commit()

  return {
    f,
    packages,
    run: ({ args = [] }: { args?: string[] } = {}) => f.call({
      args: [
        'run',
        '--reviewer',
        'claude',
        ...args,
      ],
    }),
  }
}

test(
  'a try step that the sandbox would stop ends the run before the review and the checks',
  t => {
    const {
      f,
      packages,
      run,
    } = triedByClaude({ t })
    chmodSync(
      packages,
      CLOSED,
    )
    const blocked = run()
    chmodSync(
      packages,
      OPEN,
    )
    failed({
      result: blocked,
      code: 'TRY_BLOCKED',
    })
    assert.match(
      blocked.stderr + blocked.stdout,
      /write into app\/node_modules: EACCES.*not your change.*Try: none/s,
    )
    assert.equal(
      f.load().calls.length,
      0,
      'no review was paid for',
    )
    assert.deepEqual(
      f.runs().at(-1).checks,
      [],
    )

    const intent = join(
      f.home,
      'intent.md',
    )
    writeFileSync(
      intent,
      'Try: none\n',
    )
    passed({
      result: run({
        args: [
          '--intent',
          intent,
        ],
      }),
    })
    assert.equal(
      f.load().looks.length,
      1,
      'without a try step there is nothing to look at',
    )
  },
)

test(
  'a try step that can work is looked at once and then runs after the checks',
  t => {
    const {
      f,
      run,
    } = triedByClaude({ t })
    passed({ result: run() })
    assert.equal(
      f.load().looks.length,
      1,
    )
    assert.match(
      f.load().calls.at(-1).prompt,
      /Try mode: code\./,
    )
    assert.equal(
      f.runs().at(-1).try.mode,
      'code',
    )
  },
)

test(
  'a reviewer that skips the early look does not end the run, and the summary says so',
  t => {
    const {
      f,
      run,
    } = triedByClaude({ t })
    f.save({
      value: {
        ...f.load(),
        ignoresLook: true,
      },
    })
    const result = run()
    passed({ result })
    assert.match(
      result.stdout,
      /try: not checked beforehand/,
    )
  },
)

test(
  'a try that only the sandbox stopped stays red and names the sandbox, not the change',
  t => {
    const {
      f,
      run,
    } = triedByClaude({ t })
    f.save({
      value: {
        ...f.load(),
        actions: [
          {},
          { unfixed: 'Sandbox: vitest may not open port 5432' },
        ],
      },
    })
    const red = run()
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
      /Not tried: deslop's sandbox stopped it, not your change\. .*Try: none.*\nSandbox: vitest may not open port 5432\nIgnored paths the try cannot open: private\/\. .*"tryPaths"/s,
    )
  },
)

test(
  'a server the try left running is stopped when the turn ends',
  t => {
    const {
      f,
      run,
    } = triedByClaude({ t })
    f.save({
      value: {
        ...f.load(),
        actions: [
          {},
          { leavesRunning: true },
        ],
      },
    })
    passed({ result: run() })
    assert.equal(
      running({ pid: f.load().leftRunning }),
      false,
    )
  },
)
