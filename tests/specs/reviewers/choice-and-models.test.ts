import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { failed, passed } from '../../helpers/run-deslop.ts'
import { writeMachineSettings } from '../../helpers/write-machine-settings.ts'
import { runOnTerminal } from '../../helpers/run-on-terminal.ts'

test(
  'without a flag, setting or hosting agent, deslop asks on a terminal and errors elsewhere',
  t => {
    const f = createScratchRepo({ t: t })
    const refused = f.call({ args: ['run'] })
    failed({
      result: refused,
      code: 'USAGE',
    })
    assert.match(
      refused.stderr,
      /Missing --reviewer/,
    )
    const typed = runOnTerminal({
      f: f,
      options: {
        args: ['run'],
        input: 'fixture\n',
      },
    })
    passed({ result: typed })
    assert.match(
      typed.stdout,
      /Reviewer:/,
    )
    assert.equal(
      f.load().calls.length,
      1,
    )
  },
)

test(
  '--reviewer beats the machine reviewer, and machine model settings beat repo ones per field',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.reviewerModels = {
      fixture: {
        model: 'repo',
        effort: 'high',
      },
    }
    f.configure()
    f.commit()
    writeMachineSettings({
      f: f,
      settings: {
        reviewer: 'codex',
        reviewerModels: { fixture: { model: 'machine' } },
      },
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
    const [call] = f.load().calls
    assert.deepEqual(
      call.args,
      [],
    )
    assert.equal(
      call.model,
      'machine',
    )
    assert.equal(
      call.effort,
      'high',
    )
  },
)
