import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed } from '../../helpers/run-deslop.ts'
import { writeMachineSettings } from '../../helpers/write-machine-settings.ts'

const OVERFLOW_MINUTES = 35792
const PERSONAL_LIMIT = 25
const COMMAND_LIMIT = 15
const DEFAULT_FIXES = 3
const MACHINE_FIXES = 7
const BROKEN_LINE = 2
const JSON_INDENT = 2

function check({
  f,
  text,
  scope = 'project',
}: {
  f: ReturnType<typeof createScratchRepo>
  text: string
  scope?: string
}) {
  return spawnSync(process.execPath, [
    f.cli,
    'config',
    '--check',
    '--json',
    '--scope',
    scope,
  ], {
    cwd: f.root,
    env: f.env,
    input: text,
    encoding: 'utf8',
  })
}

test('configuration inspection explains personal overrides, defaults and schema choices without running anything', t => {
  const f = createScratchRepo({ t })
  f.config.reviewerModels = {
    claude: {
      model: 'repository-model',
      effort: 'high',
    },
  }
  f.config.agentTimeoutMinutes = 12
  f.config.mops = {}
  f.configure()
  writeMachineSettings({
    f,
    settings: {
      reviewer: [
        'claude',
        'codex',
      ],
      reviewerModels: { claude: { model: 'personal-model' } },
      agentTimeoutMinutes: 25,
    },
  })
  mkdirSync(
    join(
      f.root,
      '.github',
      'workflows',
    ),
    { recursive: true },
  )
  writeFileSync(
    join(
      f.root,
      '.github',
      'workflows',
      'ci.yml',
    ),
    'jobs:\n  test:\n    name: Tests\n    runs-on: ubuntu-latest\n    steps: []\n',
  )
  const before = f.git({
    args: [
      'status',
      '--porcelain',
    ],
  })
  const result = f.call({
    args: [
      'config',
      '--json',
    ],
  })
  passed({ result })
  const shown = JSON.parse(result.stdout)
  assert.equal(
    shown.effective.commandTimeoutMinutes.tests,
    COMMAND_LIMIT,
  )
  assert.equal(
    shown.effective.mops.base,
    'auto',
  )
  assert.equal(
    shown.sources['/mops/base'].scope,
    'default',
  )
  assert.equal(
    shown.effective.kinds[0].try,
    'none',
  )
  assert.equal(
    shown.schemas.project.properties.reviewer,
    undefined,
  )
  const properties: Record<string, {
    title: string
    description: string
    'x-deslop-group': string
  }> = shown.schemas.project.properties
  Object.values(properties).forEach(field => {
    assert.match(
      field.title,
      /\S/,
    )
    assert.match(
      field.description,
      /\S/,
    )
    assert.match(
      field['x-deslop-group'],
      /^(commands|kinds|reviewer|limits|github|more)$/,
    )
  })
  assert.equal(
    shown.format,
    1,
  )
  assert.equal(
    typeof shown.version,
    'string',
  )
  assert.equal(
    shown.state,
    'valid',
  )
  assert.deepEqual(
    shown.effective.reviewer,
    [
      'claude',
      'codex',
    ],
  )
  assert.deepEqual(
    shown.effective.reviewerModels.claude,
    {
      model: 'personal-model',
      effort: 'high',
    },
  )
  assert.equal(
    shown.effective.agentTimeoutMinutes,
    PERSONAL_LIMIT,
  )
  assert.equal(
    shown.effective.checkFixAttempts,
    DEFAULT_FIXES,
  )
  assert.equal(
    shown.sources['/agentTimeoutMinutes'].scope,
    'person',
  )
  assert.equal(
    shown.sources['/reviewerModels/claude/effort'].scope,
    'project',
  )
  assert.equal(
    shown.schemas.project.properties.agentTimeoutMinutes['x-deslop-group'],
    'limits',
  )
  assert.ok(shown.schemas.project.properties.agentTimeoutMinutes.description)
  assert.ok(shown.choices.commands.includes('tests'))
  assert.ok(shown.choices.instructions.includes('review-code'))
  assert.ok(shown.choices.checks.includes('Tests'))
  const file = shown.files.find(file => file.scope === 'project')
  assert.equal(
    file.sha256,
    createHash('sha256').update(readFileSync(file.path))
      .digest('hex'),
  )
  assert.equal(
    file.active,
    true,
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
    existsSync(join(
      f.root,
      '.deslop',
    )),
    false,
  )
  assert.equal(
    f.load().calls.length,
    0,
  )
  assert.equal(
    f.load().github.length,
    0,
  )
})

test('missing, hidden and broken configuration remains inspectable with its text and error locations', t => {
  const f = createScratchRepo({ t })
  const initial = f.call({
    args: [
      'config',
      '--json',
    ],
  })
  passed({ result: initial })
  const files = JSON.parse(initial.stdout).files
  const machine = files.find(file => file.scope === 'machine').path
  mkdirSync(
    dirname(machine),
    { recursive: true },
  )
  writeFileSync(
    machine,
    JSON.stringify({
      ...f.config,
      checkFixAttempts: 7,
    }),
  )
  const hiddenResult = f.call({
    args: [
      'config',
      '--json',
    ],
  })
  passed({ result: hiddenResult })
  const hidden = JSON.parse(hiddenResult.stdout)
  assert.equal(
    hidden.files.find(file => file.scope === 'machine').hiddenBy,
    join(
      f.root,
      'deslop.config.json',
    ),
  )
  assert.equal(
    hidden.effective.checkFixAttempts,
    DEFAULT_FIXES,
  )
  unlinkSync(join(
    f.root,
    'deslop.config.json',
  ))
  const fallback = f.call({
    args: [
      'config',
      '--json',
    ],
  })
  passed({ result: fallback })
  assert.equal(
    JSON.parse(fallback.stdout).effective.checkFixAttempts,
    MACHINE_FIXES,
  )
  unlinkSync(machine)
  const missing = f.call({
    args: [
      'config',
      '--json',
    ],
  })
  passed({ result: missing })
  assert.equal(
    JSON.parse(missing.stdout).state,
    'missing',
  )
  assert.ok(JSON.parse(missing.stdout).schemas.project.properties.commands)
  const brokenText = '{\n  "commands": }\n'
  writeFileSync(
    join(
      f.root,
      'deslop.config.json',
    ),
    brokenText,
  )
  const brokenResult = f.call({
    args: [
      'config',
      '--json',
    ],
  })
  passed({ result: brokenResult })
  const broken = JSON.parse(brokenResult.stdout)
  assert.equal(
    broken.state,
    'invalid',
  )
  assert.equal(
    broken.files.find(file => file.scope === 'project').text,
    brokenText,
  )
  assert.equal(
    broken.errors[0].line,
    BROKEN_LINE,
  )
  assert.equal(
    typeof broken.errors[0].column,
    'number',
  )
  assert.equal(
    broken.effective,
    null,
  )
})

test('checking a proposal reports independent field errors together with pointers and lines', t => {
  const f = createScratchRepo({ t })
  const text = JSON.stringify({
    ...f.config,
    commands: {
      tests: 42,
      format: 'echo ok',
    },
    kinds: [{
      name: 'UI',
      match: [],
      commands: ['tset'],
      checks: ['deslop'],
      try: 'wrong',
    }],
    checkFixAttempts: -1,
    agentTimeoutMinutes: 0,
    unsupported: true,
  }, null, JSON_INDENT)
  const result = check({
    f,
    text,
  })
  assert.equal(
    result.status,
    1,
    result.stdout + result.stderr,
  )
  const checked = JSON.parse(result.stdout)
  assert.equal(
    checked.valid,
    false,
  )
  const paths = checked.errors.map(error => error.path)
  assert.ok(paths.includes('/commands/tests'))
  assert.ok(paths.includes('/kinds/0/commands/0'))
  assert.ok(paths.includes('/kinds/0/checks/0'))
  assert.ok(paths.includes('/kinds/0/try'))
  assert.ok(paths.includes('/checkFixAttempts'))
  assert.ok(paths.includes('/agentTimeoutMinutes'))
  assert.ok(paths.includes('/unsupported'))
  assert.equal(
    checked.errors.find(error => error.path === '/kinds/0/match').message,
    'UI needs at least one file pattern',
  )
  assert.equal(
    checked.errors.find(error => error.path === '/agentTimeoutMinutes').message,
    'Reviewer time limit must be more than 0 minutes',
  )
  assert.equal(
    checked.errors.find(error => error.path === '/unsupported').message,
    'deslop has no setting called "unsupported"',
  )
  assert.match(
    checked.errors.find(error => error.path === '/kinds/0/commands/0').message,
    /UI.*tset.*format/,
  )

  for (const minutes of [
    -1,
    OVERFLOW_MINUTES,
  ]) {
    const invalid = check({
      f,
      text: JSON.stringify({
        ...f.config,
        agentTimeoutMinutes: minutes,
        checks: [],
      }),
    })
    assert.equal(
      invalid.status,
      1,
    )
    const invalidPaths = JSON.parse(invalid.stdout).errors.map(error => error.path)
    assert.ok(invalidPaths.includes('/agentTimeoutMinutes'))
    assert.ok(invalidPaths.includes('/checks'))
  }

  assert.ok(checked.errors.every(error => Number.isInteger(error.line)))
  assert.equal(
    f.load().calls.length,
    0,
  )
})

test('valid proposals return exact canonical text and personal settings have their own schema', t => {
  const f = createScratchRepo({ t })
  const original = '{broken current configuration'
  writeFileSync(
    join(
      f.root,
      'deslop.config.json',
    ),
    original,
  )
  const result = check({
    f,
    text: JSON.stringify(f.config),
  })
  passed({ result })
  const checked = JSON.parse(result.stdout)
  assert.equal(
    checked.valid,
    true,
  )
  assert.equal(
    checked.text,
    `${JSON.stringify(
      f.config,
      null,
      JSON_INDENT,
    )}\n`,
  )
  const person = check({
    f,
    text: '{"reviewer":"claude"}',
    scope: 'person',
  })
  passed({ result: person })
  assert.equal(
    JSON.parse(person.stdout).text,
    '{\n  "reviewer": "claude"\n}\n',
  )
  const invalidPerson = check({
    f,
    text: '{"reviewer":[],"agentTimeoutMinutes":0,"commands":{}}',
    scope: 'person',
  })
  assert.equal(
    invalidPerson.status,
    1,
  )
  const errors = JSON.parse(invalidPerson.stdout).errors.map(error => error.path)
  assert.ok(errors.includes('/reviewer'))
  assert.ok(errors.includes('/agentTimeoutMinutes'))
  assert.ok(errors.includes('/commands'))
  const overflow = check({
    f,
    scope: 'person',
    text: '{"prices":{"model":{"in":1e999,"cached":0,"out":0}}}',
  })
  assert.equal(
    overflow.status,
    1,
  )
  assert.ok(JSON.parse(overflow.stdout).errors.some(error => error.path === '/prices/model/in'))
  assert.equal(
    readFileSync(
      join(
        f.root,
        'deslop.config.json',
      ),
      'utf8',
    ),
    original,
  )
  assert.equal(
    existsSync(join(
      f.home,
      '.deslop',
      'settings.json',
    )),
    false,
  )
})

test('terminal inspection describes its source and leaves an agent-selected reviewer undecided', t => {
  const f = createScratchRepo({ t })
  f.git({
    args: [
      'symbolic-ref',
      'HEAD',
      'refs/heads/main',
    ],
  })
  f.env.CODEX_THREAD_ID = 'calling-agent'
  const json = f.call({
    args: [
      'config',
      '--json',
    ],
  })
  passed({ result: json })
  assert.equal(
    JSON.parse(json.stdout).effective.reviewer,
    null,
  )
  assert.equal(
    JSON.parse(json.stdout).sources['/reviewer'].scope,
    'agent',
  )
  const plain = f.call({ args: ['config'] })
  passed({ result: plain })
  assert.match(
    plain.stdout,
    /deslop.config.json/,
  )
  assert.match(
    plain.stdout,
    /[Dd]etected from the calling agent/,
  )
  assert.match(
    plain.stdout,
    /45/,
  )
  assert.equal(
    f.load().calls.length,
    0,
  )
})

test('proposal locations follow array items and escaped setting names', t => {
  const f = createScratchRepo({ t })
  const result = check({
    f,
    text: '{"commands":{"a/b~c":42},"kinds":[\n{"name":"UI","match":["**"],"commands":["tset"],"checks":[]}\n]}',
  })
  assert.equal(
    result.status,
    1,
  )
  const errors = JSON.parse(result.stdout).errors
  assert.ok(errors.some(error => error.path === '/commands/a~1b~0c'))
  assert.match(
    errors.find(error => error.path === '/commands/a~1b~0c').message,
    /a\/b~c/,
  )
  assert.equal(
    errors.find(error => error.path === '/kinds/0/commands/0').line,
    BROKEN_LINE,
  )
})

test('instruction aliases identify the project, machine and environment source that actually wins', t => {
  const f = createScratchRepo({ t })
  f.config.instructions = { writing: 'writing.md' }
  writeFileSync(
    join(
      f.root,
      'writing.md',
    ),
    'Repository writing rules',
  )
  f.configure()
  const first = f.call({
    args: [
      'config',
      '--json',
    ],
  })
  passed({ result: first })
  const machineConfig = JSON.parse(first.stdout).files.find(file => file.scope === 'machine').path
  const skill = join(
    dirname(machineConfig),
    'skills',
    'writing',
    'SKILL.md',
  )
  mkdirSync(
    dirname(skill),
    { recursive: true },
  )
  writeFileSync(
    skill,
    'Machine writing rules',
  )
  const local = f.call({
    args: [
      'config',
      '--json',
    ],
  })
  passed({ result: local })
  const localValue = JSON.parse(local.stdout)
  assert.equal(
    localValue.files.find(file => file.scope === 'project').value.instructions.writing,
    'writing.md',
  )
  assert.equal(
    localValue.effective.instructions['kill-ai-slop'],
    skill,
  )
  assert.equal(
    localValue.sources['/instructions/kill-ai-slop'].scope,
    'machine',
  )
  assert.equal(
    localValue.sources['/instructions/kill-ai-slop'].path,
    skill,
  )
  const overrides = join(
    f.home,
    'instruction-overrides.json',
  )
  writeFileSync(
    overrides,
    '{"writing":false}',
  )
  f.env.DESLOP_INSTRUCTIONS = overrides
  const changed = f.call({
    args: [
      'config',
      '--json',
    ],
  })
  passed({ result: changed })
  const value = JSON.parse(changed.stdout)
  assert.equal(
    value.effective.instructions['kill-ai-slop'],
    false,
  )
  assert.equal(
    value.sources['/instructions/kill-ai-slop'].scope,
    'environment',
  )
  assert.equal(
    value.sources['/instructions/kill-ai-slop'].path,
    overrides,
  )
  assert.equal(
    value.sources['/instructions/kill-ai-slop'].pointer,
    '/writing',
  )
  assert.equal(
    f.load().calls.length,
    0,
  )
})

test('an unavailable instruction override returns a repairable inspection instead of running or crashing', t => {
  const f = createScratchRepo({ t })
  const missing = join(
    f.home,
    'missing-instructions.json',
  )
  f.env.DESLOP_INSTRUCTIONS = missing
  const result = f.call({
    args: [
      'config',
      '--json',
    ],
  })
  passed({ result })
  const shown = JSON.parse(result.stdout)
  assert.equal(
    shown.state,
    'invalid',
  )
  assert.equal(
    shown.effective,
    null,
  )
  assert.ok(shown.schemas.project.properties.instructions)
  assert.equal(
    shown.errors[0].file,
    missing,
  )
  assert.match(
    shown.errors[0].message,
    /Cannot read/,
  )
  assert.equal(
    f.load().calls.length,
    0,
  )
})
