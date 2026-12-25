import { loadConfig, select } from '../config.ts'
import { patchId } from '../diff.ts'
import { github, readChecks, readPages, repository } from '../github.ts'
import { DeslopError, git } from '../process.ts'
import { statusReviewer } from '../publication.ts'
import type { Places } from '../types.ts'

type PullRequest = {
  headRefOid: string
  baseRefName: string
  commits: { oid: string }[]
}
type Status = {
  context: string
  state: string
  description?: string | null
}
type ReviewedCommit = {
  commit: string
  reviewer: string
}
const SHORT_COMMIT = 7

async function changes({
  cwd,
  base,
  head,
  nameless,
}: {
  cwd: string
  base: string
  head: string
  nameless?: string[]
}) {
  const mergeBase = await git({
    cwd,
    args: [
      'merge-base',
      base,
      head,
    ],
  })

  return {
    mergeBase,
    fingerprint: await patchId({
      cwd,
      base: mergeBase,
      head,
      nameless,
    }),
  }
}

async function passedReviewer({
  cwd,
  repo,
  commit,
}: {
  cwd: string
  repo: string
  commit: string
}) {
  const pages = await readPages({
    cwd,
    path: `repos/${repo}/commits/${commit}/statuses?per_page=100`,
  }) as Status[][]

  const latest = pages.flat().find(status => status.context === 'deslop')

  return latest?.state === 'success' ? statusReviewer({ description: latest.description }) : undefined
}

async function reviewedWithSameChanges({
  cwd,
  repo,
  base,
  nameless,
  fingerprint,
  commits,
}: {
  cwd: string
  repo: string
  base: string
  nameless?: string[]
  fingerprint: string
  commits: string[]
}): Promise<ReviewedCommit | undefined> {
  const [
    commit,
    ...rest
  ] = commits

  if (!commit) {
    return undefined
  }

  const reviewer = await passedReviewer({
    cwd,
    repo,
    commit,
  })
  const same = reviewer && (await changes({
    cwd,
    base,
    head: commit,
    nameless,
  })).fingerprint === fingerprint

  return same ? {
    commit,
    reviewer,
  } : await reviewedWithSameChanges({
    cwd,
    repo,
    base,
    nameless,
    fingerprint,
    commits: rest,
  })
}

export async function carry({
  places,
  pr,
}: {
  places: Places
  pr?: string
}) {
  if (!pr || !/^\d+$/.test(pr)) {
    throw new DeslopError(
      'USAGE',
      'carry needs --pr <number>',
    )
  }

  const cwd = places.root
  const config = await loadConfig({ places })
  const view: PullRequest = JSON.parse(await github({
    cwd,
    args: [
      'pr',
      'view',
      pr,
      '--json',
      'headRefOid,baseRefName,commits',
    ],
  }))
  const head = view.headRefOid
  const base = `refs/remotes/origin/${view.baseRefName}`
  await git({
    cwd,
    args: [
      'fetch',
      '--quiet',
      'origin',
      `+refs/heads/${view.baseRefName}:${base}`,
      `+refs/pull/${pr}/head:refs/deslop/carry`,
    ],
  })
  const nameless = config.reuseIgnoresNames
  const current = await changes({
    cwd,
    base,
    head,
    nameless,
  })
  const repo = await repository({ cwd })
  const earlier = view.commits.map(commit => commit.oid).filter(commit => commit !== head)
    .reverse()
  const reviewed = current.fingerprint ? await reviewedWithSameChanges({
    cwd,
    repo,
    base,
    nameless,
    fingerprint: current.fingerprint,
    commits: earlier,
  }) : undefined

  if (!reviewed) {
    console.log('carry: none; no earlier head of this pull request has a complete deslop review of the same changes')

    return
  }

  const paths = (await git({
    cwd,
    args: [
      'diff',
      '--name-only',
      '--no-renames',
      '-z',
      current.mergeBase,
      head,
    ],
  })).split('\0')
    .filter(Boolean)
  const checks = await readChecks({
    cwd,
    head,
    names: select({
      config,
      paths,
    }).checks,
    repo,
  })
  const failing = checks.filter(check => check.state !== 'success')

  if (failing.length) {
    console.log(`carry: none; CI not green on ${head}: ${failing.map(check => `${check.name} ${check.state}`).join(', ')}`)

    return
  }

  await github({
    cwd,
    args: [
      'api',
      '--method',
      'POST',
      `repos/${repo}/statuses/${head}`,
      '-f',
      'context=deslop',
      '-f',
      'state=success',
      '-f',
      `description=Carried from ${reviewed.commit.slice(
        0,
        SHORT_COMMIT,
      )}: same changes, reviewed by ${reviewed.reviewer}, complete; checks passed`,
    ],
  })
  console.log(`carry: from ${reviewed.commit}`)
}
