import type { createScratchRepo } from './create-scratch-repo.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const githubAnswers = ({ f }: { f: ReturnType<typeof createScratchRepo> }): {
  url: string
  status: number
}[] => readFileSync(
  join(
    f.home,
    'gh-answers.log',
  ),
  'utf8',
).split('\n')
  .slice(
    0,
    -1,
  )
  .map(line => JSON.parse(line))
