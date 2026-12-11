import type { createScratchRepo } from './create-scratch-repo.ts'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

export function mergeMain({
  f,
  options,
}: {
  f: ReturnType<typeof createScratchRepo>
  options: {
    file: string
    content: string
  }
}) {
  const {
    file,
    content,
  } = options

  f.git({
    args: [
      'switch',
      'main',
    ],
  })
  writeFileSync(
    join(
      f.root,
      file,
    ),
    content,
  )
  f.commit()
  f.git({
    args: [
      'switch',
      'change',
    ],
  })
  f.git({
    args: [
      'merge',
      'main',
      '--no-edit',
    ],
  })
}
