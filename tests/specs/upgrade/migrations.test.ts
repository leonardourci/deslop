import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { releaseFixture } from '../../helpers/release-fixture.ts'
import { passed } from '../../helpers/run-deslop.ts'

const fakeMigrations = `
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
export const oldestVersion = '0.3.0'
function rename(from, to) {
  return ({ root }) => {
    const file = join(root, 'repo-config.json')
    const config = JSON.parse(readFileSync(file, 'utf8'))
    if (!(from in config)) return []
    config[to] = config[from]
    delete config[from]
    writeFileSync(file, JSON.stringify(config))
    return [from + ' -> ' + to]
  }
}
export const migrations = [
  { version: '0.4.0', run: rename('middle', 'newKey') },
  { version: '0.3.0', run: () => { throw new Error('starting version must be excluded') } },
  { version: '0.3.1', run: rename('oldKey', 'middle') },
  { version: '0.5.0', run: () => { throw new Error('future version must be excluded') } },
]
`

test('upgrade runs the target release migrations in version order and they can be repeated safely', t => {
  const f = createScratchRepo({ t })
  releaseFixture({
    f,
    migrations: fakeMigrations,
  })
  const file = join(
    f.root,
    'repo-config.json',
  )
  writeFileSync(
    file,
    JSON.stringify({ oldKey: 'kept' }),
  )
  f.commit()
  const result = f.call({ args: ['upgrade'] })
  passed({ result })
  assert.deepEqual(
    JSON.parse(readFileSync(
      file,
      'utf8',
    )),
    { newKey: 'kept' },
  )
  assert.match(
    result.stdout,
    /migration 0.3.1: oldKey -> middle[\s\S]*migration 0.4.0: middle -> newKey/,
  )
  const repeated = spawnSync(
    process.execPath,
    [
      join(
        f.root,
        'node_modules/deslop/bin/migrate.js',
      ),
      f.root,
      '0.3.0',
      '0.4.0',
    ],
    {
      env: f.env,
      encoding: 'utf8',
    },
  )
  assert.equal(
    repeated.status,
    0,
    repeated.stderr,
  )
  assert.match(
    repeated.stdout,
    /migration 0.3.1: no changes[\s\S]*migration 0.4.0: no changes/,
  )
  assert.deepEqual(
    JSON.parse(readFileSync(
      file,
      'utf8',
    )),
    { newKey: 'kept' },
  )
})

test('a failed install does not run migrations', t => {
  const f = createScratchRepo({ t })
  releaseFixture({
    f,
    migrations: fakeMigrations,
  })
  f.env.FAIL_INSTALL = '1'
  const result = f.call({ args: ['upgrade'] })
  assert.notEqual(
    result.status,
    0,
  )
  assert.equal(
    existsSync(join(
      f.root,
      'repo-config.json',
    )),
    false,
  )
  assert.doesNotMatch(
    result.stdout,
    /migration/,
  )
  assert.equal(
    f.git({
      args: [
        'status',
        '--porcelain',
      ],
    }),
    '',
  )
})

test('migration failures stop the upgrade and name how to retry without making a commit', t => {
  const f = createScratchRepo({ t })
  releaseFixture({
    f,
    migrations: fakeMigrations.replace(
      "rename('middle', 'newKey')",
      "() => { throw new Error('cannot migrate config') }",
    ),
  })
  writeFileSync(
    join(
      f.root,
      'repo-config.json',
    ),
    JSON.stringify({ oldKey: 'kept' }),
  )
  f.commit()
  const head = f.git({
    args: [
      'rev-parse',
      'HEAD',
    ],
  })
  const result = f.call({ args: ['upgrade'] })
  assert.notEqual(
    result.status,
    0,
  )
  assert.match(
    result.stderr,
    /Migration failed:[\s\S]*correct the problem and rerun/,
  )
  assert.match(
    result.stdout,
    /migration 0.3.1: oldKey -> middle/,
  )
  assert.deepEqual(
    JSON.parse(readFileSync(
      join(
        f.root,
        'repo-config.json',
      ),
      'utf8',
    )),
    { middle: 'kept' },
  )
  assert.doesNotMatch(
    result.stdout,
    /Upgraded deslop/,
  )
  assert.equal(
    f.git({
      args: [
        'rev-parse',
        'HEAD',
      ],
    }),
    head,
  )
})
