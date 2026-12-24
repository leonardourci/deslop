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
import { passed } from '../../helpers/run-deslop.ts'

function reviewedBy({
  t,
  reviewer,
}: {
  t: TestContext
  reviewer: string
}) {
  const f = createScratchRepo({ t: t })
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
    '.env\n',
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
  writeFileSync(
    join(
      f.root,
      '.env',
    ),
    'TOKEN=fixture',
  )
  symlinkSync(
    f.home,
    join(
      f.root,
      'outside',
    ),
  )
  f.commit()
  passed({
    result: f.call({
      args: [
        'run',
        '--reviewer',
        reviewer,
      ],
    }),
  })
  const [{ args }] = f.load().calls

  return {
    f,
    args: args as string[],
    root: realpathSync(f.root),
  }
}

test(
  'a Codex review reads the repository with its shell but writes only the files the review covers',
  t => {
    const {
      f,
      args,
      root,
    } = reviewedBy({
      t,
      reviewer: 'codex',
    })
    const rules = JSON.parse(args.find(arg => arg.startsWith('permissions.deslop.filesystem='))
      .replace(
        'permissions.deslop.filesystem=',
        '',
      )
      .replaceAll(
        '"=',
        '":',
      ))
    const writable = Object.keys(rules).filter(path => rules[path] === 'write')
    assert.deepEqual(
      writable.filter(path => path.startsWith(root)).sort(),
      [
        'check.cjs',
        'deslop.config.json',
        'tests/',
        'work.txt',
      ].map(path => join(
        root,
        path,
      ).replace(
        /\/$/,
        '',
      )),
    )
    assert.match(
      writable.find(path => !path.startsWith(root)),
      /\/reviews\/change\/[\d-]+\.json$/,
    )
    assert.equal(
      rules[root],
      'read',
    )
    assert.equal(
      rules[join(
        root,
        '.git',
      )],
      'read',
    )

    for (const path of [
      f.home,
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
      'permissions.deslop.extends=":read-only"',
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

    assert.ok(!args.some(arg => /shell_tool=false/.test(arg)))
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
        'check.cjs',
        'deslop.config.json',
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
  readsHistory: attempt(() => require('node:child_process').execFileSync('git', ['log', '--oneline'])),
  writesChangedFile: attempt(() => fs.appendFileSync('work.txt', '')),
  addsTest: attempt(() => fs.writeFileSync('tests/specs/work/new.test.js', '')),
  writesFindings: attempt(() => fs.appendFileSync(${JSON.stringify(findingsFile)}, '')),
  writesUnchangedFile: attempt(() => fs.appendFileSync('base.txt', '')),
  addsSource: attempt(() => fs.writeFileSync('new.js', '')),
  writesGit: attempt(() => fs.writeFileSync('.git/new', '')),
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
