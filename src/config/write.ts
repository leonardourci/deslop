import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { exclusiveRun } from '../local.ts'
import { DeslopError } from '../process.ts'
import type { Places } from '../types.ts'
import { checkDocument } from './document.ts'

const ATTEMPTS = 20
const RETRY_MS = 10
const PRIVATE_MODE = 0o600

function hash({ text }: { text: string | Buffer }) {
  return createHash('sha256').update(text)
    .digest('hex')
}

function currentHash({ path }: { path: string }) {
  try {
    return hash({ text: readFileSync(path) })
  } catch (error) {
    return missingHash({ error })
  }
}

function missingHash({ error }: { error: NodeJS.ErrnoException }) {
  if (error.code === 'ENOENT') {
    return 'none'
  }

  throw error
}

function commitTemporary({
  path,
  temp,
  expect,
  text,
}: {
  path: string
  temp: string
  expect: string
  text: string
}) {
  if (currentHash({ path }) !== expect) {
    return {
      written: false,
      code: 'CHANGED',
      message: 'This file changed. Read it again before saving.',
    }
  }

  renameSync(
    temp,
    path,
  )

  return {
    written: true,
    sha256: hash({ text }),
  }
}

async function replace({
  path,
  text,
  expect,
}: {
  path: string
  text: string
  expect: string
}) {
  const temp = `${path}.${randomUUID()}.tmp`

  return await exclusiveRun({
    file: `${path}.lock`,
    work: async () => {
      if (currentHash({ path }) !== expect) {
        return {
          written: false,
          code: 'CHANGED',
          message: 'This file changed. Read it again before saving.',
        }
      }

      try {
        writeFileSync(
          temp,
          text,
          {
            flag: 'wx',
            mode: PRIVATE_MODE,
          },
        )

        return commitTemporary({
          path,
          temp,
          expect,
          text,
        })
      } finally {
        rmSync(
          temp,
          { force: true },
        )
      }
    },
  })
}

export async function writeConfiguration({
  places,
  scope,
  expect,
  text,
}: {
  places: Places
  scope: 'machine' | 'person'
  expect: string
  text: string
}) {
  if (expect !== 'none' && !/^[a-f0-9]{64}$/.test(expect)) {
    throw new DeslopError(
      'USAGE',
      'Use the file hash or none as the expected state',
    )
  }

  const path = scope === 'person' ? join(
    places.home,
    'settings.json',
  ) : join(
    places.repoHome,
    'config.json',
  )
  const checked = checkDocument({
    text,
    root: places.root,
    scope: scope === 'person' ? 'person' : 'project',
  })

  if (!checked.valid) {
    return {
      ...checked,
      written: false,
      path,
    }
  }

  mkdirSync(
    dirname(path),
    { recursive: true },
  )

  const result = await retrySave({
    path,
    text: checked.text,
    expect,
  })

  return {
    ...checked,
    ...result,
    path,
  }
}

async function attemptSave({
  path,
  text,
  expect,
}: {
  path: string
  text: string
  expect: string
}) {
  try {
    return await replace({
      path,
      text,
      expect,
    })
  } catch (error) {
    return retryable({ error })
  }
}

function retryable({ error }: { error: { code?: string } }) {
  if (error.code !== 'RUN_IN_PROGRESS') {
    throw error
  }

  return undefined
}

async function retrySave({
  path,
  text,
  expect,
  left = ATTEMPTS,
}: {
  path: string
  text: string
  expect: string
  left?: number
}): Promise<Awaited<ReturnType<typeof replace>> | {
  written: false
  code: string
  message: string
}> {
  const result = await attemptSave({
    path,
    text,
    expect,
  })

  if (result) {
    return result
  }

  if (left) {
    await pause(RETRY_MS)

    return await retrySave({
      path,
      text,
      expect,
      left: left - 1,
    })
  }

  return {
    written: false,
    code: 'BUSY',
    message: 'Another save is still in progress. Try again.',
  }
}
