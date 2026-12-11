import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { ESLint } from 'eslint'

import { flatConfig } from '../../../../mops/base/index.ts'

const lint = async ({
  code,
  options = {},
  filePath = 'src/example.ts',
}) => {
  const eslint = new ESLint({
    overrideConfigFile: true,
    overrideConfig: flatConfig(options),
  })
  const [result] = await eslint.lintText(
    code,
    { filePath },
  )

  return result.messages.map(message => message.ruleId)
}

test(
  'base rejects unsafe types, positional APIs, barrels and unapproved comments',
  async () => {
    const code = await readFile(
      new URL(
        './fixtures/invalid.ts.txt',
        import.meta.url,
      ),
      'utf8',
    )
    const rules = await lint({ code })

    for (const rule of [
      '@typescript-eslint/no-explicit-any',
      '@typescript-eslint/no-non-null-assertion',
      'deslop/object-params',
      'deslop/no-barrels',
      'deslop/only-keep-comments',
      'no-console',
    ]) {
      assert.ok(
        rules.includes(rule),
        rule,
      )
    }
  },
)

test(
  'base accepts named APIs, justified comments and external callback signatures',
  async () => {
    const code = await readFile(
      new URL(
        './fixtures/valid.ts.txt',
        import.meta.url,
      ),
      'utf8',
    )

    assert.deepEqual(
      await lint({ code }),
      [],
    )
  },
)

test(
  'explicit facts exempt tools and generated data from their own policies',
  async () => {
    const options = {
      maxLines: 1,
      facts: {
        tools: ['scripts/**'],
        generated: ['generated/**'],
      },
    }

    assert.ok(!(await lint({
      code: 'console.log(1)\n',
      options,
      filePath: 'scripts/tool.ts',
    })).includes('no-console'))
    assert.ok(!(await lint({
      code: '\n\n\n',
      options,
      filePath: 'generated/file.ts',
    })).includes('max-lines'))
  },
)

test(
  'off modes relax comments and logging but never permit suppression directives',
  async () => {
    const options = {
      comments: 'off',
      logging: 'off',
    }

    assert.deepEqual(
      await lint({
        code: '// explanation\nconsole.log(1)\n',
        options,
      }),
      [],
    )
    assert.ok((await lint({
      code: '// eslint-disable no-console\n',
      options,
    })).includes('deslop/no-suppressions'))
  },
)

test(
  'callback contracts accept registered functions without exempting owned APIs',
  async () => {
    const accepted = await lint({
      code: `
import { readFile } from 'node:fs'

function receiver(error: unknown) {
  return error
}

readFile('file', receiver)
export const upper = ['name'].map(receiver)
`,
    })
    const rejected = await lint({
      code: `
const api = { map: (callback: (value: string) => string) => callback('value') }
export const result = api.map(value => value)
`,
    })

    assert.ok(!accepted.includes('deslop/object-params'))
    assert.ok(rejected.includes('deslop/object-params'))
  },
)

test(
  'layout fixes expand entries, arrays and parameters while preserving comments',
  async () => {
    const code = `export const entry = { one: 1, two: 0 }
export const list = [0, 1]
export const wrapped = [(0), (1)]
export function combine(first: string, second: string) { return first + second }
`
    const eslint = new ESLint({
      overrideConfigFile: true,
      overrideConfig: flatConfig(),
      fix: true,
    })
    const [result] = await eslint.lintText(
      code,
      { filePath: 'src/layout.ts' },
    )

    assert.ok(result.output?.includes('one: 1,\n  two: 0,\n}'))
    assert.ok(result.output?.includes('[\n  0,\n  1,\n]'))
    assert.ok(result.output?.includes('[\n  (0),\n  (1),\n]'))
    assert.ok(result.output?.includes('combine(\n  first: string,\n  second: string,\n)'))
    assert.ok(!result.messages.some(message => message.ruleId === 'deslop/entries-on-lines'))
  },
)

test(
  'suppression directives fail in every comment mode, while licenses and type directives survive',
  async () => {
    const cases = [
      'strict',
      'off',
    ].flatMap(comments =>
      [
        'eslint-disable',
        'eslint-enable',
        '@ts-ignore',
        '@ts-nocheck',
      ]
        .map(directive => ({
          comments,
          directive,
        })))

    for (const {
      comments,
      directive,
    } of cases) {
      const rules = await lint({
        code: `// ${directive}\n`,
        options: { comments },
      })

      assert.ok(
        rules.includes('deslop/no-suppressions'),
        directive,
      )
    }

    const rules = await lint({
      code: `/* SPDX-License-Identifier: Apache-2.0 */
// @ts-check
// KEEP: The manual quotes eslint-disable and @ts-ignore as examples.
export const field = 1
`,
    })

    assert.deepEqual(
      rules,
      [],
    )
  },
)

test(
  'all JavaScript and TypeScript extensions receive the base policies',
  async () => {
    for (const extension of [
      'js',
      'jsx',
      'mjs',
      'cjs',
      'ts',
      'tsx',
      'mts',
      'cts',
    ]) {
      const rules = await lint({
        code: 'console.log(1)\n',
        filePath: `src/example.${extension}`,
      })

      assert.ok(
        rules.includes('no-console'),
        extension,
      )
    }
  },
)

test(
  'line limits count comments and blank lines; tests need an explicit tool fact for logging',
  async () => {
    const options = { maxLines: 1 }
    const limited = await lint({
      code: '// KEEP: Context.\n\n',
      options,
    })
    const tests = await lint({
      code: 'console.log(1)\n',
      filePath: 'tests/specs/example.test.ts',
    })

    assert.ok(limited.includes('max-lines'))
    assert.ok(tests.includes('no-console'))
  },
)

test('imported function types and interface implementations keep their external signatures', async () => {
  const rules = await lint({
    code: `
import type { RequestListener } from 'node:http'
import type { Disposable } from 'external-package'

export const listener: RequestListener = (request, response) => response.end(request.url)
export class Resource implements Disposable {
  dispose(reason: string) {
    return reason
  }
}
`,
  })

  assert.ok(!rules.includes('deslop/object-params'))
})

test('base rejects nesting, magic values, late declarations and non-ASCII bindings', async () => {
  const rules = await lint({
    code: `
export function run({ value }: { value: number }) {
  if (value) {
    if (value === 42) {
      return value
    }
  }

  return 0
}
export const café = 1
`,
  })

  for (const rule of [
    'max-depth',
    '@typescript-eslint/no-magic-numbers',
    'deslop/declarations-before-functions',
    'deslop/ascii-names',
  ]) {
    assert.ok(
      rules.includes(rule),
      rule,
    )
  }
})

test('executable hashbangs are preserved as tool directives', async () => {
  assert.deepEqual(
    await lint({ code: '#!/usr/bin/env node\nexport const ready = true\n' }),
    [],
  )
})

test('proof internals and generated output directories are globally ignored', async () => {
  const eslint = new ESLint({
    overrideConfigFile: true,
    overrideConfig: flatConfig(),
  })

  for (const filePath of [
    '.deslop/proof.ts',
    'packages/app/.deslop/proof.ts',
    'dist/output.ts',
    'build/output.js',
    'coverage/report.js',
  ]) {
    const [result] = await eslint.lintText(
      'console.log(1)\n',
      { filePath },
    )

    assert.equal(
      result.errorCount,
      0,
    )
    assert.ok(result.messages.some(message => message.message.includes('ignored')))
  }
})

test('barrel detection follows imported bindings but allows locally defined public exports', async () => {
  const forwarded = await lint({ code: "import { feature } from './feature.js'\n\nexport { feature }\n" })
  const local = await lint({ code: 'const feature = 1\n\nexport { feature }\n' })

  assert.ok(forwarded.includes('deslop/no-barrels'))
  assert.ok(!local.includes('deslop/no-barrels'))
})

test('TypeScript error suppression directives are forbidden in both comment modes', async () => {
  for (const comments of [
    'strict',
    'off',
  ]) {
    const rules = await lint({
      code: '// @ts-expect-error: Hidden type error.\nexport const value = 1\n',
      options: { comments },
    })

    assert.ok(rules.includes('deslop/no-suppressions'))
  }
})

test('ASCII declaration names cover JavaScript and TypeScript symbols without restricting foreign keys', async () => {
  const invalid = await readFile(
    new URL(
      './fixtures/names-invalid.ts.txt',
      import.meta.url,
    ),
    'utf8',
  )
  const valid = await readFile(
    new URL(
      './fixtures/names-valid.ts.txt',
      import.meta.url,
    ),
    'utf8',
  )
  const eslint = new ESLint({
    overrideConfigFile: true,
    overrideConfig: flatConfig(),
  })
  const [result] = await eslint.lintText(
    invalid,
    { filePath: 'src/names.ts' },
  )
  const names = result.messages.filter(message => message.ruleId === 'deslop/ascii-names')

  const invalidBindings = 12

  assert.equal(
    names.length,
    invalidBindings,
  )
  assert.ok(!(await lint({ code: valid })).includes('deslop/ascii-names'))
})

test('type-checker JSDoc and reference directives survive strict comments without admitting prose', async () => {
  const accepted = await lint({
    code: '/** @type {number} */\nexport const value = 1\n',
    filePath: 'src/typed.js',
  })
  const template = await lint({
    code: '/** @template Value */\nexport const value = 1\n',
    filePath: 'src/template.js',
  })
  const reference = await lint({ code: '/// <reference types="node" />\nexport const value = 1\n' })
  const prose = await lint({ code: '/** @param value Description only. */\nexport const value = 1\n' })

  assert.deepEqual(
    accepted,
    [],
  )
  assert.deepEqual(
    template,
    [],
  )
  assert.deepEqual(
    reference,
    [],
  )
  assert.ok(prose.includes('deslop/only-keep-comments'))
})

test(
  'exported functions keep named arguments when also used as collection callbacks',
  async () => {
    const { ESLint: Linter } = await import('eslint')
    const { createConfig: createMopConfig } = await import('../../../../mops/index.ts')
    const assertModule = await import('node:assert/strict')
    const strictAssert: typeof assertModule.default = assertModule.default
    const lint = new Linter({
      overrideConfigFile: true,
      overrideConfig: createMopConfig({ root: process.cwd() }),
    })
    const [result] = await lint.lintText(
      'export const double = value => value + value\nexport const values = [1].map(double)\n',
      { filePath: 'exported-callback.js' },
    )

    strictAssert.deepEqual(
      result.messages.filter(message => message.ruleId === 'deslop/object-params')
        .map(message => message.line),
      [1],
    )
  },
)
