import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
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
    dirname(join(
      f.root,
      'notes',
      name,
    )),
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
  oldName = '2026-12-21-7-change.md',
  newName = '2026-12-22-7-change.md',
  text = 'What changed\n',
  unquotedPaths = false,
}: {
  t: TestContext
  nameless?: string[]
  oldName?: string
  newName?: string
  text?: string
  unquotedPaths?: boolean
}) => {
  const f = createScratchRepo({ t: t })

  if (unquotedPaths) {
    f.git({
      args: [
        'config',
        'core.quotePath',
        'false',
      ],
    })
  }

  if (nameless) {
    f.config.reuseIgnoresNames = nameless
    f.configure()
  }

  writeNote({
    f,
    name: oldName,
    text,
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
  mkdirSync(
    dirname(join(
      f.root,
      'notes',
      newName,
    )),
    { recursive: true },
  )
  f.git({
    args: [
      'mv',
      `notes/${oldName}`,
      `notes/${newName}`,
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

test('quoted file names and folders whose names hold " b/" keep the review when renamed', t => {
  const f = createScratchRepo({ t })
  f.config.reuseIgnoresNames = ['notes/**']
  f.configure()
  f.git({
    args: [
      'config',
      'core.quotePath',
      'false',
    ],
  })
  writeNote({
    f,
    name: 'café-😀".md',
    text: 'Quoted name\n',
  })
  writeNote({
    f,
    name: 'old b/first.md',
    text: 'Folder name\n',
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
      'notes/café-😀".md',
      'notes/cafe.md',
    ],
  })
  f.git({
    args: [
      'mv',
      'notes/old b/first.md',
      'notes/old b/second.md',
    ],
  })
  f.commit()
  const result = f.call({
    args: [
      'run',
      '--reviewer',
      'fixture',
    ],
  })
  passed({ result })
  assert.match(
    result.stdout,
    /review: reused from /,
  )
  assert.equal(
    f.load().calls.length,
    1,
  )
})

test('moving a matching file to another folder reviews again', t => {
  const f = reviewNote({
    t,
    nameless: ['notes/**'],
    oldName: 'first/note.md',
    newName: 'second/note.md',
  })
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
})

test('path-like file content remains part of the fingerprint', t => {
  const f = reviewNote({
    t,
    nameless: ['notes/**'],
    text: '++ b/notes/first\n',
  })
  writeNote({
    f,
    name: '2026-12-22-7-change.md',
    text: '++ b/notes/second\n',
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
})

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
