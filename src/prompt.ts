import { createInterface } from 'node:readline/promises'
import { DeslopError } from './process.ts'

function nonemptyAnswer({
  answer,
  flag,
}: {
  answer: string
  flag: string
}) {
  if (!answer) {
    throw new DeslopError(
      'USAGE',
      `Missing ${flag}`,
    )
  }

  return answer
}

export async function requiredValue({
  value,
  flag,
  question,
  input = process.stdin,
  output = process.stdout,
}: {
  value?: string
  flag: string
  question: string
  input?: NodeJS.ReadableStream & { isTTY?: boolean }
  output?: NodeJS.WritableStream
}) {
  if (value) {
    return value
  }

  if (!input.isTTY) {
    throw new DeslopError(
      'USAGE',
      `Missing ${flag}; pass it on the command line`,
    )
  }

  const terminal = createInterface({
    input,
    output,
  })

  try {
    const answer = (await terminal.question(`${question}: `)).trim()

    return nonemptyAnswer({
      answer,
      flag,
    })
  } finally {
    terminal.close()
  }
}

export async function initAnswers({
  input = process.stdin,
  output = process.stdout,
  check: suppliedChecks,
  machine: suppliedMachine,
  noPrTemplate: skipTemplate,
  lint: suppliedLint,
  noLint,
  lintAvailable = false,
}: {
  input?: NodeJS.ReadableStream
  output?: NodeJS.WritableStream
  check?: string[]
  machine?: boolean
  noPrTemplate?: boolean
  lint?: boolean
  noLint?: boolean
  lintAvailable?: boolean
}) {
  const terminal = createInterface({
    input,
    output,
  })
  const lines = terminal[Symbol.asyncIterator]()

  async function ask({ question }: { question: string }) {
    output.write(`${question} `)
    const line = await lines.next()

    if (line.done) {
      throw new DeslopError(
        'USAGE',
        'Input ended before init finished; pass --command instead',
      )
    }

    return line.value.trim()
  }

  async function readCommands() {
    const command: string[] = []
    let answer: string

    do {
      answer = await ask({ question: `Command to run as name=command${command.length ? ' (blank to finish)' : ', e.g. tests=npm test'}:` })
      command.push(...answer ? [answer] : [])
    } while (answer || !command.length)

    return command
  }

  try {
    const command = await readCommands()

    const check = suppliedChecks ?? (await ask({ question: 'CI checks to wait for, comma separated (blank = local only):' }))
      .split(',')
      .map(name => name.trim())
      .filter(Boolean)
    const machine = suppliedMachine ?? /^m/i.test(await ask({ question: 'Share the config in the repo, or keep it on this machine? (repo/machine) [repo]:' }))
    const noPrTemplate = skipTemplate || machine || /^n/i.test(await ask({ question: 'Add the PR template? (Y/n):' }))

    const lint = suppliedLint ?? (noLint || machine || !lintAvailable ? false : !/^n/i.test(await ask({ question: 'Add Deslop lint rules, scripts and pinned dependencies, and fix old code? (Y/n):' })))

    return {
      lint,
      command,
      check,
      machine,
      noPrTemplate,
    }
  } finally {
    terminal.close()
  }
}

export async function lintAnswer() {
  const terminal = createInterface({
    input: process.stdin,
    output: process.stdout,
  })

  try {
    return !/^n/i.test(await terminal.question('Add Deslop lint rules, scripts and pinned dependencies, and fix old code? (Y/n): '))
  } finally {
    terminal.close()
  }
}
