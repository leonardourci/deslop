import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseDocument } from 'yaml'
import { DEFAULT_SKILLS } from '../instructions.ts'
import { record } from './diagnostics.ts'
import { projectSchema, personSchema } from './schema.ts'

function readWorkflow({ file }: { file: string }) {
  const checks: string[] = []
  const warnings: string[] = []

  if (!lstatSync(file).isFile()) {
    return {
      checks,
      warnings,
    }
  }

  const document = parseDocument(readFileSync(
    file,
    'utf8',
  ))

  if (document.errors.length) {
    throw document.errors[0]
  }

  const jobs = record({ value: record({ value: document.toJS() })?.jobs }) || {}
  Object.entries(jobs).forEach(([
    key,
    value,
  ]) => {
    const job = record({ value })

    if (!job) {
      return
    }

    const label = typeof job.name === 'string' ? job.name : key

    if (label.includes('${{')) {
      warnings.push(`${file}: type the resolved name for ${label}`)
    } else {
      checks.push(label)
    }
  })

  return {
    checks,
    warnings,
  }
}

function workflowChecks({ file }: { file: string }) {
  try {
    return readWorkflow({ file })
  } catch (error) {
    return {
      checks: [],
      warnings: [`${file}: ${error.message}`],
    }
  }
}

export function configurationChoices({
  root,
  config,
}: {
  root: string
  config: Record<string, unknown>
}) {
  const commands = Object.keys(record({ value: config.commands }) || {})
  const instructions = [...new Set([
    ...Object.keys(DEFAULT_SKILLS),
    ...Object.keys(record({ value: config.instructions }) || {}),
  ])]
  const reviewers = [...new Set([
    'codex',
    'claude',
    ...Object.keys(record({ value: config.reviewers }) || {}),
  ])]
  const directory = join(
    root,
    '.github',
    'workflows',
  )
  const checks = new Set<string>()
  const checkSources: Record<string, string[]> = Object.create(null)
  const warnings: string[] = []

  if (!existsSync(directory) || !lstatSync(directory).isDirectory()) {
    return {
      commands,
      instructions,
      reviewers,
      checks: [],
      checkSources,
      warnings,
    }
  }

  readdirSync(directory).filter(name => /\.ya?ml$/i.test(name))
    .sort()
    .forEach(name => {
      const file = join(
        directory,
        name,
      )

      const found = workflowChecks({ file })
      found.checks.forEach(check => {
        checks.add(check)
        checkSources[check] = [
          ...checkSources[check] ?? [],
          file,
        ]
      })
      warnings.push(...found.warnings)
    })

  return {
    commands,
    instructions,
    reviewers,
    checks: [...checks],
    checkSources,
    warnings,
  }
}

export function configurationSchemas({ choices }: {
  choices: ReturnType<typeof configurationChoices>
}) {
  const project = structuredClone(projectSchema)
  const kind = project.properties.kinds.items
  kind.properties.commands.items = {
    ...kind.properties.commands.items,
    choices: choices.commands,
  }
  kind.properties.instructions.items = {
    ...kind.properties.instructions.items,
    choices: choices.instructions,
  }
  kind.properties.checks.items = {
    ...kind.properties.checks.items,
    choices: choices.checks,
    'x-deslop-allow-other': true,
  }

  const person = structuredClone(personSchema)
  person.properties.reviewer.choices = choices.reviewers
  person.properties.reviewer['x-deslop-allow-other'] = true

  return {
    project,
    person,
  }
}
