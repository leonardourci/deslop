import { readFileSync } from 'node:fs'
import { extname } from 'node:path'
import { createRequire } from 'node:module'
import type ts from 'typescript'
import type { FileDiff } from './diff.ts'
import { regularFile } from './scope.ts'

type CommentSyntax = {
  prefix: RegExp
  opensBlock?: RegExp
  closesBlock?: RegExp
}
type CommentLine = {
  line: number
  text: string
}
const hashComments = { prefix: /^\s*#/ }
const dashComments = { prefix: /^\s*--/ }
const markupComments = {
  prefix: /^\s*<!--/,
  opensBlock: /^\s*<!--(?!.*-->)/,
  closesBlock: /-->/,
}
const blockComments = {
  prefix: /^\s*\/\*/,
  opensBlock: /^\s*\/\*(?!.*\*\/)/,
  closesBlock: /\*\//,
}
const slashComments = {
  ...blockComments,
  prefix: /^\s*(\/\/|\/\*)/,
}
const commentSyntax: Record<string, CommentSyntax> = {
  '.py': hashComments,
  '.rb': hashComments,
  '.sh': hashComments,
  '.bash': hashComments,
  '.zsh': hashComments,
  '.yml': hashComments,
  '.yaml': hashComments,
  '.toml': hashComments,
  '.r': hashComments,
  '.sql': dashComments,
  '.lua': dashComments,
  '.html': markupComments,
  '.xml': markupComments,
  '.css': blockComments,
  '.scss': slashComments,
}

for (const extension of [
  '.c',
  '.h',
  '.cpp',
  '.hpp',
  '.cs',
  '.java',
  '.go',
  '.rs',
  '.swift',
  '.kt',
  '.kts',
  '.dart',
  '.php',
]) {
  commentSyntax[extension] = slashComments
}

function typescriptComments({
  path,
  text,
}: {
  path: string
  text: string
}) {
  const typescript: typeof ts = createRequire(import.meta.url)('typescript')
  const source = typescript.createSourceFile(
    path,
    text,
    typescript.ScriptTarget.Latest,
    true,
  )
  const ranges = new Map<number, ts.CommentRange>()

  function visit({ node }: { node: ts.Node }) {
    const children = node.getChildren(source)

    if (children.length) {
      children.forEach(child => visit({ node: child }))

      return
    }

    const comments = [
      ...typescript.getLeadingCommentRanges(
        text,
        node.pos,
      ) || [],
      ...typescript.getTrailingCommentRanges(
        text,
        node.pos,
      ) || [],
    ]
    comments.filter(range => range.end <= node.getStart(source)).forEach(range => {
      ranges.set(
        range.pos,
        range,
      )
    })
  }

  visit({ node: source })

  return [...ranges.values()].sort((
    left,
    right,
  ) => left.pos - right.pos).flatMap(range => {
    const start = source.getLineAndCharacterOfPosition(range.pos).line

    return text.slice(
      range.pos,
      range.end,
    ).split(/\r?\n/)
      .map((
        lineText,
        index,
      ) => ({
        line: start + index + 1,
        text: lineText.trim(),
      }))
  })
}

function prefixedComments({
  text,
  syntax,
}: {
  text: string
  syntax: CommentSyntax
}) {
  const comments: CommentLine[] = []
  let insideBlock = false

  text.split(/\r?\n/).forEach((
    lineText,
    index,
  ) => {
    if (insideBlock) {
      insideBlock = !syntax.closesBlock.test(lineText)
    } else if (syntax.prefix.test(lineText)) {
      insideBlock = syntax.opensBlock?.test(lineText) ?? false
    } else {
      return
    }

    comments.push({
      line: index + 1,
      text: lineText.trim(),
    })
  })

  return comments
}

export function reviewedComments({
  cwd,
  paths,
  files,
}: {
  cwd: string
  paths: string[]
  files?: FileDiff[]
}) {
  const added = files && new Map(
    files
      .filter(file => file.addedLines.length)
      .map(file => [
        file.path,
        file.addedLines,
      ]),
  )

  return [...(added ? added.keys() : paths)].sort().flatMap(path => {
    const javaScriptOrTypeScript = /\.[cm]?[jt]sx?$/i.test(path)
    const syntax = commentSyntax[extname(path).toLowerCase()]

    if (!javaScriptOrTypeScript && !syntax) {
      return []
    }

    const absolute = regularFile({
      cwd,
      path,
    })

    if (!absolute) {
      return []
    }

    const bytes = readFileSync(absolute)

    if (bytes.includes(0)) {
      return []
    }

    const text = bytes.toString('utf8')
    const found = javaScriptOrTypeScript ? typescriptComments({
      path,
      text,
    }) : prefixedComments({
      text,
      syntax,
    })
    const ranges = added?.get(path)

    return found.filter(comment => !ranges || ranges.some(({
      start,
      end,
    }) => comment.line >= start && comment.line < end))
      .map(comment => `${path}:${comment.line}: ${comment.text}`)
  })
}
