import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { answer } from '../../helpers/answer-question.ts'
import { passed, asked } from '../../helpers/run-deslop.ts'

const IMPORT_END = 2
const OTHER_IMPORT = 4
const EARLY_LINE = 8
const BRANCH_LINE = 15
const LATE_LINE = 30
const FIXED_NEIGHBOUR = 17
const OLD_NEIGHBOUR = 18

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
test(
  'a check fix keeps the lines of the branch and added imports, and asks about the rest',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.commands.tests = 'node -e "process.exit(require(\'node:fs\').readFileSync(\'lib.js\', \'utf8\').includes(\'broken\') ? 1 : 0)"'
    f.configure()
    const lines = [
      'import {',
      '  first,',
      '} from \'./first.js\'',
      'import { foo } from \'./foo.js\'',
      ...Array.from(
        { length: 30 },
        (
          _,
          index,
        ) => `old(${index})`,
      ),
    ]
    const file = join(
      f.root,
      'lib.js',
    )
    const write = ({ content }: { content: string[] }) => writeFileSync(
      file,
      `${content.join('\n')}\n`,
    )
    const read = () => readFileSync(
      file,
      'utf8',
    ).replace(/\n$/, '')
      .split('\n')
    write({ content: lines })
    f.commit()
    f.git({
      args: [
        'switch',
        '-c',
        'feature',
      ],
    })
    write({
      content: lines.with(
        BRANCH_LINE,
        'broken()',
      ),
    })
    f.commit()
    const kept = lines.with(
      BRANCH_LINE,
      'fixed()',
    ).toSpliced(
      IMPORT_END,
      0,
      '  second,',
    )
      .with(FIXED_NEIGHBOUR, 'fixed(adjacent)')
    const cleaned = kept.with(
      OTHER_IMPORT,
      'import { foobar } from \'./foo.js\'',
    ).with(
      EARLY_LINE,
      'tidied(early)',
    )
      .with(
        LATE_LINE,
        'tidied(late)',
      )
      .with(OLD_NEIGHBOUR, 'tidied(adjacent)')
      .with(kept.length - 1, 'tidied(final)   ')
    f.save({
      value: {
        ...f.load(),
        actions: [
          {},
          { files: { 'lib.js': `${cleaned.join('\n')}\n` } },
        ],
      },
    })
    const args = [
      '--reviewer',
      'fixture',
      '--base',
      'change',
    ]
    const result = f.call({
      args: [
        'run',
        ...args,
      ],
    })
    asked({ result })
    assert.deepEqual(
      read(),
      kept,
    )
    assert.match(
      result.stdout,
      /reverted: lib\.js \(check-fix 1\): a check fix changes only the lines the PR changed; Q1/,
    )
    answer({
      f,
      number: 1,
      text: 'apply',
    })
    passed({
      result: f.call({
        args: [
          'answer',
          ...args,
        ],
      }),
    })
    assert.deepEqual(
      read(),
      cleaned,
    )
  },
)

test(
  'a reverted edit beside blank lines is saved whole, so apply works',
  t => {
    const f = createScratchRepo({ t: t })
    const file = join(
      f.root,
      'other.js',
    )
    f.git({
      args: [
        'switch',
        'main',
      ],
    })
    writeFileSync(
      file,
      'old()\n\n\n\nend()\n',
    )
    f.commit()
    f.git({
      args: [
        'switch',
        'change',
      ],
    })
    f.git({
      args: [
        'rebase',
        'main',
      ],
    })
    f.save({
      value: {
        ...f.load(),
        actions: [{ files: { 'other.js': 'tidied()\n\n\n\nend()\n' } }],
      },
    })
    asked({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    answer({
      f,
      number: 1,
      text: 'apply',
    })
    passed({
      result: f.call({
        args: [
          'answer',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    assert.equal(
      readFileSync(
        file,
        'utf8',
      ),
      'tidied()\n\n\n\nend()\n',
    )
    assert.equal(
      f.load().calls.length,
      1,
    )
  },
)
