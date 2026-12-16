import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { git, DeslopError, stopRequested, allowCleanupCommands } from '../process.ts'
import { intentSection } from '../review.ts'
import { publishSuccess } from '../publication.ts'
import { dirtyPaths, optionalGit } from '../git.ts'
import { editorContract } from '../editor-contract.ts'
import { answerKind, questionCounts, saveQuestions, type Question } from '../questions.ts'
import type { Config, RunData, Session } from '../types.ts'
import type { AgentTurn } from './agent.ts'
import { agentEdits } from './agent.ts'

async function applyPatch({
  cwd,
  patch,
}: {
  cwd: string
  patch?: string
}) {
  if (!patch || !existsSync(patch)) {
    return false
  }

  return await applyPatchAttempt({
    cwd,
    patch,
    args: ['apply'],
  }) || await applyPatchAttempt({
    cwd,
    patch,
    args: [
      'apply',
      '--3way',
    ],
  })
}

async function applyPatchAttempt({
  cwd,
  patch,
  args,
}: {
  cwd: string
  patch: string
  args: string[]
}) {
  if ((await optionalGit({
    cwd,
    args: [
      ...args,
      '--check',
      patch,
    ],
  })) === null) {
    return false
  }

  await git({
    cwd,
    args: [
      ...args,
      patch,
    ],
  })
  await resetPatchIndex({
    args,
    cwd,
  })

  return true
}

async function resetPatchIndex({
  args,
  cwd,
}: {
  args: string[]
  cwd: string
}) {
  if (args.includes('--3way')) {
    await git({
      cwd,
      args: [
        'reset',
        '-q',
      ],
    })
  }
}

function questionPath({ question }: { question: Question }) {
  return question.file.replace(
    /:\d+(?:-\d+)?$/,
    '',
  )
}

async function resolveAnswer({
  question,
  cwd,
  wholeFiles,
  byAgent,
}: {
  question: Question
  cwd: string
  wholeFiles: string[]
  byAgent: Question[]
}) {
  const kind = answerKind({ question })

  if (kind === 'keep') {
    question.state = 'kept'

    return
  }

  if (kind === 'applied') {
    question.state = 'applied'

    return
  }

  wholeFiles.push(questionPath({ question }))

  if (kind === 'apply' && await applyPatch({
    cwd,
    patch: question.patch,
  })) {
    question.state = 'applied'
  } else {
    byAgent.push(question)
  }
}

export async function applyAnswers({
  turn,
  intent,
  target,
}: {
  turn: Omit<AgentTurn, 'session' | 'paths'>
  intent?: string
  target: string
}) {
  const {
    questions,
    data,
  } = turn
  const cwd = turn.places.root
  const answered = questions.book.questions.filter(question => answerKind({ question }))

  if (!answered.length) {
    throw new DeslopError(
      'NO_ANSWERS',
      `No answered open questions in ${questions.file}`,
    )
  }

  data.findings = `Owner answers applied: ${answered.map(question => `Q${question.number}`).join(', ')}\n`
  const byAgent: Question[] = []
  const wholeFiles: string[] = []

  for (const question of answered) {
    await resolveAnswer({
      question,
      cwd,
      wholeFiles,
      byAgent,
    })
  }

  let session: Session | undefined

  if (byAgent.length) {
    session = await agentEdits({
      ...turn,
      turn: 'answer',
      questions: {
        ...questions,
        wholeFiles,
      },
      prompt: `${intentSection({ intent })}\n${editorContract({ findingsFile: turn.file })}\nApply the owner's answers to these questions exactly as answered, and change nothing else. You may edit each question's whole file and the lines the branch changed. Line numbers are hints; the code may have moved since the question was asked.\n\n${byAgent
        .map(question => `Q${question.number} (${question.file}): ${question.question}\nOptions: ${question.options ?? 'none given'}\nOwner's answer: ${question.answer}`)
        .join('\n\n')}\n\n${target}`,
    })
    const edited = new Set(await dirtyPaths({ cwd }))

    recordAnswerEdits({
      byAgent,
      edited,
      data,
    })
  }

  saveQuestions({
    file: questions.file,
    book: questions.book,
  })
  data.questions = questionCounts({
    book: questions.book,
    file: questions.file,
  })
  turn.save()

  return session
}

function recordAnswerEdits({
  byAgent,
  edited,
  data,
}: {
  byAgent: Question[]
  edited: Set<string>
  data: RunData
}) {
  for (const question of byAgent) {
    recordAnsweredQuestion({
      edited,
      question,
      data,
    })
  }
}

function recordAnsweredQuestion({
  edited,
  question,
  data,
}: {
  edited: Set<string>
  question: Question
  data: RunData
}) {
  if (edited.has(questionPath({ question }))) {
    question.state = 'applied'
  } else {
    data.findings += `Q${question.number} stays open: the answer call changed nothing in ${question.file}\n`
  }
}

export async function rollBackAnswers({
  cwd,
  file,
  text,
}: {
  cwd: string
  file: string
  text?: string
}) {
  if (stopRequested()) {
    allowCleanupCommands()
  }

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

  if (text === undefined) {
    rmSync(
      file,
      { force: true },
    )
  } else {
    writeFileSync(
      file,
      text,
    )
  }
}

export async function updateMarkerQuestions({
  cwd,
  head,
  branch,
  config,
  data,
}: {
  cwd: string
  head: string
  branch: string
  config: Config
  data: RunData
}) {
  const marker = JSON.parse(await git({
    cwd,
    args: [
      'notes',
      '--ref=deslop',
      'show',
      head,
    ],
  }))
  marker.questions = {
    open: data.questions.open,
    blockers: data.questions.blockers,
  }
  marker.finishedAt = new Date().toISOString()
  await git({
    cwd,
    args: [
      'notes',
      '--ref=deslop',
      'add',
      '-f',
      '-m',
      JSON.stringify(marker),
      head,
    ],
    finishOnStop: true,
  })
  data.verdict = 'passed'
  data.head = head

  try {
    Object.assign(
      data,
      await publishSuccess({
        cwd,
        head,
        branch,
        config,
        selection: {
          checks: marker.ciChecks ?? [],
          requiredChecks: marker.requiredCI ?? [],
        },
        blockers: data.questions.blockers,
      }),
    )
  } catch (error) {
    assertQuestionPublicationError({ error })

    data.published = false
    data.publicationError = error.message
  }
}

function assertQuestionPublicationError({ error }: { error: Error & { code?: string } }) {
  if (![
    'COMMAND',
    'COMMAND_TIMEOUT',
    'COMMAND_INTERRUPTED',
    'ENOENT',
  ].includes(error.code)) {
    throw error
  }
}
