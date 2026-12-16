import { DeslopError } from './process.ts'
import { FIX_OR_ASK } from './editor-contract.ts'
import type { Config, Selection, TryMode } from './types.ts'

export const TRY_MODES: TryMode[] = [
  'none',
  'code',
  'ui',
]

function trySection({
  lines,
  start,
}: {
  lines: string[]
  start: number
}) {
  if (start < 0) {
    return []
  }

  const level = lines[start].match(/^#+/)[0].length
  const sectionEnd = new RegExp(`^#{1,${level}}\\s`)
  const section: number[] = []
  let fenced = false

  for (
    let index = start + 1;
    index < lines.length && (fenced || !sectionEnd.test(lines[index]));
    index++
  ) {
    fenced = /^\s*(`{3,}|~{3,})/.test(lines[index]) ? !fenced : fenced
    section.push(index)
  }

  return section
}

export function tryOverride({ intent }: { intent?: string }) {
  const lines = (intent ?? '').replace(
    /<!--[\s\S]*?-->/g,
    '',
  ).split('\n')
  const start = lines.findIndex(line => /^#{1,6}\s+how to try (this|it)\s*#*\s*$/i.test(line))
  const section = trySection({
    lines,
    start,
  })
  let mode: TryMode | undefined
  let modeLine = -1

  lines.forEach((
    line,
    index,
  ) => {
    const match = line.replace(
      /[*_`]/g,
      '',
    ).match(/^\s*(?:-\s+)?try:\s*(.*?)\s*$/i)

    if (!match) {
      return
    }

    const value = match[1].toLowerCase() as TryMode
    const valid = TRY_MODES.includes(value)

    if (valid && modeLine === -1) {
      mode = value
      modeLine = index
    }

    if (!valid && section.includes(index)) {
      throw new DeslopError(
        'USAGE',
        `How to try it: use Try: none, code or ui, not "${match[1]}"`,
      )
    }
  })
  const guidance = section.filter(index => index !== modeLine).map(index => lines[index])
    .join('\n')
    .trim()

  return {
    mode,
    guidance: guidance || undefined,
  }
}

export function tryPlan({
  override,
  config,
  selection,
}: {
  override: ReturnType<typeof tryOverride>
  config: Config
  selection: Pick<Selection, 'kinds'>
}) {
  const kindMode = config.kinds
    .filter(kind => selection.kinds.includes(kind.name))
    .map(kind => TRY_MODES.indexOf(kind.try ?? 'none'))
    .reduce(
      (
        highest,
        rank,
      ) => Math.max(
        highest,
        rank,
      ),
      0,
    )

  return {
    mode: override.mode ?? TRY_MODES[kindMode],
    source: override.mode ? ('intent' as const) : ('kind' as const),
    guidance: override.guidance,
  }
}

export function tryPrompt({
  mode,
  guidance,
  notes,
  browserUrl,
  scratch,
  unfixedFile,
  findingsFile,
}: {
  mode: TryMode
  guidance?: string
  notes?: string
  browserUrl?: string
  scratch: string
  unfixedFile: string
  findingsFile: string
}) {
  const exercise =
    'Exercise the changed behavior directly with real cases: call the changed functions, run the CLI or hit the API, including edge cases. Try only what the change touches.'
  const browser = browserUrl
    ? `Drive the changed screens in the browser already running outside your sandbox. Connect to ${browserUrl} (DESLOP_BROWSER_URL) over the Chrome DevTools Protocol, for example with Playwright's chromium.connectOverCDP. Close the pages you open. Deslop stops the browser after the turn.`
    : 'Drive the changed screens in a headless browser of your choice.'
  const screen = `Then start the app yourself, using the notes and guidance below. ${browser} Never click, open or navigate to a link whose scheme is not http or https (mailto:, tel:, sms:, and so on): the operating system hands it to a desktop app such as Mail. Check such links by reading their href. Stop every process you started before you finish.`

  return [
    `The checks pass. Now try the change yourself to find bugs the checks missed. Try mode: ${mode}.`,
    mode === 'ui' ? `${exercise} ${screen}` : exercise,
    'You may run commands in this turn, but never run git or gh, commit, stage, push or change branches, and never edit deslop.config.json or instruction files. Deslop commits your fixes and reruns the checks.',
    FIX_OR_ASK,
    `Fix bugs by editing existing repository files only. Keep every scratch file (scripts, inputs, screenshots, logs, browser profiles) in ${scratch}, outside the repository; deslop deletes that folder after this turn and ends the run red if the turn leaves new files in the repository.`,
    `Add what you tried and what you found to the end of ${findingsFile}, keeping what it already holds.`,
    `If something still fails and you could not fix it, describe it in ${unfixedFile}. Leave that file absent when everything you tried works.`,
    notes ? `How to run this repository (tryNotes from deslop.config.json):\n${notes}` : '',
    guidance
      ? `How to try this, from the intent:\n${guidance}`
      : 'The intent gives no try guidance; exercise what the diff changes.',
  ]
    .filter(Boolean)
    .join('\n\n')
}
