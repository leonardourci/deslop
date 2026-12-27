import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CONFIG_FILE, resolveConfig, validateConfig } from '../config.ts'
import { DEFAULT_SKILLS } from '../instructions.ts'
import type { InstructionSource } from '../config.ts'
import type { Places } from '../types.ts'
import { installedVersion } from '../upgrade/release.ts'
import { configurationChoices, configurationSchemas } from './choices.ts'
import { checkDocument } from './document.ts'
import { record, pointer } from './diagnostics.ts'
import type { Diagnostic } from './diagnostics.ts'
import { projectSchema } from './schema.ts'

export type FileScope = 'project' | 'machine' | 'person'
export type ConfigFile = {
  scope: FileScope
  path: string
  exists: boolean
  sha256: string | null
  text: string | null
  value?: unknown
  valid: boolean
  active: boolean
  hiddenBy?: string
  errors: Diagnostic[]
}
export type Source = {
  scope: FileScope | 'default' | 'agent' | 'environment'
  path?: string
  pointer?: string
  description?: string
}

function readFile({
  path,
  scope,
  root,
}: {
  path: string
  scope: FileScope
  root: string
}): ConfigFile {
  try {
    const bytes = readFileSync(path)
    const text = bytes.toString('utf8')
    const checked = checkDocument({
      text,
      root,
      scope: scope === 'person' ? 'person' : 'project',
    })

    return {
      path,
      scope,
      exists: true,
      sha256: createHash('sha256').update(bytes)
        .digest('hex'),
      text,
      value: checked.value,
      valid: checked.valid,
      errors: checked.errors,
      active: false,
    }
  } catch (error) {
    return unreadableFile({
      path,
      scope,
      error,
    })
  }
}

function unreadableFile({
  path,
  scope,
  error,
}: {
  path: string
  scope: FileScope
  error: NodeJS.ErrnoException
}): ConfigFile {
  const exists = error.code !== 'ENOENT'

  return {
    path,
    scope,
    exists,
    sha256: null,
    text: null,
    valid: false,
    active: false,
    errors: exists ? [{
      path: '',
      code: 'READ',
      message: `Cannot read ${path}: ${error.message}`,
    }] : [],
  }
}

export function configurationFiles({ places }: { places: Places }) {
  const project = readFile({
    path: join(
      places.root,
      CONFIG_FILE,
    ),
    scope: 'project',
    root: places.root,
  })
  const machine = readFile({
    path: join(
      places.repoHome,
      'config.json',
    ),
    scope: 'machine',
    root: places.root,
  })
  const person = readFile({
    path: join(
      places.home,
      'settings.json',
    ),
    scope: 'person',
    root: places.root,
  })
  project.active = project.exists
  machine.active = !project.exists && machine.exists
  person.active = person.exists

  if (project.exists && machine.exists) {
    machine.hiddenBy = project.path
  }

  return [
    project,
    machine,
    person,
  ]
}

function markSources({
  value,
  source,
  sources,
  parts = [],
}: {
  value: unknown
  source: Source
  sources: Record<string, Source>
  parts?: (string | number)[]
}) {
  sources[pointer({ parts })] = {
    ...source,
    pointer: pointer({ parts }),
  }

  if (value === null || typeof value !== 'object') {
    return
  }

  Object.entries(value).forEach(([
    key,
    child,
  ]) => markSources({
    value: child,
    source,
    sources,
    parts: [
      ...parts,
      key,
    ],
  }))
}

function defaultConfig(): Record<string, unknown> {
  return {
    commands: {},
    kinds: [],
    ...Object.fromEntries(Object.entries(projectSchema.properties).filter(([
      ,
      field,
    ]) => Object.hasOwn(
      field,
      'default',
    ))
      .map(([
        key,
        field,
      ]) => [
        key,
        structuredClone(field.default),
      ])),
    reviewer: null,
    reviewerModels: {},
    prices: {},
    instructions: { ...DEFAULT_SKILLS },
  }
}

async function effectiveConfiguration({
  places,
  env,
  active,
  person,
  raw,
}: {
  places: Places
  env: NodeJS.ProcessEnv
  active?: ConfigFile
  person: ConfigFile
  raw: Record<string, unknown>
}) {
  const sources: Record<string, Source> = {}
  const effective = defaultConfig()
  markSources({
    value: effective,
    source: { scope: 'default' },
    sources,
  })
  const kindFields = projectSchema.properties.kinds.items.properties
  const kindDefaults = Object.fromEntries(Object.entries(kindFields)
    .filter(([
      ,
      field,
    ]) => Object.hasOwn(
      field,
      'default',
    ))
    .map(([
      key,
      field,
    ]) => [
      key,
      field.default,
    ]))
  const kinds = Array.isArray(raw.kinds) ? raw.kinds : []
  kinds.forEach((
    _,
    index,
  ) => markSources({
    value: kindDefaults,
    source: { scope: 'default' },
    sources,
    parts: [
      'kinds',
      index,
    ],
  }))
  const limits = Object.fromEntries(Object.keys(record({ value: raw.commands }) || {})
    .map(name => [
      name,
      projectSchema.properties.commandTimeoutMinutes.additionalProperties['default'],
    ]))
  markSources({
    value: limits,
    source: { scope: 'default' },
    sources,
    parts: ['commandTimeoutMinutes'],
  })
  const mops = {
    ...record({ value: effective.mops }),
    ...record({ value: raw.mops }),
  }
  Object.assign(
    effective,
    raw,
    { mops },
  )

  if (active) {
    markSources({
      value: raw,
      source: {
        scope: active.scope,
        path: active.path,
      },
      sources,
    })
  }

  effective.kinds = kinds.map(kind => ({
    ...kindDefaults,
    ...record({ value: kind }),
  }))
  effective.commandTimeoutMinutes = {
    ...limits,
    ...record({ value: raw.commandTimeoutMinutes }),
  }
  const personal = record({ value: person.value }) || {}
  Object.assign(
    effective,
    personal,
  )

  if (person.exists) {
    markSources({
      value: personal,
      source: {
        scope: 'person',
        path: person.path,
      },
      sources,
    })
  }

  const repoModels = record({ value: raw.reviewerModels }) || {}
  const personModels = record({ value: personal.reviewerModels }) || {}
  effective.reviewerModels = Object.fromEntries([...new Set([
    ...Object.keys(repoModels),
    ...Object.keys(personModels),
  ])].map(provider => [
    provider,
    {
      ...(record({ value: repoModels[provider] }) || {}),
      ...(record({ value: personModels[provider] }) || {}),
    },
  ]))

  if (!Object.hasOwn(
    personal,
    'reviewer',
  )) {
    sources['/reviewer'] = {
      scope: 'agent',
      description: 'Detected from the calling agent when a run starts',
    }
  }

  if (active) {
    const origins: Record<string, InstructionSource> = {}
    const resolved = await resolveConfig({
      places,
      config: validateConfig({
        config: structuredClone(raw),
        root: places.root,
      }),
      env,
      origins,
      source: {
        scope: active.scope === 'machine' ? 'machine' : 'project',
        path: active.path,
      },
    })
    effective.instructions = {
      ...DEFAULT_SKILLS,
      ...resolved.instructions,
    }
    Object.entries(origins).forEach(([
      name,
      source,
    ]) => {
      sources[pointer({
        parts: [
          'instructions',
          name,
        ],
      })] = source
    })
  }

  return {
    effective,
    sources,
  }
}

async function inspectedEffective({
  places,
  env,
  active,
  person,
  raw,
}: Parameters<typeof effectiveConfiguration>[0]) {
  try {
    return {
      ...await effectiveConfiguration({
        places,
        env,
        active,
        person,
        raw,
      }),
      error: undefined,
    }
  } catch (error) {
    return {
      effective: null,
      sources: {},
      error: error.message as string,
    }
  }
}

export async function inspectConfiguration({
  places,
  env = process.env,
}: {
  places: Places
  env?: NodeJS.ProcessEnv
}) {
  const files = configurationFiles({ places })
  const active = files.find(file => file.active && file.scope !== 'person')
  const person = files.find(file => file.scope === 'person')
  const raw = record({ value: active?.value }) || {}
  const choices = configurationChoices({
    root: places.root,
    config: raw,
  })
  const errors = files.flatMap(file => file.errors.map(error => ({
    ...error,
    file: file.path,
    scope: file.scope,
  })))
  const invalid = Boolean(active && !active.valid) || person.exists && !person.valid
  const resolved = invalid ? {
    effective: null,
    sources: {},
    error: undefined,
  }
    : await inspectedEffective({
      places,
      env,
      active,
      person,
      raw,
    })
  const {
    effective,
    sources,
  } = resolved
  const validState = active ? 'valid' : 'missing'
  const state = invalid || resolved.error ? 'invalid' : validState

  if (resolved.error) {
    errors.push({
      path: '/instructions',
      code: 'CONFIG',
      message: resolved.error,
      file: env.DESLOP_INSTRUCTIONS || active?.path || join(
        places.root,
        CONFIG_FILE,
      ),
      scope: active?.scope || 'machine',
    })
  }

  return {
    format: 1,
    version: installedVersion(),
    root: places.root,
    state,
    files,
    effective,
    sources,
    schemas: configurationSchemas({ choices }),
    choices,
    errors,
  }
}
