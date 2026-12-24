import { commitStatus, readChecks, remoteHead } from './github.ts'
import { reviewerName } from './review.ts'
import type { Config, Reviewer, Selection } from './types.ts'

const REVIEWED_STATUS = /reviewed by (.+?), complete; checks passed$/i

export function reviewedStatus({ reviewer }: { reviewer: Reviewer }) {
  return `Reviewed by ${reviewerName({ reviewer })}, complete; checks passed`
}

export function statusReviewer({ description }: { description?: string | null }) {
  return description?.match(REVIEWED_STATUS)?.[1]
}

export async function publishSuccess({
  cwd,
  head,
  branch,
  config,
  selection,
  reviewedBy,
  local = false,
  blockers = 0,
}: {
  cwd: string
  head: string
  branch: string
  config: Config
  selection: Pick<Selection, 'checks' | 'requiredChecks'>
  reviewedBy: Reviewer
  local?: boolean
  blockers?: number
}) {
  if (local && !config.publishLocal) {
    return {
      published: false,
      statusReason:
        'not published yet; local publication is disabled; run deslop status --publish to verify CI',
    }
  }

  if (
    (await remoteHead({
      cwd,
      branch,
    })) !== head
  ) {
    return {
      published: false,
      statusReason:
        'not published yet; push the checked commit and retry deslop status --publish',
    }
  }

  const names = config.publishLocal
    ? selection.requiredChecks
    : selection.checks

  if (!config.publishLocal && !names.length) {
    return {
      published: false,
      statusReason:
        'not published yet; no CI checks configured and local publication is disabled',
    }
  }

  const checks = names.length ? await readChecks({
    cwd,
    head,
    names,
  }) : []
  const failures = checks.filter(check => check.state !== 'success')

  if (failures.length) {
    return {
      published: false,
      statusReason: `not published yet; CI not green on ${head}: ${failures.map(check => `${check.name} ${check.state}`).join(', ')}`,
    }
  }

  return {
    published: await commitStatus({
      cwd,
      head,
      branch,
      state: blockers ? 'failure' : 'success',
      description: blockers
        ? `${blockers} blocker question${blockers === 1 ? '' : 's'} open; run deslop answer`
        : reviewedStatus({ reviewer: reviewedBy }),
    }),
  }
}
