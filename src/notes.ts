import { randomUUID } from 'node:crypto'
import { git, DeslopError, allowCleanupCommands } from './process.ts'
import { optionalGit } from './git.ts'

const NOTES_REF = 'refs/notes/deslop'
const MAX_NOTE_ATTEMPTS = 8

export async function writeNote({
  cwd,
  head,
  marker,
}: {
  cwd: string
  head: string
  marker?: object
}) {
  const temporary = `refs/notes/deslop-${randomUUID()}`
  const run = async ({ args }: { args: string[] }) =>
    await git({
      cwd,
      args,
      finishOnStop: true,
    })

  const attemptNote = async () => {
    const before = await optionalGit({
      cwd,
      args: [
        'rev-parse',
        '--verify',
        NOTES_REF,
      ],
    })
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
    const existing = marker || await optionalGit({
      cwd,
      args: [
        'notes',
        `--ref=${temporary}`,
        'list',
        head,
      ],
    })

    if (!existing) {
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

    try {
      await run({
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

  const retainNote = async () => {
    let retained = false
    let attempt = 0

    while (!retained && attempt < MAX_NOTE_ATTEMPTS) {
      retained = await attemptNote()
      attempt++
    }

    if (!retained) {
      throw new DeslopError(
        'PROOF_WRITE',
        `could not retain proof after ${MAX_NOTE_ATTEMPTS} competing updates; no success published`,
      )
    }
  }

  await retainNote().finally(async () => {
    const restore = allowCleanupCommands()
    await run({
      args: [
        'update-ref',
        '-d',
        temporary,
      ],
    }).finally(restore)
  })
}

function assertContention({ error }: { error: DeslopError }) {
  if (error.code !== 'COMMAND' || !error.stderr?.includes('cannot lock ref')) {
    throw error
  }
}
