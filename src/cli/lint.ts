import { isAbsolute, relative, sep } from 'node:path'
import { loadConfig } from '../config.ts'
import { lintProcess, lintSettings } from '../lint.ts'
import { regularFile } from '../scope.ts'
import { DeslopError, execute } from '../process.ts'
import type { Places } from '../types.ts'
import type { CliOptions } from './options.ts'

export async function lint({
  places,
  options,
  paths,
}: {
  places: Places
  options: CliOptions
  paths: string[]
}) {
  const config = await loadConfig({ places })
  const lintConfig = options.config ?? config.lintConfig

  if (!lintConfig) {
    throw new DeslopError(
      'USAGE',
      'Pass --config with the Deslop ESLint config, or add lint with deslop init.',
    )
  }

  const scope: string[] | undefined = process.env.DESLOP_LINT_SCOPE === undefined
    ? undefined
    : JSON.parse(process.env.DESLOP_LINT_SCOPE)
  const files = scope?.filter(path => /\.[cm]?[jt]sx?$/i.test(path))
    .map(path => regularFile({
      cwd: places.root,
      path,
    }))
    .filter(Boolean) ?? []

  if (scope && !files.length) {
    return
  }

  const patterns = paths.length ? paths : ['.']

  const outside = paths.find(path => {
    const inside = relative(
      places.root,
      path,
    )

    return inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)
  })

  if (outside) {
    throw new DeslopError(
      'USAGE',
      `Path is outside the repository: ${outside}`,
    )
  }

  await execute({
    cwd: places.root,
    ...lintProcess({ cwd: places.root }),
    log: process.stdout,
    input: JSON.stringify({
      cwd: places.root,
      lintConfig,
      files,
      patterns: scope ? undefined : patterns,
      settings: lintSettings({ config }),
      fix: scope !== undefined || options.fix,
    }),
  })
}
