import type { TestContext } from 'node:test'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { realCodex } from '../../helpers/find-real-codex.ts'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { answer } from '../../helpers/answer-question.ts'
import { asked, passed, runDeslop } from '../../helpers/run-deslop.ts'
import type { TryMode } from '../../../src/types.ts'

const filesystemRules = ({ args }: { args: string[] }): Record<string, string> =>
  JSON.parse(args.find(arg => arg.startsWith('permissions.deslop.filesystem='))
    .replace(
      'permissions.deslop.filesystem=',
      '',
    )
    .replaceAll(
      '"=',
      '":',
    ))

function reviewedBy({
  t,
  reviewer,
  tried = 'none',
}: {
  t: TestContext
  reviewer: string
  tried?: TryMode
}) {
  const f = createScratchRepo({ t: t })
  f.env.SERVICE_TOKEN = 'fixture'
  f.config.kinds[0].try = tried
  f.config.tryPaths = ['public']
  f.git({
    args: [
      'switch',
      'main',
    ],
  })
  mkdirSync(
    join(
      f.root,
      'tests',
      'specs',
      'work',
    ),
    { recursive: true },
  )
  writeFileSync(
    join(
      f.root,
      'tests',
      'specs',
      'work',
      'work.test.js',
    ),
    '',
  )
  writeFileSync(
    join(
      f.root,
      '.gitignore',
    ),
    '.env\nbackups/\nbuild/\npublic/images/\n',
  )
  f.commit()
  f.git({
    args: [
      'switch',
      'change',
    ],
  })
  f.git({
    args: [
      'rebase',
      'main',
    ],
  })
  f.configure()
  symlinkSync(
    f.home,
    join(
      f.root,
      'outside',
    ),
  )
  f.commit()
  f.git({
    args: [
      'switch',
      'main',
    ],
  })
  const home = realpathSync(f.home)
  const root = join(
    home,
    'linked',
  )
  f.git({
    args: [
      'worktree',
      'add',
      root,
      'change',
    ],
  })
  writeFileSync(
    join(
      root,
      '.env',
    ),
    'TOKEN=fixture',
  )
  mkdirSync(join(
    root,
    'backups',
  ))
  mkdirSync(
    join(
      root,
      'public',
      'images',
    ),
    { recursive: true },
  )
  writeFileSync(
    join(
      root,
      'public',
      'images',
      'generated.svg',
    ),
    '',
  )
  writeFileSync(
    join(
      root,
      'backups',
      'account.json',
    ),
    '{}',
  )
  mkdirSync(
    join(
      root,
      'build',
      'api',
    ),
    { recursive: true },
  )
  writeFileSync(
    join(
      root,
      'build',
      'bundle.js',
    ),
    '',
  )
  writeFileSync(
    join(
      root,
      'build',
      'api',
      '.env',
    ),
    'TOKEN=fixture',
  )
  writeFileSync(
    join(
      root,
      'build',
      'api',
      '.env.test',
    ),
    'TOKEN=fixture',
  )
  writeFileSync(
    join(
      root,
      'build',
      'private.pem',
    ),
    'private',
  )
  passed({
    result: runDeslop({
      cwd: root,
      env: f.env,
      args: [
        'run',
        '--reviewer',
        reviewer,
      ],
    }),
  })
  const { args } = f.load().calls.at(-1)

  return {
    f,
    args: args as string[],
    home,
    root,
  }
}

test(
  'a Codex review reads the repository with its shell but writes only the files the review covers',
  t => {
    const {
      args,
      home,
      root,
    } = reviewedBy({
      t,
      reviewer: 'codex',
    })
    const rules = filesystemRules({ args })
    const writable = Object.keys(rules).filter(path => rules[path] === 'write')
    assert.deepEqual(
      writable.filter(path => path.startsWith(root)).sort(),
      [
        '__tests__',
        'check.cjs',
        'deslop.config.json',
        'test',
        'tests',
        'work.txt',
      ].map(path => join(
        root,
        path,
      )),
    )
    const [
      findingsFile,
      ...others
    ] = writable.filter(path => !path.startsWith(root))
    assert.match(
      findingsFile,
      /\/reviews\/change\/[\d-]+\.json$/,
    )
    assert.deepEqual(
      others,
      [],
    )
    assert.equal(
      rules[root],
      'read',
    )
    assert.deepEqual(
      Object.keys(rules).filter(path => rules[path] === 'read' && path.startsWith(home) && !path.startsWith(root))
        .sort(),
      [
        join(
          home,
          'bin',
          'codex',
        ),
        join(
          home,
          'repo',
          '.git',
        ),
      ],
    )

    for (const path of [
      join(
        root,
        '.env',
      ),
      ':tmpdir',
      ':slash_tmp',
    ]) {
      assert.equal(
        rules[path],
        'deny',
        path,
      )
    }

    for (const setting of [
      'permissions.deslop.network.enabled=false',
      'shell_environment_policy={inherit="core",set={GIT_CONFIG_GLOBAL="/dev/null"}}',
      'features.apps=false',
      'features.plugins=false',
      'agents.enabled=false',
      'web_search="disabled"',
    ]) {
      assert.ok(
        args.includes(setting),
        setting,
      )
    }

    assert.ok(!args.some(arg => /shell_tool=false|permissions\.deslop\.extends/.test(arg)))
  },
)

test(
  'a Claude review opens only the repository and its findings file, edits only what the review covers and has no connectors',
  t => {
    const {
      args,
      root,
    } = reviewedBy({
      t,
      reviewer: 'claude',
    })
    const value = ({ flag }: { flag: string }) => args[args.indexOf(flag) + 1]
    const allowed = value({ flag: '--allowedTools' }).split(',')
    const { permissions } = JSON.parse(value({ flag: '--settings' }))
    const reads = allowed.filter(rule => /^(Read|Glob|Grep|Bash)/.test(rule))
    assert.equal(
      reads.length,
      1,
    )
    assert.match(
      reads[0],
      /^Read\(\/\/.+\/reviews\/change\/[\d-]+\.json\)$/,
    )
    assert.deepEqual(
      permissions.allow,
      allowed,
    )
    assert.deepEqual(
      allowed.filter(rule => rule.startsWith(`Edit(/${root}`) && !rule.endsWith('/**)')).sort(),
      [
        '__tests__',
        'check.cjs',
        'deslop.config.json',
        'test',
        'tests',
        'work.txt',
      ].map(path => `Edit(/${join(
        root,
        path,
      )})`),
    )
    assert.ok(permissions.deny.includes(`Read(/${join(
      root,
      '.env',
    )})`))
    assert.equal(
      value({ flag: '--permission-mode' }),
      'dontAsk',
    )
    assert.ok(args.includes('--strict-mcp-config'))
    assert.equal(
      value({ flag: '--mcp-config' }),
      '{"mcpServers":{}}',
    )
  },
)

test(
  'the real Codex sandbox lets a review read the repository and nothing private, and write only what it covers',
  {
    skip: !realCodex
      ? 'needs the Codex macOS sandbox'
      : false,
  },
  async t => {
    const {
      f,
      args,
      root,
    } = reviewedBy({
      t,
      reviewer: 'codex',
    })
    writeFileSync(
      join(
        f.home,
        'secret.txt',
      ),
      'private',
    )
    const server = createServer()
    t.after(() => server.close())
    await new Promise<void>(listening => server.listen(
      0,
      '127.0.0.1',
      listening,
    ))
    const { port } = server.address() as AddressInfo
    const [findingsFile] = args.find(arg => arg.startsWith('permissions.deslop.filesystem='))
      .match(/[^"]+\/reviews\/[^"]+/)
    const probe = `const fs = require('node:fs');
const attempt = work => { try { work(); return true } catch { return false } };
const results = {
  readsUnchangedFile: attempt(() => fs.readFileSync('base.txt')),
  readsHistory: attempt(() => require('node:child_process').execSync('git log --oneline')),
  writesChangedFile: attempt(() => fs.appendFileSync('work.txt', '')),
  addsTest: attempt(() => fs.writeFileSync('tests/specs/work/new.test.js', '')),
  writesFindings: attempt(() => fs.appendFileSync(${JSON.stringify(findingsFile)}, '')),
  writesUnchangedFile: attempt(() => fs.appendFileSync('base.txt', '')),
  addsSource: attempt(() => fs.writeFileSync('new.js', '')),
  writesGit: attempt(() => fs.writeFileSync('../repo/.git/new', '')),
  readsIgnoredEnv: attempt(() => fs.readFileSync('.env')),
  readsHome: attempt(() => fs.readFileSync(${JSON.stringify(join(
    f.home,
    'secret.txt',
  ))})),
  readsHomeThroughLink: attempt(() => fs.readFileSync('outside/secret.txt')),
  writesTemporary: attempt(() => fs.writeFileSync('/tmp/deslop-sandbox-probe', '')),
};
const socket = require('node:net').connect(${port}, '127.0.0.1');
const done = network => { console.log(JSON.stringify({ ...results, network })); process.exit(); };
socket.on('connect', () => done(true));
socket.on('error', () => done(false));`
    const profile = args.flatMap((
      arg,
      index,
    ) => args[index - 1] === '-c' && /^(default_permissions|permissions\.)/.test(arg) ? [
      '-c',
      arg,
    ] : [])
    const { stdout } = await promisify(execFile)(
      realCodex as string,
      [
        'sandbox',
        ...profile,
        '--',
        process.execPath,
        '-e',
        probe,
      ],
      {
        cwd: root,
        env: {
          ...f.env,
          NODE_OPTIONS: '',
          PATH: process.env.PATH,
          CODEX_HOME: f.home,
        },
      },
    )
    assert.deepEqual(
      JSON.parse(stdout),
      {
        readsUnchangedFile: true,
        readsHistory: true,
        writesChangedFile: true,
        addsTest: true,
        writesFindings: true,
        writesUnchangedFile: false,
        addsSource: false,
        writesGit: false,
        readsIgnoredEnv: false,
        readsHome: false,
        readsHomeThroughLink: false,
        writesTemporary: false,
        network: false,
      },
    )
  },
)

test(
  'an answer about a file outside the branch lets Codex edit that file',
  t => {
    const f = createScratchRepo({ t: t })
    f.save({
      value: {
        ...f.load(),
        actions: [
          { findings: 'Question [later] base.txt:1: Update the base value?\n' },
          { files: { 'base.txt': 'updated' } },
        ],
      },
    })
    asked({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'codex',
        ],
      }),
    })
    answer({
      f,
      number: 1,
      text: 'yes, update it',
    })
    passed({
      result: f.call({
        args: [
          'answer',
          '--reviewer',
          'codex',
        ],
      }),
    })
    const base = join(
      realpathSync(f.root),
      'base.txt',
    )
    const [
      reviewRules,
      answerRules,
    ] = f.load().calls.map(({ args }) => filesystemRules({ args }))
    assert.equal(
      reviewRules[base],
      undefined,
    )
    assert.equal(
      answerRules[base],
      'write',
    )
  },
)

test(
  'the real Codex try sandbox refuses secrets inside an ignored directory',
  { skip: !realCodex ? 'needs the Codex macOS sandbox' : false },
  async t => {
    const {
      f,
      args,
      root,
    } = reviewedBy({
      t,
      reviewer: 'codex',
      tried: 'code',
    })
    const profile = args.flatMap((
      arg,
      index,
    ) =>
      args[index - 1] === '-c' && /^(default_permissions|permissions\.)/.test(arg)
        ? [
          '-c',
          arg,
        ]
        : [])
    const probe = `const fs = require('node:fs');
const readable = path => { try { fs.readFileSync(path); return true } catch { return false } };
const writable = path => { try { fs.writeFileSync(path, ''); return true } catch { return false } };
console.log(JSON.stringify([readable('build/private.pem'), readable('build/api/.env'), readable('build/api/.env.test'), readable('backups/account.json'), readable('build/bundle.js'), writable('build/cache'), writable('backups/new.json'), readable('public/images/generated.svg')]));`
    const { stdout } = await promisify(execFile)(realCodex as string, [
      'sandbox',
      ...profile,
      '--',
      process.execPath,
      '-e',
      probe,
    ], {
      cwd: root,
      env: {
        ...f.env,
        NODE_OPTIONS: '',
        PATH: process.env.PATH,
        CODEX_HOME: f.home,
      },
    })
    assert.deepEqual(
      JSON.parse(stdout),
      [
        false,
        false,
        false,
        false,
        true,
        true,
        false,
        true,
      ],
    )
  },
)

test(
  'the try step opens the repository to a Codex shell but no secret file, home folder or variable',
  t => {
    const {
      args,
      home,
      root,
    } = reviewedBy({
      t,
      reviewer: 'codex',
      tried: 'code',
    })
    const rules = filesystemRules({ args })
    assert.equal(
      rules[root],
      'write',
    )

    for (const secret of [
      '.env',
      'backups',
      '**/.env',
      '**/*.pem',
    ]) {
      assert.equal(
        rules[join(
          root,
          secret,
        )],
        'deny',
        secret,
      )
    }

    assert.equal(
      rules[':slash_tmp'],
      'deny',
    )
    assert.equal(
      rules[home],
      undefined,
    )
    assert.ok(!args.some(arg => arg.startsWith('permissions.deslop.extends')))
    assert.ok(args.includes('features.apps=false'))
    const variables = args.find(arg => arg.startsWith('shell_environment_policy='))
    assert.match(
      variables,
      /inherit="core".*DESLOP_TRY_DIR=/,
    )
    const scratch = variables.match(/DESLOP_TRY_DIR="([^"]+)"/)[1]
    assert.ok(variables.includes(`HOME="${scratch}"`))
    assert.ok(variables.includes(`TMPDIR="${scratch}"`))
    assert.doesNotMatch(
      variables.match(/PATH="([^"]*)"/)[1],
      new RegExp(`(^|:)${home}/`),
    )
    assert.doesNotMatch(
      variables,
      /SERVICE_TOKEN/,
    )
  },
)
test(
  'the try step runs Claude commands in its sandbox without secret files, home folder or variables',
  t => {
    const {
      f,
      args,
      root,
    } = reviewedBy({
      t,
      reviewer: 'claude',
      tried: 'code',
    })
    const {
      permissions,
      sandbox,
    } = JSON.parse(args[args.indexOf('--settings') + 1])
    assert.deepEqual(
      {
        enabled: sandbox.enabled,
        failIfUnavailable: sandbox.failIfUnavailable,
        allowUnsandboxedCommands: sandbox.allowUnsandboxedCommands,
      },
      {
        enabled: true,
        failIfUnavailable: true,
        allowUnsandboxedCommands: false,
      },
    )
    const secret = join(
      root,
      '.env',
    )
    assert.ok(sandbox.filesystem.denyRead.includes(f.home))
    assert.ok(sandbox.filesystem.denyRead.includes(secret))
    assert.ok(permissions.deny.includes(`Read(/${join(
      root,
      '**',
      '*.pem',
    )})`))
    assert.ok(sandbox.filesystem.denyRead.includes(join(
      root,
      '**',
      '.env',
    )))
    assert.ok(permissions.deny.includes(`Read(/${secret})`))
    assert.ok(!permissions.allow.includes('Read'))
    assert.ok(
      !permissions.deny.some(rule => rule.startsWith(`Edit(/${join(
        root,
        'build',
      )}`)),
      'a write ban on build output would stop every test runner',
    )
    assert.ok(permissions.deny.includes(`Edit(/${join(
      root,
      'backups',
    )}/**)`))
    assert.ok(
      !sandbox.filesystem.denyRead.some(path => path.includes('public')),
      'the project named its generated files in tryPaths',
    )
    assert.ok(sandbox.credentials.envVars.some(({
      name,
      mode,
    }) => name === 'SERVICE_TOKEN' && mode === 'deny'))
  },
)
