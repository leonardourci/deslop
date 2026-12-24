import { git, DeslopError, stopRequested } from '../process.ts'
import { dirtyPaths } from '../git.ts'
import type { RunData } from '../types.ts'

export async function cleanTree({ cwd }: { cwd: string }) {
  if ((await dirtyPaths({ cwd })).length) {
    throw new DeslopError(
      'DIRTY',
      'commit or stash your changes first',
    )
  }
}

export async function commitEdits({
  cwd,
  message,
  data,
}: {
  cwd: string
  message: string
  data: RunData
}) {
  if (!(await dirtyPaths({ cwd })).length) {
    return false
  }

  const added = (
    await git({
      cwd,
      args: [
        'ls-files',
        '--others',
        '--exclude-standard',
        '-z',
      ],
    })
  )
    .split('\0')
    .filter(Boolean)
  data.newFiles = [...new Set([
    ...(data.newFiles || []),
    ...added,
  ])]
  await git({
    cwd,
    args: [
      'add',
      '-A',
    ],
  })
  await git({
    cwd,
    args: [
      'commit',
      '-m',
      message,
    ],
  })
  data.commits.push(
    await git({
      cwd,
      args: [
        'rev-parse',
        'HEAD',
      ],
    }),
  )

  return true
}

export async function discardEdits({ cwd }: { cwd: string }) {
  await git({
    cwd,
    args: [
      'reset',
      '-q',
      '--hard',
      'HEAD',
    ],
  })
  await git({
    cwd,
    args: [
      'clean',
      '-fdq',
    ],
  })
}

export function stopOutcome({ error }: { error: Error & { code?: string } }) {
  const signal = stopRequested()

  return signal && error.code === 'COMMAND_INTERRUPTED'
    ? new DeslopError(
      'STOPPED',
      `deslop run stopped by ${signal}`,
    )
    : error
}
