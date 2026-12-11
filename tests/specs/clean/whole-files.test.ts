import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed, failed } from '../../helpers/run-deslop.ts'

const finding = 'work.txt:1 had bad content; fixed\n'

test(
  'clean reviews whole files by path with the same checks, commits and proof as run',
  t => {
    const f = createScratchRepo({ t: t })
    mkdirSync(join(
      f.root,
      'lib',
    ))
    writeFileSync(
      join(
        f.root,
        'lib',
        'old.txt',
      ),
      'old',
    )
    writeFileSync(
      join(
        f.root,
        'lib',
        'old.js',
      ),
      '// existing comment\nexport const count = 1; // inline comment\n',
    )
    writeFileSync(
      join(
        f.root,
        '.gitignore',
      ),
      'lib/*.log\n',
    )
    f.git({
      args: [
        'add',
        '.',
      ],
    })
    f.git({
      args: [
        'commit',
        '-m',
        'add lib',
      ],
    })
    f.git({
      args: [
        'switch',
        'main',
      ],
    })
    failed({
      result: f.call({
        args: [
          'clean',
          'lib',
          '--reviewer',
          'fixture',
        ],
      }),
      code: 'BRANCH',
    })
    f.git({
      args: [
        'switch',
        'change',
      ],
    })
    writeFileSync(
      join(
        f.root,
        'lib',
        'cache.log',
      ),
      'ignored',
    )
    failed({
      result: f.call({
        args: [
          'clean',
          '--reviewer',
          'fixture',
        ],
      }),
      code: 'USAGE',
    })
    failed({
      result: f.call({
        args: [
          'clean',
          '..',
          '--reviewer',
          'fixture',
        ],
      }),
      code: 'USAGE',
    })
    failed({
      result: f.call({
        args: [
          'clean',
          'missing',
          '--reviewer',
          'fixture',
        ],
      }),
      code: 'NO_CHANGES',
    })
    const s = f.load()
    s.actions = [
      {
        files: { 'lib/old.txt': 'tidy' },
        findings: finding,
      },
    ]
    f.save({ value: s })
    const result = spawnSync(
      process.execPath,
      [
        f.cli,
        'clean',
        '.',
        '../base.txt',
        '--reviewer',
        'fixture',
      ],
      {
        cwd: join(
          f.root,
          'lib',
        ),
        env: f.env,
        encoding: 'utf8',
      },
    )
    passed({ result: result })
    const prompt = f.load().calls.at(-1).prompt
    assert.match(
      prompt,
      /Files to review and fix in full[^\n]*\nbase\.txt\nlib\/old\.js\nlib\/old\.txt\nProject root:/,
    )
    assert.match(
      prompt,
      /Comment lines to resolve[^\n]*\nlib\/old\.js:1: \/\/ existing comment\nlib\/old\.js:2: \/\/ inline comment\nResolve each entry/,
    )
    assert.doesNotMatch(
      prompt,
      /diff --git/,
    )
    assert.equal(
      f.git({
        args: [
          'log',
          '-1',
          '--format=%s',
        ],
      }),
      'deslop: fix review findings',
    )
    assert.equal(
      readFileSync(
        join(
          f.root,
          'lib',
          'old.txt',
        ),
        'utf8',
      ),
      'tidy',
    )
    const data = f.runs().at(-1)
    assert.equal(
      data.mode,
      'clean',
    )
    assert.deepEqual(
      data.paths,
      [
        'lib',
        'base.txt',
      ],
    )
    assert.equal(
      data.checks[0].ok,
      true,
    )
    const status = f.call({ args: ['status'] })
    passed({ result: status })
    assert.match(
      status.stdout,
      /scope: deslop clean lib base\.txt/,
    )
  },
)
