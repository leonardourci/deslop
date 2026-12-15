import { cpSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { createScratchRepo } from './create-scratch-repo.ts'

type Fixture = ReturnType<typeof createScratchRepo>

export function releaseFixture({
  f,
  tag = 'v0.4.0',
  mode = 'ok',
  current = '0.3.0',
  manager = 'npm',
  declared,
  installed = tag.slice(1),
  migrations,
}: {
  f: Fixture
  tag?: string
  mode?: string
  current?: string
  manager?: string
  declared?: string
  installed?: string
  migrations?: string
}) {
  const mock = join(
    f.home,
    'release.mjs',
  )
  writeFileSync(mock, `
import { writeFileSync } from 'node:fs'
const mode = ${JSON.stringify(mode)}
const timeout = AbortSignal.timeout
if (mode === 'slow') AbortSignal.timeout = () => new AbortController().signal
globalThis.fetch = async (url, options) => {
  writeFileSync(${JSON.stringify(join(
    f.home,
    'request.json',
  ))}, JSON.stringify({ url, headers: options.headers }))
  if (mode === 'slow') {
    AbortSignal.timeout = timeout
    options.signal.addEventListener('abort', () => writeFileSync(${JSON.stringify(join(
      f.home,
      'aborted',
    ))}, 'yes'))
    return new Promise(() => {})
  }
  if (mode === 'failure') throw new Error('offline')
  return {
    ok: mode !== 'http-error',
    status: mode === 'http-error' ? 503 : 200,
    json: async () => (${JSON.stringify({ tag_name: mode === 'invalid' ? 'nonsense' : tag })}),
  }
}
`)
  f.env.NODE_OPTIONS = `--import=${pathToFileURL(mock).href}`
  const pkg = join(
    f.root,
    'node_modules',
    'deslop',
  )
  mkdirSync(
    pkg,
    { recursive: true },
  )
  writeFileSync(
    join(
      pkg,
      'package.json',
    ),
    JSON.stringify({
      name: 'deslop',
      version: current,
      type: 'module',
    }),
  )
  cpSync(
    fileURLToPath(new URL(
      '../../src/upgrade',
      import.meta.url,
    )),
    join(
      pkg,
      'src',
      'upgrade',
    ),
    { recursive: true },
  )

  mkdirSync(
    join(
      pkg,
      'src',
      'cli',
    ),
    { recursive: true },
  )
  cpSync(
    fileURLToPath(new URL(
      '../../src/cli/migrate.ts',
      import.meta.url,
    )),
    join(
      pkg,
      'src',
      'cli',
      'migrate.ts',
    ),
  )

  mkdirSync(
    join(
      pkg,
      'bin',
    ),
    { recursive: true },
  )
  cpSync(
    fileURLToPath(new URL(
      '../../bin/migrate.js',
      import.meta.url,
    )),
    join(
      pkg,
      'bin',
      'migrate.js',
    ),
  )
  symlinkSync(
    fileURLToPath(new URL(
      '../../node_modules/jiti',
      import.meta.url,
    )),
    join(
      f.root,
      'node_modules',
      'jiti',
    ),
  )

  const targetMigrations = join(
    f.home,
    'target-migrations.ts',
  )

  if (migrations) {
    writeFileSync(
      targetMigrations,
      migrations,
    )
  }

  writeFileSync(
    join(
      f.root,
      '.gitignore',
    ),
    'node_modules/\n',
  )
  writeFileSync(
    join(
      f.root,
      'package.json',
    ),
    JSON.stringify({
      devDependencies: { deslop: 'old.tgz' },
      packageManager: declared,
    }),
  )

  if (manager === 'pnpm') {
    writeFileSync(
      join(
        f.root,
        'pnpm-lock.yaml',
      ),
      'old',
    )
  } else {
    writeFileSync(
      join(
        f.root,
        'package-lock.json',
      ),
      '{}',
    )
  }

  writeFileSync(join(
    f.bin,
    manager,
  ), `#!/usr/bin/env node
const fs = require('node:fs')
const path = require('node:path')
const args = process.argv.slice(2)
fs.writeFileSync(${JSON.stringify(join(
  f.home,
  'install.json',
))}, JSON.stringify(args))
if (process.env.FAIL_INSTALL) process.exit(1)
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
pkg.devDependencies.deslop = args.at(-1)
fs.writeFileSync('package.json', JSON.stringify(pkg))
fs.writeFileSync(${JSON.stringify(manager === 'pnpm' ? 'pnpm-lock.yaml' : 'package-lock.json')}, 'updated lockfile')
const migrations = ${JSON.stringify(targetMigrations)}
if (fs.existsSync(migrations)) fs.copyFileSync(migrations, path.join('node_modules', 'deslop', 'src', 'upgrade', 'migrations.ts'))
fs.writeFileSync(path.join('node_modules', 'deslop', 'package.json'), JSON.stringify({name: 'deslop', version: ${JSON.stringify(installed)}, type: 'module'}))
`, { mode: 0o755 })
  f.commit()
}
