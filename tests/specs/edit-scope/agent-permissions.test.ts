import type { TestContext } from 'node:test'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed } from '../../helpers/run-deslop.ts'
import { note } from '../../helpers/read-proof-note.ts'

function instructionRepo({ t }: { t: TestContext }) {
  const f = createScratchRepo({ t: t })
  f.config.kinds[0].try = 'code'
  f.configure()
  mkdirSync(join(
    f.root,
    '.agents',
  ))
  mkdirSync(join(
    f.root,
    '.codex',
  ))
  writeFileSync(
    join(
      f.root,
      '.agents',
      'changed.md',
    ),
    'before',
  )
  writeFileSync(
    join(
      f.root,
      '.agents',
      'unchanged.md',
    ),
    'keep',
  )
  writeFileSync(
    join(
      f.root,
      '.codex/config.toml',
    ),
    'before',
  )
  writeFileSync(
    join(
      f.root,
      '.gitignore',
    ),
    '.agents/ignored.md\nprivate*\n',
  )
  f.commit()
  f.git({
    args: [
      'branch',
      'review-base',
    ],
  })
  writeFileSync(
    join(
      f.root,
      '.agents',
      'changed.md',
    ),
    'after',
  )
  writeFileSync(
    join(
      f.root,
      '.codex/config.toml',
    ),
    'after',
  )
  f.commit()
  writeFileSync(
    join(
      f.root,
      '.agents',
      'ignored.md',
    ),
    'private',
  )
  writeFileSync(
    join(
      f.root,
      'private[prod]*?.json',
    ),
    'secret',
  )
  const root = f.git({
    args: [
      'rev-parse',
      '--show-toplevel',
    ],
  })

  return {
    f,
    at: ({ path }: { path: string }) => join(
      root,
      path,
    ),
  }
}

const review = ({
  f,
  reviewer,
}: {
  f: ReturnType<typeof createScratchRepo>
  reviewer: string
}) => {
  passed({
    result: f.call({
      args: [
        'run',
        '--base',
        'review-base',
        '--reviewer',
        reviewer,
      ],
    }),
  })

  return f.load().calls.map(call => call.args)
}

test(
  'Claude may write only instruction files in the diff, never git or hidden files',
  t => {
    const {
      f,
      at,
    } = instructionRepo({ t: t })
    const [
      first,
      trying,
    ] = review({
      f: f,
      reviewer: 'claude',
    }).map(
      args => JSON.parse(args[args.indexOf('--settings') + 1]).permissions,
    )
    assert.ok(first.allow.includes(`Write(/${note({
      f: f,
      head: 'HEAD',
    }).run})`))
    assert.ok(first.allow.includes(`Edit(/${at({ path: '.agents/changed.md' })})`))
    assert.ok(first.allow.includes(`Write(/${at({ path: 'tests' })}/**)`))
    assert.ok(first.deny.includes(`Edit(/${at({ path: '.agents/unchanged.md' })})`))
    assert.ok(first.deny.includes(`Write(/${at({ path: '.agents/ignored.md' })})`))
    assert.ok(first.deny.includes(`Edit(/${at({ path: '.git' })}/**)`))
    assert.ok(first.deny.includes(`Write(/${at({ path: '.git' })}/**)`))
    assert.ok(first.deny.includes(`Read(/${at({ path: 'private' })}\\[prod\\]\\*\\?.json)`))
    assert.ok(first.deny.includes('Bash'))
    assert.ok(!trying.deny.includes('Bash'))
    assert.ok(trying.deny.includes('Bash(git:*)'))
    assert.ok(trying.deny.includes('Bash(gh:*)'))
    assert.ok(trying.deny.includes(`Write(/${at({ path: '.git' })}/**)`))
    const { tryDir } = f.load().calls[1]
    assert.ok(trying.allow.includes(`Write(/${tryDir}/**)`))
  },
)

test(
  'Codex gets the same write boundaries as a filesystem profile',
  t => {
    const {
      f,
      at,
    } = instructionRepo({ t: t })
    const [
      first,
      trying,
    ] = review({
      f: f,
      reviewer: 'codex',
    }).map(args =>
      args.find(arg => arg.startsWith('permissions.deslop.filesystem=')))
    const rule = ({
      path,
      access,
    }: {
      path: string
      access: string
    }) => `${JSON.stringify(path)}=${JSON.stringify(access)}`

    for (const [
      path,
      access,
    ] of [
        [
          note({
            f: f,
            head: 'HEAD',
          }).run,
          'write',
        ],
        [
          at({ path: '.agents/changed.md' }),
          'write',
        ],
        [
          at({ path: '.agents/unchanged.md' }),
          'read',
        ],
        [
          at({ path: '.agents/ignored.md' }),
          'deny',
        ],
        [
          at({ path: '.codex/config.toml' }),
          'read',
        ],
        [
          at({ path: '.git' }),
          'read',
        ],
      ]) {
      assert.ok(
        first.includes(rule({
          path: path,
          access: access,
        })),
        `${path} should be ${access}`,
      )
    }

    assert.ok(trying.includes(rule({
      path: f.load().calls[1].tryDir,
      access: 'write',
    })))
    assert.ok(trying.includes(rule({
      path: ':tmpdir',
      access: 'write',
    })))
    assert.ok(trying.includes(rule({
      path: at({ path: '.deslop' }),
      access: 'deny',
    })))
    assert.ok(trying.includes(rule({
      path: at({ path: '.git' }),
      access: 'read',
    })))
    assert.ok(trying.includes(rule({
      path: at({ path: '.agents/ignored.md' }),
      access: 'deny',
    })))
  },
)
