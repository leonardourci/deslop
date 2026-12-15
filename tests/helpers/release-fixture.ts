import { cpSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { createScratchRepo } from './create-scratch-repo.ts'

type Fixture = ReturnType<typeof createScratchRepo>

export function releaseFixture({
  f,
  tag = 'v0.4.0',
  mode = 'ok',
  current = '0.3.0',
  manager = 'npm',
  migrations,
}: {
  f: Fixture
  tag?: string
  mode?: string
  current?: string
  manager?: string
  migrations?: string
}) {
  const mock = join(
    f.home,
    'release.mjs',
  )
  writeFileSync(mock, `
import { writeFileSync } from 'node:fs'
globalThis.fetch = async (url, options) => {
  writeFileSync(${JSON.stringify(join(
    f.home,
    'request.json',
  ))}, JSON.stringify({ url, headers: options.headers }))
  if (${JSON.stringify(mode)} === 'slow') {
    options.signal.addEventListener('abort', () => writeFileSync(${JSON.stringify(join(
      f.home,
      'aborted',
    ))}, 'yes'))
    return new Promise(() => {})
  }
  if (${JSON.stringify(mode)} === 'failure') throw new Error('offline')
  return { ok: true, json: async () => (${mode === 'invalid' ? '({ tag_name: "nonsense" })' : JSON.stringify({ tag_name: tag })}) }
}
`)
  f.env.NODE_OPTIONS = `--import=${mock}`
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

  if (migrations) {
    writeFileSync(
      join(
        f.home,
        'target-migrations.ts',
      ),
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
    JSON.stringify({ devDependencies: { deslop: 'old.tgz' } }),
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
if (fs.existsSync(${JSON.stringify(join(
  f.home,
  'target-migrations.ts',
))})) fs.copyFileSync(${JSON.stringify(join(
  f.home,
  'target-migrations.ts',
))}, path.join('node_modules', 'deslop', 'src', 'upgrade', 'migrations.ts'))
fs.writeFileSync(path.join('node_modules', 'deslop', 'package.json'), JSON.stringify({name: 'deslop', version: ${JSON.stringify(tag.slice(1))}, type: 'module'}))
`, { mode: 0o755 })
  f.commit()
}
