import type { TestContext } from 'node:test'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed } from '../../helpers/run-deslop.ts'
import { lintFixture, lintCheck } from '../../helpers/enable-fallback-lint.ts'

const EM_DASH_CODE_POINT = 0x2014
const UNUSED_VARIABLE_COUNT = 2
const MULTILINE_OBJECT_START = 3

const multiEntry = {
  'object.js': 'export const pair = { left: 1, right: 2 };',
  'pattern.js': 'const {left, right} = {left: 1, right: 2}; export {left, right};',
  'type.ts': 'export type Pair = { left: number; right: number };',
  'interface.ts': 'export interface Pair { left: number; right: number }',
}

function lintLog({
  t,
  files,
  status,
}: {
  t: TestContext
  files: Record<string, string>
  status: number
}) {
  const f = lintFixture({ t: t })
  f.configure()

  for (const [
    name,
    code,
  ] of Object.entries(files)) {
    writeFileSync(
      join(
        f.root,
        name,
      ),
      code,
    )
  }

  f.commit()
  const result = f.call({
    args: [
      'run',
      '--reviewer',
      'fixture',
    ],
  })
  assert.equal(
    result.status,
    status,
    result.stdout + result.stderr,
  )

  return {
    f,
    log: readFileSync(
      lintCheck({ f: f }).log,
      'utf8',
    ),
  }
}

const messagesUnder = ({
  log,
  name,
}: {
  log: string
  name: string
}) => log.split('\n\n').find(part => part.includes(`/${name}\n`)) ?? ''

test(
  'shipped rules reject multi-entry lines, unused names and em dashes',
  t => {
    const dash = String.fromCharCode(EM_DASH_CODE_POINT)
    const { log } = lintLog({
      t: t,
      files: {
        ...multiEntry,
        'unused.js': "import unused from 'node:fs'; const extra = 1;",
        'words.js': `export const text = '${dash}'; export const template = \`${dash}\`; // ${dash}`,
      },
      status: 1,
    })

    for (const name of Object.keys(multiEntry)) {
      assert.match(
        messagesUnder({
          log: log,
          name: name,
        }),
        /deslop\/entries-on-lines/,
        name,
      )
    }

    assert.equal(
      messagesUnder({
        log: log,
        name: 'unused.js',
      }).match(/no-unused-vars/g).length,
      UNUSED_VARIABLE_COUNT,
    )
    assert.equal(
      messagesUnder({
        log: log,
        name: 'words.js',
      }).match(/deslop\/no-em-dash/g).length,
      MULTILINE_OBJECT_START,
    )
  },
)

test(
  'single-entry objects and TypeScript overloads pass',
  t => {
    const { f } = lintLog({
      t: t,
      files: {
        'one.js': 'export const one = { value: 1 }\n',
        'overload.ts': 'export function value({ x }: { x: string }): string\nexport function value({ x }: { x: number }): number\n\nexport function value({ x }: { x: string | number }) {\n  return x\n}\n',
      },
      status: 0,
    })
    assert.equal(
      lintCheck({ f: f }).ok,
      true,
    )
  },
)

test(
  'eslint --fix with the shipped config splits multi-entry lines',
  t => {
    const f = createScratchRepo({ t: t })

    for (const [
      name,
      code,
    ] of Object.entries(multiEntry)) {
      writeFileSync(
        join(
          f.root,
          name,
        ),
        code,
      )
    }

    const project = fileURLToPath(new URL(
      '../../..',
      import.meta.url,
    ))
    passed({
      result: spawnSync(
        process.execPath,
        [
          join(
            project,
            'node_modules/eslint/bin/eslint.js',
          ),
          '--config',
          join(
            project,
            'eslint/default.config.ts',
          ),
          '--fix',
          ...Object.keys(multiEntry),
        ],
        {
          cwd: f.root,
          encoding: 'utf8',
        },
      ),
    })

    for (const name of Object.keys(multiEntry)) {
      assert.match(
        readFileSync(
          join(
            f.root,
            name,
          ),
          'utf8',
        ),
        /\n\s+left/,
        name,
      )
    }
  },
)
