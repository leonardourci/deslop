import type { createScratchRepo } from './create-scratch-repo.ts'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export function writeMachineSettings({
  f,
  settings,
}: {
  f: ReturnType<typeof createScratchRepo>
  settings: object
}) {
  mkdirSync(
    join(
      f.home,
      '.deslop',
    ),
    { recursive: true },
  )
  writeFileSync(
    join(
      f.home,
      '.deslop',
      'settings.json',
    ),
    JSON.stringify(settings),
  )
}
