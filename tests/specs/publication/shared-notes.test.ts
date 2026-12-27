import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { asked, passed } from '../../helpers/run-deslop.ts'
import { answer } from '../../helpers/answer-question.ts'
import { until } from '../../helpers/watch-detached-run.ts'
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

for (const legacy of [
  false,
  true,
]) {
  test(`status --publish restores ${legacy ? 'legacy' : 'saved'} proof without reviewing again`, t => {
    const f = createScratchRepo({ t })
    f.push()
    passed({
      result: f.call({
        args: [
          'run',
          '--local',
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
    const original = note({
      f,
      head,
    })

    if (legacy) {
      const record = JSON.parse(readFileSync(
        original.run,
        'utf8',
      ))
      delete record.proof
      writeFileSync(
        original.run,
        JSON.stringify(record),
      )
    }

    f.git({
      args: [
        'notes',
        '--ref=deslop',
        'remove',
        head,
      ],
    })
    assert.equal(
      f.call({ args: ['status'] }).status,
      1,
    )
    passed({
      result: f.call({
        args: [
          'status',
          '--publish',
        ],
      }),
    })
    const restored = note({
      f,
      head,
    })
    assert.deepEqual(
      restored.reviewedBy,
      original.reviewedBy,
    )
    assert.deepEqual(
      restored.checks,
      original.checks,
    )
    assert.deepEqual(
      restored.questions,
      original.questions,
    )
    assert.equal(
      restored.mode,
      original.mode,
    )
    assert.equal(
      restored.head,
      original.head,
    )
    assert.equal(
      f.load().calls.length,
      1,
    )
    assert.ok(f.load().github.some(args => args.includes('state=success')))
  })
}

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

test('proof recovered after answering keeps closed questions and the checked result', t => {
  const f = createScratchRepo({ t })
  f.push()
  const state = f.load()
  state.actions = [{ findings: 'Question [blocker] work.txt:1: Keep this behavior?\n' }]
  f.save({ value: state })
  asked({
    result: f.call({
      args: [
        'run',
        '--local',
        '--reviewer',
        'fixture',
      ],
    }),
  })
  answer({
    f,
    number: 1,
    text: 'keep it',
  })
  passed({
    result: f.call({
      args: [
        'answer',
        '--local',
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
  f.git({
    args: [
      'notes',
      '--ref=deslop',
      'remove',
      head,
    ],
  })
  passed({
    result: f.call({
      args: [
        'status',
        '--publish',
      ],
    }),
  })
  assert.deepEqual(
    note({
      f,
      head,
    }).questions,
    {
      open: 0,
      blockers: 0,
    },
  )
  assert.equal(
    f.load().calls.length,
    1,
  )
})

test('a newer failed run prevents recovering an older passed proof', t => {
  const f = createScratchRepo({ t })
  f.push()
  passed({
    result: f.call({
      args: [
        'run',
        '--local',
        '--reviewer',
        'fixture',
      ],
    }),
  })
  f.git({
    args: [
      'switch',
      '-c',
      'other-branch',
    ],
  })
  f.git({
    args: [
      'branch',
      '--set-upstream-to=origin/change',
    ],
  })
  const state = f.load()
  state.checks[0].conclusion = 'failure'
  f.save({ value: state })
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
  f.git({
    args: [
      'switch',
      'change',
    ],
  })
  const publications = f.load().github.filter(args => args.includes('state=success')).length
  const result = f.call({
    args: [
      'status',
      '--publish',
    ],
  })
  assert.equal(
    result.status,
    1,
  )
  assert.match(
    result.stdout,
    /marker: missing or stale/,
  )
  assert.equal(
    f.load().github.filter(args => args.includes('state=success')).length,
    publications,
  )
})

test('answer cannot restore proof invalidated during its note update', t => {
  const f = createScratchRepo({ t })
  f.push()
  const state = f.load()
  state.actions = [{ findings: 'Question [blocker] work.txt:1: Keep this behavior?\n' }]
  f.save({ value: state })
  asked({
    result: f.call({
      args: [
        'run',
        '--local',
        '--reviewer',
        'fixture',
      ],
    }),
  })
  answer({
    f,
    number: 1,
    text: 'keep it',
  })
  const head = f.git({
    args: [
      'rev-parse',
      'HEAD',
    ],
  })
  unlinkSync(join(
    f.bin,
    'git',
  ))
  writeFileSync(join(
    f.bin,
    'git',
  ), `#!/usr/bin/env node
const cp = require('node:child_process');
const args = process.argv.slice(2);
if (args[0] === 'notes' && args.includes('add')) {
  cp.execFileSync(${JSON.stringify(f.gitBin)}, ['notes', '--ref=deslop', 'remove', ${JSON.stringify(head)}]);
}
const result = cp.spawnSync(${JSON.stringify(f.gitBin)}, args, { stdio: 'inherit' });
process.exit(result.status ?? 1);
`, { mode: 0o755 })
  const result = f.call({
    args: [
      'answer',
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
    /PROOF_CHANGED/,
  )
  assert.equal(
    f.call({ args: ['status'] }).status,
    1,
  )
  assert.equal(
    f.load().github.some(args => args.includes('state=success')),
    false,
  )
})

test('a failure completing after a concurrent pass prevents recovery of the same head', async t => {
  const red = createScratchRepo({ t })
  red.config.kinds[0].ciRequired = true
  red.configure()
  red.commit()
  red.push()
  const green = createScratchRepo({ t })
  rmSync(
    green.root,
    { recursive: true },
  )
  red.git({
    args: [
      'worktree',
      'add',
      '-b',
      'other',
      green.root,
      'HEAD',
    ],
  })
  green.git({
    args: [
      'branch',
      '--set-upstream-to=origin/change',
    ],
  })
  green.env.HOME = red.home
  green.env.USERPROFILE = red.home
  const gate = join(
    red.home,
    'review-gate',
  )
  const state = red.load()
  state.actions = [{ block: gate }]
  state.checks[0].conclusion = 'failure'
  red.save({ value: state })
  const controller = new AbortController()
  t.after(() => controller.abort())
  const failure = start({
    f: red,
    signal: controller.signal,
    expectedStatus: 1,
  })
  await Promise.race([
    until({
      directories: [red.home],
      signal: t.signal,
      condition: () => existsSync(`${gate}.ready`),
    }),
    endedBeforeGate({ run: failure }),
  ])
  passed({
    result: green.call({
      args: [
        'run',
        '--local',
        '--base',
        'main',
        '--reviewer',
        'fixture',
      ],
    }),
  })
  writeFileSync(
    gate,
    '',
  )
  await failure
  const result = green.call({
    args: [
      'status',
      '--publish',
    ],
  })
  assert.equal(
    result.status,
    1,
  )
  assert.match(
    result.stdout,
    /marker: missing or stale/,
  )
})

async function endedBeforeGate({ run }: { run: Promise<string> }) {
  const output = await run
  throw new Error(`review exited before reaching its gate: ${output}`)
}
