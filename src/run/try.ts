import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execute, git, DeslopError } from '../process.ts'
import { startTryBrowser } from '../browser.ts'
import { PR_TRY_PROMPT } from '../pr-body.ts'
import { intentSection } from '../review.ts'
import { dirtyPaths } from '../git.ts'
import type { tryOverride } from '../try.ts'
import { explainSandbox, onlySandbox, tryPlan, tryPrompt } from '../try.ts'
import { reviewScope } from '../scope.ts'
import type { Selection, Session } from '../types.ts'
import type { AgentTurn } from './agent.ts'
import { agentEdits, assertNoProofEdits } from './agent.ts'
import { suggestsPrBody } from './publication.ts'
import { commitEdits } from './git.ts'

const MILLISECONDS_PER_SECOND = 1000
const MAX_FAILURE_LINES = 20

export async function tryChange({
  turn,
  intent,
  override,
  selection,
  target,
}: {
  turn: AgentTurn
  intent?: string
  override: ReturnType<typeof tryOverride>
  selection: Selection
  target?: string
}) {
  const plan = tryPlan({
    override,
    config: turn.config,
    selection,
  })

  if (plan.mode === 'none') {
    return { session: turn.session }
  }

  const { data } = turn
  const cwd = turn.places.root
  const tryDir = realpathSync(mkdtempSync(join(
    tmpdir(),
    'deslop-try-',
  )))
  const unfixedFile = join(
    tryDir,
    'unfixed.md',
  )
  const started = Date.now()
  let session: Session | undefined
  let unfixed = ''

  let browser: Awaited<ReturnType<typeof startTryBrowser>> | undefined

  const finishTry = async () => {
    try {
      await browser?.stop()
      await stopLeftovers({ tryDir })
    } finally {
      rmSync(
        tryDir,
        {
          recursive: true,
          force: true,
        },
      )
      data.try = {
        mode: plan.mode,
        source: plan.source,
        seconds: Math.round((Date.now() - started) / MILLISECONDS_PER_SECOND),
      }
    }
  }

  try {
    browser = plan.mode === 'ui' && turn.config.tryBrowser
      ? await startTryBrowser({
        command: turn.config.tryBrowser,
        cwd,
        tryDir,
      })
      : undefined

    session = await agentEdits({
      ...turn,
      turn: 'try',
      tryDir,
      browserUrl: browser?.url,
      prompt: `${intentSection({ intent })}\n${tryPrompt({
        mode: plan.mode,
        guidance: plan.guidance,
        notes: turn.config.tryNotes,
        browserUrl: browser?.url,
        scratch: tryDir,
        unfixedFile,
        findingsFile: turn.file,
      })}${suggestsPrBody({
        data,
        config: turn.config,
      }) ? `\n\n${PR_TRY_PROMPT}` : ''}${target ? `\n\n${target}` : ''}`,
    })

    unfixed = readUnfixedTry({
      unfixedFile,
      unfixed,
    })
  } finally {
    await finishTry()
  }

  if (onlySandbox({ unfixed })) {
    const { closedToTry } = await reviewScope({
      cwd,
      base: turn.base,
      paths: turn.paths,
      config: turn.config,
    })
    unfixed = explainSandbox({
      unfixed,
      closed: closedToTry.filter(path => !path.startsWith('.')),
    })
  }

  if (unfixed) {
    data.try.unfixed = unfixed
  }

  assertNoProofEdits({
    edited: await dirtyPaths({ cwd }),
    cwd,
    config: turn.config,
    label: 'Try',
  })
  const created = await git({
    cwd,
    args: [
      'ls-files',
      '--others',
      '--exclude-standard',
    ],
  })

  if (created) {
    throw new DeslopError(
      'TRY_FILES',
      `Try left new files in the repository; move scratch output outside it: ${created.split('\n').join(', ')}`,
    )
  }

  const changed = await commitEdits({
    cwd,
    message: 'deslop: fix try findings',
    data,
  })

  if (unfixed) {
    const log = join(
      turn.dir,
      'try.log',
    )
    const lines = unfixed.split('\n')
    writeFileSync(
      log,
      `${unfixed}\n`,
    )
    data.checks.push({
      name: 'try',
      ok: false,
      log,
      failures: [
        {
          test: `try (${plan.mode})`,
          message: lines[0],
          excerpt: lines.slice(
            0,
            MAX_FAILURE_LINES,
          ).join('\n'),
        },
      ],
    })
  }

  return {
    session,
    changed,
    failed: Boolean(unfixed),
  }
}

// KEEP: Commands in the sandbox cannot list processes, so a server they lost track of outlives the turn.
async function stopLeftovers({ tryDir }: { tryDir: string }) {
  const listed = await execute({
    cwd: tryDir,
    command: '/bin/ps',
    args: [
      'axeww',
      '-o',
      'pid=,command=',
    ],
  })

  listed.split('\n').filter(line => line.includes(`DESLOP_TRY_DIR=${tryDir}`))
    .forEach(line => stopProcess({
      pid: Number.parseInt(
        line,
        10,
      ),
    }))
}

function stopProcess({ pid }: { pid: number }) {
  try {
    process.kill(pid)
  } catch (error) {
    assertGone({ error })
  }
}

function assertGone({ error }: { error: NodeJS.ErrnoException }) {
  if (error.code !== 'ESRCH') {
    throw error
  }
}

function readUnfixedTry({
  unfixedFile,
  unfixed,
}: {
  unfixedFile: string
  unfixed: string
}) {
  if (existsSync(unfixedFile)) {
    unfixed = readFileSync(
      unfixedFile,
      'utf8',
    ).trim()
  }

  return unfixed
}
