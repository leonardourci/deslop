import { agentTimeoutDelay } from '../config.ts'
import { DeslopError } from '../process.ts'
import type { RunOptions } from '../types.ts'

export type CliOptions = RunOptions & {
  write?: boolean
  expect?: string
  json?: boolean
  checkConfig?: boolean
  scope?: string
  upgradeCheck?: boolean
  publish?: boolean
  help?: boolean
  version?: boolean
  config?: string
  command?: string[]
  check?: string[]
  fix?: boolean
  lint?: boolean
  noLint?: boolean
  noPrTemplate?: boolean
  machine?: boolean
  pr?: string
}
const OPTION_PREFIX_LENGTH = 2
const booleans = [
  'fix',
  'write',
  'json',
  'local',
  'detach',
  'fresh',
  're-review',
  'publish',
  'help',
  'version',
  'lint',
  'no-lint',
  'no-pr-template',
  'machine',
]
const values = [
  'expect',
  'scope',
  'base',
  'intent',
  'reviewer',
  'reviewer-model',
  'reviewer-effort',
  'agent-timeout',
  'config',
  'command',
  'check',
  'pr',
]
const runOptions = [
  'local',
  'detach',
  'base',
  'intent',
  'reviewer',
  'reviewerModel',
  'reviewerEffort',
  'agentTimeoutMinutes',
]
const allowed = {
  lint: [
    'config',
    'fix',
  ],
  config: [
    'write',
    'expect',
    'json',
    'checkConfig',
    'scope',
  ],
  run: [
    ...runOptions,
    'fresh',
    'reReview',
  ],
  clean: runOptions,
  answer: runOptions.filter(option => option !== 'detach'),
  init: [
    'json',
    'config',
    'command',
    'check',
    'lint',
    'noLint',
    'noPrTemplate',
    'machine',
  ],
  status: ['publish'],
  carry: ['pr'],
  upgrade: ['upgradeCheck'],
  stop: [],
  skill: [],
  shape: [],
}

export function parseOptions({ argv }: { argv: string[] }) {
  const args = argv.flatMap(arg => arg.startsWith('--') && arg.includes('=')
    ? [
      arg.slice(
        0,
        arg.indexOf('='),
      ),
      arg.slice(arg.indexOf('=') + 1),
    ]
    : [arg === '-h' ? '--help' : arg])
  const command = args[0] && !args[0].startsWith('-') ? args.shift() : 'run'
  const options: CliOptions = {}

  const positionals: string[] = []

  while (args.length) {
    consumeOption({
      command,
      args,
      options,
      positionals,
    })
  }

  return {
    command,
    options,
    positionals,
  }
}

function consumeOption({
  command,
  args,
  options,
  positionals,
}: {
  command: string
  args: string[]
  options: CliOptions
  positionals: string[]
}) {
  const flag = args.shift()

  if (command === 'config' && flag === '--check') {
    options.checkConfig = true

    return
  }

  if (command === 'upgrade' && flag === '--check' && !options.upgradeCheck) {
    options.upgradeCheck = true

    return
  }

  if (!flag.startsWith('--')) {
    positionals.push(flag)

    return
  }

  const name = flag.slice(OPTION_PREFIX_LENGTH)
  const key = name.replace(
    /-([a-z])/g,
    (
      _,
      letter,
    ) => letter.toUpperCase(),
  )

  if (booleans.includes(name)) {
    options[key] = true
  } else if (values.includes(name) && args[0] && !args[0].startsWith('--')) {
    const value = args.shift()
    assignOptionValue({
      options,
      key,
      name,
      value,
    })
  } else {
    throw new DeslopError(
      'USAGE',
      `Unknown or incomplete option: ${flag}`,
    )
  }
}

function assignOptionValue({
  options,
  key,
  name,
  value,
}: {
  options: CliOptions
  key: string
  name: string
  value: string
}) {
  if ([
    'command',
    'check',
  ].includes(name)) {
    (options[key] ||= []).push(value)
  } else if (name === 'agent-timeout') {
    options.agentTimeoutMinutes = Number(value)
    agentTimeoutDelay({
      minutes: options.agentTimeoutMinutes,
      setting: '--agent-timeout',
    })
  } else {
    options[key] = value
  }
}

export function validateOptions({
  command,
  options,
  positionals,
}: {
  command: string
  options: CliOptions
  positionals: string[]
}) {
  if (!Object.hasOwn(
    allowed,
    command,
  )) {
    throw new DeslopError(
      'USAGE',
      `Unknown command: ${command}`,
    )
  }

  for (const key of Object.keys(options)) {
    validateOptionKey({
      command,
      key,
    })
  }

  if (options.lint && options.noLint) {
    throw new DeslopError(
      'USAGE',
      'Choose --lint or --no-lint, not both.',
    )
  }

  if (command === 'clean') {
    requireCleanPaths({ positionals })
    options.paths = positionals
  } else if (positionals.length && command !== 'skill' && command !== 'lint') {
    throw new DeslopError(
      'USAGE',
      `Unexpected argument: ${positionals[0]}`,
    )
  }
}

function validateOptionKey({
  command,
  key,
}: {
  command: string
  key: string
}) {
  if (!allowed[command].includes(key)) {
    throw new DeslopError(
      'USAGE',
      `Option ${key} is not valid for ${command}`,
    )
  }
}

function requireCleanPaths({ positionals }: { positionals: string[] }) {
  if (!positionals.length) {
    throw new DeslopError(
      'USAGE',
      'Name at least one path: deslop clean <path>...',
    )
  }
}
