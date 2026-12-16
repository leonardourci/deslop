import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { get } from 'node:http'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { DeslopError } from './process.ts'

const START_TIMEOUT_MS = 30_000
const POLL_MS = 100
const HTTP_OK = 200
const STOP_SIGNALS = [
  'SIGINT',
  'SIGTERM',
  'SIGHUP',
] as const

function freePort() {
  return new Promise<number>((
    resolve,
    reject,
  ) => {
    const server = createServer()
    server.once(
      'error',
      reject,
    )
    server.listen(
      0,
      '127.0.0.1',
      () => {
        const { port } = server.address() as { port: number }
        server.close(() => resolve(port))
      },
    )
  })
}

function advertisesWebSocket({ body }: { body: string }) {
  try {
    return typeof JSON.parse(body).webSocketDebuggerUrl === 'string'
  } catch {
    return false
  }
}

function answers({
  port,
  signal,
}: {
  port: number
  signal: AbortSignal
}) {
  return new Promise<boolean>(resolve => {
    const request = get(
      {
        host: '127.0.0.1',
        port,
        path: '/json/version',
        signal,
        timeout: 1000,
      },
      response => {
        let body = ''
        response.setEncoding('utf8')
        response.on(
          'data',
          chunk => {
            body += chunk
          },
        )
        response.once(
          'end',
          () => resolve(response.statusCode === HTTP_OK && advertisesWebSocket({ body })),
        )
        response.once(
          'error',
          () => resolve(false),
        )
      },
    )
    request.once(
      'error',
      () => resolve(false),
    )
    request.once(
      'timeout',
      () => {
        request.destroy()
        resolve(false)
      },
    )
  })
}

export async function startTryBrowser({
  command,
  cwd,
  tryDir,
}: {
  command: string
  cwd: string
  tryDir: string
}) {
  let port: number
  let child: ChildProcess

  try {
    port = await freePort()
    child = spawn(
      command,
      {
        cwd,
        shell: true,
        detached: true,
        stdio: 'ignore',
        env: {
          ...process.env,
          DESLOP_BROWSER_PORT: String(port),
          DESLOP_TRY_DIR: tryDir,
        },
      },
    )
    await once(
      child,
      'spawn',
    )
  } catch (error) {
    throw new DeslopError(
      'TRY_BROWSER',
      `Could not start tryBrowser: ${error.message}`,
    )
  }

  const closed = once(
    child,
    'close',
  )

  const handleStopError = ({ error }: { error: NodeJS.ErrnoException }) => {
    if (error.code === 'ESRCH') {
      return
    }

    child.unref()
    throw new DeslopError(
      'TRY_BROWSER',
      `Could not stop tryBrowser: ${error.message}`,
    )
  }

  const stop = async () => {
    try {
      process.kill(
        -child.pid,
        'SIGKILL',
      )
    } catch (error) {
      handleStopError({ error })
    } finally {
      release()
    }

    await closed
  }

  const killOnSignal = () => {
    try {
      process.kill(
        -child.pid,
        'SIGKILL',
      )
    } catch {
      // KEEP: The group is already gone.
    }
  }

  for (const name of STOP_SIGNALS) {
    process.on(
      name,
      killOnSignal,
    )
  }

  const release = () => {
    for (const name of STOP_SIGNALS) {
      process.removeListener(
        name,
        killOnSignal,
      )
    }
  }

  const signal = AbortSignal.timeout(START_TIMEOUT_MS)

  const starting = () => !signal.aborted && child.exitCode === null && child.signalCode === null

  while (starting() && !(await answers({
    port,
    signal,
  }))) {
    await delay(POLL_MS)
  }

  if (starting()) {
    return {
      url: `http://127.0.0.1:${port}`,
      stop,
    }
  }

  await stop()

  throw new DeslopError(
    'TRY_BROWSER',
    `tryBrowser did not serve a debugging endpoint on 127.0.0.1:${port} (/json/version); it must listen on $DESLOP_BROWSER_PORT`,
  )
}
