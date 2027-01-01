import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed } from '../../helpers/run-deslop.ts'
import { note } from '../../helpers/read-proof-note.ts'

const REPETITIONS = 2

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
    let failure: Error | undefined
    child.on(
      'error',
      error => failure = error,
    )
    child.on(
      'close',
      code => code === expectedStatus ? resolve(output) : reject(failure ?? new Error(output)),
    )
  })
}

async function concurrentReviews({
  first,
  second,
  barrier,
  firstStatus = 0,
}: {
  first: ReturnType<typeof createScratchRepo>
  second: ReturnType<typeof createScratchRepo>
  barrier: string
  firstStatus?: number
}) {
  const controller = new AbortController()
  const runs = [
    start({
      f: first,
      signal: controller.signal,
      expectedStatus: firstStatus,
    }),
    start({
      f: second,
      signal: controller.signal,
    }),
  ]

  try {
    await Promise.all(runs)
  } finally {
    writeFileSync(
      join(
        barrier,
        'cancel',
      ),
      '',
    )
    controller.abort()
    await Promise.allSettled(runs)
  }
}

function installBarrier({
  f,
  index,
}: {
  f: ReturnType<typeof createScratchRepo>
  index: number
}) {
  const script = join(
    f.home,
    'note-barrier.cjs',
  )
  f.env.DESLOP_TEST_GIT = f.gitBin
  f.env.DESLOP_TEST_NODE = process.execPath
  f.env.DESLOP_TEST_BARRIER = script
  unlinkSync(join(
    f.bin,
    'git',
  ))
  writeFileSync(join(
    f.bin,
    'git',
  ), `#!/bin/sh
if [ "$1" = update-ref ] && [ "$2" = refs/notes/deslop ]; then
  exec "$DESLOP_TEST_NODE" "$DESLOP_TEST_BARRIER" "$@"
fi
if [ "$1" = notes ]; then
  case "$3" in
    add|remove) exec "$DESLOP_TEST_NODE" "$DESLOP_TEST_BARRIER" "$@" ;;
  esac
fi
exec "$DESLOP_TEST_GIT" "$@"
`, { mode: 0o755 })
  writeFileSync(script, `const fs = require('node:fs');
const cp = require('node:child_process');
const args = process.argv.slice(2);
const barrier = process.env.NOTE_BARRIER;
if (args[0] === 'notes') {
  fs.writeFileSync(barrier + '/${index}', 'ready');
  while (![0, 1].every(i => fs.existsSync(barrier + '/' + i)) && !fs.existsSync(barrier + '/cancel')) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  }
}
if (fs.existsSync(barrier + '/cancel')) process.exit(1);
const result = cp.spawnSync(process.env.DESLOP_TEST_GIT, args, { stdio: 'inherit' });
if (args[0] === 'update-ref' && result.status !== 0) fs.writeFileSync(barrier + '/contended-${index}', '');
process.exit(result.status ?? 1);
`)
}

function noPrivateRefs({ f }: { f: ReturnType<typeof createScratchRepo> }) {
  assert.equal(
    f.git({
      args: [
        'for-each-ref',
        '--format=%(refname)',
        'refs/notes/deslop-*',
      ],
    }),
    '',
  )
}

test('same-second concurrent reviews in worktrees retain both proofs and their run records', async t => {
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
    f.env.GIT_AUTHOR_DATE = '2001-02-03T04:05:06Z'
    f.env.GIT_COMMITTER_DATE = '2001-02-03T04:05:06Z'
    installBarrier({
      f,
      index,
    })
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
      barrier,
    })
    assert.ok(
      readdirSync(barrier).some(name => name.startsWith('contended-')),
      'the concurrent proof writes must exercise conflict recovery',
    )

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
      noPrivateRefs({ f })
      assert.equal(
        f.runs().length,
        iteration + 1,
      )
    })
  }

  ;[
    first,
    second,
  ].forEach(f => passed({ result: f.call({ args: ['status'] }) }))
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
  noPrivateRefs({ f })
})

test('a concurrent removal and write retain the new proof and remove the failed one', async t => {
  const first = createScratchRepo({ t })
  first.config.commands.tests = 'node -e "process.exit(Number(process.env.FAIL_CHECK || 0))"'
  first.config.checkFixAttempts = 0
  first.configure()
  first.commit()
  passed({
    result: first.call({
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
  const barrier = join(
    first.home,
    'remove-write',
  )
  mkdirSync(barrier)

  for (const [
    index,
    f,
  ] of [
      first,
      second,
    ].entries()) {
    f.env.NOTE_BARRIER = barrier
    installBarrier({
      f,
      index,
    })
  }

  first.env.FAIL_CHECK = '1'
  await concurrentReviews({
    first,
    second,
    barrier,
    firstStatus: 1,
  })
  noPrivateRefs({ f: first })
  assert.equal(
    first.call({ args: ['status'] }).status,
    1,
  )
  passed({ result: second.call({ args: ['status'] }) })
  const head = second.git({
    args: [
      'rev-parse',
      'HEAD',
    ],
  })
  assert.equal(
    note({
      f: second,
      head,
    }).head,
    head,
  )
  assert.equal(
    first.git({
      args: [
        'notes',
        '--ref=deslop',
        'list',
      ],
    }).split('\n').length,
    1,
  )
})

for (const stage of [
  'private',
  'shared',
]) {
  test(`a stop after ${stage} ref update cleans private refs and prevents publication`, t => {
    const f = createScratchRepo({ t })
    f.config.publishLocal = true
    f.configure()
    f.commit()
    f.push()
    passed({
      result: f.call({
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
    const publications = f.load().github.filter(args => args.includes('state=success')).length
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
const result = cp.spawnSync(${JSON.stringify(f.gitBin)}, args, { stdio: 'inherit' });
const target = ${JSON.stringify(stage)} === 'private'
  ? args[1]?.startsWith('refs/notes/deslop-') : args[1] === 'refs/notes/deslop';
if (result.status === 0 && args[0] === 'update-ref' && target) {
  process.kill(process.ppid, 'SIGTERM');
}
process.exit(result.status ?? 1);
`, { mode: 0o755 })
    const result = f.call({
      args: [
        'run',
        '--local',
        '--base',
        'main',
        '--reviewer',
        'fixture',
      ],
    })
    assert.equal(
      result.status,
      stage === 'shared' ? 0 : 1,
      result.stdout + result.stderr,
    )
    assert.equal(
      f.load().github.filter(args => args.includes('state=success')).length,
      publications,
    )
    noPrivateRefs({ f })
  })
}
