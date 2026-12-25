import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { commitStatus, github, repository } from '../github.ts'
import { optionalGit } from '../git.ts'
import { costLine } from '../cost.ts'
import { reviewerName } from '../review.ts'
import type { Check, Config, RunData } from '../types.ts'

const MAX_SUMMARY_LINES = 20

export function suggestsPrBody({
  data,
  config,
}: {
  data: RunData
  config: Config
}) {
  return data.intent.source === 'pr' && config.prBody !== 'off'
}

export async function applyPrBody({
  cwd,
  dir,
  pr,
  data,
}: {
  cwd: string
  dir: string
  pr: {
    number: number
    body: string
  }
  data: RunData
}) {
  try {
    await applyUnchangedPrBody({
      cwd,
      dir,
      pr,
      data,
    })
  } catch (error) {
    assertPrBodyError({ error })

    data.prBody.note = `could not apply the suggestion: ${error.message.split('\n')[0]}`
  }
}

function assertPrBodyError({ error }: { error: Error & { code?: string } }) {
  if (![
    'COMMAND',
    'COMMAND_TIMEOUT',
    'COMMAND_INTERRUPTED',
    'ENOENT',
  ].includes(error.code)) {
    throw error
  }
}

function checkOutcome({ check }: { check: Check }) {
  if (check.pending) {
    return 'pending'
  }

  return check.ok ? 'pass' : 'fail'
}

export function printSummary({
  data,
  path,
}: {
  data: RunData
  path: string
}) {
  if (data.remoteWarning) {
    console.log(data.remoteWarning)
  }

  if (data.upgradeWarning) {
    console.log(data.upgradeWarning)
  }

  console.log(`verdict: ${data.verdict}`)

  if (data.error?.code === 'AGENT_TIMEOUT') {
    console.log(`error: ${data.error.code}: ${data.error.message}`)
  }

  if (data.verdict === 'passed') {
    console.log(
      `proof: ${data.published ? 'git note and GitHub status' : 'local git note'}\nstatus: ${data.published ? 'published' : data.statusReason || 'not published yet; run deslop status --publish after pushing or when GitHub recovers'}`,
    )
  }

  for (const check of data.checks) {
    console.log(`check: ${check.name} ${checkOutcome({ check })}`)
  }

  if (data.tryUnchecked) {
    console.log('try: not checked beforehand, because the reviewer did not run the early look')
  }

  if (data.try) {
    console.log(
      `try: ${data.try.mode} (${data.try.source}), ${data.try.seconds}s${data.try.unfixed ? `\nunfixed:\n${data.try.unfixed}` : ''}`,
    )
  }

  const findings = data.findings.trim()
  const lines = findings.split('\n').length

  if (!findings) {
    console.log('findings: none')
  } else if (lines > MAX_SUMMARY_LINES) {
    console.log(`findings: ${lines} lines; read findings in ${path}`)
  } else {
    console.log(`findings:\n${findings}`)
  }

  if (data.left?.length) {
    console.log(`left: ${data.left.join(', ')}`)
  }

  if (data.unstableCommands?.length) {
    console.log(`unstable commands: ${data.unstableCommands.join(', ')}`)
  }

  if (data.workflowEdits?.length) {
    console.log(`workflows: ${data.workflowEdits.join(', ')}`)
  }

  for (const reviewer of data.incompleteReviews ?? []) {
    console.log(`${reviewer.call}: ${reviewerName({ reviewer })} did not complete: ${reviewer.reason}`)
  }

  if (data.reviewedBy) {
    console.log(`review: ${reviewerName({ reviewer: data.reviewedBy })}, complete, ${data.reviewedBy.basis}`)
  }

  if (data.review) {
    console.log(data.review.delta ? `review: only changes since ${data.review.reusedFrom}` : `review: reused from ${data.review.reusedFrom}`)
  }

  if (data.prBody) {
    console.log(`pr body: ${data.prBody.applied ? 'applied' : `suggested in prBody of ${path}`}${data.prBody.note ? ` (${data.prBody.note})` : ''}`)
  }

  if (data.questions?.open) {
    console.log(`questions: ${data.questions.blockers} blocker, ${data.questions.open - data.questions.blockers} later -> ${data.questions.file}\nanswer: the owner writes under Answer:, then run deslop answer`)
  }

  if (data.unparsedQuestions) {
    console.log(`questions not parsed: ${data.unparsedQuestions}; see findings`)
  }

  for (const edit of data.reverted ?? []) {
    console.log(`reverted: ${edit.path} (${edit.call}): ${edit.reason}${edit.question ? `; Q${edit.question}` : ''}`)
  }

  if (data.outsideLines?.length) {
    console.log(`outside PR lines: ${data.outsideLines.join(', ')}`)
  }

  console.log(costLine({ cost: data.cost }))
  console.log(
    `commits: ${data.commits.join(', ') || 'none'}${data.unpushed ? ' (local, not pushed)' : ''}\ndetails: ${path}\nshape: deslop shape\nlogs: checks[].log (full logs can be large)\nagents: run deslop help`,
  )
}

export async function publishPending({
  cwd,
  head,
  branch,
}: {
  cwd: string
  head: string
  branch: string
}) {
  try {
    await commitStatus({
      cwd,
      head,
      branch,
      state: 'pending',
      description: 'Review complete, checks still running',
    })
  } catch (error) {
    assertInvalidationError({ error })
  }
}

export async function invalidate({
  cwd,
  head,
  branch,
}: {
  cwd: string
  head: string
  branch: string
}) {
  await optionalGit({
    cwd,
    args: [
      'notes',
      '--ref=deslop',
      'remove',
      head,
    ],
  })

  try {
    await commitStatus({
      cwd,
      head,
      branch,
      state: 'failure',
      description: 'Checks failed',
    })
  } catch (error) {
    assertInvalidationError({ error })
  }
}

function assertInvalidationError({ error }: { error: Error & { code?: string } }) {
  if (![
    'COMMAND',
    'COMMAND_TIMEOUT',
    'ENOENT',
  ].includes(error.code)) {
    throw error
  }
}

async function applyUnchangedPrBody({
  cwd,
  dir,
  pr,
  data,
}: Parameters<typeof applyPrBody>[0]) {
  const repo = await repository({ cwd })
  const now = JSON.parse(await github({
    cwd,
    args: [
      'pr',
      'view',
      String(pr.number),
      '--repo',
      repo,
      '--json',
      'body',
    ],
  })).body

  if (now !== pr.body) {
    data.prBody.note = 'the PR body changed during the run, so the suggestion was not applied'

    return
  }

  const bodyFile = join(
    dir,
    'pr-body.md',
  )
  writeFileSync(
    bodyFile,
    data.prBody.suggested,
  )
  // KEEP: the body may change while a refusal is waited out, so a refused edit is not repeated.
  await github({
    cwd,
    once: true,
    args: [
      'pr',
      'edit',
      String(pr.number),
      '--repo',
      repo,
      '--body-file',
      bodyFile,
    ],
  })
  data.prBody.applied = true
}
