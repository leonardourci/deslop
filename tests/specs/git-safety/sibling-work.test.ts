import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed } from '../../helpers/run-deslop.ts'

test(
  'another worktree committing during checks does not invalidate this checkout',
  t => {
    const f = createScratchRepo({ t: t }),
      peer = join(
        f.home,
        'peer',
      ),
      helper = join(
        f.home,
        'peer-commit.cjs',
      )
    f.git({
      args: [
        'worktree',
        'add',
        '-b',
        'peer',
        peer,
        'main',
      ],
    })
    writeFileSync(
      helper,
      `const fs=require('node:fs'),cp=require('node:child_process');const cwd=${JSON.stringify(peer)};fs.writeFileSync(require('node:path').join(cwd,'peer.txt'),'other worker');cp.execFileSync('git',['add','peer.txt'],{cwd});cp.execFileSync('git',['commit','-m','other worker commit'],{cwd});`,
    )
    f.config.commands.tests = `node ${JSON.stringify(helper)}`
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
    assert.equal(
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
          'peer',
          '-1',
          '--format=%s',
        ],
      }),
      'other worker commit',
    )
    assert.deepEqual(
      f.runs()[0].commits,
      [],
    )
    passed({ result: f.call({ args: ['status'] }) })
  },
)
test(
  'sibling branch config writes during checks do not invalidate this checkout',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.commands.tests = 'git config branch.peer.remote origin'
    f.configure()
    f.commit()
    passed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
    })
  },
)
test(
  'sibling branch config writes during review also survive',
  t => {
    const f = createScratchRepo({ t: t }),
      s = f.load()
    s.actions = [{
      config: [
        'branch.peer.remote',
        'origin',
      ],
    }]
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
  },
)
