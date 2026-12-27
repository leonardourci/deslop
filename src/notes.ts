import { randomUUID } from 'node:crypto'
import { git, DeslopError, stopRequested, allowCleanupCommands } from './process.ts'
import { optionalGit } from './git.ts'

const NOTES_REF = 'refs/notes/deslop'
const MAX_NOTE_ATTEMPTS = 16

type NoteInput = {
  cwd: string
  head: string
  marker?: object
  expectedNote?: string | null
  expectedRef?: string | null
  temporary: string
  run: ({ args }: { args: string[] }) => Promise<string>
}

export async function writeNote({
  cwd,
  head,
  marker,
  expectedNote,
  expectedRef,
}: {
  cwd: string
  head: string
  marker?: object
  expectedNote?: string | null
  expectedRef?: string | null
}) {
  const temporary = `refs/notes/deslop-write-${randomUUID()}`
  const run = async ({ args }: { args: string[] }) => await git({
    cwd,
    args,
    finishOnStop: true,
  })

  try {
    await retainNote({
      cwd,
      head,
      marker,
      expectedNote,
      expectedRef,
      temporary,
      run,
    })
  } finally {
    await cleanupNote({
      cwd,
      temporary,
    })
  }
}

async function retainNote({
  cwd,
  head,
  marker,
  expectedNote,
  expectedRef,
  temporary,
  run,
}: NoteInput) {
  let retained = false
  let attempt = 0

  while (!retained && attempt < MAX_NOTE_ATTEMPTS) {
    retained = await attemptNote({
      cwd,
      head,
      marker,
      expectedNote,
      expectedRef,
      temporary,
      run,
    })
    attempt++
  }

  if (!retained) {
    throw new DeslopError(
      'PROOF_WRITE',
      `could not retain proof after ${MAX_NOTE_ATTEMPTS} competing updates; no success published`,
    )
  }
}

async function attemptNote({
  cwd,
  head,
  marker,
  expectedNote,
  expectedRef,
  temporary,
  run,
}: NoteInput) {
  const before = await optionalGit({
    cwd,
    args: [
      'rev-parse',
      '--verify',
      NOTES_REF,
    ],
  })

  if (expectedRef !== undefined && before !== expectedRef) {
    throw new DeslopError(
      'PROOF_CHANGED',
      'proof changed during recovery; retry status --publish',
    )
  }

  await run({
    args: before
      ? [
        'update-ref',
        temporary,
        before,
      ]
      : [
        'update-ref',
        '-d',
        temporary,
      ],
  })
  const existing = await optionalGit({
    cwd,
    args: [
      'notes',
      `--ref=${temporary}`,
      'show',
      head,
    ],
  })

  if (expectedNote !== undefined && existing !== expectedNote) {
    throw new DeslopError(
      'PROOF_CHANGED',
      'proof for this commit changed; refusing a stale update',
    )
  }

  if (!marker && !existing) {
    return true
  }

  await run({
    args: marker
      ? [
        'notes',
        `--ref=${temporary}`,
        'add',
        '-f',
        '-m',
        JSON.stringify(marker),
        head,
      ]
      : [
        'notes',
        `--ref=${temporary}`,
        'remove',
        head,
      ],
  })
  const candidate = await run({
    args: [
      'rev-parse',
      temporary,
    ],
  })

  return await installNote({
    cwd,
    candidate,
    before,
  })
}

async function installNote({
  cwd,
  candidate,
  before,
}: {
  cwd: string
  candidate: string
  before: string
}) {
  try {
    await git({
      cwd,
      args: [
        'update-ref',
        NOTES_REF,
        candidate,
        before || '0'.repeat(candidate.length),
      ],
      finishOnStop: true,
    })

    return true
  } catch (error) {
    assertContention({ error })

    return false
  }
}

function assertContention({ error }: { error: DeslopError }) {
  if (error.code !== 'COMMAND' || !error.stderr?.includes('cannot lock ref')) {
    throw error
  }
}

async function cleanupNote({
  cwd,
  temporary,
}: {
  cwd: string
  temporary: string
}) {
  if (stopRequested()) {
    allowCleanupCommands()
  }

  await git({
    cwd,
    args: [
      'update-ref',
      '-d',
      temporary,
    ],
    finishOnStop: true,
  })
}
