import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed, failed } from '../../helpers/run-deslop.ts'
import { writeMachineSettings } from '../../helpers/write-machine-settings.ts'

const LAST_PROVIDER_CALLS = -2

const finding = 'work.txt:1 had bad content; fixed\n'

test(
  'providers deny git tools, retain sessions, detect hosted Codex and apply model precedence',
  t => {
    const f = createScratchRepo({ t: t })
    f.env.CODEX_THREAD_ID = 'hosted'
    f.config.kinds[0].try = 'code'
    f.config.reviewerModels = {
      codex: {
        model: 'repo',
        effort: 'high',
      },
    }
    f.configure()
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
      {},
      {
        edit: 'good',
        findings: finding,
      },
    ]
    f.save({ value: s })
    passed({
      result: f.call({
        args: [
          'run',
          '--reviewer-model',
          'run',
        ],
      }),
    })
    const calls = f.load().calls
    assert.ok(calls[0].args.includes('project_doc_max_bytes=0'))
    assert.ok(calls[0].args.includes('features.shell_tool=false'))
    assert.ok(calls[0].args.includes('default_permissions="deslop"'))
    assert.ok(calls[0].args.includes('run'))
    assert.ok(calls[0].args.includes('model_reasoning_effort="high"'))
    assert.ok(calls[1].args.includes('resume'))
    assert.ok(calls[1].args.includes('session-fixture'))
    assert.ok(calls[2].args.includes('features.shell_tool=true'))
    assert.ok(calls[2].args.includes('permissions.deslop.network.enabled=true'))
    assert.ok(calls[2].args.includes('session-fixture'))
    assert.equal(
      calls[0].parent,
      undefined,
    )
    passed({
      result: f.call({
        args: [
          'run',
          '--fresh',
          '--reviewer',
          'claude',
        ],
      }),
    })
    const [
      claude,
      claudeTry,
    ] = f.load().calls.slice(LAST_PROVIDER_CALLS)
    assert.ok(claudeTry.args.includes('Read,Glob,Grep,Edit,Write,Bash'))
    assert.ok(claude.args.includes('Read,Glob,Grep,Edit,Write'))
    assert.ok(claude.args.includes('--session-id'))
    const deny = JSON.parse(claude.args[claude.args.indexOf('--settings') + 1])
      .permissions.deny
    assert.ok(
      deny.includes(
        `Write(/${f.git({
          args: [
            'rev-parse',
            '--path-format=absolute',
            '--git-common-dir',
          ],
        })}/**)`,
      ),
    )
    assert.ok(
      deny.includes(
        `Edit(/${f.git({
          args: [
            'rev-parse',
            '--path-format=absolute',
            '--git-common-dir',
          ],
        })}/**)`,
      ),
    )
    assert.ok(deny.includes('Read(./.deslop/**)'))

    f.config.reviewers.fixture.command = [
      'node',
      '-e',
      'setInterval(() => {}, 1000)',
    ]
    f.config.agentTimeoutMinutes = 0.001
    f.configure()
    f.commit()

    for (const scenario of [
      {
        args: ['run'],
        minutes: 0.001,
        call: 'review',
        setting: 'agentTimeoutMinutes in deslop.config.json',
      },
      {
        args: [
          'clean',
          'work.txt',
        ],
        machine: 0.002,
        minutes: 0.002,
        call: 'clean',
        setting: 'agentTimeoutMinutes in ~/.deslop/settings.json',
      },
      {
        args: [
          'run',
          '--agent-timeout',
          '0.003',
        ],
        machine: 0.002,
        minutes: 0.003,
        call: 'review',
        setting: '--agent-timeout <minutes>',
      },
    ]) {
      writeMachineSettings({
        f: f,
        settings: { agentTimeoutMinutes: scenario.machine },
      })
      const result = f.call({
        args: [
          ...scenario.args,
          '--reviewer',
          'fixture',
        ],
      })
      failed({
        result: result,
        code: 'AGENT_TIMEOUT',
      })
      const record = JSON.parse(readFileSync(
        result.stdout.match(/^details: (.+)$/m)[1],
        'utf8',
      ))
      assert.equal(
        record.verdict,
        'failed',
      )
      assert.equal(
        record.error.code,
        'AGENT_TIMEOUT',
      )
      assert.ok(record.error.message.includes(`${scenario.call} call (fixture) timed out after ${scenario.minutes} minutes`))
      assert.ok(record.error.message.endsWith(`Raise ${scenario.setting}.`))
      assert.ok(result.stdout.includes(record.error.message))
      assert.deepEqual(
        record.commits,
        [],
      )
    }

    for (const minutes of [
      '0',
      '-1',
      'NaN',
      'Infinity',
      '40000',
    ]) {
      const invalid = f.call({
        args: [
          'run',
          '--agent-timeout',
          minutes,
        ],
      })
      failed({
        result: invalid,
        code: 'CONFIG',
      })
      assert.match(
        invalid.stderr,
        /--agent-timeout must be a positive number/,
      )
    }

    delete f.config.agentTimeoutMinutes
    f.config.reviewers.fixture.command = [
      'node',
      '-e',
      `const fs = require('node:fs');
const path = 'deslop.config.json';
const config = JSON.parse(fs.readFileSync(path, 'utf8'));
config.agentTimeoutMinutes = 0.001;
fs.writeFileSync(path, JSON.stringify(config));
console.log(JSON.stringify({ sessionId: 'fix' }));`,
    ]
    f.config.reviewers.fixture.resume = [
      'node',
      '-e',
      'setInterval(() => {}, 1000)',
    ]
    f.configure()
    writeFileSync(
      join(
        f.root,
        'work.txt',
      ),
      'bad',
    )
    f.commit()
    writeMachineSettings({
      f: f,
      settings: {},
    })
    const fixTimeout = f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    })
    failed({
      result: fixTimeout,
      code: 'AGENT_TIMEOUT',
    })
    const record = JSON.parse(readFileSync(
      fixTimeout.stdout.match(/^details: (.+)$/m)[1],
      'utf8',
    ))
    assert.match(
      record.error.message,
      /check-fix 1 call \(fixture\) timed out after 0.001 minutes/,
    )
    assert.ok(fixTimeout.stdout.includes(record.error.message))
  },
)
test(
  'unavailable providers fall back with their own models rather than the primary override',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.reviewers.missing = { command: ['missing-agent'] }
    f.config.reviewerModels = {
      fixture: {
        model: 'fallback-model',
        effort: 'low',
      },
    }
    f.configure()
    f.commit()
    writeMachineSettings({
      f: f,
      settings: {
        reviewer: [
          'missing',
          'fixture',
        ],
      },
    })
    passed({
      result: f.call({
        args: [
          'run',
          '--reviewer-model',
          'primary-model',
          '--reviewer-effort',
          'high',
        ],
      }),
    })
    assert.equal(
      f.load().calls[0].model,
      'fallback-model',
    )
    assert.equal(
      f.load().calls[0].effort,
      'low',
    )
  },
)
test(
  'a Codex failure after edits stops before fallback',
  t => {
    const f = createScratchRepo({ t: t })
    writeFileSync(
      join(
        f.bin,
        'codex',
      ),
      `#!/usr/bin/env node
process.stdin.resume();process.stdin.on('end',()=>{const fs=require('node:fs');fs.writeFileSync('work.txt','partial');fs.appendFileSync(process.env.DESLOP_FINDINGS_FILE,'partial finding\\n');process.exit(1);});
`,
      { mode: 0o755 },
    )
    writeMachineSettings({
      f: f,
      settings: {
        reviewer: [
          'codex',
          'fixture',
        ],
      },
    })
    const result = f.call({ args: ['run'] })
    assert.equal(
      result.status,
      1,
      result.stdout + result.stderr,
    )
    assert.match(
      result.stderr,
      /code: COMMAND/,
    )
    assert.equal(
      f.load().calls.length,
      0,
    )
    assert.equal(
      readFileSync(
        join(
          f.root,
          'work.txt',
        ),
        'utf8',
      ),
      'partial',
    )
    assert.deepEqual(
      f.runs()[0].commits,
      [],
    )
    assert.equal(
      f.runs()[0].findings,
      'partial finding\n',
    )
    assert.equal(
      f.call({ args: ['status'] }).status,
      1,
    )
  },
)
test(
  'nested reviewers do not inherit the Pnyx task identity',
  t => {
    const f = createScratchRepo({ t: t })
    f.env.PNYX_TASK = 'caller-task'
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
      f.load().calls[0].pnyx,
      undefined,
    )
  },
)
