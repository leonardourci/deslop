import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { spawn } from 'node:child_process'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { until, started } from '../../helpers/watch-detached-run.ts'
import { writeCheckWrapper } from '../../helpers/write-check-wrapper.ts'
import { running } from '../../helpers/is-process-running.ts'

const posix = { skip: process.platform === 'win32' }

test(
  'a detached run survives its caller dying and reports what it reviews, its progress and its verdict in its run file',
  posix,
  async t => {
    const f = createScratchRepo({ t: t })
    const gate = join(
      f.home,
      'gate',
    )
    const s = f.load()
    s.actions = [
      {
        block: gate,
        files: { 'tests/specs/work/new.test.cjs': "require('node:test').test('coverage',()=>require('node:assert/strict').equal(2,2));" },
      },
    ]
    f.save({ value: s })
    const caller = spawn(
      process.execPath,
      [
        '-e',
        `const r=require('node:child_process').spawnSync(process.execPath,${JSON.stringify([
          f.cli,
          'run',
          '--detach',
          '--reviewer',
          'fixture',
        ])},{encoding:'utf8'});process.stdout.end(r.stdout+r.stderr);process.exitCode=r.status??1;if(!process.exitCode)process.stdin.resume()`,
      ],
      {
        cwd: f.root,
        env: f.env,
        detached: true,
      },
    )
    t.after(() => {
      if (caller.exitCode === null && caller.signalCode === null) {
        process.kill(
          -caller.pid,
          'SIGKILL',
        )
      }
    })
    let output = ''

    for await (const chunk of caller.stdout) {
      output += chunk
    }

    const {
      file,
      run,
    } = started({ output: output })
    const { pid } = run()
    t.after(() => {
      if (running({ pid: pid })) {
        process.kill(
          pid,
          'SIGTERM',
        )
      }
    })
    assert.equal(
      run().status,
      'running',
    )
    process.kill(
      -caller.pid,
      'SIGKILL',
    )
    await until({
      directories: [
        f.home,
        dirname(file),
      ],
      signal: t.signal,
      condition: () => {
        assert.equal(
          run().status,
          'running',
          JSON.stringify(run()),
        )

        return existsSync(`${gate}.ready`)
      },
    })
    assert.equal(
      run().step,
      'review',
    )
    const commit = () => f.git({
      args: [
        'rev-parse',
        'HEAD',
      ],
    }).trim()
    const reviewed = commit()
    assert.deepEqual(
      [
        run().version,
        run().branch,
        run().head,
      ],
      [
        f.call({ args: ['--version'] }).stdout.trim(),
        f.git({
          args: [
            'branch',
            '--show-current',
          ],
        }).trim(),
        reviewed,
      ],
    )
    const competing = f.call({
      args: [
        'run',
        '--detach',
        '--reviewer',
        'fixture',
      ],
    })
    assert.notEqual(
      competing.status,
      0,
    )
    assert.match(
      competing.stderr,
      /RUN_IN_PROGRESS/,
    )
    assert.match(
      f.call({ args: ['status'] }).stdout,
      new RegExp(
        `^run: running at review, ${run().id}\\nrun file: ${file}$`,
        'm',
      ),
    )
    writeFileSync(
      gate,
      '',
    )
    await until({
      directories: [dirname(file)],
      signal: t.signal,
      condition: () => run().status !== 'running',
    })
    assert.equal(
      run().status,
      'passed',
    )
    assert.notEqual(
      commit(),
      reviewed,
    )
    assert.equal(
      run().head,
      commit(),
    )
    assert.equal(
      f.runs()[0].verdict,
      'passed',
    )
    assert.equal(
      run().record.endsWith('.json'),
      true,
    )
    const status = f.call({ args: ['status'] })
    assert.equal(
      status.status,
      0,
      status.stdout + status.stderr,
    )
    assert.match(
      status.stdout,
      /^run: passed at proof, /m,
    )
  },
)

for (const mode of [
  'direct',
  'wrapped',
  'queued',
]) {
  test(
    `stop ends a ${mode} check and its children: no repair call, no proof, lock released`,
    posix,
    async t => {
      const f = createScratchRepo({ t: t })

      if (mode === 'wrapped') {
        writeCheckWrapper({
          path: join(
            f.home,
            '.othrys',
            'runtime',
            'heavy-run',
          ),
        })
      }

      const gate = join(
        f.home,
        'gate',
      )

      if (mode === 'queued') {
        const wrapper = join(
          f.home,
          'queued-wrapper',
        )
        f.env.DESLOP_CHECK_WRAPPER = wrapper
        writeFileSync(
          wrapper,
          `#!/usr/bin/env node
const fs = require('node:fs')
const gate = ${JSON.stringify(gate)}
if (fs.existsSync(gate)) {
  const [, , , , command, ...args] = process.argv
  const result = require('node:child_process').spawnSync(command, args, { stdio: 'inherit' })
  process.exitCode = result.status ?? 1
} else {
  fs.writeFileSync(gate + '.pid', String(process.pid))
  fs.renameSync(gate + '.pid', gate + '.ready')
  setInterval(() => {}, 1000)
}
`,
          { mode: 0o755 },
        )
      }

      writeFileSync(
        join(
          f.root,
          'check.cjs',
        ),
        `const fs=require('node:fs');
const gate=${JSON.stringify(gate)};
if(fs.existsSync(gate))process.exit(0);
const child=require('node:child_process').spawn(process.execPath,['-e',"process.on('SIGTERM',()=>{});require('node:fs').writeFileSync(process.argv[1],String(process.pid));setInterval(()=>{},1000)",gate+'.child'],{stdio:'inherit'});
while(!fs.existsSync(gate+'.child')||!fs.readFileSync(gate+'.child','utf8'))Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20);
fs.writeFileSync(gate+'.pid',String(process.pid));
fs.renameSync(gate+'.pid',gate+'.ready');
setInterval(()=>{if(fs.existsSync(gate))process.exit(0)},20)`,
      )
      f.commit()
      const detached = f.call({
        args: [
          'run',
          '--detach',
          '--reviewer',
          'fixture',
        ],
      })
      assert.equal(
        detached.status,
        0,
        detached.stdout + detached.stderr,
      )
      const {
        file,
        run,
      } = started({ output: detached.stdout })
      const { pid } = run()
      t.after(() => {
        if (running({ pid: pid })) {
          process.kill(
            pid,
            'SIGTERM',
          )
        }
      })
      await until({
        directories: [
          f.home,
          dirname(file),
        ],
        signal: t.signal,
        condition: () => {
          assert.equal(
            run().status,
            'running',
            JSON.stringify(run()),
          )

          return existsSync(`${gate}.ready`)
        },
      })
      const check = Number(readFileSync(
        `${gate}.ready`,
        'utf8',
      ))
      assert.equal(
        run().step,
        'checks',
      )
      const stopped = f.call({ args: ['stop'] })
      assert.equal(
        stopped.status,
        0,
        stopped.stdout + stopped.stderr,
      )
      assert.match(
        stopped.stdout,
        new RegExp(`^run: stopped at checks, ${run().id}`),
      )
      assert.equal(
        running({ pid: check }),
        false,
      )

      if (mode === 'queued') {
        assert.equal(
          existsSync(`${gate}.child`),
          false,
        )
      } else {
        assert.equal(
          running({
            pid: Number(readFileSync(
              `${gate}.child`,
              'utf8',
            )),
          }),
          false,
        )
      }

      assert.equal(
        run().error.code,
        'STOPPED',
      )
      assert.equal(
        f.runs()[0].verdict,
        'stopped',
      )
      assert.equal(
        f.load().calls.length,
        1,
      )
      assert.equal(
        f.git({
          args: [
            'notes',
            '--ref=deslop',
            'list',
          ],
        }),
        '',
      )
      assert.equal(
        f.call({ args: ['stop'] }).stdout.trim(),
        'run: none in progress',
      )
      writeFileSync(
        gate,
        '',
      )
      const rerun = f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      })
      assert.equal(
        rerun.status,
        0,
        rerun.stdout + rerun.stderr,
      )
    },
  )
}

test(
  'a detached run that cannot start reports why and leaves no run behind',
  t => {
    const f = createScratchRepo({ t: t })
    const missing = f.call({
      args: [
        'run',
        '--detach',
        '--reviewer',
        'missing',
      ],
    })
    assert.notEqual(
      missing.status,
      0,
    )
    assert.match(
      missing.stderr,
      /missing/,
    )
    unlinkSync(join(
      f.bin,
      'codex',
    ))
    const uninstalled = f.call({
      args: [
        'run',
        '--detach',
        '--reviewer',
        'codex',
      ],
    })
    assert.notEqual(
      uninstalled.status,
      0,
    )
    assert.match(
      uninstalled.stderr,
      /No executable reviewer found for: codex/,
    )
    assert.match(
      f.call({ args: ['status'] }).stdout,
      /^run: none$/m,
    )

    const missingIntent = f.call({
      args: [
        'run',
        '--detach',
        '--reviewer',
        'fixture',
        '--intent',
        'missing-intent.md',
      ],
    })
    assert.notEqual(
      missingIntent.status,
      0,
    )
    assert.match(
      missingIntent.stderr,
      /Cannot read --intent file/,
    )
    assert.match(
      f.call({ args: ['status'] }).stdout,
      /^run: none$/m,
    )

    writeFileSync(
      join(
        f.root,
        'untracked',
      ),
      'dirty',
    )
    const result = f.call({
      args: [
        'run',
        '--detach',
        '--reviewer',
        'fixture',
      ],
    })
    assert.notEqual(
      result.status,
      0,
    )
    assert.equal(
      result.stderr.trim(),
      'commit or stash your changes first',
    )
    assert.match(
      f.call({ args: ['status'] }).stdout,
      /^run: none$/m,
    )
  },
)
