import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { writeNote } from '../notes.ts'
import { branchFolder, recoverableProof } from '../run/records.ts'
import type { Config } from '../types.ts'

import { loadConfig, select } from '../config.ts'
import { git } from '../process.ts'
import { currentRun, readRun } from '../run.ts'
import { exclusiveRun, liveOwner } from '../local.ts'
import { dirtyPaths, optionalGit } from '../git.ts'
import { branchInfo, originBranch } from '../github.ts'
import { publishSuccess } from '../publication.ts'
import { reviewerName } from '../review.ts'
import type { Places, Reviewer } from '../types.ts'
import type { CliOptions } from './options.ts'

type PublicationContext = {
  places: Places
  cwd: string
  head: string
  marker: {
    ciChecks?: string[]
    requiredCI?: string[]
    reviewedBy: Reviewer
    questions?: { blockers: number }
  }
}
const STOP_POLL_MS = 100

function describeRun({ current }: { current: ReturnType<typeof currentRun> }) {
  const {
    owner,
    file,
    run,
  } = current

  if (!run) {
    return owner ? `run: starting, process ${owner.pid}` : 'run: none'
  }

  const state = run.status === 'running' && !owner ? 'died' : run.status

  return `run: ${state} at ${run.step}, ${run.id}\nrun file: ${file}`
}

export async function stop({ places }: { places: Places }) {
  const file = places.lock
  const owner = liveOwner({ file })

  if (!owner) {
    console.log('run: none in progress')

    return
  }

  try {
    process.kill(
      owner.pid,
      'SIGTERM',
    )
  } catch (error) {
    assertStopSignalError({ error })
  }

  while (liveOwner({ file })?.name === owner.name) {
    await new Promise(resolve => setTimeout(
      resolve,
      STOP_POLL_MS,
    ))
  }

  const ended = owner.id ? readRun({
    places,
    id: owner.id,
  }) : undefined
  console.log(ended ? describeRun({ current: ended }) : `run: process ${owner.pid} released the checkout`)
}

function assertStopSignalError({ error }: { error: Error & { code?: string } }) {
  if (error.code !== 'ESRCH') {
    throw error
  }
}

export async function status({
  places,
  options,
}: {
  places: Places
  options: CliOptions
}) {
  if (!options.publish) {
    console.log(describeRun({ current: currentRun({ places }) }))
  }

  const cwd = places.root,
    head = await git({
      cwd,
      args: [
        'rev-parse',
        'HEAD',
      ],
    })
  let marker

  try {
    marker = JSON.parse(
      await optionalGit({
        cwd,
        args: [
          'notes',
          '--ref=deslop',
          'show',
          head,
        ],
      }),
    )
  } catch (error) {
    assertMarkerReadError({ error })
  }

  const dirty = (await dirtyPaths({ cwd })).length

  if (!marker && options.publish && !dirty && !liveOwner({ file: places.lock })) {
    marker = await exclusiveRun({
      file: places.lock,
      work: async () => await restoreProof({
        places,
        cwd,
        head,
      }),
    })
  }

  const valid =
    !dirty &&
    marker?.version === 1 &&
    marker.head === head &&
    marker.verdict === 'passed' &&
    marker.reviewedBy &&
    Array.isArray(marker.checks) &&
    marker.checks.every(check => check?.ok === true)

  if (!valid) {
    console.log(`marker: missing or stale, head ${head}`)
    process.exitCode = 1

    return
  }

  const scope =
    marker.mode === 'clean'
      ? `scope: deslop clean ${marker.paths.join(' ')}\n`
      : ''
  console.log(
    `marker: current, head ${head}\n${scope}review: ${reviewerName({ reviewer: marker.reviewedBy })}, complete\ndetails: ${marker.run}\nshape: deslop shape\nlogs: checks[].log (full logs can be large)`,
  )

  if (marker.questions?.open) {
    console.log(`questions: ${marker.questions.blockers} blocker, ${marker.questions.open - marker.questions.blockers} later; answer them, then run deslop answer`)
    process.exitCode = 2
  }

  if (options.publish) {
    await publishMarker({
      places,
      cwd,
      head,
      marker,
    })
  }
}

function assertMarkerReadError({ error }: { error: Error & { code?: string } }) {
  if (error.code !== 'COMMAND' && !(error instanceof SyntaxError)) {
    throw error
  }
}

async function publishMarker({
  places,
  cwd,
  head,
  marker,
}: PublicationContext) {
  try {
    await attemptPublication({
      places,
      cwd,
      head,
      marker,
    })
  } catch (error) {
    assertMarkerPublicationError({ error })

    console.log(
      'proof: local git note\nstatus: not published yet; retry deslop status --publish when GitHub recovers',
    )
    process.exitCode = 1
  }
}

function assertMarkerPublicationError({ error }: { error: Error & { code?: string } }) {
  if (![
    'COMMAND',
    'COMMAND_TIMEOUT',
    'ENOENT',
  ].includes(error.code)) {
    throw error
  }
}

async function attemptPublication({
  places,
  cwd,
  head,
  marker,
}: PublicationContext) {
  const config = await loadConfig({ places })
  const {
    remoteBranch,
    selection,
  } = await publicationTarget({
    cwd,
    head,
    marker,
    config,
  })

  const {
    published,
    statusReason,
  } = await publishSuccess({
    cwd,
    head,
    branch: remoteBranch,
    config,
    selection,
    reviewedBy: marker.reviewedBy,
    blockers: marker.questions?.blockers ?? 0,
  })
  console.log(`status: ${published ? 'published' : statusReason}`)

  if (!published) {
    process.exitCode = 1
  }
}

async function publicationTarget({
  cwd,
  head,
  marker,
  config,
}: Pick<PublicationContext, 'cwd' | 'head' | 'marker'> & { config: Config }) {
  let remoteBranch
  let selection

  if (Array.isArray(marker.ciChecks) && Array.isArray(marker.requiredCI)) {
    const branch = await git({
      cwd,
      args: [
        'symbolic-ref',
        '--short',
        'HEAD',
      ],
    })
    remoteBranch = await originBranch({
      cwd,
      branch,
    })
    selection = {
      checks: marker.ciChecks,
      requiredChecks: marker.requiredCI,
    }
  } else {
    const info = await branchInfo({ cwd })
    remoteBranch = info.remoteBranch
    const paths = (
      await git({
        cwd,
        args: [
          'diff',
          '--name-only',
          '--no-renames',
          '-z',
          info.base,
          head,
        ],
      })
    )
      .split('\0')
      .filter(Boolean)
    selection = select({
      config,
      paths,
    })
  }

  return {
    remoteBranch,
    selection,
  }
}

async function restoreProof({
  places,
  cwd,
  head,
}: {
  places: Places
  cwd: string
  head: string
}) {
  const expectedRef = await optionalGit({
    cwd,
    args: [
      'rev-parse',
      '--verify',
      'refs/notes/deslop',
    ],
  })
  const currentHead = await git({
    cwd,
    args: [
      'rev-parse',
      'HEAD',
    ],
  })

  if (head !== currentHead || (await dirtyPaths({ cwd })).length || otherRunActive({ places })) {
    return undefined
  }

  const branch = await git({
    cwd,
    args: [
      'symbolic-ref',
      '--short',
      'HEAD',
    ],
  })
  const marker = recoverableProof({
    reviews: join(
      places.repoHome,
      'reviews',
    ),
    folder: branchFolder({
      places,
      branch,
    }),
    head,
  })

  if (marker) {
    await writeNote({
      cwd,
      head,
      marker,
      expectedRef,
      expectedNote: null,
    })
  }

  return marker
}

function otherRunActive({ places }: { places: Places }) {
  let worktrees: string[] = []

  try {
    worktrees = readdirSync(join(
      places.common,
      'worktrees',
    ))
  } catch (error) {
    assertMissingWorktrees({ error })
  }

  const locks = [
    join(
      places.common,
      'deslop.lock',
    ),
    ...worktrees.map(name =>
      join(
        places.common,
        'worktrees',
        name,
        'deslop.lock',
      )),
  ]

  return locks.some(file => file !== places.lock && liveOwner({ file }))
}

function assertMissingWorktrees({ error }: { error: NodeJS.ErrnoException }) {
  if (error.code !== 'ENOENT') {
    throw error
  }
}
