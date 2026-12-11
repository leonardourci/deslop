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
        'deslop.facts.json',
      ),
      '{"rules":{}}',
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
