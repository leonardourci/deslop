import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { execute, git, DeslopError, stopRequested } from '../process.ts'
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

export async function snapshot({ cwd }: { cwd: string }) {
  if (!(await dirtyPaths({ cwd })).length) {
    return 'HEAD'
  }

  const index = await git({
    cwd,
    args: [
      'rev-parse',
      '--path-format=absolute',
      '--git-path',
      'index',
    ],
  })
  const copy = join(
    mkdtempSync(join(
      tmpdir(),
      'deslop-index-',
    )),
    'index',
  )
  copyFileSync(
    index,
    copy,
  )
  const env = {
    ...process.env,
    GIT_INDEX_FILE: copy,
  }

  try {
    await execute({
      cwd,
      command: 'git',
      args: [
        'add',
        '-A',
      ],
      env,
    })

    return await execute({
      cwd,
      command: 'git',
      args: ['write-tree'],
      env,
    })
  } finally {
    rmSync(
      dirname(copy),
      {
        recursive: true,
        force: true,
      },
    )
  }
}

export async function restoreSnapshot({
  cwd,
  tree,
}: {
  cwd: string
  tree: string
}) {
  await discardEdits({ cwd })

  if (tree !== 'HEAD') {
    await git({
      cwd,
      args: [
        'restore',
        `--source=${tree}`,
        '--worktree',
        '--',
        '.',
      ],
    })
  }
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
