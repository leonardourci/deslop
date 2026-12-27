import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed } from '../../helpers/run-deslop.ts'
import { note } from '../../helpers/read-proof-note.ts'

const REPETITIONS = 8

function start({
  f,
  signal,
  expectedStatus = 0,
}: {
  expectedStatus?: number
  f: ReturnType<typeof createScratchRepo>
  signal: AbortSignal
}) {
  return new Promise<string>((
    resolve,
    reject,
  ) => {
    const child = spawn(process.execPath, [
      f.cli,
      'run',
      '--local',
      '--base',
      'main',
      '--reviewer',
      'fixture',
    ], {
      cwd: f.root,
      env: f.env,
      signal,
    })
    let output = ''
    child.stdout.on(
      'data',
      chunk => output += chunk,
    )
    child.stderr.on(
      'data',
      chunk => output += chunk,
    )
    child.on(
      'error',
      reject,
    )
    child.on(
      'close',
      code => code === expectedStatus ? resolve(output) : reject(new Error(output)),
    )
  })
}

async function concurrentReviews({
  first,
  second,
}: {
  first: ReturnType<typeof createScratchRepo>
  second: ReturnType<typeof createScratchRepo>
}) {
  const controller = new AbortController()

  try {
    await Promise.all([
      first,
      second,
    ].map(f => start({
      f,
      signal: controller.signal,
    })))
  } finally {
    controller.abort()
  }
}

test('concurrent reviews in worktrees retain both proofs and their run records', async t => {
  const first = createScratchRepo({ t })
  const second = createScratchRepo({ t })
  rmSync(
    second.root,
    { recursive: true },
  )
  first.git({
    args: [
      'worktree',
      'add',
      '-b',
      'second',
      second.root,
      'HEAD',
    ],
  })
  second.git({
    args: [
      'commit',
      '--allow-empty',
      '-m',
      'second head',
    ],
  })

  for (const [
    index,
    f,
  ] of [
      first,
      second,
    ].entries()) {
    unlinkSync(join(
      f.bin,
      'git',
    ))
    writeFileSync(join(
      f.bin,
      'git',
    ), `#!/usr/bin/env node
const fs = require('node:fs');
const cp = require('node:child_process');
const args = process.argv.slice(2);
if (args[0] === 'notes' && args.includes('add')) {
  fs.writeFileSync(process.env.NOTE_BARRIER + '/${index}', 'ready');
  while (![0, 1].every(i => fs.existsSync(process.env.NOTE_BARRIER + '/' + i))) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  }
}
const result = cp.spawnSync(${JSON.stringify(first.gitBin)}, args, { stdio: 'inherit' });
process.exit(result.status ?? 1);
`, { mode: 0o755 })
  }

  const heads = [
    first,
    second,
  ].map(f => f.git({
    args: [
      'rev-parse',
      'HEAD',
    ],
  }))

  for (let iteration = 0; iteration < REPETITIONS; iteration++) {
    const barrier = join(
      first.home,
      `barrier-${iteration}`,
    )
    mkdirSync(barrier)
    first.env.NOTE_BARRIER = barrier
    second.env.NOTE_BARRIER = barrier
    first.git({
      args: [
        'update-ref',
        '-d',
        'refs/notes/deslop',
      ],
    })
    await concurrentReviews({
      first,
      second,
    })

    ;[
      first,
      second,
    ].forEach((
      f,
      index,
    ) => {
      assert.equal(
        note({
          f,
          head: heads[index],
        }).head,
        heads[index],
      )
      passed({ result: f.call({ args: ['status'] }) })
      assert.equal(
        f.runs().length,
        iteration + 1,
      )
    })
  }
})

test('a failed proof write cannot report passed or publish success', t => {
  const f = createScratchRepo({ t })
  f.config.publishLocal = true
  f.configure()
  f.commit()
  f.push()
  const lock = join(
    f.root,
    '.git',
    'refs',
    'notes',
    'deslop.lock',
  )
  f.git({
    args: [
      'notes',
      '--ref=deslop',
      'add',
      '-m',
      'other proof',
      'main',
    ],
  })
  writeFileSync(
    lock,
    '',
  )
  t.after(() => rmSync(
    lock,
    { force: true },
  ))
  const result = f.call({
    args: [
      'run',
      '--local',
      '--reviewer',
      'fixture',
    ],
  })
  assert.equal(
    result.status,
    1,
  )
  assert.match(
    result.stderr,
    /PROOF_WRITE/,
  )
  assert.notEqual(
    f.runs()[0].verdict,
    'passed',
  )
  assert.equal(
    f.load().github.some(args => args.includes('state=success')),
    false,
  )
})
