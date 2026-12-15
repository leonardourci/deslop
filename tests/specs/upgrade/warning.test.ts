import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { releaseFixture } from '../../helpers/release-fixture.ts'
import { passed } from '../../helpers/run-deslop.ts'

const current = JSON.parse(readFileSync(
  new URL(
    '../../../package.json',
    import.meta.url,
  ),
  'utf8',
)).version

for (const scenario of [
  {
    name: 'newer release',
    tag: 'v99.0.0',
    warns: true,
  },
  {
    name: 'same version',
    tag: `v${current}`,
    warns: false,
  },
  {
    name: 'older release',
    tag: 'v0.0.1',
    warns: false,
  },
  {
    name: 'network failure',
    mode: 'failure',
    warns: false,
  },
  {
    name: 'HTTP failure',
    mode: 'http-error',
    tag: 'v99.0.0',
    warns: false,
  },
  {
    name: 'invalid response',
    mode: 'invalid',
    warns: false,
  },
  {
    name: 'unfinished response',
    mode: 'slow',
    warns: false,
  },
]) {
  test(`run summary and record handle ${scenario.name}`, t => {
    const f = createScratchRepo({ t })
    releaseFixture({
      f,
      ...scenario,
    })
    const result = f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    })
    passed({ result })
    const warning = f.runs()[0].upgradeWarning
    assert.equal(
      Boolean(warning),
      scenario.warns,
    )

    if (scenario.warns) {
      assert.equal(
        warning,
        `deslop 99.0.0 is available (this repo runs ${current}). Run: deslop upgrade`,
      )
      assert.ok(result.stdout.includes(warning))
    } else {
      assert.doesNotMatch(
        result.stdout + result.stderr,
        /is available|offline|nonsense|HTTP 503/,
      )
    }

    if (scenario.mode === 'slow') {
      assert.ok(existsSync(join(
        f.home,
        'aborted',
      )))
    }

    const request = JSON.parse(readFileSync(
      join(
        f.home,
        'request.json',
      ),
      'utf8',
    ))
    assert.equal(
      request.url,
      'https://api.github.com/repos/leonardourci/deslop/releases/latest',
    )
    assert.deepEqual(
      request.headers,
      { 'Cache-Control': 'no-cache' },
    )
  })
}
