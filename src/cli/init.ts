import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { CONFIG_FILE, readJson, validateConfig } from '../config.ts'
import { DeslopError } from '../process.ts'

import { initAnswers } from '../prompt.ts'
import { DEFAULT_SKILLS, canonicalSkill } from '../instructions.ts'
import { DEFAULT_CHECK_FIX_ATTEMPTS } from '../run/checks.ts'
import type { Places } from '../types.ts'
import type { CliOptions } from './options.ts'
import { prTemplates, mergePrSections } from './templates.ts'

const JSON_INDENT = 2

export async function init({
  places,
  options,
}: {
  places: Places
  options: CliOptions
}) {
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

  if (!options.config && !options.command) {
    requireInitTerminal()

    const answers = await initAnswers(options)
    Object.assign(
      options,
      answers,
    )
  }

  const commands = Object.fromEntries(
    (options.command || []).map(value => {
      const split = value.indexOf('=')

      if (split <= 0 || !value.slice(split + 1).trim()) {
        throw new DeslopError(
          'USAGE',
          `Use --command name="shell command", not ${JSON.stringify(value)}`,
        )
      }

      return [
        value.slice(
          0,
          split,
        ),
        value.slice(split + 1),
      ]
    }),
  )
  const config = options.config
    ? readJson({ path: options.config })
    : {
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
          checks: options.check ?? [],
        },
      ],
      checkFixAttempts: DEFAULT_CHECK_FIX_ATTEMPTS,
    }
  validateConfig({
    config,
    root: places.root,
  })
  const target = options.machine ? machineConfig : repoConfig
  const templates = options.noPrTemplate || options.machine
    ? []
    : prTemplates({ root: places.root })
  mkdirSync(
    dirname(target),
    { recursive: true },
  )
  writeFileSync(
    target,
    `${JSON.stringify(
      config,
      null,
      JSON_INDENT,
    )}\n`,
    { flag: 'wx' },
  )
  console.log(`wrote: ${target}`)

  for (const template of templates) {
    writePrTemplate({ template })
  }

  console.log(
    options.machine
      ? 'next: this config stays on this machine; commit your work, then run deslop'
      : 'next: review commands and kinds, commit the config, then run deslop',
  )

  if (!config.kinds.some(kind => kind.checks.length)) {
    console.log('checks: none, so proof stays a local git note with no GitHub status and no CI wait')
  }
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

function writePrTemplate({ template }: { template: string }) {
  const before = existsSync(template) ? readFileSync(
    template,
    'utf8',
  ) : ''
  const after = mergePrSections({ text: before })

  if (after === before) {
    return
  }

  mkdirSync(
    dirname(template),
    { recursive: true },
  )
  writeFileSync(
    template,
    after,
  )
  console.log(`wrote: ${template}`)
}
