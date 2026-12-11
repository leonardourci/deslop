import type { TestContext } from 'node:test'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed } from '../../helpers/run-deslop.ts'

const spec = "require('node:test').test('behavior', () => {});\n"

const write = ({
  f,
  files,
}: {
  f: ReturnType<typeof createScratchRepo>
  files: Record<string, string>
}) => {
  for (const [
    path,
    content,
  ] of Object.entries(files)) {
    mkdirSync(
      dirname(join(
        f.root,
        path,
      )),
      { recursive: true },
    )
    writeFileSync(
      join(
        f.root,
        path,
      ),
      content,
    )
  }
}

function pullRequest({
  t,
  options = {},
}: {
  t: TestContext
  options?: {
    before?: Record<string, string>
    config?: object
  }
}) {
  const {
    before = {},
    config = {},
  } = options

  const f = createScratchRepo({ t: t })
  Object.assign(f.config, {
    checkFixAttempts: 0,
    ...config,
  })
  f.configure()
  write({
    f: f,
    files: before,
  })
  f.commit()
  f.git({
    args: [
      'branch',
      'review-base',
    ],
  })

  return f
}

const run = ({ f }: { f: ReturnType<typeof createScratchRepo> }) => f.call({
  args: [
    'run',
    '--base',
    'review-base',
    '--reviewer',
    'fixture',
  ],
})
const layout = ({ f }: { f: ReturnType<typeof createScratchRepo> }) => f.runs().at(-1).checks.find(check => check.name === 'deslop test layout')

function rejected({
  f,
  paths,
}: {
  f: ReturnType<typeof createScratchRepo>
  paths: string[]
}) {
  const result = run({ f: f })
  assert.equal(
    result.status,
    1,
    result.stdout + result.stderr,
  )
  assert.match(
    result.stdout,
    /check: deslop test layout fail/,
  )
  const log = readFileSync(
    layout({ f: f }).log,
    'utf8',
  )
  assert.deepEqual(
    log.trim().split('\n')
      .map(line => line.match(/^FAIL (.+?):/)[1])
      .sort(),
    paths.sort(),
  )
  assert.equal(
    f.call({ args: ['status'] }).status,
    1,
  )
}

test('tests in a feature spec folder and plain helpers pass', t => {
  const f = pullRequest({ t: t })
  write({
    f: f,
    files: {
      'tests/specs/login/password.test.js': spec,
      'tests/specs/login/test_reset.py': 'def test_reset():\n    pass\n',
      'tests/helpers/create-user.js': 'export const createUser = () => ({});\n',
      'tests/helpers/README.md': "Example spec:\n\ndescribe('login', () => {});\n",
    },
  })
  f.commit()
  passed({ result: run({ f: f }) })
  assert.equal(
    layout({ f: f }).ok,
    true,
  )
})

test('a new test outside a feature spec folder fails the run', t => {
  const f = pullRequest({ t: t })
  const outside = {
    'tests/regressions.test.js': spec,
    'tests/specs/login.test.js': spec,
    'src/login.spec.ts': spec,
    'src/__tests__/login.js': spec,
    'app/test_login.py': 'def test_login():\n    pass\n',
  }
  write({
    f: f,
    files: outside,
  })
  f.commit()
  rejected({
    f: f,
    paths: Object.keys(outside),
  })
})

test('editing an old test outside a spec folder fails; leaving or only moving one does not', t => {
  const old = {
    'src/untouched.test.js': spec,
    'src/moved.test.js': `${spec}// moved\n`,
    'src/edited.test.js': spec,
  }
  const f = pullRequest({
    t: t,
    options: { before: old },
  })
  renameSync(
    join(
      f.root,
      'src/moved.test.js',
    ),
    join(
      f.root,
      'src/renamed.test.js',
    ),
  )
  f.commit()
  passed({ result: run({ f: f }) })
  assert.equal(
    layout({ f: f }),
    undefined,
  )
  write({
    f: f,
    files: { 'src/edited.test.js': `${spec}${spec}` },
  })
  f.commit()
  rejected({
    f: f,
    paths: ['src/edited.test.js'],
  })
})

test('a helper that defines tests, or is named like one, fails', t => {
  const f = pullRequest({ t: t })
  const helpers = {
    'tests/helpers/with-cases.js': "const { test } = require('node:test');\ntest('hidden', () => {});\n",
    'tests/helpers/fixtures.py': 'def test_hidden():\n    pass\n',
    'tests/helpers/login.test.js': 'export const login = 1;\n',
  }
  write({
    f: f,
    files: helpers,
  })
  f.commit()
  rejected({
    f: f,
    paths: Object.keys(helpers),
  })
})

test('a test the review adds outside a spec folder is caught and sent back for repair', t => {
  const f = pullRequest({
    t: t,
    options: { config: { checkFixAttempts: 1 } },
  })
  write({
    f: f,
    files: { 'src/login.js': 'export const login = 1;\n' },
  })
  f.commit()
  const s = f.load()
  s.actions = [
    { files: { 'src/login.test.js': spec } },
    {},
  ]
  f.save({ value: s })
  assert.equal(
    run({ f: f }).status,
    1,
  )
  const repair = f.load().calls[1].prompt
  assert.match(
    repair,
    /FAIL src\/login\.test\.js: a test outside a feature spec folder/,
  )
})

test('testLayout moves the spec and helper folders for other layouts', t => {
  const f = pullRequest({
    t: t,
    options: {
      config: {
        testLayout: {
          specs: [
            'apps/*/tests/specs/*/**',
            'tests/*/test_*.py',
          ],
          helpers: ['apps/*/tests/support/**'],
        },
      },
    },
  })
  write({
    f: f,
    files: {
      'apps/api/tests/specs/login/password.test.ts': spec,
      'tests/login/test_password.py': 'def test_password():\n    pass\n',
      'apps/api/tests/support/create-user.ts': 'export const createUser = 1;\n',
    },
  })
  f.commit()
  passed({ result: run({ f: f }) })
  assert.match(
    f.load().calls[0].prompt,
    /behavior specs match apps\/\*\/tests\/specs\/\*\/\*\* or tests\/\*\/test_\*\.py; shared test helpers match apps\/\*\/tests\/support\/\*\*\./,
  )
  write({
    f: f,
    files: { 'tests/specs/login/password.test.js': spec },
  })
  f.commit()
  rejected({
    f: f,
    paths: ['tests/specs/login/password.test.js'],
  })
})

test('colocated tests pass while helpers remain free of tests', t => {
  const f = pullRequest({
    t: t,
    options: { config: { testLayout: 'colocated' } },
  })
  write({
    f: f,
    files: { 'src/login.test.js': spec },
  })
  f.commit()
  passed({ result: run({ f: f }) })
  assert.equal(
    layout({ f: f }).ok,
    true,
  )
  write({
    f: f,
    files: { 'tests/helpers/hidden.test.js': spec },
  })
  f.commit()
  rejected({
    f: f,
    paths: ['tests/helpers/hidden.test.js'],
  })
})
