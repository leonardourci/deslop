import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CONFIG_FILE, readJson } from '../config.ts'
import { configDiagnostics, pointer } from '../config/diagnostics.ts'
import { installedVersion } from '../upgrade/release.ts'
import { DEFAULT_CHECK_FIX_ATTEMPTS } from '../run/checks.ts'
import { DeslopError } from '../process.ts'
import type { Config, Places } from '../types.ts'
import type { CliOptions } from '../cli/options.ts'
import { prTemplates, mergePrSections } from '../cli/templates.ts'
import { planLint } from './lint.ts'
import { discoverSetup } from './discover.ts'
import type { Proposal } from './discover.ts'

const INDENT = 2
export type PlannedFile = {
  path: string
  action: 'create' | 'replace' | 'unchanged'
  text: string
}

function commandOption({ value }: { value: string }) {
  const split = value.indexOf('=')

  if (split <= 0 || !value.slice(split + 1).trim()) {
    throw new DeslopError(
      'USAGE',
      `Use a command name followed by = and its shell command, not ${JSON.stringify(value)}`,
    )
  }

  return [
    value.slice(
      0,
      split,
    ),
    value.slice(split + 1),
  ]
}

function plannedFile({
  path,
  text,
}: {
  path: string
  text: string
}): PlannedFile {
  if (!existsSync(path)) {
    return {
      path,
      text,
      action: 'create',
    }
  }

  return {
    path,
    text,
    action: readFileSync(
      path,
      'utf8',
    ) === text ? 'unchanged' : 'replace',
  }
}

function explainValues({
  value,
  parts = [],
  proposals,
  source,
}: {
  value: unknown
  parts?: (string | number)[]
  proposals: Proposal[]
  source?: string
}): Proposal[] {
  const path = pointer({ parts })
  const entries = value !== null && typeof value === 'object' ? Object.entries(value) : []

  if (!entries.length) {
    return [{
      path,
      value,
      because: source || proposals.find(item => item.path === path)?.because || 'The default setup for documentation and code changes.',
    }]
  }

  return entries.flatMap(([
    key,
    child,
  ]) => explainValues({
    value: child,
    parts: [
      ...parts,
      key,
    ],
    proposals,
    source,
  }))
}

export function planInitialization({
  places,
  options,
}: {
  places: Places
  options: CliOptions
}) {
  const found = discoverSetup({ root: places.root })
  const lint = planLint({
    root: places.root,
    options,
    manager: found.manager,
    manifest: found.manifest,
  })
  const explicit = options.command !== undefined
  const commands = explicit ? Object.fromEntries(
    options.command.map(value => commandOption({ value })),
  ) : found.commands
  const config: Config = options.config ? readJson({ path: options.config }) : {
    commands,
    kinds: [
      {
        name: 'docs',
        match: ['**/*.md'],
        commands: [],
        checks: [],
        instructions: ['kill-ai-slop'],
      },
      {
        name: 'code',
        match: ['**'],
        commands: Object.keys(commands),
        checks: options.check ?? (explicit ? [] : found.checks),
      },
    ],
    checkFixAttempts: DEFAULT_CHECK_FIX_ATTEMPTS,
  }

  if (lint) {
    config.lintConfig = lint.config
  }

  const proposals: Proposal[] = explicit ? Object.entries(commands).map(([
    name,
    value,
  ]) => ({
    path: pointer({
      parts: [
        'commands',
        name,
      ],
    }),
    value,
    because: 'Explicit command supplied by the person setting up this project.',
  })) : found.proposals.filter(proposal => !options.check || !proposal.path.startsWith('/kinds/1/checks/'))

  if (options.check) {
    options.check.forEach((
      value,
      index,
    ) => proposals.push({
      path: `/kinds/1/checks/${index}`,
      value,
      because: 'Explicit GitHub check supplied by the person setting up this project.',
    }))
  }

  const target = options.machine ? join(
    places.repoHome,
    'config.json',
  ) : join(
    places.root,
    CONFIG_FILE,
  )
  const files = [plannedFile({
    path: target,
    text: `${JSON.stringify(
      config,
      null,
      INDENT,
    )}\n`,
  })]
  lint?.files.forEach(file => files.push(plannedFile(file)))
  const templates = options.machine || options.noPrTemplate
    ? []
    : prTemplates({ root: places.root })
  templates.forEach(path => files.push(plannedFile({
    path,
    text: mergePrSections({
      text: existsSync(path) ? readFileSync(
        path,
        'utf8',
      ) : '',
    }),
  })))
  const conflicts = [
    join(
      places.root,
      CONFIG_FILE,
    ),
    join(
      places.repoHome,
      'config.json',
    ),
  ].filter(path => existsSync(path)).map(path => ({
    path,
    message: 'A configuration already exists. Inspect it before setting up another one.',
  }))
  const version = installedVersion()
  const manager = found.manager
  const source = `https://github.com/leonardourci/deslop/releases/download/v${version}/deslop.tgz`
  const add = manager === 'npm' ? 'install --save-dev --allow-remote=root' : 'add --dev'
  const errors = configDiagnostics({
    value: config,
    root: places.root,
  })

  return {
    format: 1,
    version,
    config,
    files,
    proposals: explainValues({
      value: config,
      proposals,
      source: options.config ? `Read from ${options.config}.` : undefined,
    }),
    conflicts,
    valid: !errors.length,
    errors,
    warnings: explicit || options.config || Object.keys(commands).length ? found.warnings : [
      ...found.warnings,
      'No check commands were found. Add commands explicitly before using this configuration.',
    ],
    lint,
    dependency: {
      name: 'deslop',
      version,
      section: manager ? 'devDependencies' : null,
      value: source,
      packageManager: manager,
      install: manager ? `${manager} ${add} '${source}'` : `npm install --global --allow-remote=root '${source}'`,
      because: 'Use the same deslop version that produced this setup proposal. Installation updates the package manager lockfile; no lockfile is fabricated offline.',
    },
    next: options.machine ? 'Review the proposed local configuration, then save it on this computer.' : 'Review the proposed files and dependency, install it, then commit the setup.',
  }
}
