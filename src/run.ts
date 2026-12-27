import { backgroundRelease, installedVersion } from './upgrade/release.ts'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { stoppable } from './process.ts'
import { loadConfig, loadSettings } from './config.ts'
import { branchInfo } from './github.ts'
import { reviewerChoices, requireReviewer, withSecondReviewer } from './review.ts'
import { exclusiveRun, liveOwner } from './local.ts'
import { tryOverride } from './try.ts'
import type { LiveRun, Places, RunOptions } from './types.ts'
import { readIntent } from './run/records.ts'
import { cleanTree, stopOutcome } from './run/git.ts'
import { endedVerdict, reviewRun } from './run/review.ts'

const JSON_INDENT = 2

export async function run({
  places,
  options,
}: {
  places: Places
  options: RunOptions
}) {
  await cleanTree({ cwd: places.root })
  const id = randomUUID()

  return await exclusiveRun({
    file: places.lock,
    id,
    work: async () =>
      await stoppable({
        work: async () =>
          await performRun({
            places,
            options,
            id,
          }),
      }),
  })
}

export function readRun({
  places,
  id,
}: {
  places: Places
  id: string
}) {
  const file = join(
    places.root,
    '.deslop',
    'runs',
    id,
    'run.json',
  )

  try {
    return {
      file,
      run: JSON.parse(readFileSync(
        file,
        'utf8',
      )) as LiveRun,
    }
  } catch (error) {
    assertReadableRunError({ error })

    return undefined
  }
}

function assertReadableRunError({ error }: { error: Error & { code?: string } }) {
  if (![
    'ENOENT',
    'ENOTDIR',
  ].includes(error.code)) {
    throw error
  }
}

export function currentRun({ places }: { places: Places }): {
  owner?: ReturnType<typeof liveOwner>
  file?: string
  run?: LiveRun
} {
  const runs = join(
    places.root,
    '.deslop',
    'runs',
  )
  const owner = liveOwner({ file: places.lock })

  if (owner) {
    return {
      owner,
      ...(owner.id && readRun({
        places,
        id: owner.id,
      })),
    }
  }

  return (existsSync(runs) ? readdirSync(runs) : [])
    .map(id => readRun({
      places,
      id,
    }))
    .filter(entry => entry !== undefined)
    .sort((
      left,
      right,
    ) => left.run.startedAt.localeCompare(right.run.startedAt))
    .at(-1) ?? {}
}

async function performRun({
  places,
  options,
  id,
}: {
  places: Places
  options: RunOptions
  id: string
}) {
  const release = backgroundRelease()

  try {
    return await performCheckedRun({
      places,
      options,
      id,
      release,
    })
  } finally {
    release.stop()
  }
}

async function performCheckedRun({
  places,
  options,
  id,
  release,
}: {
  places: Places
  options: RunOptions
  id: string
  release: ReturnType<typeof backgroundRelease>
}) {
  await cleanTree({ cwd: places.root })
  const info = await branchInfo({
    cwd: places.root,
    override: options.base,
  })
  const config = await loadConfig({ places })
  const settings = loadSettings({ home: places.home })
  const chosen = reviewerChoices({
    override: options.reviewer,
    settings,
  })
  requireReviewer({
    cwd: places.root,
    choices: chosen,
    config,
  })
  const choices = withSecondReviewer({
    cwd: places.root,
    choices: chosen,
    config,
  })
  const intent = readIntent({
    file: options.intent,
    prBody: info.pr?.body,
  })
  const override = tryOverride({ intent })
  const root = join(
      places.root,
      '.deslop',
    ),
    dir = join(
      root,
      'runs',
      id,
    ),
    file = join(
      dir,
      'run.json',
    )
  mkdirSync(
    dir,
    { recursive: true },
  )
  writeFileSync(
    join(
      root,
      '.gitignore',
    ),
    '*\n',
  )
  const now = new Date().toISOString()
  const live: LiveRun = {
    id,
    version: installedVersion(),
    branch: info.branch,
    pid: process.pid,
    status: 'running',
    step: 'starting',
    startedAt: now,
    updatedAt: now,
  }

  const write = ({ change }: { change: Partial<LiveRun> }) => {
    Object.assign(
      live,
      change,
      { updatedAt: new Date().toISOString() },
    )
    writeFileSync(
      `${file}.tmp`,
      `${JSON.stringify(
        live,
        null,
        JSON_INDENT,
      )}\n`,
    )
    renameSync(
      `${file}.tmp`,
      file,
    )
  }

  write({ change: {} })

  try {
    const data = await reviewRun({
      places,
      options,
      id,
      dir,
      config,
      releaseWarning: release.warning,
      settings,
      choices,
      info,
      intent,
      override,
      step: ({ name }) => write({ change: { step: name } }),
      claimed: ({
        record,
        head,
      }) => {
        write({
          change: {
            record,
            head,
          },
        })
        options.onStart?.({
          id,
          file,
        })
      },
    })
    write({
      change: {
        status: data.verdict === 'passed' ? 'passed' : 'failed',
        head: data.head,
        cost: data.cost,
        questions: data.questions,
        error: data.error,
      },
    })

    return data
  } catch (error) {
    const failure = stopOutcome({ error })
    write({
      change: {
        status: endedVerdict({ code: failure.code }),
        error: {
          code: failure.code || 'ERROR',
          message: failure.message,
        },
      },
    })
    throw failure
  }
}
