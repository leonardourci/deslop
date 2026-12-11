import { optionalGit } from './git.ts'
import { setTimeout as delay } from 'node:timers/promises'
import { execute, git, DeslopError, interruptionSignal } from './process.ts'

type CheckRun = {
  id: number
  name: string
  status: string
  conclusion?: string | null
  details_url?: string
}
type CommitStatus = {
  id: number
  context: string
  state: string
  target_url?: string | null
}
type CheckState = {
  name: string
  state: string
  url?: string | null
}

const STATUS_POST_TIMEOUT_MS = 60000
const REMOTE_REF_MISSING_STATUS = 2
export const CI_TIMEOUT_MS = 3600000
export const CI_MISSING_MS = 180000
export const CI_POLL_MS = 15000
const FINISHED = new Set([
  'success',
  'failure',
  'error',
  'cancelled',
  'timed_out',
  'action_required',
  'startup_failure',
  'stale',
  'neutral',
  'skipped',
])

export async function github({
  cwd,
  args,
  input,
  timeoutMs,
}: {
  cwd: string
  args: string[]
  input?: string
  timeoutMs?: number
}) {
  return await execute({
    cwd,
    command: 'gh',
    args,
    input,
    timeoutMs,
  })
}

export async function remoteHead({
  cwd,
  branch,
}: {
  cwd: string
  branch: string
}) {
  try {
    return (
      (
        await git({
          cwd,
          args: [
            'ls-remote',
            '--exit-code',
            'origin',
            `refs/heads/${branch}`,
          ],
        })
      ).split(/\s/)[0] || null
    )
  } catch (error) {
    rethrowRemoteHeadError({ error })

    return null
  }
}

export async function repository({ cwd }: { cwd: string }) {
  return JSON.parse(
    await github({
      cwd,
      args: [
        'repo',
        'view',
        await git({
          cwd,
          args: [
            'remote',
            'get-url',
            'origin',
          ],
        }),
        '--json',
        'nameWithOwner',
      ],
    }),
  ).nameWithOwner
}

export async function originBranch({
  cwd,
  branch,
  defaultBranch,
}: {
  cwd: string
  branch: string
  defaultBranch?: string
}) {
  const [
    remote,
    mergeRefs,
  ] = await Promise.all([
    optionalGit({
      cwd,
      args: [
        'config',
        '--get',
        `branch.${branch}.remote`,
      ],
    }),
    optionalGit({
      cwd,
      args: [
        'config',
        '--get-all',
        `branch.${branch}.merge`,
      ],
    }),
  ])
  const [mergeRef] = mergeRefs?.split('\n') ?? []

  if (remote !== 'origin' || !mergeRef?.startsWith('refs/heads/')) {
    return branch
  }

  const upstream = mergeRef.slice('refs/heads/'.length)

  if (!upstream) {
    return branch
  }

  defaultBranch ??= (await optionalGit({
    cwd,
    args: [
      'symbolic-ref',
      '--short',
      'refs/remotes/origin/HEAD',
    ],
  }))?.replace(
    /^origin\//,
    '',
  )
  const protectedBranches = [
    defaultBranch,
    'main',
    'master',
  ]

  return protectedBranches.includes(upstream) ? branch : upstream
}

export async function branchInfo({
  cwd,
  override,
}: {
  cwd: string
  override?: string
}) {
  const branch = await git({
    cwd,
    args: [
      'symbolic-ref',
      '--short',
      'HEAD',
    ],
  })
  const remoteDefault = await optionalGit({
    cwd,
    args: [
      'symbolic-ref',
      '--short',
      'refs/remotes/origin/HEAD',
    ],
  })
  let defaultBranch = remoteDefault?.replace(
    /^origin\//,
    '',
  )

  if (!defaultBranch) {
    defaultBranch = await localDefaultBranch({ cwd })
  }

  if (!defaultBranch) {
    throw new DeslopError(
      'BASE',
      'Cannot determine the default branch; configure origin/HEAD',
    )
  }

  if (branch === defaultBranch) {
    throw new DeslopError(
      'BRANCH',
      'Switch off the default branch before running deslop',
    )
  }

  const remoteBranch = await originBranch({
    cwd,
    branch,
    defaultBranch,
  })
  const pr = await openPullRequest({
    cwd,
    remoteBranch,
  })

  const prBase = override ? undefined : pr?.baseRefName
  const candidate = prBase || defaultBranch
  const remoteBase = `origin/${candidate}`
  const baseRef =
    override ||
    ((await optionalGit({
      cwd,
      args: [
        'rev-parse',
        '--verify',
        remoteBase,
      ],
    }))
      ? remoteBase
      : candidate)
  const base = await git({
    cwd,
    args: [
      'merge-base',
      'HEAD',
      baseRef,
    ],
  })

  return {
    branch,
    remoteBranch,
    defaultBranch,
    base,
    baseRef,
    pr,
  }
}

export async function pushFixes({
  cwd,
  branch,
  expected,
}: {
  cwd: string
  branch: string
  expected: string
}) {
  if (
    (await remoteHead({
      cwd,
      branch,
    })) !== expected
  ) {
    throw new DeslopError(
      'PUSH',
      'Remote branch moved; deslop will not overwrite it',
    )
  }

  await git({
    cwd,
    args: [
      'merge-base',
      '--is-ancestor',
      expected,
      'HEAD',
    ],
  })
  await git({
    cwd,
    args: [
      'push',
      `--force-with-lease=refs/heads/${branch}:${expected}`,
      'origin',
      `HEAD:refs/heads/${branch}`,
    ],
  })
}

export function checkStates({
  runs,
  statuses,
  names,
}: {
  runs: CheckRun[]
  statuses: CommitStatus[]
  names: string[]
}) {
  const latest = new Map<string, CheckState>()

  ;[...runs].sort((
    a,
    b,
  ) => b.id - a.id).forEach(run => {
    if (latest.has(`run:${run.name}`)) {
      return
    }

    latest.set(
      `run:${run.name}`,
      {
        name: run.name,
        state: run.status === 'completed' ? run.conclusion : run.status,
        url: run.details_url,
      },
    )
  })

  ;[...statuses].sort((
    a,
    b,
  ) => b.id - a.id).forEach(status => {
    if (!latest.has(`status:${status.context}`)) {
      latest.set(
        `status:${status.context}`,
        {
          name: status.context,
          state: status.state,
          url: status.target_url,
        },
      )
    }
  })

  return names.flatMap(
    name => {
      const matches = [...latest.values()].filter(check => check.name === name)

      return matches.length ? matches : [{
        name,
        state: 'missing',
      }]
    },
  )
}

export async function waitForChecks({
  cwd,
  head,
  names,
  timeoutMs = CI_TIMEOUT_MS,
  pollMs = CI_POLL_MS,
  missingMs = CI_MISSING_MS,
}: {
  cwd: string
  head: string
  names: string[]
  timeoutMs?: number
  pollMs?: number
  missingMs?: number
}) {
  const started = Date.now()
  const deadline = started + timeoutMs
  let checks: CheckState[] = names.map(name => ({
    name,
    state: 'missing',
  }))
  let lastError
  let repo

  const poll = async () => {
    try {
      repo ||= await repository({ cwd })
      checks = await readChecks({
        cwd,
        head,
        names,
        repo,
      })
      lastError = null

      return checksFinished({
        checks,
        started,
        missingMs,
      })
    } catch (error) {
      rethrowInterruption({ error })

      lastError = error
    }

    return false
  }

  let done = false

  while (!done && Date.now() < deadline) {
    done = await poll()
    await pollDelay({
      done,
      pollMs,
      deadline,
    })
  }

  if (done) {
    return checks
  }

  if (lastError) {
    throw new DeslopError(
      'GITHUB_UNREACHABLE',
      `GitHub unreachable; rerun with --local (${lastError.message})`,
    )
  }

  return checks.map(check =>
    FINISHED.has(check.state)
      ? check
      : {
        ...check,
        state: `wait_timeout (${check.state})`,
      })
}

export async function commitStatus({
  cwd,
  head,
  branch,
  state,
  description,
}: {
  cwd: string
  head: string
  branch: string
  state: string
  description: string
}) {
  if (
    (await remoteHead({
      cwd,
      branch,
    })) !== head
  ) {
    return false
  }

  const repo = await repository({ cwd })
  await github({
    cwd,
    timeoutMs: STATUS_POST_TIMEOUT_MS,
    args: [
      'api',
      '--method',
      'POST',
      `repos/${repo}/statuses/${head}`,
      '-f',
      'context=deslop',
      '-f',
      `state=${state}`,
      '-f',
      `description=${description}`,
    ],
  })

  return true
}

export async function readChecks({
  cwd,
  head,
  names,
  repo,
}: {
  cwd: string
  head: string
  names: string[]
  repo?: string
}) {
  repo ||= await repository({ cwd })
  const [
    runs,
    statuses,
  ] = await Promise.allSettled([
    github({
      cwd,
      args: [
        'api',
        '--paginate',
        '--slurp',
        `repos/${repo}/commits/${head}/check-runs?per_page=100`,
      ],
    }),
    github({
      cwd,
      args: [
        'api',
        '--paginate',
        '--slurp',
        `repos/${repo}/commits/${head}/statuses?per_page=100`,
      ],
    }),
  ])

  if (runs.status === 'rejected') {
    throw runs.reason
  }

  if (statuses.status === 'rejected') {
    throw statuses.reason
  }

  return checkStates({
    runs: JSON.parse(runs.value).flatMap(page => page.check_runs),
    statuses: JSON.parse(statuses.value).flat(),
    names,
  })
}

function rethrowRemoteHeadError({ error }) {
  if (error.code !== 'COMMAND' || error.status !== REMOTE_REF_MISSING_STATUS) {
    throw error
  }
}

async function localDefaultBranch({ cwd }: { cwd: string }) {
  const main = await optionalGit({
    cwd,
    args: [
      'rev-parse',
      '--verify',
      'main',
    ],
  })

  if (main) {
    return 'main'
  }

  const master = await optionalGit({
    cwd,
    args: [
      'rev-parse',
      '--verify',
      'master',
    ],
  })

  return master ? 'master' : undefined
}

async function openPullRequest({
  cwd,
  remoteBranch,
}: {
  cwd: string
  remoteBranch: string
}): Promise<{
  number: number
  body: string
  baseRefName: string
} | undefined> {
  try {
    const view = JSON.parse(await github({
      cwd,
      args: [
        'pr',
        'view',
        remoteBranch,
        '--repo',
        await repository({ cwd }),
        '--json',
        'baseRefName,state,number,body',
      ],
    }))

    return view.state === 'OPEN' ? view : undefined
  } catch (error) {
    rethrowPullRequestError({ error })
  }
}

function rethrowPullRequestError({ error }) {
  if (![
    'COMMAND',
    'COMMAND_TIMEOUT',
    'ENOENT',
  ].includes(error.code)) {
    throw error
  }
}

function rethrowInterruption({ error }) {
  if (error.code === 'COMMAND_INTERRUPTED') {
    throw error
  }
}

function checksFinished({
  checks,
  started,
  missingMs,
}: {
  checks: CheckState[]
  started: number
  missingMs: number
}) {
  if (
    checks.some(
      check =>
        FINISHED.has(check.state) &&
            ![
              'success',
              'failure',
              'error',
              'timed_out',
            ].includes(check.state),
    )
  ) {
    return true
  }

  if (checks.every(check => FINISHED.has(check.state))) {
    return true
  }

  if (
    Date.now() - started >= missingMs &&
        checks.some(check => check.state === 'missing')
  ) {
    return true
  }

  return false
}

async function pollDelay({
  done,
  pollMs,
  deadline,
}: {
  done: boolean
  pollMs: number
  deadline: number
}) {
  if (done) {
    return
  }

  try {
    await delay(
      Math.min(
        pollMs,
        Math.max(
          0,
          deadline - Date.now(),
        ),
      ),
      undefined,
      {
        signal: interruptionSignal(),
      },
    )
  } catch (error) {
    rethrowDelayError({ error })

    throw new DeslopError(
      'COMMAND_INTERRUPTED',
      'CI wait interrupted',
    )
  }
}

function rethrowDelayError({ error }) {
  if (error.code !== 'ABORT_ERR') {
    throw error
  }
}
