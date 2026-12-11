import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { ESLint } from 'eslint'
import { createConfig } from '../../../../mops/index.ts'

test(
  'the public factory applies base rules and honors explicit settings',
  async t => {
    const root = mkdtempSync(join(
      tmpdir(),
      'deslop-engine-',
    ))
    t.after(() => rmSync(
      root,
      {
        recursive: true,
        force: true,
      },
    ))

    const lint = async ({ config = {} } = {}) => {
      const eslint = new ESLint({
        cwd: root,
        overrideConfigFile: true,
        overrideConfig: createConfig({
          root,
          config,
        }),
      })
      const [result] = await eslint.lintText(
        'const unused = 1;\n',
        { filePath: 'app.js' },
      )

      return result.messages
    }

    assert.ok((await lint()).some(({ ruleId }) => ruleId === 'no-unused-vars'))
    assert.deepEqual(
      await lint({ config: { mops: { base: 'off' } } }),
      [],
    )
    writeFileSync(
      join(
        root,
        'deslop.config.json',
      ),
      '{"mops":{"base":"off"}}',
    )
    assert.equal(
      createConfig({ root }).length,
      0,
    )
    assert.ok(createConfig({
      root,
      config: {},
    }).length > 0)
  },
)

test(
  'invalid configuration and facts fail closed',
  t => {
    const root = mkdtempSync(join(
      tmpdir(),
      'deslop-engine-',
    ))
    t.after(() => rmSync(
      root,
      {
        recursive: true,
        force: true,
      },
    ))
    assert.throws(
      () => createConfig({
        root,
        config: { mops: { react: 'on' } },
      }),
      /Unknown mop/,
    )
    assert.throws(
      () => createConfig({
        root,
        config: { maxLines: 0 },
      }),
      /maxLines/,
    )
    assert.throws(
      () => createConfig({
        root,
        facts: { generated: [false] } as never,
      }),
      /generated/,
    )
    writeFileSync(
      join(
        root,
        'deslop.config.json',
      ),
      '{"facts":{"rules":{}}}',
    )
    assert.throws(
      () => createConfig({ root }),
      /Unsupported facts/,
    )
    writeFileSync(
      join(
        root,
        'deslop.config.json',
      ),
      '{',
    )
    assert.throws(
      () => createConfig({ root }),
      /Cannot read/,
    )
  },
)

test('JSON arrays cannot coerce mop or policy modes into valid settings', t => {
  const root = mkdtempSync(join(
    tmpdir(),
    'deslop-invalid-modes-',
  ))
  t.after(() => rmSync(
    root,
    {
      recursive: true,
      force: true,
    },
  ))
  const invalid = [
    '{"mops":{"base":["off"]}}',
    '{"comments":["strict"]}',
    '{"logging":["app"]}',
  ]
  invalid.forEach(text => {
    writeFileSync(
      join(
        root,
        'deslop.config.json',
      ),
      text,
    )
    assert.throws(
      () => createConfig({ root }),
      /must be|must map/,
    )
  })
})

test('one config supplies facts and explicit factory facts replace them', async t => {
  const root = mkdtempSync(join(
    tmpdir(),
    'deslop-config-facts-',
  ))
  t.after(() => rmSync(
    root,
    {
      recursive: true,
      force: true,
    },
  ))
  writeFileSync(join(
    root,
    'deslop.config.json',
  ), JSON.stringify({
    maxLines: 1,
    facts: {
      tools: ['cli.js'],
      data: ['data.js'],
    },
  }))

  const lint = async ({ facts }: {
    facts?: {
      tools?: string[]
      data?: string[]
    }
  } = {}) => {
    const eslint = new ESLint({
      cwd: root,
      overrideConfigFile: true,
      overrideConfig: createConfig({
        root,
        facts,
      }),
    })
    const [tool] = await eslint.lintText(
      "console.log('ready')\n",
      { filePath: 'cli.js' },
    )
    const [data] = await eslint.lintText(
      'export const first = 0\nexport const second = 1\n',
      { filePath: 'data.js' },
    )

    return {
      tool,
      data,
    }
  }

  const fromConfig = await lint()
  assert.equal(
    fromConfig.tool.errorCount,
    0,
    JSON.stringify(fromConfig.tool.messages),
  )
  assert.equal(
    fromConfig.data.errorCount,
    0,
    JSON.stringify(fromConfig.data.messages),
  )
  const overridden = await lint({ facts: {} })
  assert.ok(overridden.tool.messages.some(({ ruleId })=>ruleId === 'no-console'))
  assert.ok(overridden.data.messages.some(({ ruleId })=>ruleId === 'max-lines'))
})
