import type { TestContext } from 'node:test'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { failed, passed } from '../../helpers/run-deslop.ts'

function tryPrompt({
  f,
  intent,
}: {
  f: ReturnType<typeof createScratchRepo>
  intent: string
}): string | undefined {
  const file = join(
    f.home,
    'intent.md',
  )
  writeFileSync(
    file,
    intent,
  )
  const before = f.load().calls.length
  passed({
    result: f.call({
      args: [
        'run',
        '--fresh',
        '--intent',
        file,
        '--reviewer',
        'fixture',
      ],
    }),
  })
  const [
    ,
    call,
  ] = f.load().calls.slice(before)

  return call?.prompt
}

function withKinds({
  t,
  kinds,
}: {
  t: TestContext
  kinds: [
    string,
'code' | 'ui' | undefined,
  ][]
}) {
  const f = createScratchRepo({ t: t })
  f.config.kinds = [
    ...kinds.map(([
      name,
      mode,
    ]) => ({
      name,
      match: [`${name}/**`],
      commands: [],
      checks: [],
      try: mode,
    })),
    ...f.config.kinds,
  ]
  f.configure()

  for (const [name] of kinds) {
    mkdirSync(join(
      f.root,
      name,
    ))
    writeFileSync(
      join(
        f.root,
        name,
        'file.txt',
      ),
      name,
    )
  }

  f.commit()

  return f
}

test(
  'the highest try mode among the changed kinds applies, and none tries nothing',
  t => {
    const plain = createScratchRepo({ t: t })
    assert.equal(
      tryPrompt({
        f: plain,
        intent: 'Asked: search.',
      }),
      undefined,
    )
    const f = withKinds({
      t: t,
      kinds: [
        [
          'logic',
          'code',
        ],
        [
          'web',
          'ui',
        ],
      ],
    })
    assert.match(
      tryPrompt({
        f: f,
        intent: 'Asked: search.',
      }),
      /Try mode: ui\./,
    )
  },
)

test(
  'a How to try this section overrides the mode and carries its guidance',
  t => {
    const f = withKinds({
      t: t,
      kinds: [[
        'web',
        'ui',
      ]],
    })

    for (const line of [
      'Try: none',
      '**Try:** none',
      '- Try: `none`',
      'try: NONE',
    ]) {
      assert.equal(
        tryPrompt({
          f: f,
          intent: `## How to try this\n${line}\nOnly the logic.\n# Other\nx`,
        }),
        undefined,
        line,
      )
    }

    const guided = tryPrompt({
      f: f,
      intent: '### How To Try This\nSearch for "é".\n### Notes\nlater',
    })
    assert.match(
      guided,
      /Try mode: ui\./,
    )
    assert.match(
      guided,
      /How to try this, from the intent:\nSearch for "é"\.\n(?!### Notes)/,
    )
    assert.match(
      tryPrompt({
        f: f,
        intent: '## How to try this\nTry: code\n#### Steps\n```sh\n# start the app\nnode app.cjs\n```\nThen search.\n## Next',
      }),
      /Try mode: code\.[\s\S]*#### Steps\n```sh\n# start the app\nnode app\.cjs\n```\nThen search\.\n/,
    )
    assert.match(
      tryPrompt({
        f: f,
        intent: '## How to try it\nOpen the menu.\n<details>\n<summary>Steps</summary>\nClick Export.\n</details>\n## Next',
      }),
      /Open the menu\.\n<details>\n<summary>Steps<\/summary>\nClick Export\.\n<\/details>/,
    )
    assert.match(
      tryPrompt({
        f: f,
        intent: 'Try: the new button, it is great.\n## How to try it\nClick it.',
      }),
      /Try mode: ui\./,
    )
  },
)

test(
  'template comments are ignored and the folded deslop Intent section can set the mode',
  t => {
    const f = withKinds({
      t: t,
      kinds: [[
        'logic',
        'code',
      ]],
    })
    const template = '## How to try it\n\n<!-- A line "Try: none", "Try: code" or "Try: ui" overrides the default.\nTry: none -->\nOpen settings.\n\n## Evidence\n\n<details>\n<summary>deslop (for agents)</summary>\n\n### Intent\n\nTry: ui\n\n</details>'
    assert.match(
      tryPrompt({
        f: f,
        intent: template,
      }),
      /Try mode: ui\.[\s\S]*How to try this, from the intent:\nOpen settings\./,
    )
    assert.match(
      tryPrompt({
        f: f,
        intent: template.replace(
          '\nTry: ui\n',
          '\n',
        ),
      }),
      /Try mode: code\./,
    )
  },
)

test(
  'the template that init writes does not override the mode until it is filled in',
  t => {
    const f = createScratchRepo({ t: t })
    rmSync(join(
      f.root,
      'deslop.config.json',
    ))
    passed({
      result: f.call({
        args: [
          'init',
          '--command',
          'tests=node check.cjs',
        ],
      }),
    })
    const written = readFileSync(
      join(
        f.root,
        '.github',
        'pull_request_template.md',
      ),
      'utf8',
    )
    f.config.kinds[0].try = 'code'
    f.configure()
    f.commit()
    assert.match(
      tryPrompt({
        f: f,
        intent: written,
      }),
      /Try mode: code\./,
    )
  },
)

test(
  'an unknown try mode is refused before any agent call',
  t => {
    const f = createScratchRepo({ t: t })
    const file = join(
      f.home,
      'intent.md',
    )

    for (const intent of [
      '## How to try this\nTry: open settings',
      'Try: code\n## How to try it\nTry: browser',
    ]) {
      writeFileSync(
        file,
        intent,
      )
      const result = f.call({
        args: [
          'run',
          '--intent',
          file,
          '--reviewer',
          'fixture',
        ],
      })
      failed({
        result: result,
        code: 'USAGE',
      })
      assert.match(
        result.stderr,
        /use Try: none, code or ui/,
      )
    }

    assert.equal(
      f.load().calls.length,
      0,
    )
  },
)
