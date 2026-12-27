import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed } from '../../helpers/run-deslop.ts'

const SECONDS_PER_MINUTE = 60
const MILLISECONDS_PER_SECOND = 1000

test(
  'a GitHub publication outage cannot block local proof and status can retry later',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.publishLocal = true
    f.configure()
    f.commit()
    f.push()
    const s = f.load()
    s.publicationOutage = true
    f.save({ value: s })
    const result = f.call({
      args: [
        'run',
        '--local',
        '--reviewer',
        'fixture',
      ],
    })
    passed({ result: result })
    assert.match(
      result.stdout,
      /proof: local/,
    )
    assert.match(
      result.stdout,
      /status: not published yet/,
    )
    assert.equal(
      f.runs()[0].published,
      false,
    )
    passed({ result: f.call({ args: ['status'] }) })
    assert.equal(
      f.load().github.some(args => args.includes('state=pending')),
      false,
    )
    const recovered = f.load()
    recovered.publicationOutage = false
    f.save({ value: recovered })
    passed({
      result: f.call({
        args: [
          'status',
          '--publish',
        ],
      }),
    })
    assert.ok(f.load().github.some(args => args.includes('state=success')))
  },
)
test(
  'publication outage preserves proof until a red verdict',
  t => {
    const f = createScratchRepo({ t: t })
    f.push()
    passed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    const s = f.load()
    s.publicationOutage = true
    f.save({ value: s })
    passed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    passed({ result: f.call({ args: ['status'] }) })
    assert.equal(
      f.load().calls.length,
      1,
    )
  },
)
test(
  'status publication timeouts preserve successful local proof',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.publishLocal = true
    f.configure()
    f.commit()
    f.push()
    const preloader = join(
      f.home,
      'timeouts.cjs',
    )
    const statusPostLimitMs = SECONDS_PER_MINUTE * MILLISECONDS_PER_SECOND
    writeFileSync(
      preloader,
      `const cp = require('node:child_process'), spawn = cp.spawn;
const now = performance.now.bind(performance);
let elapsed = 0;
performance.now = () => now() + elapsed;
cp.spawn = (command, args, options) => {
  const child = spawn(command, args, options);
  if (command === 'gh' && args.includes('POST') && args.includes('state=success') && args.some(arg => arg.includes('/statuses/'))) {
    child.once('spawn', () => { elapsed += ${statusPostLimitMs}; });
  }
  return child;
};
require('node:module').syncBuiltinESMExports();`,
    )
    f.env.NODE_OPTIONS = `${f.env.NODE_OPTIONS || ''} --require=${preloader}`
    const s = f.load()
    s.publicationHang = true
    f.save({ value: s })
    const r = f.call({
      args: [
        'run',
        '--local',
        '--reviewer',
        'fixture',
      ],
    })
    passed({ result: r })
    assert.match(
      r.stdout,
      /proof: local git note/,
    )
    assert.match(
      f.runs()[0].publicationError,
      /timed out/,
    )
    passed({ result: f.call({ args: ['status'] }) })
    const publication = f.call({
      args: [
        'status',
        '--publish',
      ],
    })
    assert.equal(
      publication.status,
      1,
    )
    assert.match(
      publication.stdout,
      /proof: local git note/,
    )
  },
)
test(
  'red rerun removes a previous note and publishes failure together',
  t => {
    const f = createScratchRepo({ t: t })
    f.push()
    passed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    const s = f.load()
    s.checks = [
      {
        id: 1,
        name: 'Tests',
        status: 'completed',
        conclusion: 'failure',
      },
    ]
    f.save({ value: s })
    assert.equal(
      f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }).status,
      1,
    )
    assert.equal(
      f.call({ args: ['status'] }).status,
      1,
    )
    assert.ok(f.load().github.some(args => args.includes('state=failure')))
    assert.equal(
      f.load().github.some(args => args.includes('state=pending')),
      false,
    )
  },
)
