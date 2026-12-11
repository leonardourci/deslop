import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { git } from './process.ts'
import { fileDiffs, samePathDiffHeader } from './diff.ts'
import { testFile } from './instructions.ts'
import type { LineRange } from './diff.ts'

const SLACK_LINES = 3
type Hunk = {
  start: number
  removed: number
}
export type Reverted = {
  path: string
  reason: string
  patch: string
}

export async function prRegion({
  cwd,
  base,
  wholeFiles = [],
}: {
  cwd: string
  base: string
  wholeFiles?: string[]
}) {
  const region = new Map<string, LineRange[] | 'all'>()

  for (const file of await fileDiffs({
    cwd,
    base,
    head: 'HEAD',
  })) {
    region.set(
      file.path,
      file.changedLines,
    )
  }

  for (const path of wholeFiles) {
    region.set(
      path,
      'all',
    )
  }

  return region
}

function workingHunks({ diff }: { diff: string }) {
  const files = new Map<string, Hunk[]>()
  let current: Hunk[] | undefined

  diff.split('\n').forEach(line => {
    if (line.startsWith('diff --git ')) {
      const path = samePathDiffHeader({ line })
      current = path ? [] : undefined
      startWorkingFile({
        files,
        path,
        current,
      })

      return
    }

    const hunk = line.match(/^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/)

    if (hunk && current) {
      current.push({
        start: Number(hunk[1]),
        removed: hunk[2] === undefined ? 1 : Number(hunk[2]),
      })
    }
  })

  return files
}

function inside({
  hunk,
  ranges,
}: {
  hunk: Hunk
  ranges: LineRange[]
}) {
  const end = hunk.start + Math.max(
    hunk.removed,
    1,
  )

  return ranges.some(range =>
    hunk.start < range.end + SLACK_LINES && end > range.start - SLACK_LINES)
}

export async function enforceEditScope({
  cwd,
  region,
  includeNewFiles,
}: {
  cwd: string
  region: Map<string, LineRange[] | 'all'>
  includeNewFiles: boolean
}) {
  const diff = await git({
    cwd,
    args: [
      '-c',
      'core.quotePath=true',
      'diff',
      '-U0',
      '--no-color',
      '--no-ext-diff',
      '--no-textconv',
      '--no-renames',
      '--src-prefix=a/',
      '--dst-prefix=b/',
      'HEAD',
    ],
  })
  const revert: {
    path: string
    reason: string
    untracked?: boolean
  }[] = []
  const outsideLines: string[] = []

  workingHunks({ diff }).forEach((
    hunks,
    path,
  ) => {
    const ranges = region.get(path)
    const test = testFile(path)

    if (ranges === 'all') {
      return
    }

    if (!ranges && !(test && hunks.length && hunks.every(hunk => hunk.removed === 0))) {
      revert.push({
        path,
        reason: test ? 'it changes existing test lines in a file the PR does not touch' : 'the PR does not touch this file',
      })

      return
    }

    if (!ranges) {
      return
    }

    const outsideHunks = hunks.filter(hunk => !(test && hunk.removed === 0) && !inside({
      hunk,
      ranges,
    }))
    const hasInsideFix = outsideHunks.length < hunks.length

    if (!hasInsideFix) {
      revert.push({
        path,
        reason: 'every edit is outside the lines the PR changed',
      })
    } else if (test && outsideHunks.some(hunk => hunk.removed > 0)) {
      revert.push({
        path,
        reason: 'it changes existing test lines outside the lines the PR changed',
      })
    } else {
      outsideLines.push(...outsideHunks.map(hunk => `${path}:${hunk.start}`))
    }
  })

  revert.push(...await newFileViolations({
    cwd,
    region,
    includeNewFiles,
  }))

  const reverted: Reverted[] = []

  for (const entry of revert) {
    reverted.push(await revertFile({
      cwd,
      ...entry,
    }))
  }

  return {
    reverted,
    outsideLines,
  }
}

function startWorkingFile({
  files,
  path,
  current,
}: {
  files: Map<string, Hunk[]>
  path?: string
  current?: Hunk[]
}) {
  if (path) {
    files.set(
      path,
      current,
    )
  }
}

async function revertFile({
  cwd,
  path,
  reason,
  untracked,
}: {
  cwd: string
  path: string
  reason: string
  untracked?: boolean
}): Promise<Reverted> {
  if (untracked) {
    await git({
      cwd,
      args: [
        'add',
        '-N',
        '--',
        path,
      ],
    })
  }

  const patch = await git({
    cwd,
    args: [
      'diff',
      '--binary',
      'HEAD',
      '--',
      path,
    ],
  })

  if (untracked) {
    await git({
      cwd,
      args: [
        'reset',
        '-q',
        '--',
        path,
      ],
    })
    rmSync(
      join(
        cwd,
        path,
      ),
      { force: true },
    )
  } else {
    await git({
      cwd,
      args: [
        'checkout',
        'HEAD',
        '--',
        path,
      ],
    })
  }

  return {
    path,
    reason,
    patch: `${patch}\n`,
  }
}

async function newFileViolations({
  cwd,
  region,
  includeNewFiles,
}: {
  cwd: string
  region: Map<string, LineRange[] | 'all'>
  includeNewFiles: boolean
}) {
  if (!includeNewFiles) {
    return []
  }

  const paths = await git({
    cwd,
    args: [
      'ls-files',
      '--others',
      '--exclude-standard',
      '-z',
    ],
  })

  return paths.split('\0').filter(Boolean)
    .filter(path => region.get(path) !== 'all' && !testFile(path))
    .map(path => ({
      path,
      reason: 'a new file outside the PR is a design choice',
      untracked: true,
    }))
}
