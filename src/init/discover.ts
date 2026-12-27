import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'smol-toml'
import { configurationChoices } from '../config/choices.ts'
import { record, reviewCheck } from '../config/diagnostics.ts'

export type Proposal = {
  path: string
  value: unknown
  because: string
}
type Discovery = {
  commands: Record<string, string>
  checks: string[]
  proposals: Proposal[]
  warnings: string[]
  manager: string | null
}
const GO_MODULE = /^[\t ]*module[\t ]+(?!\/\/)\S+/m
const SCRIPT_NAMES = /^(test|tests|lint|typecheck|type-check|check|format:check)$/
const LOCKS = {
  npm: 'package-lock.json',
  pnpm: 'pnpm-lock.yaml',
  yarn: 'yarn.lock',
  bun: 'bun.lock',
}

function localText({
  root,
  name,
  warnings,
}: {
  root: string
  name: string
  warnings: string[]
}) {
  const file = join(
    root,
    name,
  )

  if (!existsSync(file)) {
    return undefined
  }

  try {
    return readFileSync(
      file,
      'utf8',
    )
  } catch (error) {
    warnings.push(`${name}: ${error.message}`)

    return undefined
  }
}

function localDocument({
  root,
  name,
  toml = false,
  warnings,
}: {
  root: string
  name: string
  toml?: boolean
  warnings: string[]
}) {
  const text = localText({
    root,
    name,
    warnings,
  })

  if (text === undefined) {
    return undefined
  }

  try {
    return record({ value: toml ? parse(text) : JSON.parse(text) })
  } catch (error) {
    warnings.push(`${name}: ${error.message}`)

    return undefined
  }
}

function packageManager({
  root,
  manifest,
  warnings,
}: {
  root: string
  manifest?: Record<string, unknown>
  warnings: string[]
}) {
  const declared = typeof manifest?.packageManager === 'string' ? manifest.packageManager.split('@')[0] : undefined

  if (declared && Object.hasOwn(
    LOCKS,
    declared,
  )) {
    return declared
  }

  const found = Object.entries(LOCKS).filter(([
    ,
    file,
  ]) => existsSync(join(
    root,
    file,
  )))
    .map(([name]) => name)

  if (found.length > 1) {
    warnings.push('Several package managers have lockfiles. Choose one before adding commands.')

    return null
  }

  return found[0] || (manifest ? 'npm' : null)
}

function addCommand({
  found,
  name,
  command,
  because,
}: {
  found: Discovery
  name: string
  command: string
  because: string
}) {
  found.commands[name] = command
  found.proposals.push({
    path: `/commands/${name.replace(
      /~/g,
      '~0',
    ).replace(
      /\//g,
      '~1',
    )}`,
    value: command,
    because,
  })
}

function nodeCommands({
  manifest,
  found,
}: {
  manifest?: Record<string, unknown>
  found: Discovery
}) {
  if (!found.manager) {
    return
  }

  Object.entries(record({ value: manifest?.scripts }) || {}).filter(([
    name,
    command,
  ]) => SCRIPT_NAMES.test(name) && typeof command === 'string' && command.trim())
    .forEach(([name]) => addCommand({
      found,
      name,
      command: `${found.manager} run ${name}`,
      because: `The ${JSON.stringify(name)} script in package.json.`,
    }))
}

function languageCommands({
  root,
  found,
}: {
  root: string
  found: Discovery
}) {
  const cargo = localDocument({
    root,
    name: 'Cargo.toml',
    toml: true,
    warnings: found.warnings,
  })

  if (cargo && (cargo.package || cargo.workspace)) {
    addCommand({
      found,
      name: 'rust-tests',
      command: 'cargo test',
      because: 'Cargo.toml declares a Rust package or workspace.',
    })
  }

  const python = localDocument({
    root,
    name: 'pyproject.toml',
    toml: true,
    warnings: found.warnings,
  })
  const tools = record({ value: python?.tool })

  if (tools?.pytest) {
    addCommand({
      found,
      name: 'python-tests',
      command: 'python -m pytest',
      because: 'pyproject.toml contains pytest configuration.',
    })
  }

  const go = localText({
    root,
    name: 'go.mod',
    warnings: found.warnings,
  })

  if (go !== undefined && GO_MODULE.test(go)) {
    addCommand({
      found,
      name: 'go-tests',
      command: 'go test ./...',
      because: 'go.mod declares a Go module.',
    })
  }

  if (go !== undefined && !GO_MODULE.test(go)) {
    found.warnings.push('go.mod: no module declaration was found.')
  }

  makeCommands({
    root,
    found,
  })
}

function makeCommands({
  root,
  found,
}: {
  root: string
  found: Discovery
}) {
  const text = localText({
    root,
    name: 'Makefile',
    warnings: found.warnings,
  })

  if (text === undefined) {
    return
  }

  const targets = [...text.matchAll(/^([A-Za-z][\w-]*)\s*:(?!=)/gm)].map(match => match[1])
  targets.filter(name => /^(test|tests|lint|check|typecheck)$/.test(name)).forEach(name => addCommand({
    found,
    name: `make-${name}`,
    command: `make ${name}`,
    because: `Makefile declares the ${JSON.stringify(name)} target.`,
  }))
}

export function discoverSetup({ root }: { root: string }): Discovery {
  const warnings: string[] = []
  const manifest = localDocument({
    root,
    name: 'package.json',
    warnings,
  })
  const manager = packageManager({
    root,
    manifest,
    warnings,
  })
  const choices = configurationChoices({
    root,
    config: {},
  })
  const found: Discovery = {
    manager,
    commands: {},
    checks: choices.checks.filter(name => !reviewCheck({ name })),
    proposals: [],
    warnings: [
      ...warnings,
      ...choices.warnings,
    ],
  }
  nodeCommands({
    manifest,
    found,
  })
  languageCommands({
    root,
    found,
  })
  found.checks.forEach((
    name,
    index,
  ) => found.proposals.push({
    path: `/kinds/1/checks/${index}`,
    value: name,
    because: `The job ${JSON.stringify(name)} in ${(choices.checkSources[name] || []).join(', ')}.`,
  }))

  if (!Object.keys(found.commands).length) {
    found.warnings.push('No check commands were found. Add commands explicitly before using this configuration.')
  }

  return found
}
