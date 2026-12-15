import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { releaseFixture } from '../../helpers/release-fixture.ts'
import { failed, passed } from '../../helpers/run-deslop.ts'

for (const manager of [
  'pnpm',
  'npm',
]) {
  test(`upgrade uses ${manager} to change the dev dependency and lockfile without a commit`, t => {
    const f = createScratchRepo({ t })
    releaseFixture({
      f,
      manager,
    })
    const head = f.git({
      args: [
        'rev-parse',
        'HEAD',
      ],
    })
    const result = f.call({ args: ['upgrade'] })
    passed({ result })
    const url = 'https://github.com/leonardourci/deslop/releases/download/v0.4.0/deslop.tgz'
    const args = JSON.parse(readFileSync(
      join(
        f.home,
        'install.json',
      ),
      'utf8',
    ))
    assert.deepEqual(
      args,
      manager === 'pnpm' ? [
        'add',
        '-D',
        url,
      ] : [
        'install',
        '--save-dev',
        '--allow-remote=root',
        url,
      ],
    )
    const manifest = JSON.parse(readFileSync(
      join(
        f.root,
        'package.json',
      ),
      'utf8',
    ))
    assert.equal(
      manifest.devDependencies.deslop,
      url,
    )
    assert.equal(
      readFileSync(
        join(
          f.root,
          manager === 'pnpm' ? 'pnpm-lock.yaml' : 'package-lock.json',
        ),
        'utf8',
      ),
      'updated lockfile',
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
    assert.match(
      result.stdout,
      /Upgraded deslop to 0.4.0/,
    )
  })
}

for (const scenario of [
  {
    name: 'check only',
    args: [
      'upgrade',
      '--check',
    ],
  },
  {
    name: 'already latest',
    tag: 'v0.3.0',
    args: ['upgrade'],
  },
  {
    name: 'installed newer',
    tag: 'v0.2.0',
    args: ['upgrade'],
  },
]) {
  test(`upgrade leaves the repo alone when ${scenario.name}`, t => {
    const f = createScratchRepo({ t })
    releaseFixture({
      f,
      tag: scenario.tag,
    })
    const result = f.call({ args: scenario.args })
    passed({ result })
    assert.match(
      result.stdout,
      /deslop current: 0.3.0; latest:/,
    )
    assert.equal(
      existsSync(join(
        f.home,
        'install.json',
      )),
      false,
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
}

for (const scenario of [
  {
    name: 'network failure',
    mode: 'failure',
  },
  {
    name: 'invalid tag',
    mode: 'invalid',
  },
  {
    name: 'unsupported starting version',
    current: '0.2.0',
  },
]) {
  test(`upgrade refuses ${scenario.name} before changing the repo`, t => {
    const f = createScratchRepo({ t })
    releaseFixture({
      f,
      ...scenario,
    })
    const result = f.call({ args: ['upgrade'] })
    failed({
      result,
      code: 'UPGRADE',
    })
    assert.match(
      result.stderr,
      scenario.current ? /oldest supported version is 0.3.0/ : /Cannot check the latest/,
    )
    assert.equal(
      existsSync(join(
        f.home,
        'install.json',
      )),
      false,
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
}
