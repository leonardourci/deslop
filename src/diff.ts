import { dirname } from 'node:path'
import picomatch from 'picomatch'
import { execute, git } from './process.ts'

export type LineRange = {
  start: number
  end: number
}
export type FileDiff = {
  path: string
  oldPath?: string
  pureRename: boolean
  added: number
  removed: number
  addedLines: LineRange[]
  changedLines: LineRange[]
  text: string
}

const NAME_LEFT_OUT = '(name left out)'
const SIDE_PREFIXES: Record<string, string> = {
  '--- ': 'a/',
  '+++ ': 'b/',
}
const GIT_LINE = /^diff --git ("(?:[^"\\]|\\.)*"|a\/.+) ("(?:[^"\\]|\\.)*"|b\/.+)$/
const PATH_LINE = /^((?:---|\+\+\+) |(?:rename|copy) (?:from|to) )(.+)$/
const DIFF_FLAGS = [
  '--no-color',
  '--no-ext-diff',
  '--no-textconv',
  '-M',
  '-l0',
  '--src-prefix=a/',
  '--dst-prefix=b/',
]
const MAX_FILE_DIFF_BYTES = 32_768
const MAX_DIFF_BYTES = 262_144

const OCTAL_ESCAPE_WIDTH = 3
const OCTAL_RADIX = 8
const QUOTED_ESCAPES: Record<string, string> = {
  n: '\n',
  t: '\t',
  a: '\x07',
  b: '\b',
  f: '\f',
  r: '\r',
  v: '\v',
  '"': '"',
  '\\': '\\',
}

type DiffState = {
  oldPath?: string
  newPath?: string
  renamed: boolean
  hunks: boolean
  added: number
  removed: number
  line: number
  addedLines: LineRange[]
  removedAt: LineRange[]
}

function nextQuotedBytes({
  body,
  index,
}: {
  body: string
  index: number
}) {
  if (body[index] !== '\\') {
    return {
      bytes: [...Buffer.from(body[index])],
      next: index + 1,
    }
  }

  const escaped = index + 1
  const next = body[escaped]

  if (/[0-7]/.test(next)) {
    return {
      bytes: [parseInt(
        body.slice(
          escaped,
          escaped + OCTAL_ESCAPE_WIDTH,
        ),
        OCTAL_RADIX,
      )],
      next: escaped + OCTAL_ESCAPE_WIDTH,
    }
  }

  return {
    bytes: [...Buffer.from(QUOTED_ESCAPES[next] ?? next)],
    next: escaped + 1,
  }
}

function unquote({ value }: { value: string }) {
  if (!value.startsWith('"')) {
    return value
  }

  const body = value.slice(
    1,
    -1,
  )
  const bytes: number[] = []
  let index = 0

  while (index < body.length) {
    const token = nextQuotedBytes({
      body,
      index,
    })
    bytes.push(...token.bytes)
    index = token.next
  }

  return Buffer.from(bytes).toString('utf8')
}

export function headerPath({
  line,
  prefix,
}: {
  line: string
  prefix: string
}) {
  const path = unquote({
    value: line.slice(prefix.length).replace(
      /\t$/,
      '',
    ),
  })

  return path === '/dev/null' ? undefined : path.replace(
    /^[ab]\//,
    '',
  )
}

export function samePathDiffHeader({ line }: { line: string }) {
  const header = line.match(/^diff --git (?:a\/(.+) b\/\1|"a\/(.+)" "b\/\2")$/)

  if (header?.[1]) {
    return header[1]
  }

  if (header?.[2]) {
    return unquote({ value: `"${header[2]}"` })
  }
}

function appendAddedLine({ state }: { state: DiffState }) {
  const last = state.addedLines.at(-1)

  if (last?.end === state.line) {
    last.end++
  } else {
    state.addedLines.push({
      start: state.line,
      end: state.line + 1,
    })
  }

  state.added++
  state.line++
}

function consumeHunk({
  current,
  state,
}: {
  current: string
  state: DiffState
}) {
  const header = current.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/)

  if (header) {
    state.line = Number(header[1])
  } else if (current.startsWith('+')) {
    appendAddedLine({ state })
  } else if (current.startsWith('-')) {
    state.removed++
    state.removedAt.push({
      start: state.line,
      end: state.line,
    })
  } else if (current.startsWith(' ')) {
    state.line++
  }
}

function consumeHeader({
  current,
  state,
}: {
  current: string
  state: DiffState
}) {
  if (current.startsWith('rename from ')) {
    state.oldPath = unquote({ value: current.slice('rename from '.length) })
    state.renamed = true
  } else if (current.startsWith('rename to ')) {
    state.newPath = unquote({ value: current.slice('rename to '.length) })
  } else if (current.startsWith('--- ')) {
    state.oldPath = state.renamed ? state.oldPath : headerPath({
      line: current,
      prefix: '--- ',
    })
  } else if (current.startsWith('+++ ')) {
    state.newPath = headerPath({
      line: current,
      prefix: '+++ ',
    }) ?? state.newPath
  } else if (current.startsWith('@@ ')) {
    state.hunks = true
    state.line = Number(current.match(/\+(\d+)/)[1])
  }
}

function parseFile(text: string): FileDiff {
  const lines = text.split('\n')
  const state: DiffState = {
    renamed: false,
    hunks: false,
    added: 0,
    removed: 0,
    line: 0,
    addedLines: [],
    removedAt: [],
  }

  for (const current of lines) {
    const consume = state.hunks ? consumeHunk : consumeHeader
    consume({
      current,
      state,
    })
  }

  const path = state.newPath ?? state.oldPath ?? samePathDiffHeader({ line: lines[0] })

  return {
    path,
    oldPath: state.renamed ? state.oldPath : undefined,
    pureRename: state.renamed && lines.includes('similarity index 100%') && !lines.some(line => line.startsWith('old mode ')),
    added: state.added,
    removed: state.removed,
    addedLines: state.addedLines,
    changedLines: [
      ...state.addedLines,
      ...state.removedAt,
    ],
    text,
  }
}

export async function fileDiffs({
  cwd,
  base,
  head,
}: {
  cwd: string
  base: string
  head: string
}) {
  const diff = await git({
    cwd,
    args: [
      '-c',
      'core.quotePath=true',
      'diff',
      ...DIFF_FLAGS,
      '--submodule=short',
      base,
      head,
    ],
  })

  return diff
    .split(/^(?=diff --git )/m)
    .filter(chunk => chunk.startsWith('diff --git '))
    .map(parseFile)
}

export function renderDiff({ files }: { files: FileDiff[] }) {
  const summaries = files.map(file => {
    const path = file.oldPath ? `${file.oldPath} -> ${file.path}` : file.path

    if (file.pureRename) {
      return `${path}: renamed, content unchanged`
    }

    return `${path}: +${file.added} -${file.removed}, diff omitted; read the file`
  })
  const summarySizes = summaries.map(summary => Buffer.byteLength(summary) + 1)
  let total = summarySizes.reduce(
    (
      sum,
      size,
    ) => sum + size,
    0,
  )

  if (total > MAX_DIFF_BYTES) {
    return renderSummaries({
      summaries,
      summarySizes,
    })
  }

  return files.map((
    file,
    index,
  ) => {
    if (file.pureRename) {
      return summaries[index]
    }

    const patch = file.text.replace(
      /\n$/,
      '',
    )
    const size = Buffer.byteLength(patch)
    const additionalBytes = size + 1 - summarySizes[index]

    if (size > MAX_FILE_DIFF_BYTES || total + additionalBytes > MAX_DIFF_BYTES) {
      return summaries[index]
    }

    total += additionalBytes

    return patch
  }).join('\n')
}

function leaveOutNames({
  diff,
  nameless,
}: {
  diff: string
  nameless: string[]
}) {
  const matches = picomatch(
    nameless,
    { dot: true },
  )

  const shown = ({
    value,
    prefix = '',
  }: {
    value: string
    prefix?: string
  }) => {
    const suffix = value.endsWith('\t') ? '\t' : ''
    const raw = suffix ? value.slice(
      0,
      -1,
    ) : value
    const path = unquote({ value: raw })
    const relative = prefix && path.startsWith(prefix) ? path.slice(prefix.length) : path

    if (path === '/dev/null' || !matches(relative)) {
      return value
    }

    const replacement = `${prefix}${dirname(relative)}/${NAME_LEFT_OUT}`

    return `${JSON.stringify(replacement)}${suffix}`
  }

  let inHunk = false

  return diff.split('\n').map(line => {
    const gitLine = GIT_LINE.exec(line)

    if (gitLine) {
      inHunk = false

      return `diff --git ${shown({
        value: gitLine[1],
        prefix: 'a/',
      })} ${shown({
        value: gitLine[2],
        prefix: 'b/',
      })}`
    }

    if (line.startsWith('@@ ') || line === 'GIT binary patch') {
      inHunk = true
    }

    if (inHunk) {
      return line
    }

    const pathLine = PATH_LINE.exec(line)

    const prefix = SIDE_PREFIXES[pathLine?.[1] ?? ''] ?? ''

    return pathLine ? `${pathLine[1]}${shown({
      value: pathLine[2],
      prefix,
    })}` : line
  })
    .join('\n')
}

export async function patchId({
  cwd,
  base,
  head,
  nameless = [],
}: {
  cwd: string
  base: string
  head: string
  nameless?: string[]
}) {
  const fullDiff = await git({
    cwd,
    args: [
      '-c',
      'core.quotePath=true',
      'diff',
      ...DIFF_FLAGS,
      '--binary',
      base,
      head,
    ],
  })

  if (!fullDiff) {
    return undefined
  }

  const diff = nameless.length ? leaveOutNames({
    diff: fullDiff,
    nameless,
  }) : fullDiff

  const id = await execute({
    cwd,
    command: 'git',
    args: [
      'patch-id',
      '--verbatim',
    ],
    input: `${diff}\n`,
  })

  return id.split(/\s/)[0] || undefined
}

function renderSummaries({
  summaries,
  summarySizes,
}: {
  summaries: string[]
  summarySizes: number[]
}) {
  const omitted = 'Remaining file summaries omitted from the branch diff.'
  let bytes = Buffer.byteLength(omitted)
  const firstOmitted = summarySizes.findIndex(size => {
    bytes += size

    return bytes > MAX_DIFF_BYTES
  })
  const visible = firstOmitted < 0 ? summaries : summaries.slice(
    0,
    firstOmitted,
  )

  return [
    ...visible,
    omitted,
  ].join('\n')
}
