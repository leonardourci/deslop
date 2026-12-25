import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { git, DeslopError } from '../process.ts'
import { goOnPrompt, readCompletion, review, reviewerName } from '../review.ts'
import { dirtyPaths, gitState } from '../git.ts'
import { reviewScope, assertInstructionScope, instructionPath } from '../scope.ts'
import { enforceEditScope, prRegion } from '../edit-scope.ts'
import type { Reverted } from '../edit-scope.ts'
import { addQuestions, findingsQuestions, questionCounts, saveQuestions } from '../questions.ts'
import type { QuestionBook } from '../questions.ts'
import { addCost } from '../cost.ts'
import type { Config, Places, Reviewer, RunData, RunOptions, Session, Settings } from '../types.ts'
import { discardEdits } from './git.ts'

const PATCH_ID_LENGTH = 8
const REVIEW_TURNS: (number | string)[] = [
  0,
  're-review',
]

export type QuestionContext = {
  file: string
  book: QuestionBook
  asked: string
  wholeFiles?: string[]
}
export type AgentTurn = Omit<Parameters<typeof agentEdits>[0], 'prompt' | 'turn' | 'tryDir' | 'browserUrl'>

export async function agentEdits({
  places,
  options,
  config,
  settings,
  choices,
  prompt,
  session,
  data,
  dir,
  turn,
  base,
  paths,
  file,
  save,
  step,
  tryDir,
  browserUrl,
  questions,
}: {
  places: Places
  options: RunOptions
  config: Config
  settings: Settings
  choices: string[]
  prompt: string
  session?: Session
  data: RunData
  dir: string
  turn: number | string
  base: string
  paths?: string[]
  file: string
  save: () => void
  step: ({ name }: { name: string }) => void
  tryDir?: string
  browserUrl?: string
  questions: QuestionContext
}) {
  const before = await gitState({ cwd: places.root })
  const scope = await reviewScope({
    cwd: places.root,
    base,
    paths,
    wholeFiles: questions.wholeFiles,
    config,
  })
  const projectRoot = `\nProject root: ${places.root}\n`
  const scopePrompt = tryDir
    ? projectRoot
    : `${projectRoot}Editable tracked instruction files in this diff: ${JSON.stringify(scope.instructionFiles)}\nExisting untracked/ignored paths are excluded: ${JSON.stringify(scope.excluded)}\n${paths ? 'New normal source/test files are allowed' : 'New test files are allowed; other new files are outside the PR'}; other instruction files and git metadata are not.\n`
  const findingsBefore = data.findings
  const call = agentCallName({
    turn,
    mode: data.mode,
  })
  step({ name: call })

  const callReviewer = async ({
    request,
    resumed,
    reviewers,
    log,
  }: {
    request: string
    resumed?: Session
    reviewers: string[]
    log: string
  }) => {
    writeFileSync(
      file,
      data.findings,
    )
    let result: Awaited<ReturnType<typeof review>> | undefined
    let failure: (Error & { code?: string }) | undefined

    try {
      result = await review({
        cwd: places.root,
        common: places.common,
        choices: reviewers,
        config,
        settings,
        prompt: request,
        findingsFile: file,
        tryDir,
        browserUrl,
        scope,
        session: resumed,
        model: options.reviewerModel,
        effort: options.reviewerEffort,
        agentTimeoutMinutes: options.agentTimeoutMinutes,
        call,
      })
    } catch (error) {
      failure = error
    }

    const completion = readCompletion({
      findings: existsSync(file) ? readFileSync(
        file,
        'utf8',
      ) : '',
    })
    data.findings = completion.findings

    if (result) {
      recordCall({
        data,
        call,
        result,
        file: join(
          dir,
          `agent-${log}.log`,
        ),
      })
    }

    save()

    return {
      result,
      failure,
      completion,
    }
  }

  const reviewing = REVIEW_TURNS.includes(turn)
  const log = [
    turn,
    ...(data.incompleteReviews ?? []).map(({ provider }) => `after-${provider}`),
  ].join('-')
  let outcome = await callReviewer({
    request: prompt + scopePrompt,
    resumed: session,
    reviewers: choices,
    log,
  })

  if (reviewing && outcome.completion.stopped && resumable({
    config,
    session: outcome.result?.session,
  })) {
    const { provider } = outcome.result.session
    const continued = await callReviewer({
      request: goOnPrompt({
        reason: outcome.completion.reason,
        findingsFile: file,
      }),
      resumed: outcome.result.session,
      reviewers: [provider],
      log: `${log}-continued`,
    })

    assertReplaceable({ failure: continued.failure })
    outcome = continued.result ? continued : outcome
  }

  const {
    result,
    failure,
    completion,
  } = outcome

  if ((await gitState({ cwd: places.root })) !== before) {
    const message = 'Agent changed git state; deslop refuses to commit, push or mark this run'

    assertAgentTimeoutState({
      failure,
      message,
    })

    throw new DeslopError(
      'AGENT_GIT',
      message,
    )
  }

  if (failure) {
    throw failure
  }

  if (reviewing) {
    await requireCompleteReview({
      cwd: places.root,
      data,
      call,
      reviewer: {
        provider: result.usage.provider,
        model: result.usage.model,
      },
      completion,
      findingsBefore,
    })
  }

  if (turn === 0) {
    await assertInstructionScope({
      cwd: places.root,
      scope,
    })
  }

  const {
    reverted,
    outsideLines,
  } = paths
    ? {
      reverted: [],
      outsideLines: [],
    }
    : await enforceEditScope({
      cwd: places.root,
      region: await prRegion({
        cwd: places.root,
        base,
        wholeFiles: questions.wholeFiles,
      }),
      includeNewFiles: !tryDir,
      linesOnly: typeof turn === 'number' && turn > 0,
    })
  recordQuestions({
    questions,
    data,
    call,
    blocker: typeof turn === 'number' && turn > 0,
    reverted,
    outsideLines,
  })
  save()
  const edited = await dirtyPaths({ cwd: places.root })
  data.workflowEdits = [
    ...new Set([
      ...(data.workflowEdits || []),
      ...edited.filter(path => path.startsWith('.github/workflows/')),
    ]),
  ]

  return result.session
}

export async function reviewEdits({ ...turn }: Parameters<typeof agentEdits>[0]) {
  try {
    return await agentEdits(turn)
  } catch (error) {
    return await reviewWithOther({
      error,
      turn,
    })
  }
}

async function reviewWithOther({
  error,
  turn,
}: {
  error: Error & { code?: string }
  turn: Parameters<typeof agentEdits>[0]
}) {
  const provider = error.code === 'REVIEW_INCOMPLETE'
    ? turn.choices.find(choice =>
      !turn.data.incompleteReviews.some(entry => entry.provider === choice))
    : undefined

  if (!provider) {
    throw error
  }

  return await agentEdits({
    ...turn,
    choices: [provider],
    options: {
      ...turn.options,
      reviewerModel: undefined,
      reviewerEffort: undefined,
    },
  })
}

function assertReplaceable({ failure }: { failure?: Error & { code?: string } }) {
  if (failure && ![
    'COMMAND',
    'ENOENT',
    'REVIEW_UNAVAILABLE',
  ].includes(failure.code)) {
    throw failure
  }
}

function recordCall({
  data,
  call,
  result,
  file,
}: {
  data: RunData
  call: string
  result: Awaited<ReturnType<typeof review>>
  file: string
}) {
  writeFileSync(
    file,
    result.output,
  )
  data.cost = addCost({
    cost: data.cost,
    call: {
      call,
      ...result.usage,
    },
  })

  if (result.unavailable.length) {
    data.incompleteReviews = [
      ...(data.incompleteReviews ?? []),
      ...result.unavailable.map(entry => ({
        ...entry,
        call,
        findings: '',
      })),
    ]
  }
}

function resumable({
  config,
  session,
}: {
  config: Config
  session?: Session
}) {
  const custom = config.reviewers?.[session?.provider]

  return Boolean(session?.id && (!custom || custom.resume))
}

async function requireCompleteReview({
  cwd,
  data,
  call,
  reviewer,
  completion,
  findingsBefore,
}: {
  cwd: string
  data: RunData
  call: string
  reviewer: Reviewer
  completion: ReturnType<typeof readCompletion>
  findingsBefore: string
}) {
  if (completion.complete) {
    data.reviewedBy = {
      ...reviewer,
      basis: completion.basis,
    }

    return
  }

  delete data.reviewedBy
  data.findings = findingsBefore
  data.incompleteReviews = [
    ...(data.incompleteReviews ?? []),
    {
      ...reviewer,
      call,
      reason: completion.reason,
      findings: completion.findings,
    },
  ]
  await discardEdits({ cwd })
  throw new DeslopError(
    'REVIEW_INCOMPLETE',
    `No complete review, so nothing was approved. ${data.incompleteReviews
      .map(entry => `${reviewerName({ reviewer: entry })}: ${entry.reason}`)
      .join('; ')}`,
  )
}

function assertAgentTimeoutState({
  failure,
  message,
}: {
  failure: Error & { code?: string }
  message: string
}) {
  if (failure?.code === 'AGENT_TIMEOUT') {
    throw new DeslopError(
      'AGENT_TIMEOUT',
      `${failure.message} ${message}`,
    )
  }
}

function recordQuestions({
  questions,
  data,
  call,
  blocker,
  reverted,
  outsideLines,
}: {
  questions: QuestionContext
  data: RunData
  call: string
  blocker: boolean
  reverted: Reverted[]
  outsideLines: string[]
}) {
  const {
    book,
    file,
    asked,
  } = questions
  const parsed = findingsQuestions({ text: data.findings })
  addQuestions({
    book,
    drafts: parsed.questions,
    asked,
  })

  for (const edit of reverted) {
    const slug = `${data.id.slice(
      0,
      PATCH_ID_LENGTH,
    )}-${call}-${edit.path}`.replace(
      /[^\w.-]+/g,
      '-',
    )
    const patch = join(
      dirname(file),
      'patches',
      `${slug}.patch`,
    )
    mkdirSync(
      dirname(patch),
      { recursive: true },
    )
    writeFileSync(
      patch,
      edit.patch,
    )
    const [question] = addQuestions({
      book,
      drafts: [
        {
          tag: blocker ? 'blocker' : 'later',
          file: edit.path,
          question: `deslop reverted this ${call} edit (patch ${createHash('sha256').update(edit.patch)
            .digest('hex')
            .slice(
              0,
              PATCH_ID_LENGTH,
            )}) because ${edit.reason}. Apply it?`,
          options: 'A) keep the code as it is B) apply the saved patch',
          recommendation: 'Read the findings for why the agent made the edit, then answer "apply" or "keep it".',
          patch,
        },
      ],
      asked,
    })
    data.reverted = [
      ...(data.reverted || []),
      {
        path: edit.path,
        reason: edit.reason,
        call,
        question: question?.number,
      },
    ]
  }

  data.outsideLines = [...new Set([
    ...(data.outsideLines || []),
    ...outsideLines,
  ])]
  data.unparsedQuestions = parsed.unparsed || undefined
  saveQuestions({
    file,
    book,
  })
  data.questions = questionCounts({
    book,
    file,
  })
}

export function assertNoProofEdits({
  edited,
  cwd,
  config,
  label,
}: {
  edited: string[]
  cwd: string
  config: Config
  label: string
}) {
  const protectedPaths = new Set(
    [
      'deslop.config.json',
      ...Object.values(config.instructions || {}).filter(
        file => typeof file === 'string',
      ),
    ].map(path => resolve(
      cwd,
      path,
    )),
  )

  if (
    edited.some(
      path =>
        protectedPaths.has(resolve(
          cwd,
          path,
        )) || instructionPath({ path }),
    )
  ) {
    throw new DeslopError(
      'PROOF_EDIT',
      `${label} changed config or instructions; review those edits before rerunning`,
    )
  }
}

export async function resumedSession({
  session,
  data,
  cwd,
}: {
  session: Session
  data: RunData
  cwd: string
}) {
  return {
    ...session,
    commits: data.commits,
    context: {
      findings: data.findings,
      paths: await dirtyCommitPaths({
        cwd,
        commits: data.commits,
      }),
    },
  }
}

async function dirtyCommitPaths({
  cwd,
  commits,
}: {
  cwd: string
  commits: string[]
}) {
  const results = await Promise.allSettled(
    commits.map(commit =>
      git({
        cwd,
        args: [
          'diff-tree',
          '--no-commit-id',
          '--name-only',
          '-r',
          commit,
        ],
      })),
  )
  const paths = results.map(result => {
    if (result.status === 'rejected') {
      throw result.reason
    }

    return result.value
  })

  return [
    ...new Set(paths.flatMap(value => value.split('\n').filter(Boolean))),
  ]
}

function agentCallName({
  turn,
  mode,
}: {
  turn: number | string
  mode: RunData['mode']
}) {
  if (typeof turn === 'string') {
    return turn
  }

  if (turn > 0) {
    return `check-fix ${turn}`
  }

  return mode === 'clean' ? 'clean' : 'review'
}
