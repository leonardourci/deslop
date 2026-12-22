import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed } from '../../helpers/run-deslop.ts'

const REVIEW_AGAIN = 2

const writeNote = ({
  f,
  name,
  text,
}: {
  f: ReturnType<typeof createScratchRepo>
  name: string
  text: string
}) => {
  mkdirSync(
    join(
      f.root,
      'notes',
    ),
    { recursive: true },
  )
  writeFileSync(
    join(
      f.root,
      'notes',
      name,
    ),
    text,
  )
}

const reviewNote = ({
  t,
  nameless,
}: {
  t: TestContext
  nameless?: string[]
}) => {
  const f = createScratchRepo({ t: t })

  if (nameless) {
    f.config.reuseIgnoresNames = nameless
    f.configure()
  }

  writeNote({
    f,
    name: '2026-12-21-7-change.md',
    text: 'What changed\n',
  })
  f.commit()
  passed({
    result: f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    }),
  })
  f.git({
    args: [
      'mv',
      'notes/2026-12-21-7-change.md',
      'notes/2026-12-22-7-change.md',
    ],
  })
  f.commit()

  return f
}

test(
  'renaming a file whose name the fingerprint leaves out reuses the review, and changing its text reviews again',
  t => {
    const f = reviewNote({
      t,
      nameless: ['notes/**'],
    })
    const reused = f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    })
    passed({ result: reused })
    assert.match(
      reused.stdout,
      /review: reused from /,
    )
    assert.equal(
      f.load().calls.length,
      1,
    )

    writeNote({
      f,
      name: '2026-12-22-7-change.md',
      text: 'What changed, said better\n',
    })
    f.commit()
    passed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    assert.equal(
      f.load().calls.length,
      REVIEW_AGAIN,
    )
  },
)

test(
  'renaming a file the setting does not name reviews again',
  t => {
    const f = reviewNote({ t })
    passed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    assert.equal(
      f.load().calls.length,
      REVIEW_AGAIN,
    )
  },
)
