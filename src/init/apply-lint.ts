import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { commandCheck } from '../checks.ts'
import { DeslopError, execute } from '../process.ts'
import { lintProcess, lintSettings } from '../lint.ts'
import type { Config, Places } from '../types.ts'
import type { planLint } from './lint.ts'

export async function applyLint({
  places,
  lint,
  clean,
  config,
}: {
  places: Places
  lint: NonNullable<ReturnType<typeof planLint>>
  clean: boolean
  config: Config
}) {
  try {
    await execute({
      cwd: places.root,
      ...lint.install,
      env: {
        ...process.env,
        ...lint.install.env,
      },
      log: process.stdout,
    })
  } catch (error) {
    throw new DeslopError(
      'INSTALL',
      `Lint dependencies could not be installed: ${error.message}. Run ${lint.install.command} ${lint.install.args.join(' ')}, then ${lint.fix}.`,
    )
  }

  if (!clean) {
    return `lint: skipped automatic fixes because the starting tree was dirty; run ${lint.fix}`
  }

  mkdirSync(
    places.repoHome,
    { recursive: true },
  )
  const file = join(
    places.repoHome,
    'init-lint.log',
  )
  const check = await commandCheck({
    cwd: places.root,
    name: 'init lint fixes',
    ...lintProcess({ cwd: places.root }),
    input: JSON.stringify({
      cwd: places.root,
      files: [],
      lintConfig: lint.config,
      fixOnly: true,
      settings: lintSettings({ config }),
    }),
    file,
  })

  if (!check.ok) {
    throw new DeslopError(
      'LINT_SETUP',
      `Automatic lint fixes failed; see ${file}. After correcting the configuration, run ${lint.fix}.`,
    )
  }

  return readFileSync(
    file,
    'utf8',
  ).trim()
}
