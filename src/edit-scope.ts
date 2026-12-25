import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execute, git } from './process.ts'
import { fileDiffs, samePathDiffHeader } from './diff.ts'
import { testFile } from './instructions.ts'
import type { LineRange } from './diff.ts'

const SLACK_LINES = 3
const CHECK_FIX_SLACK_LINES = 1
const IMPORT_LINE = /^\s*(?:import\b.*|from\s.+\simport\b.*|\}\s*from\s.*|use\s.+;|#include\b.*|(?:const|let|var)\b.*\brequire\(.*)$/
const NAME_OR_MODULE = /'[^']*'|"[^"]*"|[\w$]+/g
const IMPORT_MEMBER = /^\s*(?:(?:type\s+)?[\w$]+(?:\s+as\s+[\w$]+)?,?)?\s*$/
type Hunk = {
  start: number
  removed: number
  lines: string[]
}
type Revert = {
  path: string
  reason: string
  untracked?: boolean
  hunks?: Hunk[]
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

function workingHunks({
  diff,
  linesOnly,
}: {
  diff: string
  linesOnly: boolean
}) {
  const files = new Map<string, Hunk[]>()
  let current: Hunk[] | undefined

  const lines = diff.endsWith('\n') ? diff.slice(
    0,
    -1,
  ).split('\n') : diff.split('\n')

  lines.forEach(line => {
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
        lines: [line],
      })
    } else {
      current?.at(-1)?.lines.push(line)
    }
  })

  return linesOnly ? new Map([...files].map(([
    path,
    hunks,
  ]) => [
    path,
    hunks.flatMap(hunk => splitReplacements({ hunk })),
  ])) : files
}

function splitReplacements({ hunk }: { hunk: Hunk }): Hunk[] {
  const header = hunk.lines[0].match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/)
  const added = Number(header?.[2] ?? 1)
  const removedLines = hunk.lines.slice(1).filter(line => line.startsWith('-'))
  const addedLines = hunk.lines.slice(1).filter(line => line.startsWith('+'))

  if (!header || hunk.removed <= 1 || added !== hunk.removed ||
    removedLines.length !== hunk.removed || addedLines.length !== added ||
    hunk.lines.some(line => line.startsWith('\\'))) {
    return [hunk]
  }

  return removedLines.map((
    line,
    index,
  ) => ({
    start: hunk.start + index,
    removed: 1,
    lines: [
      `@@ -${hunk.start + index} +${Number(header[1]) + index} @@`,
      line,
      addedLines[index],
    ],
  }))
}

function inside({
  hunk,
  ranges,
  slack,
  contained = false,
}: {
  hunk: Hunk
  ranges: LineRange[]
  slack: number
  contained?: boolean
}) {
  const end = hunk.start + Math.max(
    hunk.removed,
    1,
  )

  return ranges.some(range => contained
    ? hunk.start >= range.start - slack && end <= range.end + slack
    : hunk.start < range.end + slack && end > range.start - slack)
}

export async function enforceEditScope({
  cwd,
  region,
  includeNewFiles,
  linesOnly = false,
}: {
  cwd: string
  region: Map<string, LineRange[] | 'all'>
  includeNewFiles: boolean
  linesOnly?: boolean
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
    keepEnd: true,
  })
  const revert: Revert[] = []
  const outsideLines: string[] = []

  workingHunks({
    diff,
    linesOnly,
  }).forEach((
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
      slack: linesOnly ? CHECK_FIX_SLACK_LINES : SLACK_LINES,
      contained: linesOnly,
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
      const unrelated = linesOnly ? outsideHunks.filter(hunk => !onlyImports({
        cwd,
        path,
        hunk,
      })) : []
      revert.push(...unrelated.length ? [{
        path,
        reason: 'a check fix changes only the lines the PR changed',
        hunks: unrelated,
      }] : [])
      outsideLines.push(...outsideHunks.filter(hunk => !unrelated.includes(hunk))
        .map(hunk => `${path}:${hunk.start}`))
    }
  })

  revert.push(...await newFileViolations({
    cwd,
    region,
    includeNewFiles,
  }))

  const reverted: Reverted[] = []

  for (const entry of revert) {
    reverted.push(await (entry.hunks ? revertHunks : revertFile)({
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

function onlyImports({
  cwd,
  path,
  hunk,
}: {
  cwd: string
  path: string
  hunk: Hunk
}) {
  const removed = hunk.lines.filter(line => line.startsWith('-'))
  const added = new Set(hunk.lines.slice(1).filter(line => line.startsWith('+'))
    .join('\n')
    .match(NAME_OR_MODULE))

  if (removed.some(line => !IMPORT_LINE.test(line.slice(1)) ||
    line.match(NAME_OR_MODULE).some(name => !added.has(name)))) {
    return false
  }

  const lines = readFileSync(
    join(
      cwd,
      path,
    ),
    'utf8',
  ).split('\n')
  const written = Number(hunk.lines[0].match(/ \+(\d+)/)[1])
  const changed = hunk.lines.slice(1).filter(line => /^[-+]/.test(line))
    .map(line => line.slice(1))
  const before = lines.slice(
    0,
    written - 1,
  )
  const opening = before.findLastIndex(line => /^\s*import\s+(?:type\s+)?\{/.test(line))
  const insideImports = opening >= 0 && !before.slice(opening + 1).some(line => /^\s*\}/.test(line))

  return changed.every(line =>
    IMPORT_LINE.test(line) || !line.trim() || (insideImports && IMPORT_MEMBER.test(line)))
}

async function revertHunks({
  cwd,
  path,
  reason,
  hunks,
}: Revert & { cwd: string }): Promise<Reverted> {
  const file = join(
    cwd,
    path,
  )
  const edited = readFileSync(file)
  await execute({
    cwd,
    command: 'git',
    args: [
      'apply',
      '--reverse',
      '--unidiff-zero',
      '-',
    ],
    input: `--- a/${path}\n+++ b/${path}\n${hunks.flatMap(({ lines }) => lines).join('\n')}\n`,
  })
  const kept = readFileSync(file)
  await git({
    cwd,
    args: [
      'add',
      '--',
      path,
    ],
  })
  writeFileSync(
    file,
    edited,
  )
  const patch = await git({
    cwd,
    args: [
      'diff',
      '--binary',
      '--',
      path,
    ],
    keepEnd: true,
  })
  writeFileSync(
    file,
    kept,
  )
  await git({
    cwd,
    args: [
      'reset',
      '-q',
      '--',
      path,
    ],
  })

  return {
    path,
    reason,
    patch,
  }
}

async function revertFile({
  cwd,
  path,
  reason,
  untracked,
}: Revert & { cwd: string }): Promise<Reverted> {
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
    keepEnd: true,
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
    patch,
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
