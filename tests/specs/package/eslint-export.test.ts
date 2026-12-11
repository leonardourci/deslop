import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'

test(
  'an installed consumer can spread deslop/eslint and override a rule',
  t => {
    const f = createScratchRepo({ t: t })
    const project = fileURLToPath(new URL(
      '../../..',
      import.meta.url,
    ))
    const packed = spawnSync(
      'npm',
      [
        'pack',
        '--ignore-scripts',
        '--json',
        '--pack-destination',
        f.home,
      ],
      {
        cwd: project,
        encoding: 'utf8',
      },
    )
    assert.equal(
      packed.status,
      0,
      packed.stdout + packed.stderr,
    )
    const archive = JSON.parse(packed.stdout)[0].filename
    const extracted = spawnSync(
      'tar',
      [
        '-xzf',
        join(
          f.home,
          archive,
        ),
        '-C',
        f.home,
      ],
    )
    assert.equal(
      extracted.status,
      0,
      extracted.stderr.toString(),
    )
    const installed = join(
      f.home,
      'node_modules',
      'deslop',
    )
    mkdirSync(join(
      f.home,
      'node_modules',
    ))
    renameSync(
      join(
        f.home,
        'package',
      ),
      installed,
    )
    symlinkSync(
      join(
        project,
        'node_modules',
      ),
      join(
        installed,
        'node_modules',
      ),
      'dir',
    )
    writeFileSync(
      join(
        f.home,
        'consumer.mjs',
      ),
      `
import assert from 'node:assert/strict'
import config, { createConfig } from 'deslop/eslint'
import { ESLint } from ${JSON.stringify(join(
  project,
  'node_modules/eslint/lib/api.js',
))}
assert.ok(Array.isArray(config))
const own = createConfig({root: process.cwd(), config: {comments: 'off'}})
const eslint = new ESLint({overrideConfigFile: true, overrideConfig: [...own, {rules: {'deslop/ascii-names': 'off'}}]})
const [result] = await eslint.lintText('export const $value = 1\\n', {filePath: 'source.ts'})
assert.equal(result.errorCount, 0, JSON.stringify(result.messages))
`,
    )
    const result = spawnSync(
      process.execPath,
      [join(
        f.home,
        'consumer.mjs',
      )],
      {
        cwd: f.root,
        encoding: 'utf8',
      },
    )
    assert.equal(
      result.status,
      0,
      result.stdout + result.stderr,
    )
    const isolated = join(
      f.home,
      'isolated',
    )
    mkdirSync(isolated)
    writeFileSync(
      join(
        f.root,
        'deslop.config.json',
      ),
      '{',
    )
    const factoryConsumer = join(
      f.home,
      'factory-consumer.mjs',
    )
    writeFileSync(factoryConsumer, `
import assert from 'node:assert/strict'
import { createConfig } from 'deslop/eslint/factory'
assert.ok(createConfig({root: process.argv[2]}).length > 0)
`)
    const factory = spawnSync(process.execPath, [
      factoryConsumer,
      isolated,
    ], {
      cwd: f.root,
      encoding: 'utf8',
    })
    assert.equal(
      factory.status,
      0,
      factory.stdout + factory.stderr,
    )
  },
)
