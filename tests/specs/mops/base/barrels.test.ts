import assert from 'node:assert/strict'
import test from 'node:test'
import { ESLint } from 'eslint'
import { createConfig } from '../../../../mops/index.ts'

test('rejects forwarding an import as the default export', async () => {
  const cwd = process.cwd()
  const eslint = new ESLint({
    cwd,
    overrideConfigFile: true,
    overrideConfig: createConfig({
      root: cwd,
      config: {},
      facts: {},
    }),
  })
  const [forwarded] = await eslint.lintText("import value from './value.js'\n\nexport default value\n")
  const [local] = await eslint.lintText('const value = true\n\nexport default value\n')

  assert.ok(forwarded.messages.some(message => message.ruleId === 'deslop/no-barrels'))
  assert.equal(
    local.errorCount,
    0,
  )
})
