import { readFileSync } from 'node:fs'

export function running({ pid }: { pid: number }) {
  try {
    process.kill(
      pid,
      0,
    )

    return !zombie({ pid })
  } catch (error) {
    return processUnavailable({ error })
  }
}

function zombie({ pid }: { pid: number }) {
  if (process.platform !== 'linux') {
    return false
  }

  const state = readFileSync(
    `/proc/${pid}/stat`,
    'utf8',
  ).split(') ')[1][0]

  return state === 'Z'
}

function processUnavailable({ error }: { error: NodeJS.ErrnoException }): false {
  if ([
    'ESRCH',
    'ENOENT',
  ].includes(error.code)) {
    return false
  }

  throw error
}
