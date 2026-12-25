import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed } from '../../helpers/run-deslop.ts'

const finding = 'work.txt:1 had bad content; fixed\n'

test(
  'removing a file introduced by an earlier fix retains its required checks',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.commands.extra = 'node -e "process.exit(1)"'
    f.config.checkFixAttempts = 1
    f.config.kinds = [
      {
        name: 'extra',
        match: ['extra.test.txt'],
        commands: ['extra'],
        checks: [],
      },
      {
        name: 'other',
        match: ['**'],
        commands: [],
        checks: [],
      },
    ]
    f.config.reviewers.fixture = {
      command: [
        'node',
        '-e',
        `
    const fs = require('node:fs');
    process.stdin.resume();
    process.stdin.on('end', () => {
      if (fs.existsSync('extra.test.txt')) fs.unlinkSync('extra.test.txt');
      else fs.writeFileSync('extra.test.txt', 'introduced by review');
      fs.appendFileSync(process.env.DESLOP_FINDINGS_FILE, 'Review complete: yes, opened: work.txt\\n');
      console.log('done');
    });
  `,
      ],
    }
    f.configure()
    f.commit()
    const result = f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    })
    assert.equal(
      result.status,
      1,
      result.stdout + result.stderr,
    )
    const data = f.runs()[0]
    assert.deepEqual(
      data.checks.map(check => check.name),
      [
        'extra',
        'extra',
      ],
    )
    assert.ok(data.checks.every(check => !check.ok))
    assert.equal(
      existsSync(join(
        f.root,
        'extra.test.txt',
      )),
      false,
    )
    assert.equal(
      f.call({ args: ['status'] }).status,
      1,
    )
  },
)
test(
  'reverting a changed file during review retains its required checks',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.kinds = [
      {
        name: 'work',
        match: ['work.txt'],
        commands: ['tests'],
        checks: ['Tests'],
      },
      {
        name: 'other',
        match: ['**'],
        commands: [],
        checks: [],
      },
    ]
    f.configure()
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
        'configure kinds',
      ],
    })
    f.git({
      args: [
        'branch',
        'review-base',
      ],
    })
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
        edit: 'good',
        findings: finding,
      },
    ]
    f.save({ value: s })
    passed({
      result: f.call({
        args: [
          'run',
          '--base',
          'review-base',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    assert.equal(
      f.runs()[0].checks.length,
      1,
    )
    assert.equal(
      f.runs()[0].checks[0].name,
      'tests',
    )
    assert.equal(
      f.runs()[0].checks[0].ok,
      true,
    )
  },
)
test(
  'command-generated files add their required checks before proof',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.commands = {
      generate: 'node -e "require(\'node:fs\').writeFileSync(\'generated.js\',\'generated\')"',
      generated: 'node -e "process.exit(1)"',
    }
    f.config.kinds = [
      {
        name: 'generated',
        match: ['generated.js'],
        commands: ['generated'],
        checks: [],
      },
      {
        name: 'other',
        match: ['**'],
        commands: ['generate'],
        checks: [],
      },
    ]
    f.config.checkFixAttempts = 0
    f.configure()
    f.commit()
    const result = f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    })
    assert.equal(
      result.status,
      1,
      result.stdout + result.stderr,
    )
    const data = f.runs()[0]
    assert.ok(
      data.checks.some(check => check.name === 'generated' && !check.ok),
    )
    assert.equal(
      f.call({ args: ['status'] }).status,
      1,
    )
    assert.equal(
      f.load().calls.length,
      1,
    )
  },
)
test(
  'initial review config edits determine the checks used for proof',
  t => {
    const f = createScratchRepo({ t: t })
    const config = JSON.parse(JSON.stringify(f.config))
    config.commands.tests = 'node -e "process.exit(1)"'
    config.checkFixAttempts = 0
    const state = f.load()
    state.actions = [{ files: { 'deslop.config.json': JSON.stringify(config) } }]
    f.save({ value: state })
    const result = f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    })
    assert.equal(
      result.status,
      1,
      result.stdout + result.stderr,
    )
    assert.equal(
      f.runs()[0].checks[0].ok,
      false,
    )
    assert.equal(
      f.call({ args: ['status'] }).status,
      1,
    )
  },
)
test(
  'commands that enable required CI cannot receive stale local proof',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.commands.configure = 'node -e "const fs=require(\'node:fs\');const c=JSON.parse(fs.readFileSync(\'deslop.config.json\'));c.kinds[0].ciRequired=true;fs.writeFileSync(\'deslop.config.json\',JSON.stringify(c))"'
    f.config.kinds[0].commands = [
      'configure',
      'tests',
    ]
    f.configure()
    f.commit()
    const r = f.call({
      args: [
        'run',
        '--local',
        '--reviewer',
        'fixture',
      ],
    })
    assert.equal(
      r.status,
      1,
      r.stdout + r.stderr,
    )
    assert.match(
      r.stderr,
      /CI_REQUIRED/,
    )
    assert.equal(
      f.call({ args: ['status'] }).status,
      1,
    )
  },
)
test(
  'a command cannot keep proof after replacing a selected command with a failing definition',
  t => {
    const f = createScratchRepo({ t: t })
    f.config.commands.configure = 'node -e "const fs=require(\'node:fs\');const c=JSON.parse(fs.readFileSync(\'deslop.config.json\'));c.commands.tests=\'node -e \\"process.exit(1)\\"\';fs.writeFileSync(\'deslop.config.json\',JSON.stringify(c))"'
    f.config.kinds[0].commands = [
      'configure',
      'tests',
    ]
    f.config.checkFixAttempts = 0
    f.configure()
    f.commit()
    const result = f.call({
      args: [
        'run',
        '--local',
        '--reviewer',
        'fixture',
      ],
    })
    assert.equal(
      result.status,
      1,
      result.stdout + result.stderr,
    )
    assert.ok(f.runs()[0].checks.some(check => check.name === 'tests' && !check.ok))
    assert.equal(
      f.call({ args: ['status'] }).status,
      1,
    )
  },
)
