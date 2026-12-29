import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { ESLint } from 'eslint'
import { FlatCompat } from '@eslint/eslintrc'
import js from '@eslint/js'
import { regularFile } from './scope.ts'
import { createConfig } from '../mops/index.ts'
import type { MopSettings } from '../mops/types.ts'

const flatNames = [
  'eslint.config.js',
  'eslint.config.mjs',
  'eslint.config.cjs',
  'eslint.config.ts',
  'eslint.config.mts',
  'eslint.config.cts',
]
const legacyNames = [
  '.eslintrc',
  '.eslintrc.js',
  '.eslintrc.cjs',
  '.eslintrc.json',
  '.eslintrc.yml',
  '.eslintrc.yaml',
]
type RepoConfig = {
  file: string
  legacy: boolean
}
type Group = {
  config: RepoConfig | null
  files: string[]
}

function directoryConfig({ directory }: { directory: string }): RepoConfig | null {
  const flat = flatNames.map(name => join(
    directory,
    name,
  )).find(path => existsSync(path))

  if (flat) {
    return {
      file: flat,
      legacy: false,
    }
  }

  const legacy = legacyNames.map(name => join(
    directory,
    name,
  )).find(path => existsSync(path))

  if (legacy) {
    return {
      file: legacy,
      legacy: true,
    }
  }

  const pkg = join(
    directory,
    'package.json',
  )

  if (existsSync(pkg) && JSON.parse(readFileSync(
    pkg,
    'utf8',
  )).eslintConfig) {
    return {
      file: pkg,
      legacy: true,
    }
  }

  return null
}

function repoConfig({
  cwd,
  file,
}: {
  cwd: string
  file: string
}) {
  let directory = dirname(file)
  let config = directoryConfig({ directory })

  while (!config && directory !== cwd) {
    directory = dirname(directory)
    config = directoryConfig({ directory })
  }

  return config
}

function groupFile({
  cwd,
  file,
  groups,
}: {
  cwd: string
  file: string
  groups: Map<string, Group>
}) {
  const config = repoConfig({
    cwd,
    file,
  })
  const key = config?.file || ''
  const group = groups.get(key) ?? {
    config,
    files: [],
  }
  groups.set(
    key,
    group,
  )
  group.files.push(file)
}

function lintOptions({
  cwd,
  config,
  settings,
}: {
  cwd: string
  config: RepoConfig | null
  settings: MopSettings
}): ESLint.Options {
  if (!config) {
    return {
      cwd,
      overrideConfigFile: true,
      overrideConfig: createConfig({
        root: cwd,
        config: settings,
      }),
    }
  }

  if (!config.legacy) {
    return {
      cwd: dirname(config.file),
      overrideConfigFile: config.file,
    }
  }

  const compat = new FlatCompat({
    baseDirectory: dirname(config.file),
    recommendedConfig: js.configs.recommended,
    allConfig: js.configs.all,
  })

  return {
    cwd: dirname(config.file),
    overrideConfigFile: true,
    // KEEP: FlatCompat extracts eslintConfig from package manifests.
    overrideConfig: compat.extends(config.file),
  }
}

export async function lintFiles({
  cwd,
  files,
  settings,
  lintConfig,
  fix = false,
  fixOnly = false,
  patterns,
}: {
  cwd: string
  lintConfig?: string
  fix?: boolean
  fixOnly?: boolean
  files: string[]
  patterns?: string[]
  settings: MopSettings
}) {
  if (lintConfig) {
    process.env.DESLOP_LINT_SETTINGS = JSON.stringify(settings)
  }

  const groups = new Map<string, Group>()

  if (fixOnly || patterns) {
    const eslint = new ESLint({
      cwd,
      overrideConfigFile: resolve(
        cwd,
        lintConfig,
      ),
      fix: fixOnly || fix,
    })
    const results = (await eslint.lintFiles(patterns ?? ['.'])).filter(result => regularFile({
      cwd,
      path: result.filePath,
    }))
    await ESLint.outputFixes(results)

    await report({
      results,
      fixOnly,
    })

    return
  }

  files.forEach(file => groupFile({
    cwd,
    file,
    groups,
  }))
  const results: ESLint.LintResult[] = []

  for (const {
    config,
    files: scope,
  } of groups.values()) {
    const eslint = new ESLint({
      ...(lintConfig ? {
        cwd,
        overrideConfigFile: resolve(
          cwd,
          lintConfig,
        ),
      } : lintOptions({
        cwd,
        config,
        settings,
      })),
      fix,
    })
    // KEEP: Existing paths are resolved before glob patterns, including names with glob characters.
    results.push(...await eslint.lintFiles(scope))
  }

  if (fix) {
    await ESLint.outputFixes(results)
  }

  await report({ results })
}

async function report({
  results,
  fixOnly = false,
}: {
  results: ESLint.LintResult[]
  fixOnly?: boolean
}) {
  if (fixOnly) {
    process.stdout.write(`lint: fixed ${results.filter(result => result.output !== undefined).length} files; remaining diagnostics are checked only on changed files during review\n`)

    return
  }

  const formatter = await new ESLint({ overrideConfigFile: true }).loadFormatter('stylish')
  process.stdout.write(await formatter.format(results))

  if (results.some(result => result.errorCount > 0)) {
    process.exitCode = 1
  }
}
