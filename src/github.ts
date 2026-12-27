import { awakeMs } from './awake-time.ts'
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
  running?: boolean
}
type Page = {
  etag?: string
  items: unknown
  next?: string
}
type Pages = Map<string, Page>
type Answer = {
  headers: string
  body: string
}

const STATUS_POST_TIMEOUT_MS = 60000
const REMOTE_REF_MISSING_STATUS = 2
export const CI_TIMEOUT_MS = 3600000
export const CI_MISSING_MS = 180000
export const CI_POLL_MS = 60000
// KEEP: gh hides the reset time outside `gh api`; GitHub asks for at least a minute then.
const UNTIMED_REFUSAL_MS = 60000
const MILLISECONDS_PER_SECOND = 1000
const GITHUB_CLOCK_SKEW_MS = 1000
let refusedMs = 0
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

const REPLACEABLE = new Set([
  'missing',
  'cancelled',
  'stale',
])
const DECIDED = new Set([
  'success',
  'failure',
  'error',
  'timed_out',
])

type Request = {
  cwd: string
  args: string[]
  input?: string
  timeoutMs?: number
  once?: boolean
}

export async function github({
  cwd,
  args,
  input,
  timeoutMs,
  once,
}: Request) {
  return (await ask({
    cwd,
    args,
    input,
    timeoutMs,
    once,
  })).body
}

export async function readPages({
  cwd,
  path,
  known = new Map(),
}: {
  cwd: string
  path: string
  known?: Pages
}): Promise<unknown[]> {
  const before = known.get(path)
  const {
    headers,
    body,
  } = await ask({
    cwd,
    args: [
      'api',
      path,
      ...(before?.etag ? [
        '--header',
        `If-None-Match: ${before.etag}`,
      ] : []),
    ],
  })
  const page = before && unchanged({ headers }) ? before : {
    etag: headers.match(/^etag: (.+)$/im)?.[1],
    items: JSON.parse(body),
    next: headers.match(/^link:.*<([^>]+)>; rel="next"/im)?.[1],
  }
  known.set(
    path,
    page,
  )

  return [
    page.items,
    ...(page.next ? await readPages({
      cwd,
      path: page.next,
      known,
    }) : []),
  ]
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

  const isCancelled = ({ run }: { run: CheckRun }) => run.conclusion === 'cancelled'

  ;[...runs].sort((
    a,
    b,
  ) => (
    Number(isCancelled({ run: a })) - Number(isCancelled({ run: b })) ||
    b.id - a.id
  )).forEach(run => {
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

  const running = runs.some(run => run.status !== 'completed')

  return names.flatMap(
    name => {
      const matches = [...latest.values()].filter(check => check.name === name)

      return matches.length ? matches.map(check => ({
        ...check,
        running,
      })) : [{
        name,
        state: running ? 'waiting' : 'missing',
        running,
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
  const started = awakeMs()
  const refusedBefore = refusedMs
  const waited = () => awakeMs() - started - (refusedMs - refusedBefore)
  const known: Pages = new Map()
  let checks: CheckState[] = names.map(name => ({
    name,
    state: 'missing',
  }))
  let lastError
  let repo
  let unansweredSince: number | undefined

  const poll = async () => {
    try {
      repo ||= await repository({ cwd })
      checks = await readChecks({
        cwd,
        head,
        names,
        repo,
        known,
      })
      lastError = null
      unansweredSince = awaitsReplacement({ checks }) ? unansweredSince ?? waited() : undefined

      return checksFinished({ checks }) || waited() - unansweredSince >= missingMs
    } catch (error) {
      rethrowInterruption({ error })

      lastError = error
    }

    return false
  }

  let done = await poll()

  while (!done && waited() < timeoutMs) {
    await pause({
      ms: Math.min(
        pollMs,
        timeoutMs - waited(),
      ),
    })

    done = await poll()
  }

  if (!done && lastError) {
    throw new DeslopError(
      'GITHUB_UNREACHABLE',
      `GitHub unreachable; rerun with --local (${lastError.message})`,
    )
  }

  return checks.map(check => ({
    ...check,
    pending: REPLACEABLE.has(check.state) || !FINISHED.has(check.state) ? check.state : undefined,
  }))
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
  known,
}: {
  cwd: string
  head: string
  names: string[]
  repo?: string
  known?: Pages
}) {
  repo ||= await repository({ cwd })
  const runs = await readPages({
    cwd,
    path: `repos/${repo}/commits/${head}/check-runs?per_page=100`,
    known,
  }) as { check_runs: CheckRun[] }[]
  const statuses = await readPages({
    cwd,
    path: `repos/${repo}/commits/${head}/statuses?per_page=100`,
    known,
  }) as CommitStatus[][]

  return checkStates({
    runs: runs.flatMap(page => page.check_runs),
    statuses: statuses.flat(),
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

function checksFinished({ checks }: { checks: CheckState[] }) {
  const blocked = checks.some(({ state }) =>
    FINISHED.has(state) && !DECIDED.has(state) && !REPLACEABLE.has(state))

  return blocked || checks.every(({ state }) => DECIDED.has(state))
}

function awaitsReplacement({ checks }: { checks: CheckState[] }) {
  return checks.every(({
    state,
    running,
  }) => !running && (DECIDED.has(state) || REPLACEABLE.has(state)))
}

async function ask({
  args,
  once,
  ...options
}: Request): Promise<Answer> {
  const isApi = args[0] === 'api'

  try {
    const output = await execute({
      ...options,
      command: 'gh',
      args: isApi ? [
        'api',
        '--include',
        ...args.slice(1),
      ] : args,
    })

    return isApi ? splitAnswer({ output }) : {
      headers: '',
      body: output,
    }
  } catch (error) {
    const answer = splitAnswer({ output: isApi && error.stdout || '' })

    return error.code === 'COMMAND' && unchanged({ headers: answer.headers }) ? answer : await askAgain({
      error,
      headers: answer.headers,
      request: {
        ...options,
        args,
        once,
      },
    })
  }
}

function splitAnswer({ output }: { output: string }) {
  const [
    headers,
    ...body
  ] = output.replaceAll(
    '\r\n',
    '\n',
  ).split('\n\n')

  return {
    headers,
    body: body.join('\n\n'),
  }
}

function unchanged({ headers }: { headers: string }) {
  return /^HTTP\S* 304/.test(headers)
}

function refusalMs({
  error,
  headers,
}: {
  error: Error & { stderr?: string }
  headers: string
}) {
  const seconds = ({ name }: { name: string }) => Number(headers.match(new RegExp(
    `^${name}: (\\d+)$`,
    'im',
  ))?.[1] ?? NaN) * MILLISECONDS_PER_SECOND
  const refused = /^HTTP\S* (403|429)/.test(headers)
  const retryAfter = seconds({ name: 'retry-after' })
  const reset = seconds({ name: 'x-ratelimit-reset' })

  if (refused && retryAfter >= 0) {
    return retryAfter
  }

  if (refused && seconds({ name: 'x-ratelimit-remaining' }) === 0 && reset) {
    return Math.max(
      0,
      reset - Date.now(),
    )
  }

  return /^HTTP\S* 429/.test(headers) || /rate limit/i.test(error.stderr) ? UNTIMED_REFUSAL_MS : undefined
}

async function askAgain({
  error,
  headers,
  request,
}: {
  error: Error & { stderr?: string }
  headers: string
  request: Request
}): Promise<Answer> {
  const refusal = refusalMs({
    error,
    headers,
  })

  if (refusal === undefined || request.once) {
    throw error
  }

  const ms = refusal + GITHUB_CLOCK_SKEW_MS
  const started = awakeMs()
  process.stderr.write(`GitHub refused: rate limit; asking again at ${new Date(Date.now() + ms).toISOString()}\n`)
  await pause({ ms })
  refusedMs += awakeMs() - started

  return await ask(request)
}

async function pause({ ms }: { ms: number }) {
  try {
    await delay(
      ms,
      undefined,
      {
        signal: interruptionSignal(),
      },
    )
  } catch (error) {
    rethrowDelayError({ error })

    throw new DeslopError(
      'COMMAND_INTERRUPTED',
      'GitHub wait interrupted',
    )
  }
}

function rethrowDelayError({ error }) {
  if (error.code !== 'ABORT_ERR') {
    throw error
  }
}
