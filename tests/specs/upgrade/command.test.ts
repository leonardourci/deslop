import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { releaseFixture } from '../../helpers/release-fixture.ts'
import { failed, passed } from '../../helpers/run-deslop.ts'

for (const {
  manager,
  declared,
} of [
    {
      manager: 'pnpm',
      declared: undefined,
    },
    {
      manager: 'npm',
      declared: undefined,
    },
    {
      manager: 'npm',
      declared: 'npm@11.0.0',
    },
  ]) {
  test(`upgrade uses ${declared ?? manager} to change the dev dependency and lockfile without a commit`, t => {
    const f = createScratchRepo({ t })
    releaseFixture({
      f,
      manager,
      declared,
    })

    if (declared) {
      writeFileSync(
        join(
          f.root,
          'pnpm-lock.yaml',
        ),
        'stale',
      )
      f.commit()
    }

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
    assert.ok(result.stdout.includes(`deslop current: 0.3.0; latest: ${scenario.tag?.slice(1) ?? '0.4.0'}`))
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
    message: /Cannot check the latest/,
  },
  {
    name: 'an HTTP error with a valid release tag in the body',
    mode: 'http-error',
    message: /GitHub returned HTTP 503/,
  },
  {
    name: 'invalid tag',
    mode: 'invalid',
    message: /Cannot check the latest/,
  },
  {
    name: 'a prerelease tag',
    tag: 'v0.4.0-beta.1',
    message: /Cannot check the latest/,
  },
  {
    name: 'an unsupported declared manager',
    declared: 'yarn@4.0.0',
    message: /Unsupported package manager: yarn@4/,
  },
  {
    name: 'an unsupported lockfile alongside a pnpm lockfile',
    manager: 'pnpm',
    unsupportedLock: true,
    message: /this repo uses another lockfile/,
  },
  {
    name: 'a declared but uninstalled dependency',
    uninstalled: true,
    message: /deslop is missing from node_modules/,
  },
  {
    name: 'a missing dev dependency',
    missingDependency: true,
    message: /needs deslop in devDependencies/,
  },
  {
    name: 'unsupported starting version',
    current: '0.2.0',
    message: /oldest supported version is 0.3.0/,
  },
]) {
  test(`upgrade refuses ${scenario.name} before changing the repo`, t => {
    const f = createScratchRepo({ t })
    releaseFixture({
      f,
      ...scenario,
    })

    if (scenario.unsupportedLock) {
      writeFileSync(
        join(
          f.root,
          'yarn.lock',
        ),
        '',
      )
      f.commit()
    }

    if (scenario.uninstalled) {
      unlinkSync(join(
        f.root,
        'node_modules/deslop/package.json',
      ))
    }

    if (scenario.missingDependency) {
      writeFileSync(
        join(
          f.root,
          'package.json',
        ),
        '{}',
      )
      f.commit()
    }

    const result = f.call({ args: ['upgrade'] })
    failed({
      result,
      code: 'UPGRADE',
    })
    assert.match(
      result.stderr,
      scenario.message,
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
