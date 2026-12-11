import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed } from '../../helpers/run-deslop.ts'

const PROOF_PASSES = 2
const CHECKS_WITH_PROOF_PASS = 6

test(
  'lint:fix and generation edits land in separate command-named commits',
  t => {
    const f = createScratchRepo({ t: t })
    writeFileSync(
      join(
        f.bin,
        'pnpm',
      ),
      `#!/usr/bin/env node
const fs=require('node:fs');fs.writeFileSync('work.txt','good');fs.writeFileSync('format.js','formatted');fs.writeFileSync('ignored.log','ignored');`,
      { mode: 0o755 },
    )
    writeFileSync(
      join(
        f.root,
        '.gitignore',
      ),
      'ignored.log\n',
    )
    writeFileSync(
      join(
        f.root,
        'generate.cjs',
      ),
      'require(\'node:fs\').writeFileSync(\'generated.js\',\'generated\')',
    )
    writeFileSync(
      join(
        f.root,
        'work.txt',
      ),
      'bad',
    )
    f.config.commands.format = 'pnpm lint:fix'
    f.config.commands.generate = 'node generate.cjs'
    f.config.kinds[0].commands = [
      'format',
      'generate',
      'tests',
    ]
    f.configure()
    f.commit()
    const r = f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    })
    passed({ result: r })
    const data = f.runs()[0]
    assert.equal(
      data.commits.length,
      PROOF_PASSES,
    )
    assert.equal(
      f.git({
        args: [
          'show',
          '-s',
          '--format=%s',
          data.commits[0],
        ],
      }),
      'deslop: pnpm lint:fix',
    )
    assert.equal(
      f.git({
        args: [
          'show',
          '-s',
          '--format=%s',
          data.commits[1],
        ],
      }),
      'deslop: node generate.cjs',
    )
    assert.deepEqual(
      f
        .git({
          args: [
            'diff-tree',
            '--no-commit-id',
            '--name-only',
            '-r',
            data.commits[0],
          ],
        })
        .split('\n'),
      [
        'format.js',
        'work.txt',
      ],
    )
    assert.equal(
      f.git({
        args: [
          'diff-tree',
          '--no-commit-id',
          '--name-only',
          '-r',
          data.commits[1],
        ],
      }),
      'generated.js',
    )
    assert.equal(
      f.git({
        args: [
          'ls-files',
          'ignored.log',
        ],
      }),
      '',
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
    assert.equal(
      data.checks.length,
      CHECKS_WITH_PROOF_PASS,
    )
    passed({ result: f.call({ args: ['status'] }) })
  },
)

for (const verdict of [
  'always-green',
  'proof-red',
  'proof-green',
]) {
  test(
    `a bounded proof pass handles ${verdict} commands`,
    t => {
      const f = createScratchRepo({ t: t })
      writeFileSync(
        join(
          f.root,
          'counter.txt',
        ),
        '0',
      )
      const exits = {
        'proof-red': 'count===2?1:0',
        'proof-green': 'count===1?1:0',
      }
      const exit = exits[verdict] ?? '0'
      writeFileSync(
        join(
          f.root,
          'churn.cjs',
        ),
        `const fs=require('node:fs');const count=Number(fs.readFileSync('counter.txt'))+1;fs.writeFileSync('counter.txt',String(count));process.exit(${exit})`,
      )
      f.config.commands = { churn: 'node churn.cjs' }
      f.config.kinds[0].commands = ['churn']
      f.config.checkFixAttempts = 0
      f.configure()
      f.commit()
      const r = f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      })
      assert.equal(
        r.status,
        verdict === 'proof-red' ? 1 : 0,
        r.stdout + r.stderr,
      )
      const data = f.runs()[0]
      assert.equal(
        data.commits.length,
        PROOF_PASSES,
      )
      assert.equal(
        data.checks.length,
        PROOF_PASSES,
      )
      assert.equal(
        readFileSync(
          join(
            f.root,
            'counter.txt',
          ),
          'utf8',
        ),
        '2',
      )
      assert.equal(
        f.load().calls.length,
        1,
      )
      assert.match(
        r.stdout,
        /unstable commands: node churn.cjs/,
      )
      assert.equal(
        f.call({ args: ['status'] }).status,
        verdict === 'proof-red' ? 1 : 0,
      )
    },
  )
}

test(
  'check artifacts are committed under the command that created them',
  t => {
    const f = createScratchRepo({ t: t })
    const command = 'node -e "require(\'node:fs\').writeFileSync(\'junit.xml\',\'artifact\')"'
    f.config.commands.tests = command
    f.configure()
    f.commit()
    const head = f.git({
      args: [
        'rev-parse',
        'HEAD',
      ],
    })
    passed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    assert.notEqual(
      f.git({
        args: [
          'rev-parse',
          'HEAD',
        ],
      }),
      head,
    )
    assert.equal(
      f.git({
        args: [
          'log',
          '-1',
          '--format=%s',
        ],
      }),
      `deslop: ${command}`,
    )
    assert.equal(
      f.git({
        args: [
          'ls-files',
          'junit.xml',
        ],
      }),
      'junit.xml',
    )
    passed({ result: f.call({ args: ['status'] }) })
  },
)
