import type { Dirent } from 'node:fs'
import { existsSync, lstatSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { DeslopError } from '../process.ts'

const PR_GUIDE = `<!--
How to write this:
- The top four sections are for humans: 1-3 short lines each, plain words.
- Evidence uses one standard per line: what you ran or opened -> what you saw.
- Agents read the folded deslop section.
- No filler, no em dashes, no restating the diff.
-->
`
const PR_SECTIONS = [
  {
    names: ['What and why'],
    body: '## What and why\n\n<!-- e.g. Merging main no longer reruns the full review, so PRs reach green faster. -->\n',
  },
  {
    names: [
      'How to try it',
      'How to try this',
    ],
    body: '## How to try it\n\n<!-- A line "Try: none", "Try: code" or "Try: ui" overrides the repository default for this PR.\ne.g. Merge main into a reviewed PR, run deslop, see "review: reused".\nUI: open /settings, toggle Dark, reload, see it stay on. -->\n',
  },
  {
    names: ['Evidence'],
    body: '## Evidence\n\n<!-- One line per claim: ran/opened -> saw.\ne.g. deslop on PR #571 -> "review: reused", 0 agent calls.\nUI: a screenshot, or a short recording when behavior changes, before -> after.\nBoth the author and deslop add lines; deslop marks its own "(deslop try)". -->\n',
  },
  {
    names: ['Where to focus'],
    body: '## Where to focus\n\nRead closely:\n<!-- e.g. src/run.ts: the reuse check. -->\n\nSafe to skim:\n<!-- e.g. 40 renamed files, lockfile, generated types, formatting only. -->\n',
  },
]

function deslopSection({ intentionalSlop }: { intentionalSlop: boolean }) {
  return [
    '<details>\n<summary>deslop (for agents)</summary>\n',
    '### Intent\n\n<!-- e.g. Keep proof across main merges; rerun local checks and CI. -->\n',
    intentionalSlop ? '' : '### Intentional slop\n\n<!-- One item per line: file, what is kept, and why. -->\n',
    '<!-- deslop:begin -->\n<!-- deslop:end -->\n\n</details>\n',
  ]
    .filter(Boolean)
    .join('\n')
}

export function prTemplates({ root }: { root: string }) {
  const templates: string[] = []

  for (const folder of [
    '',
    '.github',
    'docs',
  ]) {
    collectTemplateFolder({
      root,
      folder,
      templates,
    })
  }

  return templates.length ? templates : [join(
    root,
    '.github',
    'pull_request_template.md',
  )]
}

function collectTemplateFolder({
  root,
  folder,
  templates,
}: {
  root: string
  folder: string
  templates: string[]
}) {
  const directory = join(
    root,
    folder,
  )

  if (lstatSync(
    directory,
    { throwIfNoEntry: false },
  )?.isSymbolicLink()) {
    throw new DeslopError(
      'CONFIG',
      `Cannot merge PR templates through a symlink: ${directory}`,
    )
  }

  if (existsSync(directory) && statSync(directory).isDirectory()) {
    collectTemplates({
      directory,
      templates,
    })
  }
}

function collectTemplates({
  directory,
  nested = false,
  templates,
}: {
  directory: string
  nested?: boolean
  templates: string[]
}) {
  const entries = readdirSync(
    directory,
    { withFileTypes: true },
  ).sort((
    left,
    right,
  ) => left.name.localeCompare(right.name))

  for (const entry of entries) {
    collectTemplateEntry({
      directory,
      nested,
      templates,
      entry,
    })
  }
}

function collectTemplateEntry({
  directory,
  nested,
  templates,
  entry,
}: {
  directory: string
  nested: boolean
  templates: string[]
  entry: Dirent<string>
}) {
  if (!nested && !/^pull_request_template(\..+)?$/i.test(entry.name)) {
    return
  }

  const path = join(
    directory,
    entry.name,
  )

  if (entry.isSymbolicLink()) {
    throw new DeslopError(
      'CONFIG',
      `Cannot merge a symlinked PR template: ${path}`,
    )
  }

  if (entry.isFile()) {
    templates.push(path)
  } else if (entry.isDirectory() && !nested) {
    collectTemplates({
      directory: path,
      nested: true,
      templates,
    })
  }
}

export function mergePrSections({ text }: { text: string }) {
  const sections = new Set([
    ...[...text.matchAll(/^\s*#{1,6}\s+(.+?)\s*#*\s*$/gm)].map(match => match[1].toLowerCase()),
    ...[...text.matchAll(/<summary>\s*(.*?)\s*<\/summary>/gi)].map(match => match[1].toLowerCase()),
  ])
  const missing = PR_SECTIONS.filter(
    ({ names }) => !names.some(name => sections.has(name.toLowerCase())),
  ).map(({ body }) => body)

  if (!sections.has('deslop (for agents)')) {
    missing.push(deslopSection({ intentionalSlop: sections.has('intentional slop') }))
  }

  if (!missing.length) {
    return text
  }

  const prefix = text ? `${text}\n\n` : `${PR_GUIDE}\n`

  return `${prefix}${missing.join('\n')}`
}
