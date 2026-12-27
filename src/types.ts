import type { MopSettings } from '../mops/types.ts'

export type ModelChoice = {
  model?: string
  effort?: string
}
export type Provider = {
  command: string[]
  resume?: string[]
}
export type TryMode = 'none' | 'code' | 'ui'
export type Kind = {
  name: string
  match: string[]
  commands: string[]
  checks: string[]
  instructions?: string[]
  ciRequired?: boolean
  try?: TryMode
}
export type Config = MopSettings & {
  commands: Record<string, string>
  kinds: Kind[]
  instructions?: Record<string, string | false>
  checkFixAttempts?: number
  commandTimeoutMinutes?: Record<string, number>
  reviewerModels?: Record<string, ModelChoice>
  agentTimeoutMinutes?: number
  reviewers?: Record<string, Provider>
  publishLocal?: boolean
  fallbackLint?: boolean
  tryNotes?: string
  tryPaths?: string[]
  tryBrowser?: string
  reReview?: boolean
  prBody?: 'suggest' | 'apply' | 'off'
  reuseIgnoresNames?: string[]
}
export type Price = {
  in: number
  cached: number
  out: number
}
export type Settings = {
  reviewer?: string | string[]
  reviewerModels?: Record<string, ModelChoice>
  agentTimeoutMinutes?: number
  prices?: Record<string, Price>
}
export type Tokens = {
  in: number
  cached: number
  out: number
}
export type AgentCost = {
  call: string
  provider: string
  model?: string
  tokens?: Tokens
  usd: number | null
}
export type Cost = {
  calls: AgentCost[]
  total: {
    tokens: Tokens
    usd: number | null
    partial: boolean
  }
}
export type Selection = {
  kinds: string[]
  commands: string[]
  checks: string[]
  requiredChecks: string[]
  instructions: string[]
  skillPaths?: Record<string, string[]>
}
export type Places = {
  root: string
  common: string
  home: string
  repoHome: string
  lock: string
}
export type Session = {
  provider: string
  id?: string
  choice?: ModelChoice
  costUsd?: number
  tokens?: Tokens
  commits?: string[]
  context?: {
    findings: string
    paths: string[]
  }
}
export type Reviewer = {
  provider: string
  model?: string
  basis?: string
}
export type Scope = {
  writable: string[]
  instructionFiles: string[]
  protectedInstructions: string[]
  excluded: string[]
  closedToTry: string[]
  normalDirectories: string[]
  configured: string[]
}
export type RunOptions = {
  paths?: string[]
  base?: string
  intent?: string
  local?: boolean
  reviewer?: string
  reviewerModel?: string
  reviewerEffort?: string
  agentTimeoutMinutes?: number
  detach?: boolean
  fresh?: boolean
  answer?: boolean
  reReview?: boolean
  onStart?: ({
    id,
    file,
  }: {
    id: string
    file: string
  }) => void
}
export type QuestionCounts = {
  open: number
  blockers: number
  file: string
}
export type LiveRun = {
  id: string
  version: string
  branch: string
  head?: string
  pid: number
  status: 'running' | 'passed' | 'failed' | 'stopped' | 'pending'
  step: string
  startedAt: string
  updatedAt: string
  record?: string
  cost?: Cost
  questions?: QuestionCounts
  error?: {
    code: string
    message: string
  }
}
export type Failure = {
  test: string
  message: string
  excerpt: string
}
export type Check = {
  name: string
  ok: boolean
  log: string
  failures: Failure[]
  fixable?: boolean
  pending?: string
}
export type RunData = {
  id: string
  date: string
  finishedAt?: string
  repo: string
  branch: string
  pr?: number
  mode: 'run' | 'clean' | 'answer'
  paths?: string[]
  intent: {
    source: 'file' | 'pr' | 'none'
    path?: string
    pr?: number
  }
  verdict: string
  initialHead: string
  head: string
  checks: Check[]
  commits: string[]
  newFiles: string[]
  findings: string
  reviewedBy?: Reviewer
  incompleteReviews?: (Reviewer & {
    call: string
    reason: string
    findings: string
  })[]
  review?: {
    reusedFrom: string
    record?: string
    delta?: boolean
  }
  keptReview?: {
    patchId: string
    tried: boolean
  }
  cost?: Cost
  questions?: QuestionCounts
  unparsedQuestions?: number
  reverted?: {
    path: string
    reason: string
    call: string
    question?: number
  }[]
  outsideLines?: string[]
  prBody?: {
    suggested: string
    applied?: boolean
    note?: string
  }
  tryUnchecked?: boolean
  try?: {
    mode: TryMode
    source: 'kind' | 'intent'
    seconds: number
    unfixed?: string
  }
  workflowEdits?: string[]
  unstableCommands?: string[]
  upgradeWarning?: string
  remoteWarning?: string
  proof?: Record<string, unknown>
  published?: boolean
  publicationError?: string
  statusReason?: string
  error?: {
    code: string
    message: string
  }
  unpushed?: boolean
  left?: string[]
}
