export const SHAPE = {
  id: 'run id',
  date: '2026-01-31T12:00:00.000Z',
  repo: '/path/to/repo',
  branch: 'branch',
  pr: 12,
  mode: 'run|clean',
  paths: ['src'],
  intent: {
    source: 'file|pr|none',
    pr: 12,
  },
  verdict: 'passed|failed|stopped|pending',
  upgradeWarning: 'deslop 0.3.1 is available (this repo runs 0.3.0). Run: deslop upgrade',
  head: 'commit',
  checks: [
    {
      name: 'tests',
      ok: false,
      log: '/path/to/repo/.deslop/runs/id/checks-0-0.log',
      failures: [
        {
          test: 'test name',
          message: 'short failure',
          excerpt: 'at most 20 lines',
        },
      ],
    },
  ],
  commits: ['commit'],
  newFiles: ['new.test.js'],
  findings: 'the agent findings text, verbatim',
  reviewedBy: {
    provider: 'codex',
    model: 'model name; reviewedBy is missing when no review was completed',
    basis: 'opened: the files it opened | the diff was enough: why',
  },
  incompleteReviews: [
    {
      provider: 'codex',
      model: 'model name',
      call: 'review|check-fix 1|try',
      reason: 'what stopped the reviewer',
      findings: 'what it wrote before stopping; its edits were discarded',
    },
  ],
  review: {
    reusedFrom: 'commit whose passed review this run reused',
    record: '/path/to/that/record.json',
  },
  cost: {
    calls: [
      {
        call: 'review|check-fix 1|try',
        provider: 'codex',
        model: 'model name',
        tokens: {
          in: 70000,
          cached: 410000,
          out: 2300,
        },
        usd: 0.16,
      },
    ],
    total: {
      tokens: {
        in: 70000,
        cached: 410000,
        out: 2300,
      },
      usd: 0.16,
      partial: false,
    },
  },
  try: {
    mode: 'code|ui',
    source: 'kind|intent',
    seconds: 42,
    unfixed: 'what still fails, when the try could not fix it',
  },
  left: ['uncommitted.txt'],
  unstableCommands: ['pnpm lint:fix'],
}
