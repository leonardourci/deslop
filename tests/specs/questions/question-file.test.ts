import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { asked } from '../../helpers/run-deslop.ts'
import { answer } from '../../helpers/answer-question.ts'

test(
  'a multi-line answer reaches the agent whole, even lines that look like the file format',
  t => {
    const f = createScratchRepo({ t: t })
    const s = f.load()
    s.actions = [
      { findings: 'Question [later] check.cjs:1: Keep it?\n' },
      { files: { 'check.cjs': '\n' } },
    ]
    f.save({ value: s })
    asked({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    const text = 'Change it so:\nOptions: are part of my answer\n## Notes\nstill mine'
    answer({
      f: f,
      number: 1,
      text: text,
    })
    f.call({
      args: [
        'answer',
        '--reviewer',
        'fixture',
      ],
    })
    assert.ok(
      f.load().calls[1].prompt.includes(`Owner's answer: ${text}`),
      f.load().calls[1].prompt,
    )
  },
)
