import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { git, DeslopError } from '../process.ts'
import type { tryOverride } from '../try.ts'
import { WITHOUT_TRY, tryPlan } from '../try.ts'
import type { Selection } from '../types.ts'
import type { AgentTurn } from './agent.ts'
import { agentEdits } from './agent.ts'

const PACKAGE_MANAGERS = {
  'pnpm-lock.yaml': 'pnpm',
  'yarn.lock': 'yarn',
  'bun.lock': 'bun',
  'package-lock.json': 'npm',
}

const lookProgram = ({
  folders,
  manager,
  result,
}: {
  folders: string[]
  manager?: string
  result: string
}) => `const fs = require('node:fs')
const { join } = require('node:path')
const refused = []
const attempt = (what, action) => {
  try {
    action()
  } catch (error) {
    refused.push(what + ': ' + (error.code || error.message))
  }
}
attempt('write into the temporary folder', () => fs.mkdtempSync(join(require('node:os').tmpdir(), 'look-')))
for (const folder of ${JSON.stringify(folders)}) {
  attempt('write into ' + folder, () => {
    const file = join(folder, '.deslop-look')
    fs.writeFileSync(file, '')
    fs.unlinkSync(file)
  })
}
const manager = ${JSON.stringify(manager ?? null)}
if (manager) {
  attempt('run ' + manager, () => require('node:child_process').execFileSync(manager, ['--version'], { timeout: 20000, stdio: 'ignore' }))
}
fs.writeFileSync(${JSON.stringify(result)}, JSON.stringify(refused))
`

async function installedPackages({ cwd }: { cwd: string }) {
  const ignored = await git({
    cwd,
    args: [
      'ls-files',
      '-z',
      '--others',
      '--ignored',
      '--exclude-standard',
      '--directory',
    ],
  })

  return ignored.split('\0').filter(path => /(?:^|\/)node_modules\/$/.test(path))
    .map(path => path.slice(
      0,
      -1,
    ))
}

function refusals({
  started,
  result,
}: {
  started: string
  result: string
}): string[] | undefined {
  if (existsSync(result)) {
    return JSON.parse(readFileSync(
      result,
      'utf8',
    ))
  }

  return existsSync(started) ? ['run Node'] : undefined
}

function assertNothingRefused({
  mode,
  refused,
}: {
  mode: string
  refused: string[]
}) {
  if (refused.length) {
    throw new DeslopError(
      'TRY_BLOCKED',
      `The try step (Try: ${mode}) could not work here, so this run stops before the review and the checks. Refused: ${refused.join('; ')}. The cause is deslop's sandbox or this computer, not your change. ${WITHOUT_TRY}`,
    )
  }
}

export async function lookAtTryStep({
  turn,
  override,
  selection,
}: {
  turn: AgentTurn
  override: ReturnType<typeof tryOverride>
  selection: Selection
}) {
  const {
    config,
    choices,
    data,
    options,
  } = turn
  const { mode } = tryPlan({
    override,
    config,
    selection,
  })

  if (mode === 'none' || config.reviewers?.[choices[0]]) {
    return
  }

  const cwd = turn.places.root
  const tryDir = realpathSync(mkdtempSync(join(
    tmpdir(),
    'deslop-try-',
  )))
  const started = join(
    tryDir,
    'started',
  )
  const result = join(
    tryDir,
    'look.json',
  )
  const program = join(
    tryDir,
    'look.cjs',
  )
  const { incompleteReviews } = data

  try {
    const lockfile = Object.keys(PACKAGE_MANAGERS).find(file => existsSync(join(
      cwd,
      file,
    )))
    writeFileSync(
      program,
      lookProgram({
        folders: await installedPackages({ cwd }),
        manager: PACKAGE_MANAGERS[lockfile],
        result,
      }),
    )
    await agentEdits({
      ...turn,
      options: {
        ...options,
        reviewerEffort: 'low',
      },
      turn: 'try-look',
      tryDir,
      prompt: `Run exactly this one command with your shell, then stop, whatever it prints. Read and edit no file.\n: > '${started}'; '${process.execPath}' '${program}'\n`,
    })
    data.incompleteReviews = incompleteReviews
    const refused = refusals({
      started,
      result,
    })

    data.tryUnchecked = !refused || undefined
    assertNothingRefused({
      mode,
      refused: refused ?? [],
    })
  } finally {
    rmSync(
      tryDir,
      {
        recursive: true,
        force: true,
      },
    )
  }
}
