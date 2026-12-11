import type { createScratchRepo } from './create-scratch-repo.ts'

export const successes = ({ f }: { f: ReturnType<typeof createScratchRepo> }) =>
  f.load().github.filter(args => args.includes('state=success'))
