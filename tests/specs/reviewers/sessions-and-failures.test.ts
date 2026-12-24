import type { TestContext } from 'node:test'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { failed, passed } from '../../helpers/run-deslop.ts'
import { writeMachineSettings } from '../../helpers/write-machine-settings.ts'

const node = ({
  script,
  args = [],
}: {
  script: string
  args?: string[]
}) => [
  'node',
  '-e',
  script,
  ...args,
]

function brokenCheck({ t }: { t: TestContext }) {
  const f = createScratchRepo({ t: t })
  writeFileSync(
    join(
      f.root,
      'work.txt',
    ),
    'bad',
  )

  return f
}

test(
  'each custom resume gets the session id the previous call returned',
  t => {
    const f = brokenCheck({ t: t })
    const log = join(
      f.home,
      'ids',
    )
    const script = `const fs=require('node:fs');process.stdin.resume();process.stdin.on('end',()=>{fs.appendFileSync(${JSON.stringify(log)},process.argv[1]+'\\n');fs.appendFileSync(process.env.DESLOP_FINDINGS_FILE,'Review complete: yes, opened: work.txt\\n');fs.appendFileSync('work.txt','!');console.log(JSON.stringify({sessionId:process.argv[1]+'-next'}))})`
    f.config.checkFixAttempts = 2
    f.config.reviewers.fixture = {
      command: node({
        script: script,
        args: ['initial'],
      }),
      resume: node({
        script: script,
        args: ['{sessionId}'],
      }),
    }
    f.configure()
    f.commit()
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
      readFileSync(
        log,
        'utf8',
      ),
      'initial\ninitial-next\ninitial-next-next\n',
    )
  },
)

test(
  'a custom reviewer without a session id is told which commits hold its earlier edits',
  t => {
    const f = brokenCheck({ t: t })
    const log = join(
      f.home,
      'prompts',
    )
    f.config.reviewers.fixture = {
      command: node({ script: `const fs=require('node:fs');let input='';process.stdin.on('data',c=>input+=c);process.stdin.on('end',()=>{fs.appendFileSync(${JSON.stringify(log)},input);fs.appendFileSync(process.env.DESLOP_FINDINGS_FILE,'Review complete: yes, opened: work.txt\\n');fs.appendFileSync('work.txt','!')})` }),
      resume: [
        'unused',
        '{sessionId}',
      ],
    }
    f.configure()
    f.commit()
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
    const [reviewFix] = f.runs()[0].commits
    assert.match(
      readFileSync(
        log,
        'utf8',
      ),
      new RegExp(`prior edits were committed as ${reviewFix}`),
    )
  },
)

test(
  'a hung Claude call ends the run with AGENT_TIMEOUT',
  t => {
    const f = createScratchRepo({ t: t })
    writeFileSync(
      join(
        f.bin,
        'claude',
      ),
      '#!/usr/bin/env node\nprocess.stdin.resume();setInterval(()=>{},1000);',
      { mode: 0o755 },
    )
    failed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'claude',
          '--agent-timeout',
          '0.001',
        ],
      }),
      code: 'AGENT_TIMEOUT',
    })
    assert.equal(
      f.call({ args: ['status'] }).status,
      1,
    )
  },
)

test(
  'a fallback starts from the findings before the failed reviewer; the last failure keeps them and says why',
  t => {
    const f = createScratchRepo({ t: t })
    const reviewed = JSON.stringify(join(
      f.home,
      'reviewed',
    ))
    f.config.reviewers.first = { command: node({ script: `const fs=require('node:fs'),findings=process.env.DESLOP_FINDINGS_FILE;process.stdin.resume();process.stdin.on('end',()=>{if(!fs.existsSync(${reviewed})){fs.writeFileSync(${reviewed},'');fs.appendFileSync(findings,'earlier\\nReview complete: yes, opened: work.txt\\n');fs.appendFileSync('check.cjs','\\n');return}fs.appendFileSync(findings,'discarded\\n');console.log('rate limited');process.exit(1)})` }) }
    f.configure()
    f.commit()
    writeMachineSettings({
      f: f,
      settings: {
        reviewer: [
          'first',
          'fixture',
        ],
      },
    })
    passed({
      result: f.call({
        args: [
          'run',
          '--re-review',
        ],
      }),
    })
    assert.equal(
      f.load().calls[0].findings,
      'earlier\n',
    )
    assert.equal(
      f.runs().at(-1).findings,
      'earlier\n',
    )

    for (const other of [
      'claude',
      'codex',
    ]) {
      rmSync(join(
        f.bin,
        other,
      ))
    }

    const only = f.call({
      args: [
        'run',
        '--fresh',
        '--reviewer',
        'first',
      ],
    })
    failed({
      result: only,
      code: 'REVIEW_UNAVAILABLE',
    })
    assert.match(
      only.stderr,
      /rate limited/,
    )
    assert.equal(
      f.runs().at(-1).findings,
      'discarded\n',
    )
  },
)
