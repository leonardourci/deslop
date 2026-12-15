import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DeslopError, execute } from '../process.ts'
import { latestRelease, compareVersions } from '../upgrade/release.ts'
import { oldestVersion } from '../upgrade/migrations.ts'

export async function upgrade({
  root,
  check,
}: {
  root: string
  check: boolean
}) {
  const manifest = JSON.parse(readFileSync(
    join(
      root,
      'package.json',
    ),
    'utf8',
  ))

  if (!manifest.devDependencies?.deslop) {
    throw new DeslopError(
      'UPGRADE',
      'This repo needs deslop in devDependencies before running deslop upgrade.',
    )
  }

  const packageFile = join(
    root,
    'node_modules',
    'deslop',
    'package.json',
  )

  const readInstalledVersion = () => {
    if (!existsSync(packageFile)) {
      throw new DeslopError(
        'UPGRADE',
        'deslop is missing from node_modules. Install the repo dependencies before running deslop upgrade.',
      )
    }

    return JSON.parse(readFileSync(
      packageFile,
      'utf8',
    )).version as string
  }

  const current = readInstalledVersion()

  if (compareVersions({
    left: current,
    right: oldestVersion,
  }) < 0) {
    throw new DeslopError(
      'UPGRADE',
      `Cannot upgrade deslop ${current}; oldest supported version is ${oldestVersion}.`,
    )
  }

  let release: Awaited<ReturnType<typeof latestRelease>>

  try {
    release = await latestRelease()
  } catch (error) {
    throw new DeslopError(
      'UPGRADE',
      `Cannot check the latest deslop release: ${error.message}`,
    )
  }

  console.log(`deslop current: ${current}; latest: ${release.version}`)

  if (check || compareVersions({
    left: current,
    right: release.version,
  }) >= 0) {
    return
  }

  const manager = packageManager({
    root,
    declared: manifest.packageManager,
  })
  await execute({
    command: manager,
    args: manager === 'pnpm' ? [
      'add',
      '-D',
      release.url,
    ] : [
      'install',
      '--save-dev',
      '--allow-remote=root',
      release.url,
    ],
    cwd: root,
    log: process.stdout,
  })
  const target = readInstalledVersion()

  if (target !== release.version) {
    throw new DeslopError(
      'UPGRADE',
      `Expected deslop ${release.version} after installation, found ${target}.`,
    )
  }

  await execute({
    command: process.execPath,
    args: [
      join(
        dirname(packageFile),
        'bin',
        'migrate.js',
      ),
      root,
      current,
      target,
    ],
    cwd: root,
    log: process.stdout,
  })
  console.log(`Upgraded deslop to ${target}. Review the dependency, lockfile and migration changes; no commit was made.`)
}

function packageManager({
  root,
  declared,
}: {
  root: string
  declared?: string
}) {
  if (declared?.startsWith('pnpm@')) {
    return 'pnpm'
  }

  if (declared?.startsWith('npm@')) {
    return 'npm'
  }

  if (declared) {
    throw new DeslopError(
      'UPGRADE',
      `Unsupported package manager: ${declared}. deslop upgrade supports pnpm and npm.`,
    )
  }

  if ([
    'yarn.lock',
    'bun.lock',
    'bun.lockb',
  ].some(file => existsSync(join(
    root,
    file,
  )))) {
    throw new DeslopError(
      'UPGRADE',
      'deslop upgrade supports pnpm and npm; this repo uses another lockfile.',
    )
  }

  return existsSync(join(
    root,
    'pnpm-lock.yaml',
  )) ? 'pnpm' : 'npm'
}
