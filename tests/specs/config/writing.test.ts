import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed } from '../../helpers/run-deslop.ts'

const DEFAULT_CI_MINUTES = 60
const INDENT = 2

function invocation({
  f,
  scope = 'person',
  expect = 'none',
}: {
  f: ReturnType<typeof createScratchRepo>
  scope?: string
  expect?: string
}) {
  return [
    f.cli,
    'config',
    '--write',
    '--scope',
    scope,
    '--expect',
    expect,
    '--json',
  ]
}

function save({
  f,
  value,
  scope,
  expect,
}: {
  f: ReturnType<typeof createScratchRepo>
  value: object
  scope?: string
  expect?: string
}) {
  return spawnSync(process.execPath, invocation({
    f,
    scope,
    expect,
  }), {
    cwd: f.root,
    env: f.env,
    input: JSON.stringify(value),
    encoding: 'utf8',
  })
}

test('settings saves check the proposed document and expected hash without changing the repository', t => {
  const f = createScratchRepo({ t })
  const target = join(
    f.home,
    '.deslop',
    'settings.json',
  )
  const before = f.git({
    args: [
      'status',
      '--porcelain',
    ],
  })
  const invalid = save({
    f,
    value: { reviewer: [] },
  })
  assert.equal(
    invalid.status,
    1,
  )
  assert.equal(
    JSON.parse(invalid.stdout).valid,
    false,
  )
  assert.equal(
    existsSync(target),
    false,
  )
  const value = { reviewer: 'claude' }
  const created = save({
    f,
    value,
  })
  assert.equal(
    created.status,
    0,
    created.stdout + created.stderr,
  )
  const result = JSON.parse(created.stdout)
  const text = `${JSON.stringify(
    value,
    null,
    INDENT,
  )}\n`
  assert.equal(
    readFileSync(
      target,
      'utf8',
    ),
    text,
  )
  const hash = createHash('sha256').update(text)
    .digest('hex')
  assert.equal(
    result.sha256,
    hash,
  )
  assert.equal(
    result.path,
    target,
  )
  const stale = save({
    f,
    value: { reviewer: 'codex' },
  })
  assert.equal(
    stale.status,
    1,
  )
  assert.equal(
    JSON.parse(stale.stdout).code,
    'CHANGED',
  )
  assert.equal(
    readFileSync(
      target,
      'utf8',
    ),
    text,
  )
  const updated = save({
    f,
    expect: hash,
    value: { reviewer: 'codex' },
  })
  assert.equal(
    updated.status,
    0,
    updated.stdout + updated.stderr,
  )
  assert.deepEqual(
    JSON.parse(readFileSync(
      target,
      'utf8',
    )),
    { reviewer: 'codex' },
  )
  assert.deepEqual(
    readdirSync(dirname(target)),
    ['settings.json'],
  )
  const project = save({
    f,
    scope: 'project',
    value: f.config,
  })
  assert.equal(
    project.status,
    1,
  )
  assert.match(
    project.stderr,
    /machine.*person/,
  )
  const invalidLimit = save({
    f,
    scope: 'machine',
    value: {
      ...f.config,
      ciTimeoutMinutes: 0,
    },
  })
  assert.equal(
    invalidLimit.status,
    1,
  )
  assert.ok(JSON.parse(invalidLimit.stdout).errors.some(error => error.path === '/ciTimeoutMinutes'))
  const machine = save({
    f,
    scope: 'machine',
    value: {
      ...f.config,
      ciTimeoutMinutes: 5,
    },
  })
  assert.equal(
    machine.status,
    0,
    machine.stdout + machine.stderr,
  )
  const inspected = f.call({
    args: [
      'config',
      '--json',
    ],
  })
  passed({ result: inspected })
  const shown = JSON.parse(inspected.stdout)
  assert.equal(
    shown.effective.ciTimeoutMinutes,
    DEFAULT_CI_MINUTES,
  )
  assert.equal(
    shown.files.find(file => file.scope === 'machine').hiddenBy,
    shown.files.find(file => file.scope === 'project').path,
  )
  assert.equal(
    f.git({
      args: [
        'status',
        '--porcelain',
      ],
    }),
    before,
  )
  assert.equal(
    f.load().calls.length,
    0,
  )
})

test('two processes saving from the same expected state preserve exactly one proposal', async t => {
  const f = createScratchRepo({ t })
  const target = join(
    f.home,
    '.deslop',
    'settings.json',
  )
  const start = ({ reviewer }: { reviewer: string }) => new Promise<{
    status: number
    output: string
  }>((
    resolve,
    reject,
  ) => {
    const child = spawn(
      process.execPath,
      invocation({ f }),
      {
        cwd: f.root,
        env: f.env,
      },
    )
    let output = ''
    child.stdout.on(
      'data',
      chunk => {
        output += chunk
      },
    )
    child.on(
      'error',
      reject,
    )
    child.on(
      'close',
      status => resolve({
        status,
        output,
      }),
    )
    child.stdin.end(JSON.stringify({ reviewer }))
  })
  const results = await Promise.all([
    start({ reviewer: 'claude' }),
    start({ reviewer: 'codex' }),
  ])
  assert.deepEqual(
    results.map(result => result.status).sort(),
    [
      0,
      1,
    ],
  )
  const winner = JSON.parse(results.find(result => result.status === 0).output)
  const loser = JSON.parse(results.find(result => result.status === 1).output)
  assert.equal(
    loser.code,
    'CHANGED',
  )
  assert.equal(
    createHash('sha256').update(readFileSync(target))
      .digest('hex'),
    winner.sha256,
  )
  assert.deepEqual(
    readdirSync(dirname(target)),
    ['settings.json'],
  )
})
