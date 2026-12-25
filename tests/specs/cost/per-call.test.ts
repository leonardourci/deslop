import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed } from '../../helpers/run-deslop.ts'
import { writeMachineSettings } from '../../helpers/write-machine-settings.ts'

const INITIAL_CALL_COST = 0.5
const RESUMED_CALL_COST = 0.3
const COST_PRECISION = 1e-9
const COMBINED_CALL_COST = 0.8
const PARTIAL_CALL_COST = 0.65

test(
  'each agent call records its tokens and dollars',
  t => {
    const f = createScratchRepo({ t: t })
    const s = f.load()
    s.actions = [
      {
        edit: 'bad',
        envelope: {
          total_cost_usd: 0.5,
          usage: {
            input_tokens: 10,
            cache_creation_input_tokens: 90,
            cache_read_input_tokens: 400,
            output_tokens: 5,
          },
        },
      },
      {
        edit: 'good',
        envelope: {
          total_cost_usd: 0.8,
          usage: {
            input_tokens: 20,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 500,
            output_tokens: 7,
          },
        },
      },
    ]
    f.save({ value: s })
    const result = f.call({
      args: [
        'run',
        '--reviewer',
        'claude',
      ],
    })
    passed({ result: result })
    const { cost } = f.runs()[0]
    assert.deepEqual(
      cost.calls.map(({
        call,
        tokens,
      }) => [
        call,
        tokens,
      ]),
      [
        [
          'review',
          {
            in: 100,
            cached: 400,
            out: 5,
          },
        ],
        [
          'check-fix 1',
          {
            in: 20,
            cached: 500,
            out: 7,
          },
        ],
      ],
    )
    assert.equal(
      cost.calls[0].usd,
      INITIAL_CALL_COST,
    )
    assert.ok(Math.abs(cost.calls[1].usd - RESUMED_CALL_COST) < COST_PRECISION)
    assert.equal(
      cost.total.usd,
      COMBINED_CALL_COST,
    )
    assert.match(
      result.stdout,
      /cost: 120 in, 900 cached, 12 out, \$0\.80 \(2 calls\)/,
    )
  },
)
test(
  'Codex dollars come from the machine prices table',
  t => {
    const f = createScratchRepo({ t: t })
    writeMachineSettings({
      f: f,
      settings: {
        prices: {
          codex: {
            in: 1,
            cached: 0.1,
            out: 10,
          },
        },
      },
    })
    const s = f.load()
    s.actions = [{
      usage: {
        input_tokens: 1_000_000,
        cached_input_tokens: 400_000,
        output_tokens: 1000,
      },
    }]
    f.save({ value: s })
    passed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'codex',
        ],
      }),
    })
    const { cost } = f.runs()[0]
    assert.deepEqual(
      cost.calls[0].tokens,
      {
        in: 600_000,
        cached: 400_000,
        out: 1000,
      },
    )
    assert.equal(
      cost.total.usd,
      PARTIAL_CALL_COST,
    )
    assert.equal(
      cost.total.partial,
      false,
    )
  },
)

test(
  'a resumed Codex call costs what it added to its session',
  t => {
    const f = createScratchRepo({ t: t })
    writeFileSync(
      join(
        f.root,
        'work.txt',
      ),
      'bad',
    )
    f.commit()
    const s = f.load()
    s.actions = [
      {
        usage: {
          input_tokens: 1000,
          cached_input_tokens: 400,
          output_tokens: 10,
        },
      },
      {
        edit: 'good',
        usage: {
          input_tokens: 2500,
          cached_input_tokens: 1700,
          output_tokens: 30,
        },
      },
    ]
    f.save({ value: s })
    passed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'codex',
        ],
      }),
    })
    assert.deepEqual(
      f.runs()[0].cost.calls.map(({ tokens }) => tokens),
      [
        {
          in: 600,
          cached: 400,
          out: 10,
        },
        {
          in: 200,
          cached: 1300,
          out: 20,
        },
      ],
    )
  },
)
