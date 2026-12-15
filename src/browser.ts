import { spawn } from 'node:child_process'
import { get } from 'node:http'
import { createServer } from 'node:net'
import { DeslopError } from './process.ts'

const START_TIMEOUT_MS = 30_000
const POLL_MS = 100
const HTTP_OK = 200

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

function answers({ port }: { port: number }) {
  return new Promise<boolean>(resolve => {
    const request = get(
      {
        host: '127.0.0.1',
        port,
        path: '/json/version',
        timeout: 1000,
      },
      response => {
        response.resume()
        resolve(response.statusCode === HTTP_OK)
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
  env = process.env,
}: {
  command: string
  cwd: string
  tryDir: string
  env?: NodeJS.ProcessEnv
}) {
  const port = await freePort()
  const child = spawn(
    command,
    {
      cwd,
      shell: true,
      detached: true,
      stdio: 'ignore',
      env: {
        ...env,
        DESLOP_BROWSER_PORT: String(port),
        DESLOP_TRY_DIR: tryDir,
      },
    },
  )
  let exited = false
  child.once(
    'exit',
    () => {
      exited = true
    },
  )

  const stop = () => {
    try {
      process.kill(
        -child.pid,
        'SIGKILL',
      )
    } catch {
      // KEEP: The group is already gone.
    }
  }

  const deadline = Date.now() + START_TIMEOUT_MS
  const ready = await endpointReady({
    port,
    deadline,
    exited: () => exited,
  })

  if (!ready) {
    stop()

    throw new DeslopError(
      'TRY_BROWSER',
      `tryBrowser did not serve a debugging endpoint on 127.0.0.1:${port} (/json/version); it must listen on $DESLOP_BROWSER_PORT`,
    )
  }

  return {
    url: `http://127.0.0.1:${port}`,
    stop,
  }
}

async function endpointReady({
  port,
  deadline,
  exited,
}: {
  port: number
  deadline: number
  exited: () => boolean
}): Promise<boolean> {
  if (await answers({ port })) {
    return true
  }

  if (exited() || Date.now() > deadline) {
    return false
  }

  await new Promise(resolve => setTimeout(
    resolve,
    POLL_MS,
  ))

  return await endpointReady({
    port,
    deadline,
    exited,
  })
}
