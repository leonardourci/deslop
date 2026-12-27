import { spawn } from 'node:child_process'
import type { Writable } from 'node:stream'
import { afterAwake } from './awake-time.ts'

const DEFAULT_TIMEOUT_MS = 900000
const OUTPUT_TAIL_LENGTH = 4000
const STOP_SIGNALS = [
  'SIGINT',
  'SIGTERM',
  'SIGHUP',
]
const KILL_GRACE_MS = 1000
let cancellation: AbortController | undefined
let cleaningUp = false

export class DeslopError extends Error {
  stdout: string | undefined
  stderr: string | undefined
  status: number | null | undefined
  code: string
  constructor(
    code: string,
    message: string,
  ) {
    super(message)
    this.code = code
  }
}

export async function execute({
  command,
  args = [],
  cwd,
  input,
  env = process.env,
  log,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  timeoutCode = 'COMMAND_TIMEOUT',
  timeoutStart,
  finishOnStop = false,
  keepEnd = false,
}: {
  command: string
  args?: string[]
  cwd?: string
  input?: string
  env?: NodeJS.ProcessEnv
  log?: Writable
  timeoutMs?: number
  timeoutCode?: string
  timeoutStart?: string
  finishOnStop?: boolean
  keepEnd?: boolean
}): Promise<string> {
  return await new Promise((
    resolve,
    reject,
  ) => {
    const stopped = stopRequested()

    if (stopped && !cleaningUp) {
      reject(new DeslopError(
        'COMMAND_INTERRUPTED',
        `${command} not started: deslop is stopping (${stopped})`,
      ))

      return
    }

    const child = spawn(
      command,
      args,
      {
        cwd,
        env,
        detached: process.platform !== 'win32',
        stdio: [
          'pipe',
          'pipe',
          'pipe',
        ],
      },
    )
    // KEEP: Decode across chunk boundaries so split multibyte characters survive.
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    let timedOut = false
    let stoppedBy
    let escalation
    let terminated = Promise.resolve()

    const kill = ({ signal }: { signal: NodeJS.Signals }) => {
      signalChild({
        child,
        signal,
      })
    }

    const terminate = ({ reason }: { reason: string }) => {
      if (stoppedBy) {
        return
      }

      stoppedBy = reason
      timedOut = reason === 'timeout'
      stopTimer?.()
      kill({ signal: 'SIGTERM' })
      terminated = new Promise(resolve => {
        escalation = setTimeout(
          () => {
            kill({ signal: 'SIGKILL' })
            child.stdin.destroy()
            child.stdout.destroy()
            child.stderr.destroy()
            resolve()
          },
          KILL_GRACE_MS,
        )
      })
    }

    let stopTimer: (() => void) | undefined

    const startTimer = () => {
      if (stoppedBy) {
        return
      }

      stopTimer = afterAwake({
        ms: timeoutMs,
        run: () => terminate({ reason: 'timeout' }),
      })
    }

    if (!timeoutStart) {
      startTimer()
    }

    const handlers = finishOnStop || cleaningUp ? [] : STOP_SIGNALS.map(signal => ({
      signal,
      handler: () => terminate({ reason: signal }),
    }))

    for (const {
      signal,
      handler,
    } of handlers) {
      process.on(
        signal,
        handler,
      )
    }

    const cleanup = () => {
      for (const {
        signal,
        handler,
      } of handlers) {
        process.removeListener(
          signal,
          handler,
        )
      }
    }

    let stdout = ''
    let stderr = ''
    let pending = ''
    let admissionMarker = timeoutStart

    const writeOutput = ({ chunk }: { chunk: string }) => {
      if (!chunk) {
        return
      }

      if (log) {
        log.write(chunk)
        stdout = (stdout + chunk).slice(-OUTPUT_TAIL_LENGTH)
      } else {
        stdout += chunk
      }
    }

    const stripAdmissionMarker = ({ chunk }: { chunk: string }) => {
      if (!admissionMarker) {
        return chunk
      }

      pending += chunk
      const index = pending.indexOf(admissionMarker)

      if (index >= 0) {
        const output = pending.slice(
          0,
          index,
        ) + pending.slice(index + admissionMarker.length)
        pending = ''
        admissionMarker = undefined
        startTimer()

        return output
      }

      let prefixLength = Math.min(
        pending.length,
        admissionMarker.length - 1,
      )

      while (prefixLength > 0 && !pending.endsWith(admissionMarker.slice(
        0,
        prefixLength,
      ))) {
        prefixLength -= 1
      }

      const end = pending.length - prefixLength
      const output = pending.slice(
        0,
        end,
      )
      pending = pending.slice(end)

      return output
    }

    child.stdout.on(
      'data',
      chunk => writeOutput({ chunk: stripAdmissionMarker({ chunk }) }),
    )
    child.stderr.on(
      'data',
      chunk => {
        if (log) {
          log.write(chunk)
          stderr = (stderr + chunk).slice(-OUTPUT_TAIL_LENGTH)
        } else {
          stderr += chunk
        }
      },
    )
    child.on(
      'error',
      error => {
        stopTimer?.()
        clearTimeout(escalation)
        cleanup()
        reject(error)
      },
    )

    const fail = ({
      status,
      signal,
    }) => {
      const error = new DeslopError(
        failureCode({
          timedOut,
          timeoutCode,
          stoppedBy,
        }),
        `${command} ${failureMessage({
          timedOut,
          stoppedBy,
          signal,
          status,
        })}: ${(stderr || stdout).trim().slice(-OUTPUT_TAIL_LENGTH)}`,
      )
      error.stdout = stdout
      error.stderr = stderr
      error.status = status
      reject(error)
    }

    child.on(
      'close',
      async (
        status,
        signal,
      ) => {
        stopTimer?.()
        await terminated
        cleanup()
        writeOutput({ chunk: pending })

        if (status !== 0 || stoppedBy) {
          fail({
            status,
            signal,
          })

          return
        }

        if (admissionMarker) {
          reject(new DeslopError(
            'COMMAND',
            `${command} exited without starting the check`,
          ))

          return
        }

        resolve(keepEnd ? stdout : stdout.trimEnd())
      },
    )
    child.stdin.on(
      'error',
      error => {
        const brokenPipe = 'code' in error && error.code === 'EPIPE'

        if (!brokenPipe) {
          reject(error)
        }
      },
    )
    child.stdin.end(input)
  })
}

export async function git({
  cwd,
  args,
  finishOnStop,
  keepEnd,
}: {
  cwd: string
  args: string[]
  finishOnStop?: boolean
  keepEnd?: boolean
}) {
  return await execute({
    cwd,
    command: 'git',
    args,
    finishOnStop,
    keepEnd,
  })
}

export function stopRequested() {
  return cancellation?.signal.reason
}

export function interruptionSignal() {
  return cancellation?.signal
}

export async function stoppable<T>({ work }: { work: () => Promise<T> }) {
  const controller = new AbortController()
  cancellation = controller
  const handlers = STOP_SIGNALS.map(signal => ({
    signal,
    handler: () => {
      controller.abort(signal)
    },
  }))

  for (const {
    signal,
    handler,
  } of handlers) {
    process.on(
      signal,
      handler,
    )
  }

  try {
    return await work()
  } finally {
    cancellation = undefined
    cleaningUp = false

    handlers.forEach(({
      signal,
      handler,
    }) => process.removeListener(
      signal,
      handler,
    ))
  }
}

export function allowCleanupCommands() {
  const previous = cleaningUp
  cleaningUp = true

  return () => {
    cleaningUp = previous
  }
}

function signalChild({
  child,
  signal,
}: {
  child: ReturnType<typeof spawn>
  signal: NodeJS.Signals
}) {
  if (process.platform === 'win32') {
    const killer = spawn('taskkill', [
      '/pid',
      String(child.pid),
      '/T',
      '/F',
    ], {
      stdio: 'ignore',
      timeout: KILL_GRACE_MS,
    })
    killer.on(
      'error',
      () => child.kill(signal),
    )
    killer.on('exit', code => {
      if (code !== 0) {
        child.kill(signal)
      }
    })

    return
  }

  try {
    process.kill(
      -child.pid,
      signal,
    )
  } catch (error) {
    rethrowKillError({ error })
  }
}

function rethrowKillError({ error }) {
  if (error.code !== 'ESRCH') {
    throw error
  }
}

function failureCode({
  timedOut,
  timeoutCode,
  stoppedBy,
}) {
  if (timedOut) {
    return timeoutCode
  }

  return stoppedBy ? 'COMMAND_INTERRUPTED' : 'COMMAND'
}

function failureMessage({
  timedOut,
  stoppedBy,
  signal,
  status,
}) {
  if (timedOut) {
    return 'timed out'
  }

  return stoppedBy ? `interrupted (${stoppedBy})` : `failed (${signal || status})`
}
