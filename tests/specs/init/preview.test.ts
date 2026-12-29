import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed } from '../../helpers/run-deslop.ts'

function unconfigured({ f }: { f: ReturnType<typeof createScratchRepo> }) {
  unlinkSync(join(
    f.root,
    'deslop.config.json',
  ))
}

test('setup preview discovers declared commands and checks without writing or running them', t => {
  const f = createScratchRepo({ t })
  unconfigured({ f })
  writeFileSync(
    join(
      f.root,
      'package.json',
    ),
    JSON.stringify({
      scripts: {
        test: 'exit 1',
        lint: 'exit 2',
        start: 'exit 3',
      },
      packageManager: 'pnpm@10.0.0',
    }),
  )
  writeFileSync(
    join(
      f.root,
      'pnpm-lock.yaml',
    ),
    'lockfileVersion: 9\n',
  )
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
  const manifest = readFileSync(
    join(
      f.root,
      'package.json',
    ),
    'utf8',
  )
  const result = f.call({
    args: [
      'init',
      '--json',
      '--no-lint',
    ],
  })
  passed({ result })
  const plan = JSON.parse(result.stdout)
  assert.equal(
    plan.format,
    1,
  )
  assert.equal(
    typeof plan.version,
    'string',
  )
  assert.deepEqual(
    plan.config.commands,
    {
      test: 'pnpm run test',
      lint: 'pnpm run lint',
    },
  )
  assert.deepEqual(
    plan.config.kinds.find(kind => kind.name === 'code').checks,
    ['Tests'],
  )
  assert.ok(plan.proposals.some(item => item.path === '/commands/test' && /package.json/.test(item.because)))
  assert.equal(
    plan.proposals.find(item => item.path === '/kinds/1/checks/0').because,
    'The job "Tests" in .github/workflows/ci.yml.',
  )
  assert.equal(
    plan.dependency.name,
    'deslop',
  )
  assert.equal(
    plan.dependency.version,
    plan.version,
  )
  assert.match(
    plan.dependency.install,
    /pnpm.*deslop/,
  )
  assert.ok(plan.files.some(file => file.path === join(
    f.root,
    'deslop.config.json',
  ) && file.action === 'create' && JSON.parse(file.text).commands.test === 'pnpm run test'))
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
    readFileSync(
      join(
        f.root,
        'package.json',
      ),
      'utf8',
    ),
    manifest,
  )
  assert.equal(
    f.load().calls.length,
    0,
  )
})

test('a preview reports absent commands and existing-file conflicts and accepts explicit machine setup', t => {
  const f = createScratchRepo({ t })
  const conflict = f.call({
    args: [
      'init',
      '--json',
      '--no-lint',
    ],
  })
  passed({ result: conflict })
  assert.ok(JSON.parse(conflict.stdout).conflicts.some(file => file.path === join(
    f.root,
    'deslop.config.json',
  )))
  unconfigured({ f })
  const empty = f.call({
    args: [
      'init',
      '--json',
      '--no-lint',
    ],
  })
  passed({ result: empty })
  const plan = JSON.parse(empty.stdout)
  assert.deepEqual(
    plan.config.commands,
    {},
  )
  assert.ok(plan.warnings.some(message => /command/i.test(message)))
  const explicit = f.call({
    args: [
      'init',
      '--json',
      '--no-lint',
      '--machine',
      '--command',
      'tests=npm test',
      '--check',
      'Remote tests',
    ],
  })
  passed({ result: explicit })
  const machine = JSON.parse(explicit.stdout)
  assert.deepEqual(
    machine.config.commands,
    { tests: 'npm test' },
  )
  assert.deepEqual(
    machine.config.kinds.find(kind => kind.name === 'code').checks,
    ['Remote tests'],
  )
  assert.equal(
    machine.files.length,
    1,
  )
  assert.match(
    machine.files[0].path,
    /\.deslop\/repos\/.+\/config.json$/,
  )
  assert.ok(machine.proposals.some(item => item.path === '/commands/tests' && /explicit/i.test(item.because)))
})

test('setup discovery reads language declarations and rejects ambiguous package managers without inventing commands', t => {
  const f = createScratchRepo({ t })
  unconfigured({ f })
  writeFileSync(
    join(
      f.root,
      'Cargo.toml',
    ),
    '[package]\nname = "sample"\nversion = "0.1.0"\n',
  )
  writeFileSync(
    join(
      f.root,
      'pyproject.toml',
    ),
    '[tool.pytest.ini_options]\ntestpaths = ["tests"]\n',
  )
  writeFileSync(
    join(
      f.root,
      'go.mod',
    ),
    '  module sample\n\ngo 1.24\n',
  )
  writeFileSync(
    join(
      f.root,
      'Makefile',
    ),
    'check:\n\t@exit 1\nstart:\n\t@exit 2\n',
  )
  const result = f.call({
    args: [
      'init',
      '--json',
      '--no-lint',
    ],
  })
  passed({ result })
  const plan = JSON.parse(result.stdout)
  assert.deepEqual(plan.config.commands, {
    'rust-tests': 'cargo test',
    'python-tests': 'python -m pytest',
    'go-tests': 'go test ./...',
    'make-check': 'make check',
  })

  for (const name of Object.keys(plan.config.commands)) {
    assert.ok(plan.proposals.some(item => item.path === `/commands/${name}` && /Cargo.toml|pyproject.toml|go.mod|Makefile/.test(item.because)))
  }

  assert.equal(
    plan.dependency.value,
    `https://github.com/leonardourci/deslop/releases/download/v${plan.version}/deslop.tgz`,
  )
  assert.match(
    plan.dependency.install,
    /--global/,
  )
  writeFileSync(
    join(
      f.root,
      'package.json',
    ),
    '{"scripts":{"test":"exit 99"}}',
  )
  writeFileSync(
    join(
      f.root,
      'package-lock.json',
    ),
    '{}',
  )
  writeFileSync(
    join(
      f.root,
      'yarn.lock',
    ),
    '',
  )
  writeFileSync(
    join(
      f.root,
      'Cargo.toml',
    ),
    'not = [valid',
  )
  const uncertain = f.call({
    args: [
      'init',
      '--json',
      '--no-lint',
    ],
  })
  passed({ result: uncertain })
  const shown = JSON.parse(uncertain.stdout)
  assert.equal(
    shown.config.commands.test,
    undefined,
  )
  assert.equal(
    shown.config.commands['rust-tests'],
    undefined,
  )
  assert.ok(shown.warnings.some(message => /Several package managers/.test(message)))
  assert.ok(shown.warnings.some(message => /Cargo.toml/.test(message)))

  for (const text of [
    'module\n\ngo 1.24\n',
    'module // no path\n',
  ]) {
    writeFileSync(
      join(
        f.root,
        'go.mod',
      ),
      text,
    )
    const invalidGo = f.call({
      args: [
        'init',
        '--json',
        '--no-lint',
      ],
    })
    passed({ result: invalidGo })
    const proposal = JSON.parse(invalidGo.stdout)
    assert.equal(
      proposal.config.commands['go-tests'],
      undefined,
    )
    assert.ok(proposal.warnings.some(message => /go.mod/.test(message)))
  }

  assert.equal(
    f.load().calls.length,
    0,
  )
})

test('explicit checks replace discovered explanations and workflow names are ordinary data', t => {
  const f = createScratchRepo({ t })
  unconfigured({ f })
  mkdirSync(
    join(
      f.root,
      '.github',
      'workflows',
    ),
    { recursive: true },
  )
  const workflow = join(
    f.root,
    '.github',
    'workflows',
    'checks.yml',
  )
  writeFileSync(
    workflow,
    'jobs:\n  test:\n    name: Discovered tests\n    runs-on: ubuntu-latest\n    steps: []\n',
  )
  const result = f.call({
    args: [
      'init',
      '--json',
      '--no-lint',
      '--check',
      'Explicit tests',
    ],
  })
  passed({ result })
  const plan = JSON.parse(result.stdout)
  assert.deepEqual(
    plan.config.kinds[1].checks,
    ['Explicit tests'],
  )
  assert.match(
    plan.proposals.find(item => item.path === '/kinds/1/checks/0').because,
    /Explicit/,
  )
  writeFileSync(
    workflow,
    'jobs:\n  first:\n    name: constructor\n  second:\n    name: __proto__\n  third:\n    name: CodeRabbitAI\n',
  )
  const names = f.call({
    args: [
      'init',
      '--json',
      '--no-lint',
    ],
  })
  passed({ result: names })
  assert.deepEqual(
    JSON.parse(names.stdout).config.kinds[1].checks,
    [
      'constructor',
      '__proto__',
    ],
  )
  assert.equal(
    JSON.parse(names.stdout).valid,
    true,
  )
})

test('normal setup preserves a configuration created after its first missing-file check', t => {
  const f = createScratchRepo({ t })
  unconfigured({ f })
  const manifest = join(
    f.root,
    'package.json',
  )
  const target = join(
    f.root,
    'deslop.config.json',
  )
  const preload = join(
    f.home,
    'competing-init.cjs',
  )
  const competing = '{"createdBy":"another setup"}\n'
  writeFileSync(
    manifest,
    '{}',
  )
  writeFileSync(preload, `const fs=require('node:fs'),read=fs.readFileSync;let created=false;
fs.readFileSync=function(file,...args){if(!created&&String(file)===${JSON.stringify(manifest)}){created=true;fs.writeFileSync(${JSON.stringify(target)},${JSON.stringify(competing)},{flag:'wx'})}return read.call(this,file,...args)};
require('node:module').syncBuiltinESMExports();`)
  f.env.NODE_OPTIONS += ` --require=${preload}`
  const result = f.call({
    args: [
      'init',
      '--command',
      'tests=npm test',
      '--no-pr-template',
    ],
  })
  assert.equal(
    result.status,
    1,
    result.stdout + result.stderr,
  )
  assert.equal(
    readFileSync(
      target,
      'utf8',
    ),
    competing,
  )
  assert.equal(
    f.load().calls.length,
    0,
  )
})

test('normal setup does not overwrite a configuration created at its final write', t => {
  const f = createScratchRepo({ t })
  unconfigured({ f })
  const target = join(
    f.root,
    'deslop.config.json',
  )
  const preload = join(
    f.home,
    'competing-write.cjs',
  )
  const competing = '{"createdBy":"a concurrent writer"}\n'
  writeFileSync(preload, `const fs=require('node:fs'),write=fs.writeFileSync;let created=false;
fs.writeFileSync=function(file,...args){if(!created&&String(file)===${JSON.stringify(target)}){created=true;write(${JSON.stringify(target)},${JSON.stringify(competing)},{flag:'wx'})}return write.call(this,file,...args)};
require('node:module').syncBuiltinESMExports();`)
  f.env.NODE_OPTIONS += ` --require=${preload}`
  const result = f.call({
    args: [
      'init',
      '--command',
      'tests=npm test',
      '--no-pr-template',
    ],
  })
  assert.equal(
    result.status,
    1,
    result.stdout + result.stderr,
  )
  assert.equal(
    readFileSync(
      target,
      'utf8',
    ),
    competing,
  )
})

test('unreadable build declarations are warnings instead of aborting setup preview', t => {
  const f = createScratchRepo({ t })
  unconfigured({ f })
  mkdirSync(join(
    f.root,
    'Makefile',
  ))
  mkdirSync(join(
    f.root,
    'go.mod',
  ))
  const result = f.call({
    args: [
      'init',
      '--json',
      '--no-lint',
    ],
  })
  passed({ result })
  const plan = JSON.parse(result.stdout)
  assert.deepEqual(
    plan.config.commands,
    {},
  )
  assert.ok(plan.warnings.some(message => /Makefile/.test(message)))
  assert.ok(plan.warnings.some(message => /go.mod/.test(message)))
})
