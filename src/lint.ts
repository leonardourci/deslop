import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { regularFile } from './scope.ts'
import type { Config, Selection } from './types.ts'

export function lintInvocation({
  cwd,
  config,
  selection,
  paths,
}: {
  cwd: string
  config: Config
  selection: Selection
  paths: Iterable<string>
}) {
  if (config.fallbackLint === false) {
    return null
  }

  const lintName = /\b(?:eslint|lint)(?::[\w-]+)?\b/i
  const wired = [
    ...selection.commands,
    ...selection.checks,
    ...selection.commands.map(name => config.commands[name]),
  ].some(name => lintName.test(name))

  if (wired && !config.lintConfig) {
    return null
  }

  const files = Array.from(paths)
    .filter(path => /\.[cm]?[jt]sx?$/i.test(path))
    .map(path =>
      regularFile({
        cwd,
        path,
      }))
    .filter(Boolean)

  if (!files.length) {
    return null
  }

  return {
    ...lintProcess({ cwd }),
    input: JSON.stringify({
      cwd,
      files,
      lintConfig: config.lintConfig,
      fix: Boolean(config.lintConfig),
      settings: lintSettings({ config }),
    }),
  }
}

export function lintSettings({ config }: { config: Config }) {
  return {
    mops: config.mops,
    facts: config.facts,
    maxLines: config.maxLines,
    comments: config.comments,
    logging: config.logging,
  }
}

export function lintProcess({ cwd }: { cwd: string }) {
  const worker = fileURLToPath(new URL(
    '../bin/lint-worker.js',
    import.meta.url,
  ))
  const pnp = existsSync(join(
    cwd,
    '.pnp.cjs',
  ))

  return {
    command: pnp ? 'yarn' : process.execPath,
    args: pnp ? [
      'node',
      worker,
    ] : [worker],
  }
}
