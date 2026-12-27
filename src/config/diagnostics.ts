import Ajv from 'ajv'
import type { ErrorObject, ValidateFunction } from 'ajv'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { canonicalSkill, DEFAULT_SKILLS } from '../instructions.ts'
import { personSchema, projectSchema } from './schema.ts'

export type Diagnostic = {
  path: string
  message: string
  code: string
  line?: number
  column?: number
}
export type ConfigScope = 'project' | 'person'
const KIND_FIELD_INDEX = 2
const ajv = new Ajv({
  allErrors: true,
  jsonPointers: true,
  strictNumbers: true,
})
const validators: Partial<Record<ConfigScope, ValidateFunction>> = {}

export function record({ value }: { value: unknown }): Record<string, unknown> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return undefined
  }

  return value as Record<string, unknown>
}

export function pointer({ parts }: { parts: (string | number)[] }) {
  return parts.map(part => `/${String(part).replace(
    /~/g,
    '~0',
  )
    .replace(
      /\//g,
      '~1',
    )}`).join('')
}

function errorPath({ error }: { error: ErrorObject }) {
  let extra: string | undefined

  if (error.keyword === 'additionalProperties' && 'additionalProperty' in error.params) {
    extra = error.params.additionalProperty
  }

  if (error.keyword === 'required' && 'missingProperty' in error.params) {
    extra = error.params.missingProperty
  }

  return `${error.dataPath}${extra === undefined ? '' : pointer({ parts: [extra] })}`
}

function schemaMessage({
  error,
  path,
  value,
}: {
  error: ErrorObject
  path: string
  value: unknown
}) {
  const parts = path.split('/').slice(1)
    .map(part => part.replace(
      /~1/g,
      '/',
    ).replace(
      /~0/g,
      '~',
    ))
  const [field] = parts

  if (error.keyword === 'additionalProperties' && parts.length === 1) {
    return `deslop has no setting called ${JSON.stringify(field)}`
  }

  if (field === 'reviewer') {
    return 'reviewer must be a provider or nonempty list of provider names'
  }

  if (field === 'instructions') {
    return 'instructions must map skill names to nonempty file paths or false'
  }

  if (field === 'checkFixAttempts') {
    return 'checkFixAttempts must be a nonnegative integer'
  }

  if (field === 'tryNotes') {
    return 'tryNotes must be a nonempty string'
  }

  if (field === 'tryPaths') {
    return 'tryPaths must list paths inside the repository'
  }

  if (field === 'testLayout') {
    return 'testLayout takes nonempty "specs" and "helpers" glob lists or specs or colocated'
  }

  if (field === 'commandTimeoutMinutes') {
    return parts.length === 1 ? 'commandTimeoutMinutes must map command names to minutes'
      : `commandTimeoutMinutes[${JSON.stringify(parts[1])}] must be a positive number of minutes with a delay of at most 2147483647 ms`
  }

  if (field === 'mops' && parts.length > 1) {
    return error.keyword === 'additionalProperties' ? `Unknown mop: ${parts[1]}` : `Mop ${parts[1]} must be auto, on or off`
  }

  if (field === 'maxLines') {
    return 'maxLines must be a positive integer'
  }

  if (field === 'comments') {
    return 'comments must be strict or off'
  }

  if (field === 'logging') {
    return 'logging must be app or off'
  }

  if (field === 'agentTimeoutMinutes') {
    return error.keyword === 'maximum'
      ? 'Reviewer time limit is too large; use at most 35791 minutes'
      : 'Reviewer time limit must be more than 0 minutes'
  }

  if (field === 'commands') {
    return parts.length === 1 ? 'Commands must be a named list of shell commands'
      : `Command ${JSON.stringify(parts[1])} must be a nonempty shell command`
  }

  if (field === 'reviewers') {
    return 'Reviewers must map provider names to commands for starting and continuing a review'
  }

  if (field === 'kinds' && parts.length === 1 && error.keyword === 'minItems') {
    return 'kinds must be nonempty; add at least one kind of change'
  }

  if (field === 'kinds' && parts[KIND_FIELD_INDEX] === 'match' && error.keyword === 'minItems') {
    const kinds = record({ value })?.kinds
    const kind = Array.isArray(kinds) ? record({ value: kinds[Number(parts[1])] }) : undefined

    return `${kind?.name || 'This kind of change'} needs at least one file pattern`
  }

  if (field === 'reviewerModels') {
    return `Invalid model settings for ${parts[1] || 'reviewerModels'}: ${error.message}`
  }

  if (field === 'kinds' && parts[KIND_FIELD_INDEX] === 'try') {
    return 'try must be none, code or ui'
  }

  if (error.keyword === 'type' && 'type' in error.params) {
    return `${parts.at(-1) || 'Configuration'} must be ${error.params.type}`
  }

  return `${path || 'Configuration'} ${error.message}`
}

export function reviewCheck({ name }: { name: string }) {
  return name === 'deslop' || /^coderabbit(?:ai)?$/i.test(name)
}

function contextualErrors({
  value,
  root,
}: {
  value: unknown
  root: string
}): Diagnostic[] {
  const config = record({ value })

  if (!config) {
    return []
  }

  const errors: Diagnostic[] = []
  const add = ({
    parts,
    message,
  }: {
    parts: (string | number)[]
    message: string
  }) => errors.push({
    path: pointer({ parts }),
    code: 'CONFIG',
    message,
  })
  const commands = Object.keys(record({ value: config.commands }) || {})
  const instructions = record({ value: config.instructions }) || {}
  Object.entries(instructions).forEach(([
    name,
    file,
  ]) => {
    if (typeof file === 'string' && !existsSync(resolve(
      root,
      file,
    ))) {
      add({
        parts: [
          'instructions',
          name,
        ],
        message: `Missing instructions file: ${name} (${file})`,
      })
    }
  })

  const timeouts = record({ value: config.commandTimeoutMinutes })

  if (timeouts) {
    Object.keys(timeouts).filter(name => !commands.includes(name))
      .forEach(name =>
        add({
          parts: [
            'commandTimeoutMinutes',
            name,
          ],
          message: `commandTimeoutMinutes names an unknown command: ${name}`,
        }))
  }

  if (Array.isArray(config.tryPaths)) {
    config.tryPaths.forEach((
      path,
      index,
    ) => {
      if (typeof path === 'string' && (!/^[^/]/.test(path) || path.split('/').includes('..'))) {
        add({
          parts: [
            'tryPaths',
            index,
          ],
          message: 'tryPaths must list paths inside the repository',
        })
      }
    })
  }

  const names = new Set<string>()

  if (!Array.isArray(config.kinds)) {
    return errors
  }

  config.kinds.forEach((
    value,
    index,
  ) => {
    const kind = record({ value })

    if (!kind) {
      return
    }

    if (typeof kind.name === 'string' && names.has(kind.name)) {
      add({
        parts: [
          'kinds',
          index,
          'name',
        ],
        message: `Kind name ${JSON.stringify(kind.name)} is already used; choose a unique name`,
      })
    }

    if (typeof kind.name === 'string') {
      names.add(kind.name)
    }

    if (kind.ciRequired === true && Array.isArray(kind.checks) && !kind.checks.length) {
      add({
        parts: [
          'kinds',
          index,
          'checks',
        ],
        message: `ciRequired needs CI checks in ${kind.name}`,
      })
    }

    if (Array.isArray(kind.commands)) {
      kind.commands.forEach((
        name,
        position,
      ) => {
        if (typeof name === 'string' && !commands.includes(name)) {
          add({
            parts: [
              'kinds',
              index,
              'commands',
              position,
            ],
            message: `${kind.name} runs ${JSON.stringify(name)}, which is not one of the commands: ${commands.join(', ') || '(none)'}.`,
          })
        }
      })
    }

    if (Array.isArray(kind.checks)) {
      kind.checks.forEach((
        name,
        position,
      ) => {
        if (typeof name === 'string' && reviewCheck({ name })) {
          add({
            parts: [
              'kinds',
              index,
              'checks',
              position,
            ],
            message: 'Checks cannot include deslop or CodeRabbit; name a check that runs independently of this review',
          })
        }
      })
    }

    if (Array.isArray(kind.instructions)) {
      kind.instructions.forEach((
        name,
        position,
      ) => {
        if (typeof name === 'string' && !Object.hasOwn(
          DEFAULT_SKILLS,
          canonicalSkill({ name }),
        ) && !Object.hasOwn(
          instructions,
          name,
        )) {
          add({
            parts: [
              'kinds',
              index,
              'instructions',
              position,
            ],
            message: `Unknown instructions in ${kind.name}: ${name}; use a shipped skill or define its file in instructions`,
          })
        }
      })
    }
  })

  return errors
}

export function configDiagnostics({
  value,
  root,
  scope = 'project',
}: {
  value: unknown
  root: string
  scope?: ConfigScope
}) {
  const schema = scope === 'person' ? personSchema : projectSchema
  const validate = validators[scope] ||= ajv.compile(schema)
  validate(value)
  const structural = (validate.errors || []).map(error => {
    const path = errorPath({ error })

    return {
      path,
      code: 'CONFIG',
      message: schemaMessage({
        error,
        path,
        value,
      }),
    }
  })
  const contextual = scope === 'project' ? contextualErrors({
    value,
    root,
  }) : []

  return [
    ...structural,
    ...contextual,
  ].filter((
    error,
    index,
    errors,
  ) =>
    errors.findIndex(other =>
      other.path === error.path && other.message === error.message) === index)
}
