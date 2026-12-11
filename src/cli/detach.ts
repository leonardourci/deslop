import { spawn } from 'node:child_process'

import { DeslopError } from '../process.ts'

export async function detach({
  cwd,
  argv,
}: {
  cwd: string
  argv: string[]
}) {
  const child = spawn(
    process.execPath,
    [
      ...process.execArgv,
      process.argv[1],
      ...argv,
    ],
    {
      cwd,
      detached: true,
      env: {
        ...process.env,
        DESLOP_DETACHED: '1',
      },
      stdio: [
        'ignore',
        'ignore',
        'ignore',
        'ipc',
      ],
    },
  )
  const started: {
    id?: string
    file?: string
    error?: string
    code?: string
  } = await new Promise((
    resolve,
    reject,
  ) => {
    child.once(
      'message',
      resolve,
    )
    child.once(
      'error',
      reject,
    )
    child.once(
      'disconnect',
      () =>
        reject(new DeslopError(
          'DETACH',
          'deslop run exited before starting',
        )),
    )
  })

  if (child.connected) {
    child.disconnect()
  }

  child.unref()

  if (started.error) {
    throw new DeslopError(
      started.code,
      started.error,
    )
  }

  console.log(
    `run: ${started.id}\nrun file: ${started.file}\nprogress: deslop status\nstop: deslop stop`,
  )
}
