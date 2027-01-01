import type { TestContext } from 'node:test'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { writeCheckWrapper } from '../../helpers/write-check-wrapper.ts'
import { running } from '../../helpers/is-process-running.ts'
import { LIMIT_SHORTER_THAN_ADVANCE_MINUTES, advanceClockOnRequest, requestClockAdvance } from '../../helpers/advance-process-clock.ts'
import { passed } from '../../helpers/run-deslop.ts'

const DEFAULT_LIMIT_MINUTES = 15
const CONFIGURED_LIMIT_MINUTES = 40
const SECONDS_PER_MINUTE = 60
const MILLISECONDS_PER_SECOND = 1000

function checkScript({
  t,
  script,
  limits,
}: {
  t: TestContext
  script: string
  limits?: Record<string, number>
}) {
  const f = createScratchRepo({ t: t })
  f.config.commandTimeoutMinutes = limits
  f.config.checkFixAttempts = 0
  f.configure()
  writeFileSync(
    join(
      f.root,
      'check.cjs',
    ),
    script,
  )
  f.commit()

  return f
}

for (const {
  name,
  wrapped,
  minutes = DEFAULT_LIMIT_MINUTES,
  limits,
} of [
    {
      name: 'direct command',
      wrapped: false,
    },
    {
      name: 'wrapped command',
      wrapped: true,
    },
    {
      name: 'command with its own limit',
      wrapped: true,
      minutes: CONFIGURED_LIMIT_MINUTES,
      limits: { tests: CONFIGURED_LIMIT_MINUTES },
    },
  ]) {
  test(
    `a ${name} that hangs is ended after ${minutes} minutes with its children and fails as a timeout`,
    t => {
      const f = checkScript({
        t: t,
        limits,
        script: `require('node:child_process').spawn(process.execPath,['-e',"process.on('SIGTERM',()=>{});require('node:fs').writeFileSync(process.argv[1],String(process.pid));setInterval(()=>{},1000)",process.env.HOME+'/child'],{stdio:'inherit'});
process.on('SIGTERM',()=>{});setInterval(()=>{},1000)`,
      })

      if (wrapped) {
        writeCheckWrapper({
          path: join(
            f.home,
            '.othrys',
            'runtime',
            'heavy-run',
          ),
        })
      }

      const commandLimitMs = minutes * SECONDS_PER_MINUTE * MILLISECONDS_PER_SECOND
      const preload = join(
        f.home,
        'command-deadline.cjs',
      )
      writeFileSync(
        preload,
        `const fs = require('node:fs')
const now = performance.now.bind(performance)
const child = process.env.HOME + '/child'
let passed = 0
performance.now = () => {
  if (!passed && fs.existsSync(child) && fs.readFileSync(child, 'utf8')) passed = ${commandLimitMs}
  return now() + passed
}
`,
      )
      f.env.NODE_OPTIONS = `${f.env.NODE_OPTIONS || ''} --require=${preload}`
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
        readFileSync(
          f.runs()[0].checks[0].log,
          'utf8',
        ),
        new RegExp(`tests timed out after ${minutes} minutes of running\\. Raise commandTimeoutMinutes\\["tests"\\]`),
      )
      const pid = Number(readFileSync(
        join(
          f.home,
          'child',
        ),
        'utf8',
      ))
      t.after(() => {
        if (running({ pid: pid })) {
          process.kill(
            pid,
            'SIGKILL',
          )
        }
      })
      assert.equal(
        running({ pid: pid }),
        false,
        `child ${pid} survived the timeout`,
      )
      assert.equal(
        f.call({ args: ['status'] }).status,
        1,
      )
    },
  )
}

test(
  'a command keeps its whole limit when the computer sleeps for longer than that',
  t => {
    const f = checkScript({
      t: t,
      limits: { tests: LIMIT_SHORTER_THAN_ADVANCE_MINUTES },
      script: requestClockAdvance,
    })
    advanceClockOnRequest({
      f,
      asleep: true,
    })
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

test('a command named like an object prototype property uses the default limit', t => {
  const f = createScratchRepo({ t: t })
  f.config.commands = { toString: 'node check.cjs' }
  f.config.kinds[0].commands = ['toString']
  f.config.commandTimeoutMinutes = {}
  f.configure()
  f.commit()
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
})

test(
  'a multibyte character split across output chunks is reported intact',
  t => {
    const f = checkScript({
      t: t,
      script: 'process.stdout.write(\'FAIL caf\');process.stdout.write(Buffer.from([0xc3]));setTimeout(()=>{process.stdout.write(Buffer.from([0xa9,0x0a]));process.exitCode=1},50)',
    })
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
    const log = readFileSync(
      f.runs()[0].checks[0].log,
      'utf8',
    )
    assert.match(
      log,
      /FAIL café/,
    )
    assert.doesNotMatch(
      log,
      /�/,
    )
    assert.match(
      f.runs()[0].checks[0].failures[0].excerpt,
      /café/,
    )
  },
)
