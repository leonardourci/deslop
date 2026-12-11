import type { TestContext } from 'node:test'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed } from '../../helpers/run-deslop.ts'
import { fastForwardCiWaits } from '../../helpers/fast-forward-ci-waits.ts'

const success = {
  id: 1,
  name: 'Tests',
  status: 'completed',
  conclusion: 'success',
}

function pushedRepo({ t }: { t: TestContext }) {
  const f = createScratchRepo({ t: t })
  f.config.checkFixAttempts = 0
  f.configure()
  f.commit()
  f.push()
  fastForwardCiWaits({ f: f })

  return f
}

const ciLog = ({ f }: { f: ReturnType<typeof createScratchRepo> }) => readFileSync(
  f.runs()[0].checks[0].log,
  'utf8',
)

for (const [
  title,
  checks,
  state,
] of [
    [
      'the newest run of a name decides, so a rerun in progress is not green',
      [
        success,
        {
          id: 2,
          name: 'Tests',
          status: 'in_progress',
        },
      ],
      /Tests: wait_timeout \(in_progress\)/,
    ],
    [
      'a CI check that never appears is never a pass',
      [],
      /Tests: missing/,
    ],
  ] as const) {
  test(
    title,
    t => {
      const f = pushedRepo({ t: t })
      const s = f.load()
      s.checks = checks
      f.save({ value: s })
      const result = f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      })
      assert.equal(
        result.status,
        1,
        result.stdout + result.stderr,
      )
      assert.match(
        ciLog({ f: f }),
        state,
      )
      assert.equal(
        f.call({ args: ['status'] }).status,
        1,
      )
    },
  )
}

for (const state of [
  'failure',
  'pending',
]) {
  test(
    `a same-name commit status ${state} is not hidden by a successful check run`,
    t => {
      const f = pushedRepo({ t: t })
      const s = f.load()
      s.statuses = [
        {
          id: 3,
          context: 'Tests',
          state,
        },
        {
          id: 1,
          context: 'Tests',
          state: 'success',
        },
      ]
      f.save({ value: s })
      const result = f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      })
      assert.equal(
        result.status,
        1,
        result.stdout + result.stderr,
      )
      assert.deepEqual(
        f.runs()[0].checks.map(check => check.ok),
        [
          true,
          false,
        ],
      )
    },
  )
}

test(
  'a transient check-runs error is retried',
  t => {
    const f = pushedRepo({ t: t })
    const s = f.load()
    s.transientPoll = true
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
  },
)

for (const persistent of [
  false,
  true,
]) {
  test(
    `repository lookup ${persistent ? 'outages end with a local hint' : 'failures are retried'} during CI waiting`,
    t => {
      const f = pushedRepo({ t: t })
      const marker = join(
        f.home,
        'repo-lookups',
      )
      writeFileSync(
        join(
          f.bin,
          'gh',
        ),
        `#!/usr/bin/env node
const fs=require('node:fs'), marker=${JSON.stringify(marker)};
if(process.argv[2]==='repo') {
  const count=fs.existsSync(marker)?Number(fs.readFileSync(marker))+1:1;
  fs.writeFileSync(marker,String(count));
  if(${persistent}||count===2){console.error('HTTP 502: repository unavailable');process.exit(1)}
  console.log(JSON.stringify({nameWithOwner:'example/project'}));
} else if(process.argv[2]==='pr') process.exit(1);
else if(process.argv.some(arg=>arg.includes('/check-runs?'))) console.log(JSON.stringify([{check_runs:[${JSON.stringify(success)}]}]));
else console.log('[[]]');
`,
        { mode: 0o755 },
      )
      const result = f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      })
      assert.ok(existsSync(marker))

      if (!persistent) {
        passed({ result: result })

        return
      }

      assert.equal(
        result.status,
        1,
        result.stdout,
      )
      assert.match(
        result.stderr,
        /GitHub unreachable; rerun with --local/,
      )
      assert.match(
        result.stderr,
        /HTTP 502/,
      )
    },
  )
}
