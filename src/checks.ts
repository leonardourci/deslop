import { execute } from './process.ts'
import { createWriteStream, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { finished } from 'node:stream/promises'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { agentTimeoutDelay } from './config.ts'
import { lintInvocation } from './lint.ts'
import { github, repository, waitForChecks } from './github.ts'
import type { Check, Config, Selection } from './types.ts'

const DEFAULT_COMMAND_TIMEOUT_MINUTES = 15
const MILLISECONDS_PER_SECOND = 1000
const MAX_FAILURES = 20
const FAILURE_CONTEXT_BEFORE = 2
const MAX_FAILURE_MESSAGE = 500
const FAILURE_CONTEXT_LINES = 20
const MAX_FAILURE_LINE = 1000

export function failureDetails({
  name,
  output,
}: {
  name: string
  output: string
}) {
  const lines = output.split('\n')
  const index = lines.findIndex(line =>
    /(?:FAIL|Error:|AssertionError|[×✖])|\b\d+:\d+\s+error\s/i.test(line))
  const start = Math.max(
    0,
    index - FAILURE_CONTEXT_BEFORE,
  )
  const tests = [
    ...new Set(
      lines.flatMap(line => {
        const match = line.match(/(?:not ok \d+ - |[✖×] |FAIL\s+)(.+)/)

        return match ? [match[1].trim()] : []
      }),
    ),
  ].slice(
    0,
    MAX_FAILURES,
  )

  return (tests.length ? tests : [name]).map(test => ({
    test,
    message: (lines[index] || `${name} failed`).slice(
      0,
      MAX_FAILURE_MESSAGE,
    ),
    excerpt: lines
      .slice(
        start,
        start + FAILURE_CONTEXT_LINES,
      )
      .map(line => line.slice(
        0,
        MAX_FAILURE_LINE,
      ))
      .join('\n'),
  }))
}

export async function commandCheck({
  args,
  input,
  cwd,
  name,
  command,
  file,
  timeoutMinutes = DEFAULT_COMMAND_TIMEOUT_MINUTES,
  configurable = true,
  lintScope,
}: {
  cwd: string
  name: string
  command: string
  file: string
  timeoutMinutes?: number
  configurable?: boolean
  lintScope?: Iterable<string>
  args?: string[]
  input?: string
}) {
  const shell = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh'
  const defaultWrapper = join(
    homedir(),
    '.othrys',
    'runtime',
    'heavy-run',
  )
  const configuredWrapper = process.env.DESLOP_CHECK_WRAPPER
  let wrapper: string | undefined

  if (configuredWrapper) {
    wrapper = resolve(
      cwd,
      configuredWrapper,
    )
  } else if (existsSync(defaultWrapper)) {
    wrapper = defaultWrapper
  }

  const timeoutMs = agentTimeoutDelay({ minutes: timeoutMinutes })
  const timeoutStart = wrapper ? `\nDESLOP_CHECK_STARTED_${randomUUID()}\n` : undefined
  const invocation = {
    command: args ? command : shell,
    args: args || (process.platform === 'win32' ? [
      '/c',
      command,
    ] : [
      '-c',
      command,
    ]),
  }
  let ok = true
  const log = createWriteStream(file)

  try {
    await execute({
      cwd,
      command: wrapper || invocation.command,
      args: wrapper ? [
        process.env.OTHRYS_TASK_ID || `deslop-${process.pid}`,
        ...(input !== undefined && wrapper === defaultWrapper ? ['--stdin'] : []),
        '--',
        process.execPath,
        fileURLToPath(new URL(
          '../bin/check-command.js',
          import.meta.url,
        )),
        invocation.command,
        ...invocation.args,
      ] : invocation.args,
      input,
      env: {
        ...process.env,
        ...(lintScope ? { DESLOP_LINT_SCOPE: JSON.stringify([...lintScope]) } : {}),
        ...(wrapper ? {
          ...process.env,
          DESLOP_CHECK_START: timeoutStart,
          DESLOP_CHECK_LIMIT_SECONDS: String(Math.ceil(timeoutMs / MILLISECONDS_PER_SECOND)),
        } : {}),
      },
      timeoutMs,
      timeoutStart,
      log,
    })
  } catch (error) {
    rethrowInterruption({ error })

    ok = false
    log.write(`\n${error.code === 'COMMAND_TIMEOUT'
      ? `Error: ${name} timed out after ${timeoutMinutes} minutes of running. ${configurable ? `Raise commandTimeoutMinutes[${JSON.stringify(name)}] in your deslop config.` : 'Configure a lint command in your deslop config to set its limit.'}`
      : error.message}`)
  } finally {
    log.end()
    await finished(log)
  }

  const output = ok ? '' : readFileSync(
    file,
    'utf8',
  )

  return {
    name,
    ok,
    log: file,
    failures: ok
      ? []
      : failureDetails({
        name,
        output,
      }),
  }
}

export async function runChecks({
  cwd,
  dir,
  config,
  selection,
  ci,
  head,
  attempt,
  beforeCommand,
  afterCommand,
  localCommands,
  paths = [],
}: {
  cwd: string
  dir: string
  config: Config
  selection: Selection
  ci: boolean
  head: string
  attempt: number
  beforeCommand?: ({ command }: { command: string }) => Promise<void>
  afterCommand?: ({ command }: { command: string }) => Promise<void>
  localCommands?: string[]
  paths?: Iterable<string>
}) {
  const checks: Check[] = []

  if (!ci) {
    return await runLocalChecks({
      cwd,
      dir,
      config,
      selection,
      attempt,
      beforeCommand,
      afterCommand,
      localCommands,
      paths,
    })
  }

  const states = await waitForChecks({
    cwd,
    head,
    names: selection.checks,
    timeoutMs: config.ciTimeoutMinutes === undefined ? undefined : agentTimeoutDelay({
      minutes: config.ciTimeoutMinutes,
      setting: 'ciTimeoutMinutes',
    }),
  })

  for (const [
    index,
    state,
  ] of states.entries()) {
    checks.push(await ciCheck({
      cwd,
      dir,
      attempt,
      index,
      state,
    }))
  }

  return checks
}

function rethrowInterruption({ error }) {
  if (error.code === 'COMMAND_INTERRUPTED') {
    throw error
  }
}

async function runLocalChecks({
  cwd,
  dir,
  config,
  selection,
  attempt,
  beforeCommand,
  afterCommand,
  localCommands,
  paths,
}: Omit<Parameters<typeof runChecks>[0], 'ci' | 'head'>): Promise<Check[]> {
  const checks: Check[] = []

  for (const [
    index,
    name,
  ] of (
      localCommands || selection.commands
    ).entries()) {
    const command = config.commands[name]
    await beforeCommand?.({ command })
    const check = await commandCheck({
      cwd,
      name,
      command,
      lintScope: config.lintConfig ? paths : undefined,
      timeoutMinutes: Object.hasOwn(
        config.commandTimeoutMinutes || {},
        name,
      )
        ? config.commandTimeoutMinutes?.[name]
        : undefined,
      file: join(
        dir,
        `checks-${attempt}-${index}.log`,
      ),
    })
    await afterCommand?.({ command })
    checks.push(check)
  }

  const invocation = lintInvocation({
    cwd,
    config,
    selection: {
      ...selection,
      commands: localCommands || selection.commands,
    },
    paths,
  })

  if (invocation) {
    await beforeCommand?.({ command: 'eslint' })
    checks.push(
      await commandCheck({
        cwd,
        name: 'deslop lint',
        configurable: false,
        ...invocation,
        file: join(
          dir,
          `checks-${attempt}-lint.log`,
        ),
      }),
    )
    await afterCommand?.({ command: 'eslint' })
  }

  return checks
}

async function failedCILog({
  cwd,
  run,
}: {
  cwd: string
  run: string
}) {
  try {
    return await github({
      cwd,
      args: [
        'run',
        'view',
        run,
        '--repo',
        await repository({ cwd }),
        '--log-failed',
      ],
    })
  } catch (error) {
    rethrowInterruption({ error })

    return `Cannot read failed CI logs: ${error.message}`
  }
}

async function ciCheck({
  cwd,
  dir,
  attempt,
  index,
  state,
}) {
  const file = join(
    dir,
    `checks-${attempt}-${index}.log`,
  )
  const ok = state.state === 'success'
  let output = `${state.name}: ${state.state}\n`
  const run = state.url?.match(/\/actions\/runs\/(\d+)/)?.[1]

  if (!ok && !state.pending && run) {
    output += await failedCILog({
      cwd,
      run,
    })
  }

  writeFileSync(
    file,
    output,
  )

  return {
    name: state.name,
    ok,
    pending: state.pending,
    fixable: [
      'failure',
      'error',
      'timed_out',
    ].includes(state.state),
    log: file,
    failures: ok
      ? []
      : failureDetails({
        name: state.name,
        output,
      }),
  }
}
