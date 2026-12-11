import type { createScratchRepo } from './create-scratch-repo.ts'

export const note = ({
  f,
  head,
}: {
  f: ReturnType<typeof createScratchRepo>
  head: string
}) => JSON.parse(f.git({
  args: [
    'notes',
    '--ref=deslop',
    'show',
    head,
  ],
}))
