import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { CONFIG_FILE } from '../config.ts'
import { DeslopError, git } from '../process.ts'

import { initAnswers, lintAnswer } from '../prompt.ts'
import { DEFAULT_SKILLS, canonicalSkill } from '../instructions.ts'
import type { Places } from '../types.ts'
import type { CliOptions } from './options.ts'
import type { PlannedFile } from '../init/plan.ts'

const JSON_INDENT = 2

export async function init({
  places,
  options,
}: {
  places: Places
  options: CliOptions
}) {
  const { planInitialization } = await import('../init/plan.ts')

  if (options.json) {
    console.log(JSON.stringify(
      planInitialization({
        places,
        options,
      }),
      null,
      JSON_INDENT,
    ))

    return
  }

  const repoConfig = join(
    places.root,
    CONFIG_FILE,
  )
  const machineConfig = join(
    places.repoHome,
    'config.json',
  )

  for (const file of [
    repoConfig,
    machineConfig,
  ]) {
    requireMissingFile({
      file,
      code: 'CONFIG',
      message: `Config already exists: ${file}`,
    })
  }

  const lintAvailable = existsSync(join(
    places.root,
    'package.json',
  ))
  const clean = !(await git({
    cwd: places.root,
    args: [
      'status',
      '--porcelain',
    ],
  })).trim()

  if (!options.config && !options.command) {
    requireInitTerminal()

    const answers = await initAnswers({
      ...options,
      lintAvailable,
    })
    Object.assign(
      options,
      answers,
    )
  }

  if ([
    process.stdin.isTTY,
    lintAvailable,
    !options.machine,
    options.lint === undefined,
    !options.noLint,
  ].every(Boolean)) {
    options.lint = await lintAnswer()
  }

  const plan = planInitialization({
    places,
    options,
  })

  if (!plan.valid) {
    throw new DeslopError(
      'CONFIG',
      plan.errors.map(error => error.message).join('\n'),
    )
  }

  plan.conflicts.forEach(conflict => requireMissingFile({
    file: conflict.path,
    code: 'CONFIG',
    message: `Config already exists: ${conflict.path}`,
  }))
  plan.files.forEach((
    file,
    index,
  ) => writePlannedFile({
    file,
    exclusive: index === 0,
  }))

  if (plan.lint) {
    const { applyLint } = await import('../init/apply-lint.ts')
    const message = await applyLint({
      places,
      lint: plan.lint,
      config: plan.config,
      clean,
    })
    console.log(message)
  }

  console.log(`next: ${plan.next}`)

  if (!plan.config.kinds.some(kind => kind.checks.length)) {
    console.log('checks: none, so proof stays a local git note with no GitHub status and no CI wait')
  }
}

function writePlannedFile({
  file,
  exclusive,
}: {
  file: PlannedFile
  exclusive: boolean
}) {
  if (file.action === 'unchanged' && !exclusive) {
    return
  }

  mkdirSync(
    dirname(file.path),
    { recursive: true },
  )
  writeFileSync(
    file.path,
    file.text,
    exclusive || file.action === 'create' ? { flag: 'wx' } : undefined,
  )
  console.log(`wrote: ${file.path}`)
}

export function copySkill({
  places,
  positionals,
}: {
  places: Places
  positionals: string[]
}) {
  const [
    action,
    requested,
    ...extra
  ] = positionals
  const name = canonicalSkill({ name: requested ?? '' })

  if (action !== 'copy' || extra.length || !Object.hasOwn(
    DEFAULT_SKILLS,
    name,
  )) {
    throw new DeslopError(
      'USAGE',
      `Use deslop skill copy <name> with one of: ${Object.keys(DEFAULT_SKILLS).join(', ')}`,
    )
  }

  const [
    target,
    claudeSkill,
  ] = [
    '.agents',
    '.claude',
  ].map(folder =>
    join(
      places.root,
      folder,
      'skills',
      name,
      'SKILL.md',
    ))

  for (const file of [
    target,
    claudeSkill,
  ]) {
    requireMissingFile({
      file,
      code: 'SKILL_EXISTS',
      message: `${file} already exists`,
    })
  }

  mkdirSync(
    dirname(target),
    { recursive: true },
  )
  writeFileSync(
    target,
    readFileSync(DEFAULT_SKILLS[name]),
    { flag: 'wx' },
  )
  console.log(`wrote: ${target}\nnext: edit it and commit; it replaces the shipped ${name}`)
}

function requireMissingFile({
  file,
  code,
  message,
}: {
  file: string
  code: string
  message: string
}) {
  if (existsSync(file)) {
    throw new DeslopError(
      code,
      message,
    )
  }
}

function requireInitTerminal() {
  if (!process.stdin.isTTY) {
    throw new DeslopError(
      'USAGE',
      'Missing --command; pass --command tests="npm test" (repeat it for each command; --check "CI name" is optional)',
    )
  }
}
