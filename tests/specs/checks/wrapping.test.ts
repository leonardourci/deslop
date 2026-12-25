import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { writeCheckWrapper } from '../../helpers/write-check-wrapper.ts'
import { lintCheck, lintFixture } from '../../helpers/enable-fallback-lint.ts'
import { passed } from '../../helpers/run-deslop.ts'

const SHELL_ARGUMENT_COUNT = 3
const QUEUED_LONGER_THAN_LIMIT_MS = 3_600_000

for (const custom of [
  false,
  true,
]) {
  test(`local checks use ${custom ? 'the explicit wrapper' : 'the installed heavy-run'}`, t => {
    const f = createScratchRepo({ t })
    const wrapper = join(
      f.home,
      '.othrys',
      'runtime',
      'heavy-run',
    )
    writeCheckWrapper({ path: wrapper })
    f.env.OTHRYS_TASK_ID = 'task-checks'

    if (custom) {
      f.env.DESLOP_CHECK_WRAPPER = 'custom wrapper.cjs'
      const customWrapper = join(
        f.root,
        f.env.DESLOP_CHECK_WRAPPER,
      )
      writeCheckWrapper({ path: customWrapper })
      writeFileSync(
        wrapper,
        '#!/usr/bin/env node\nprocess.exit(1)\n',
      )
      f.commit()
    }

    passed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    const calls = readFileSync(
      join(
        f.home,
        'wrapper-calls',
      ),
      'utf8',
    ).trim()
      .split('\n')
      .map(line => JSON.parse(line))
    assert.equal(
      calls.length,
      1,
    )
    assert.equal(
      calls[0].task,
      'task-checks',
    )
    assert.equal(
      calls[0].separator,
      '--',
    )
    assert.deepEqual(
      calls[0].args.slice(-SHELL_ARGUMENT_COUNT),
      [
        '/bin/sh',
        '-c',
        'node check.cjs',
      ],
    )
    assert.equal(
      f.call({ args: ['status'] }).status,
      0,
    )

    f.push()
    passed({
      result: f.call({
        args: [
          'run',
          '--fresh',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    assert.equal(
      readFileSync(
        join(
          f.home,
          'wrapper-calls',
        ),
        'utf8',
      ).trim()
        .split('\n').length,
      1,
    )
  })
}

for (const custom of [
  false,
  true,
]) {
  test(`fallback lint gets its input through ${custom ? 'an explicit wrapper that takes no options' : 'the installed heavy-run'}`, t => {
    const f = lintFixture({ t })
    const wrapper = custom ? join(
      f.home,
      'wrapper.cjs',
    ) : join(
      f.home,
      '.othrys',
      'runtime',
      'heavy-run',
    )
    writeCheckWrapper({ path: wrapper })

    if (custom) {
      f.env.DESLOP_CHECK_WRAPPER = wrapper
    }

    f.configure()
    f.commit()
    const result = f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    })
    passed({ result })
    assert.equal(
      lintCheck({ f }).ok,
      true,
    )
    const options = readFileSync(
      join(
        f.home,
        'wrapper-calls',
      ),
      'utf8',
    ).trim()
      .split('\n')
      .flatMap(line => JSON.parse(line).options)
    assert.deepEqual(
      options,
      custom ? [] : ['--stdin'],
    )
  })
}

test('time spent queued does not consume the local command timeout', t => {
  const queueOutput = '😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀'
  const f = createScratchRepo({ t })
  const wrapper = join(
    f.home,
    'queued-wrapper.cjs',
  )
  const preload = join(
    f.home,
    'queue-clock.cjs',
  )
  f.env.DESLOP_CHECK_WRAPPER = wrapper
  f.env.NODE_OPTIONS = `--require=${preload}`
  writeFileSync(preload, `
const childProcess = require('node:child_process')
const fs = require('node:fs')
const originalSpawn = childProcess.spawn
const now = performance.now.bind(performance)
let queuedMs = 0
performance.now = () => now() + queuedMs
childProcess.spawn = function(command, args, options) {
  const child = originalSpawn(command, args, options)
  if (command === process.env.DESLOP_CHECK_WRAPPER) child.stdout.once('data', () => {
    queuedMs = ${QUEUED_LONGER_THAN_LIMIT_MS}
    setTimeout(() => fs.writeFileSync(process.env.HOME + '/admitted', ''), 1500)
  })
  return child
}
require('node:module').syncBuiltinESMExports()
`)
  writeFileSync(wrapper, `#!/usr/bin/env node
const fs = require('node:fs')
const { spawnSync } = require('node:child_process')
const grant = process.env.HOME + '/admitted'
const watcher = fs.watch(process.env.HOME, () => {
  if (!fs.existsSync(grant)) return
  watcher.close()
  const [, , , , command, ...args] = process.argv
  const result = spawnSync(command, args, {stdio: 'inherit'})
  process.exitCode = result.status ?? 1
})
process.stdout.write(process.argv.slice(2).join(' ') + '\\nqueued\\n' + ${JSON.stringify(queueOutput)} + '\\n')
`, { mode: 0o755 })
  passed({
    result: f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    }),
  })
  assert.equal(
    f.runs()[0].checks[0].ok,
    true,
  )
  const log = readFileSync(
    f.runs()[0].checks[0].log,
    'utf8',
  )
  assert.match(
    log,
    /^queued$/m,
  )
  assert.ok(log.split('\n').includes(queueOutput))
  assert.doesNotMatch(
    log,
    /DESLOP_CHECK_STARTED_/,
  )
})

test('a wrapper that runs the check on another computer can hold it to the limit there', t => {
  const f = createScratchRepo({ t })
  f.config.commandTimeoutMinutes = { tests: 0.05 }
  f.configure()
  f.commit()
  f.env.DESLOP_CHECK_WRAPPER = join(
    f.home,
    'other-computer.cjs',
  )
  writeFileSync(
    f.env.DESLOP_CHECK_WRAPPER,
    `#!/usr/bin/env node
console.log('allowed ' + process.env.DESLOP_CHECK_LIMIT_SECONDS + ' seconds there')
setTimeout(() => {
  process.stdout.write(process.env.DESLOP_CHECK_START)
  process.exitCode = process.env.DESLOP_CHECK_LIMIT_SECONDS === '3' ? 0 : 1
}, 4500)
`,
    { mode: 0o755 },
  )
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
    readFileSync(
      f.runs()[0].checks[0].log,
      'utf8',
    ),
    /^allowed 3 seconds there$/m,
  )
})

for (const outcome of [
  'missing',
  'failure',
  'no-command',
]) {
  test(`a wrapper with ${outcome} fails verification`, t => {
    const f = createScratchRepo({ t })
    f.config.checkFixAttempts = 0
    f.configure()
    f.commit()
    f.env.DESLOP_CHECK_WRAPPER = join(
      f.home,
      'broken-wrapper.cjs',
    )

    if (outcome !== 'missing') {
      writeFileSync(
        f.env.DESLOP_CHECK_WRAPPER,
        `#!/usr/bin/env node\nprocess.exitCode = ${outcome === 'failure' ? 1 : 0}\n`,
        { mode: 0o755 },
      )
    }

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
    assert.equal(
      f.runs()[0].checks[0].ok,
      false,
    )
  })
}
