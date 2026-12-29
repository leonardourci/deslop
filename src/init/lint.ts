import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DeslopError } from '../process.ts'
import type { CliOptions } from '../cli/options.ts'

const INDENT = 2
type Manifest = {
  scripts?: Record<string, string>
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  eslintConfig?: unknown
  packageManager?: string
  [key: string]: unknown
}

export function planLint({
  root,
  options,
  manager,
  manifest: discovered,
}: {
  root: string
  options: CliOptions
  manager: string | null
  manifest?: Record<string, unknown>
}) {
  const enabled = options.lint ?? (!options.noLint && !options.machine)

  if (!enabled) {
    return null
  }

  const path = join(
    root,
    'package.json',
  )

  if (options.lint && (!discovered || !manager)) {
    throw new DeslopError(
      'CONFIG',
      'Lint setup needs package.json and an unambiguous package manager.',
    )
  }

  if (!discovered || !manager) {
    return null
  }

  if (!lstatSync(path).isFile()) {
    throw new DeslopError(
      'CONFIG',
      'Lint setup requires a regular package.json, not a symlink or directory.',
    )
  }

  const manifest = structuredClone(discovered) as Manifest
  const existingLint = Object.entries(manifest.scripts ?? {}).some(([
    name,
    command,
  ]) => /\blint\b/.test(name) || /\beslint\b/.test(String(command))) || ([
    'dependencies',
    'devDependencies',
    'optionalDependencies',
  ] as const).some(section => Object.hasOwn(
    manifest[section] ?? {},
    'eslint',
  ))
  const ownConfig = existingLint || manifest.eslintConfig || readdirSync(root).some(name => /^(eslint\.config\.[cm]?[jt]s|\.eslintrc(?:\..+)?)$/.test(name))
  const config = ownConfig ? 'eslint.deslop.config.mjs' : 'eslint.config.mjs'
  const configPath = join(
    root,
    config,
  )

  if (existsSync(configPath)) {
    throw new DeslopError(
      'CONFIG',
      `Lint setup will not overwrite ${config}; use --no-lint or move that file first.`,
    )
  }

  const scripts = manifest.scripts ?? {}
  const lint = Object.hasOwn(
    scripts,
    'lint',
  ) ? 'lint:deslop' : 'lint'
  const fix = Object.hasOwn(
    scripts,
    'lint:fix',
  ) ? 'lint:deslop:fix' : 'lint:fix'

  if (Object.hasOwn(
    scripts,
    lint,
  ) || Object.hasOwn(
    scripts,
    fix,
  )) {
    throw new DeslopError(
      'CONFIG',
      'Deslop lint script names are already taken; use --no-lint or free lint:deslop and lint:deslop:fix.',
    )
  }

  const shipped = JSON.parse(readFileSync(
    new URL(
      '../../package.json',
      import.meta.url,
    ),
    'utf8',
  ))
  const source = `https://github.com/leonardourci/deslop/releases/download/v${shipped.version}/deslop.tgz`
  const dependencies = {
    deslop: source,
  }

  for (const [
    name,
    version,
  ] of Object.entries(dependencies)) {
    const section = ([
      'dependencies',
      'optionalDependencies',
      'devDependencies',
    ] as const).find(key => Object.hasOwn(
      manifest[key] ?? {},
      name,
    )) ?? 'devDependencies'
    manifest[section] = {
      ...manifest[section],
      [name]: version,
    }
  }

  manifest.scripts = {
    ...scripts,
    [lint]: `deslop lint --config ${config} .`,
    [fix]: `deslop lint --config ${config} . --fix`,
  }

  const modernYarn = manager === 'yarn' && (
    /^yarn@(?:[2-9]|\d{2,})\./.test(manifest.packageManager ?? '') || existsSync(join(
      root,
      '.yarnrc.yml',
    ))
  )

  return {
    config,
    fix: `${manager} run ${fix}`,
    dependencies,
    install: {
      command: manager,
      args: [
        'install',
        ...modernYarn ? [] : ['--ignore-scripts'],
        ...(manager === 'pnpm' ? ['--no-frozen-lockfile'] : []),
        ...(manager === 'npm' ? [
          '--no-audit',
          '--no-fund',
          '--allow-remote=root',
        ] : []),
      ],
      env: modernYarn ? {
        YARN_ENABLE_SCRIPTS: 'false',
        YARN_ENABLE_IMMUTABLE_INSTALLS: 'false',
      } : {},
    },
    files: [
      {
        path,
        text: `${JSON.stringify(
          manifest,
          null,
          INDENT,
        )}\n`,
      },
      {
        path: configPath,
        text: "import deslop from 'deslop/eslint'\n\nexport default [...deslop]\n",
      },
    ],
  }
}
