import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { runOnTerminal } from '../../helpers/run-on-terminal.ts'
import { passed, runDeslop } from '../../helpers/run-deslop.ts'

const project = fileURLToPath(new URL(
  '../../..',
  import.meta.url,
))
const json = ({ path }: { path: string }) => JSON.parse(readFileSync(
  path,
  'utf8',
))

function prepare({
  t,
  manager = 'npm',
  scripts = {},
}: {
  t: Parameters<typeof createScratchRepo>[0]['t']
  manager?: string
  scripts?: Record<string, string>
}) {
  const f = createScratchRepo({ t })
  rmSync(join(
    f.root,
    'deslop.config.json',
  ))
  writeFileSync(
    join(
      f.root,
      'package.json',
    ),
    JSON.stringify({
      type: 'module',
      packageManager: `${manager}@1.0.0`,
      scripts,
    }),
  )
  writeFileSync(join(
    f.home,
    'bin',
    manager,
  ), `#!/usr/bin/env node
const fs = require('node:fs'), cp = require('node:child_process');
if(process.argv[2] === 'install') {
 fs.mkdirSync('node_modules', {recursive:true});
 fs.symlinkSync(${JSON.stringify(project)}, 'node_modules/deslop', 'dir');
 fs.writeFileSync('install-args.json', JSON.stringify(process.argv.slice(2)));
} else if(process.argv[2] === 'node') {
 fs.writeFileSync('yarn-node-used.txt', 'yes');
 const child = cp.spawnSync(process.execPath, process.argv.slice(3), {stdio:'inherit'});
 process.exit(child.status ?? 1);
} else {
 const script = JSON.parse(fs.readFileSync('package.json')).scripts[process.argv[3]];
 cp.execSync(script, {stdio:'inherit'});
}
`, { mode: 0o755 })
  symlinkSync(
    join(
      project,
      'bin/deslop.js',
    ),
    join(
      f.home,
      'bin/deslop',
    ),
  )
  writeFileSync(
    join(
      f.root,
      '.gitignore',
    ),
    'node_modules\ninstall-args.json\nyarn-node-used.txt\n',
  )

  return f
}

for (const manager of [
  'npm',
  'pnpm',
  'yarn',
  'bun',
]) {
  test(`lint setup uses ${manager}, pins dependencies and fixes old code only from a clean tree`, t => {
    const f = prepare({
      t,
      manager,
    })
    writeFileSync(
      join(
        f.root,
        'old.js',
      ),
      'export const pair = {left:1,right:2};\nconst unused = 1;\n',
    )
    f.commit()
    const result = f.call({
      args: [
        'init',
        '--command',
        'tests=node --version',
        '--no-pr-template',
      ],
    })
    passed({ result })
    assert.match(
      result.stdout,
      /lint: fixed [1-9]\d* files/,
    )
    assert.match(
      readFileSync(
        join(
          f.root,
          'old.js',
        ),
        'utf8',
      ),
      /\n\s+left:/,
    )
    assert.match(
      readFileSync(
        join(
          f.root,
          'old.js',
        ),
        'utf8',
      ),
      /unused/,
    )
    const pkg = json({
      path: join(
        f.root,
        'package.json',
      ),
    })
    assert.equal(
      pkg.scripts.lint,
      'deslop lint --config eslint.config.mjs .',
    )
    assert.equal(
      pkg.scripts['lint:fix'],
      'deslop lint --config eslint.config.mjs . --fix',
    )
    assert.equal(
      pkg.devDependencies.eslint,
      undefined,
    )
    assert.match(
      pkg.devDependencies.deslop,
      /\/v\d+\.\d+\.\d+\/deslop.tgz$/,
    )
    assert.equal(
      json({
        path: join(
          f.root,
          'install-args.json',
        ),
      })[0],
      'install',
    )
    assert.match(
      f.git({
        args: [
          'status',
          '--porcelain',
        ],
      }),
      /old.js/,
    )
  })
}

for (const existing of [
  true,
  false,
]) {
  test(`project lint ${existing ? 'already exists' : 'is added'}; shipped rules review only touched files`, t => {
    const scripts = existing ? {
      lint: 'node --version',
      'lint:fix': 'node --version',
    } : {}
    const f = prepare({
      t,
      scripts,
    })
    const manifestPath = join(
      f.root,
      'package.json',
    )
    const manifest = json({ path: manifestPath })
    manifest.devDependencies = { eslint: '^8.57.0' }
    writeFileSync(
      manifestPath,
      JSON.stringify(manifest),
    )
    const original = 'export default [{ rules: {} }]\n'
    writeFileSync(
      join(
        f.root,
        'eslint.config.mjs',
      ),
      original,
    )
    writeFileSync(
      join(
        f.root,
        'old.js',
      ),
      'const unused = 1;\n',
    )
    f.commit()
    passed({
      result: f.call({
        args: [
          'init',
          '--command',
          'lint=npm run lint',
          '--no-pr-template',
        ],
      }),
    })
    assert.equal(
      readFileSync(
        join(
          f.root,
          'eslint.config.mjs',
        ),
        'utf8',
      ),
      original,
    )
    const pkg = json({
      path: join(
        f.root,
        'package.json',
      ),
    })
    assert.equal(
      pkg.devDependencies.eslint,
      '^8.57.0',
    )
    assert.equal(
      pkg.scripts.lint,
      existing ? scripts.lint : 'deslop lint --config eslint.deslop.config.mjs .',
    )
    assert.equal(
      pkg.scripts['lint:fix'],
      existing ? scripts['lint:fix'] : 'deslop lint --config eslint.deslop.config.mjs . --fix',
    )
    assert.equal(
      pkg.scripts[existing ? 'lint:deslop' : 'lint'],
      'deslop lint --config eslint.deslop.config.mjs .',
    )
    assert.equal(
      pkg.scripts[existing ? 'lint:deslop:fix' : 'lint:fix'],
      'deslop lint --config eslint.deslop.config.mjs . --fix',
    )
    const config = json({
      path: join(
        f.root,
        'deslop.config.json',
      ),
    })
    config.reviewers = f.config.reviewers
    config.checkFixAttempts = 0
    writeFileSync(
      join(
        f.root,
        'deslop.config.json',
      ),
      JSON.stringify(config),
    )
    f.commit()
    f.git({
      args: [
        'branch',
        'review-base',
      ],
    })
    writeFileSync(
      join(
        f.root,
        'changed.js',
      ),
      'export const pair = {left:1,right:2};\n',
    )
    f.commit()
    passed({
      result: f.call({
        args: [
          'run',
          '--local',
          '--base',
          'review-base',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    const checks = f.runs()[0].checks
    assert.ok(checks.some(check => check.name === 'lint' && check.ok))
    assert.ok(checks.some(check => check.name === 'deslop lint' && check.ok))
    assert.equal(
      readFileSync(
        join(
          f.root,
          'old.js',
        ),
        'utf8',
      ),
      'const unused = 1\n',
    )
    assert.match(
      readFileSync(
        join(
          f.root,
          'changed.js',
        ),
        'utf8',
      ),
      /\n\s+left:/,
    )
    writeFileSync(
      join(
        f.root,
        'changed.js',
      ),
      'const unusedChanged = 1\n',
    )
    f.commit()
    const failed = f.call({
      args: [
        'run',
        '--fresh',
        '--local',
        '--base',
        'review-base',
        '--reviewer',
        'fixture',
      ],
    })
    assert.equal(
      failed.status,
      1,
      failed.stdout + failed.stderr,
    )
    const lint = f.runs().flatMap(run => run.checks)
      .find(check => check.name === 'deslop lint' && !check.ok)
    assert.ok(lint)
    assert.match(
      readFileSync(
        lint.log,
        'utf8',
      ),
      /unusedChanged/,
    )
    assert.doesNotMatch(
      readFileSync(
        lint.log,
        'utf8',
      ),
      /old\.js/,
    )
  })
}

test('dirty setup installs wiring but leaves old code alone and prints the fix command', t => {
  const f = prepare({ t })
  const old = 'export const pair = {left:1,right:2};\n'
  writeFileSync(
    join(
      f.root,
      'old.js',
    ),
    old,
  )
  const result = f.call({
    args: [
      'init',
      '--command',
      'tests=node --version',
      '--no-pr-template',
    ],
  })
  passed({ result })
  assert.match(
    result.stdout,
    /starting tree was dirty; run npm run lint:fix/,
  )
  assert.equal(
    readFileSync(
      join(
        f.root,
        'old.js',
      ),
      'utf8',
    ),
    old,
  )
})

test('machine and opt-out setup are read-only for lint; explicit machine lint opts in and preview never installs', t => {
  for (const args of [
    ['--machine'],
    ['--no-lint'],
    [
      '--machine',
      '--lint',
    ],
  ]) {
    const f = prepare({ t })
    const result = f.call({
      args: [
        'init',
        '--json',
        '--command',
        'tests=node --version',
        ...args,
      ],
    })
    passed({ result })
    const plan = JSON.parse(result.stdout)
    assert.equal(
      Boolean(plan.lint),
      args.includes('--lint'),
    )
    assert.equal(
      plan.config.lintConfig,
      args.includes('--lint') ? 'eslint.config.mjs' : undefined,
    )
    assert.equal(
      json({
        path: join(
          f.root,
          'package.json',
        ),
      }).devDependencies,
      undefined,
    )
  }
})

test('script collisions fail before any setup writes and flags cannot contradict each other', t => {
  const f = prepare({
    t,
    scripts: {
      lint: 'node --version',
      'lint:deslop': 'node --version',
    },
  })
  const before = f.git({
    args: [
      'status',
      '--porcelain',
    ],
  })
  const result = f.call({
    args: [
      'init',
      '--command',
      'tests=node --version',
    ],
  })
  assert.equal(
    result.status,
    1,
  )
  assert.match(
    result.stderr,
    /already taken/,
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
  const flags = f.call({
    args: [
      'init',
      '--json',
      '--lint',
      '--no-lint',
    ],
  })
  assert.equal(
    flags.status,
    1,
  )
  assert.match(
    flags.stderr,
    /Choose --lint or --no-lint/,
  )
})

test('terminal setup asks once for lint and accepts declining without writing lint files', t => {
  const f = prepare({ t })
  const result = runOnTerminal({
    f,
    options: {
      args: [
        'init',
        '--check',
        'Tests',
        '--no-pr-template',
      ],
      input: 'tests=node --version\n\nrepo\nn\n',
    },
  })
  passed({ result })
  assert.equal(
    result.stdout.match(/Add Deslop lint rules/g)?.length,
    1,
  )
  assert.equal(
    json({
      path: join(
        f.root,
        'deslop.config.json',
      ),
    }).lintConfig,
    undefined,
  )
  assert.equal(
    json({
      path: join(
        f.root,
        'package.json',
      ),
    }).devDependencies,
    undefined,
  )
})

test('modern Yarn setup disables install scripts through its supported setting', t => {
  const f = prepare({
    t,
    manager: 'yarn',
  })
  const path = join(
    f.root,
    'package.json',
  )
  const manifest = json({ path })
  manifest.packageManager = 'yarn@4.0.0'
  writeFileSync(
    path,
    JSON.stringify(manifest),
  )
  const result = f.call({
    args: [
      'init',
      '--json',
    ],
  })
  passed({ result })
  const install = JSON.parse(result.stdout).lint.install
  assert.equal(
    install.command,
    'yarn',
  )
  assert.deepEqual(
    install.args,
    ['install'],
  )
  assert.equal(
    install.env.YARN_ENABLE_SCRIPTS,
    'false',
  )
})

test('initial cleanup never writes through a symlink', t => {
  const f = prepare({ t })
  const outside = join(
    f.home,
    'outside.js',
  )
  const source = 'export const pair = {left:1,right:2};\n'
  writeFileSync(
    outside,
    source,
  )
  symlinkSync(
    outside,
    join(
      f.root,
      'linked.js',
    ),
  )
  writeFileSync(
    join(
      f.root,
      'regular.js',
    ),
    source,
  )
  f.commit()
  passed({
    result: f.call({
      args: [
        'init',
        '--command',
        'tests=node --version',
        '--no-pr-template',
      ],
    }),
  })
  assert.equal(
    readFileSync(
      outside,
      'utf8',
    ),
    source,
  )
  assert.match(
    readFileSync(
      join(
        f.root,
        'regular.js',
      ),
      'utf8',
    ),
    /\n\s+left:/,
  )
})

test('machine lint uses its saved mop settings in both cleanup and review', t => {
  const f = prepare({ t })
  const candidate = join(
    f.home,
    'candidate.json',
  )
  const config = {
    ...f.config,
    logging: 'off',
    comments: 'off',
    commands: {},
    kinds: [{
      name: 'code',
      match: ['**'],
      commands: [],
      checks: [],
    }],
  }
  delete config.fallbackLint
  writeFileSync(
    candidate,
    JSON.stringify(config),
  )
  writeFileSync(
    join(
      f.root,
      'app.js',
    ),
    "console.log('allowed')\n",
  )
  f.commit()
  passed({
    result: f.call({
      args: [
        'init',
        '--machine',
        '--lint',
        '--config',
        candidate,
      ],
    }),
  })
  f.commit()
  f.git({
    args: [
      'branch',
      'review-base',
    ],
  })
  writeFileSync(
    join(
      f.root,
      'app.js',
    ),
    "console.log('still allowed')\n",
  )
  f.commit()
  passed({
    result: f.call({
      args: [
        'run',
        '--local',
        '--base',
        'review-base',
        '--reviewer',
        'fixture',
      ],
    }),
  })
  assert.ok(f.runs()[0].checks.some(check => check.name === 'deslop lint' && check.ok))
  passed({ result: f.call({ args: ['lint'] }) })
})

test('manual lint paths are relative to the invoking directory and refuse paths outside the repository', t => {
  const f = prepare({ t })
  passed({
    result: f.call({
      args: [
        'init',
        '--command',
        'tests=node --version',
        '--no-pr-template',
      ],
    }),
  })
  const source = 'export const pair = {left:1,right:2};\n'
  const child = join(
    f.root,
    'child',
  )
  mkdirSync(child)
  writeFileSync(
    join(
      child,
      'one.js',
    ),
    source,
  )
  writeFileSync(
    join(
      f.root,
      'root.js',
    ),
    source,
  )
  passed({
    result: runDeslop({
      cwd: child,
      env: f.env,
      args: [
        'lint',
        '--fix',
        '.',
      ],
    }),
  })
  assert.equal(
    readFileSync(
      join(
        f.root,
        'root.js',
      ),
      'utf8',
    ),
    source,
  )
  assert.match(
    readFileSync(
      join(
        child,
        'one.js',
      ),
      'utf8',
    ),
    /\n\s+left:/,
  )
  const outside = f.call({
    args: [
      'lint',
      '--fix',
      f.home,
    ],
  })
  assert.equal(
    outside.status,
    1,
  )
  assert.match(
    outside.stderr,
    /outside the repository/,
  )
})

test('malformed manifests stay warnings in a default preview, and explicit lint reports its prerequisite', t => {
  const f = prepare({ t })
  writeFileSync(
    join(
      f.root,
      'package.json',
    ),
    'invalid json',
  )
  writeFileSync(
    join(
      f.root,
      'package-lock.json',
    ),
    '{}',
  )
  const preview = f.call({
    args: [
      'init',
      '--json',
    ],
  })
  passed({ result: preview })
  assert.equal(
    JSON.parse(preview.stdout).lint,
    null,
  )
  assert.ok(JSON.parse(preview.stdout).warnings.some(warning => /package.json/.test(warning)))
  const explicit = f.call({
    args: [
      'init',
      '--json',
      '--lint',
    ],
  })
  assert.equal(
    explicit.status,
    1,
  )
  assert.match(
    explicit.stderr,
    /needs package.json/,
  )
})

test('PnP projects run initial cleanup and later lint through the package manager node environment', t => {
  const f = prepare({
    t,
    manager: 'yarn',
  })
  writeFileSync(
    join(
      f.root,
      '.pnp.cjs',
    ),
    'module.exports = {}\n',
  )
  writeFileSync(
    join(
      f.root,
      'old.js',
    ),
    'export const pair = {left:1,right:2};\n',
  )
  f.commit()
  passed({
    result: f.call({
      args: [
        'init',
        '--command',
        'tests=node --version',
        '--no-pr-template',
      ],
    }),
  })
  assert.equal(
    readFileSync(
      join(
        f.root,
        'yarn-node-used.txt',
      ),
      'utf8',
    ),
    'yes',
  )
  assert.match(
    readFileSync(
      join(
        f.root,
        'old.js',
      ),
      'utf8',
    ),
    /\n\s+left:/,
  )
  rmSync(join(
    f.root,
    'yarn-node-used.txt',
  ))
  passed({
    result: f.call({
      args: [
        'lint',
        'old.js',
      ],
    }),
  })
  assert.equal(
    readFileSync(
      join(
        f.root,
        'yarn-node-used.txt',
      ),
      'utf8',
    ),
    'yes',
  )
})
