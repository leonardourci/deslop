import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed, asked } from '../../helpers/run-deslop.ts'

test(
  'fixes in files the PR touches keep the outside lines they need; new tests are fixes',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.testLayout = { specs: ['**'] }
    f.configure()
    const lines = Array.from(
      { length: 30 },
      (
        _,
        index,
      ) => `line ${index + 1}`,
    )
    writeFileSync(
      join(
        f.root,
        'lib.js',
      ),
      `${lines.join('\n')}\n`,
    )
    writeFileSync(
      join(
        f.root,
        'old.test.js',
      ),
      'existing test\n',
    )
    f.commit()
    f.git({
      args: [
        'switch',
        '-c',
        'feature',
      ],
    })
    lines[14] = 'line 15 changed by the PR'
    writeFileSync(
      join(
        f.root,
        'lib.js',
      ),
      `${lines.join('\n')}\n`,
    )
    f.commit()
    const fixed = [...lines]
    fixed[0] = 'import added by the fix'
    fixed[14] = 'line 15 fixed'
    const s = f.load()
    s.actions = [
      {
        files: {
          'lib.js': `${fixed.join('\n')}\n`,
          'extra.js': 'a new module',
          'lib.test.js': 'a new test',
          'old.test.js': 'existing test\nan added test\n',
        },
      },
    ]
    f.save({ value: s })
    const run = f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
        '--base',
        'change',
      ],
    })
    asked({ result: run })
    assert.match(
      run.stdout,
      /outside PR lines: lib\.js:1/,
    )
    assert.match(
      run.stdout,
      /reverted: extra\.js \(review\): a new file outside the PR is a design choice/,
    )
    assert.equal(
      readFileSync(
        join(
          f.root,
          'lib.js',
        ),
        'utf8',
      ),
      `${fixed.join('\n')}\n`,
    )
    assert.equal(
      existsSync(join(
        f.root,
        'extra.js',
      )),
      false,
    )
    assert.equal(
      readFileSync(
        join(
          f.root,
          'lib.test.js',
        ),
        'utf8',
      ),
      'a new test',
    )
    assert.equal(
      readFileSync(
        join(
          f.root,
          'old.test.js',
        ),
        'utf8',
      ),
      'existing test\nan added test\n',
    )
    assert.deepEqual(
      f.runs().at(-1).outsideLines,
      ['lib.js:1'],
    )
  },
)
test(
  'tests added anywhere in a test file the PR touches are kept',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.testLayout = { specs: ['**'] }
    f.configure()
    const lines = Array.from(
      { length: 30 },
      (
        _,
        index,
      ) => `test line ${index + 1}`,
    )
    writeFileSync(
      join(
        f.root,
        'lib.test.js',
      ),
      `${lines.join('\n')}\n`,
    )
    f.commit()
    f.git({
      args: [
        'switch',
        '-c',
        'feature',
      ],
    })
    lines[0] = 'test line 1 changed by the PR'
    writeFileSync(
      join(
        f.root,
        'lib.test.js',
      ),
      `${lines.join('\n')}\n`,
    )
    f.commit()
    const added = `${lines.join('\n')}\nan added test\n`
    const s = f.load()
    s.actions = [{ files: { 'lib.test.js': added } }]
    f.save({ value: s })
    passed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
          '--base',
          'change',
        ],
      }),
    })
    assert.equal(
      readFileSync(
        join(
          f.root,
          'lib.test.js',
        ),
        'utf8',
      ),
      added,
    )
    assert.equal(
      f.runs().at(-1).reverted,
      undefined,
    )
  },
)
