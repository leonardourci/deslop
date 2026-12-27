import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execute, DeslopError } from './process.ts'
import { optionalGit } from './git.ts'

const NOTES_REF = 'refs/notes/deslop'
const MAX_NOTE_ATTEMPTS = 8
const NOTE_PREFIX_LENGTH = 2

type NoteInput = {
  cwd: string
  head: string
  marker?: object
  env: NodeJS.ProcessEnv
}

export async function writeNote({
  cwd,
  head,
  marker,
}: {
  cwd: string
  head: string
  marker?: object
}) {
  const directory = mkdtempSync(join(
    tmpdir(),
    'deslop-notes-',
  ))
  const env = {
    ...process.env,
    GIT_INDEX_FILE: join(
      directory,
      'index',
    ),
  }
  let retained: boolean

  try {
    retained = await retainNote({
      cwd,
      head,
      marker,
      env,
    })
  } finally {
    rmSync(
      directory,
      {
        recursive: true,
        force: true,
      },
    )
  }

  if (!retained) {
    throw new DeslopError(
      'PROOF_WRITE',
      `could not retain proof after ${MAX_NOTE_ATTEMPTS} competing updates; no success published`,
    )
  }
}

async function retainNote({
  cwd,
  head,
  marker,
  env,
}: NoteInput) {
  let retained = false
  let attempt = 0

  while (!retained && attempt < MAX_NOTE_ATTEMPTS) {
    retained = await attemptNote({
      cwd,
      head,
      marker,
      env,
    })
    attempt++
  }

  return retained
}

async function attemptNote({
  cwd,
  head,
  marker,
  env,
}: NoteInput) {
  const before = await optionalGit({
    cwd,
    args: [
      'rev-parse',
      '--verify',
      NOTES_REF,
    ],
  })
  const paths = before ? (await noteGit({
    cwd,
    env,
    args: [
      'ls-tree',
      '-r',
      '--name-only',
      '-z',
      before,
    ],
  })).split('\0') : []
  const existing = paths.find(path => path.replaceAll(
    '/',
    '',
  ) === head)

  if (!marker && !existing) {
    return true
  }

  await noteGit({
    cwd,
    env,
    args: [
      'read-tree',
      before || '--empty',
    ],
  })
  const path = existing || `${head.slice(
    0,
    NOTE_PREFIX_LENGTH,
  )}/${head.slice(NOTE_PREFIX_LENGTH)}`

  await updateNoteIndex({
    cwd,
    head,
    marker,
    env,
    path,
  })
  const tree = await noteGit({
    cwd,
    env,
    args: ['write-tree'],
  })
  const candidate = await noteGit({
    cwd,
    env,
    args: [
      'commit-tree',
      tree,
      ...(before ? [
        '-p',
        before,
      ] : []),
    ],
    input: marker ? 'deslop: save proof\n' : 'deslop: remove proof\n',
  })

  return await installNote({
    cwd,
    env,
    candidate,
    before,
  })
}

async function updateNoteIndex({
  cwd,
  marker,
  env,
  path,
}: NoteInput & { path: string }) {
  if (!marker) {
    await noteGit({
      cwd,
      env,
      args: [
        'update-index',
        '--force-remove',
        '--',
        path,
      ],
    })

    return
  }

  const blob = await noteGit({
    cwd,
    env,
    args: [
      'hash-object',
      '-w',
      '--stdin',
    ],
    input: `${JSON.stringify(marker)}\n`,
  })
  await noteGit({
    cwd,
    env,
    args: [
      'update-index',
      '--add',
      '--cacheinfo',
      `100644,${blob},${path}`,
    ],
  })
}

async function installNote({
  cwd,
  env,
  candidate,
  before,
}: {
  cwd: string
  env: NodeJS.ProcessEnv
  candidate: string
  before: string
}) {
  try {
    await noteGit({
      cwd,
      env,
      args: [
        'update-ref',
        NOTES_REF,
        candidate,
        before || '0'.repeat(candidate.length),
      ],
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

async function noteGit({
  cwd,
  env,
  args,
  input,
}: {
  cwd: string
  env: NodeJS.ProcessEnv
  args: string[]
  input?: string
}) {
  return await execute({
    cwd,
    env,
    command: 'git',
    args,
    input,
    finishOnStop: true,
  })
}
