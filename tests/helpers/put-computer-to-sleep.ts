import type { createScratchRepo } from './create-scratch-repo.ts'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const ASLEEP_MS = 7000
export const LIMIT_SHORTER_THAN_SLEEP_MINUTES = 0.1

export const sleepScript = `const deslop = Number(process.env.DESLOP_PID)
process.kill(deslop, 'SIGSTOP')
setTimeout(() => {
  process.kill(deslop, 'SIGCONT')
  setTimeout(() => {}, 500)
}, ${ASLEEP_MS})
`

export function nameDeslopProcess({ f }: { f: ReturnType<typeof createScratchRepo> }) {
  const preload = join(
    f.home,
    'name-deslop-process.cjs',
  )
  writeFileSync(
    preload,
    'process.env.DESLOP_PID ??= String(process.pid)\n',
  )
  f.env.NODE_OPTIONS = `${f.env.NODE_OPTIONS || ''} --require=${preload}`
}
