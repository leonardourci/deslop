import type { TestContext } from 'node:test'
import { createScratchRepo } from './create-scratch-repo.ts'

export function lintFixture({ t }: { t: TestContext }) {
  const f = createScratchRepo({ t: t })
  delete f.config.fallbackLint
  f.config.checkFixAttempts = 0

  return f
}

export const lintCheck = ({ f }: { f: ReturnType<typeof createScratchRepo> }) =>
  f.runs()[0].checks.find(check => check.name === 'deslop lint')
