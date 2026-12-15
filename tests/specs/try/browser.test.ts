import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { writeFakeBrowser } from '../../helpers/fake-browser.ts'
import { running } from '../../helpers/is-process-running.ts'
import { failed, passed } from '../../helpers/run-deslop.ts'

const realCodex = process.env.PATH.split(delimiter)
  .map(path => join(
    path,
    'codex',
  ))
  .find(path => {
    try {
      execFileSync(
        path,
        [
          'sandbox',
          '--help',
        ],
        { stdio: 'ignore' },
      )

      return true
    } catch {
      return false
    }
  })

function uiRepo({ t }: { t: Parameters<typeof createScratchRepo>[0]['t'] }) {
  const f = createScratchRepo({ t: t })
  const browser = writeFakeBrowser({ home: f.home })
  f.config.kinds[0].try = 'ui'
  f.config.tryBrowser = `node ${browser.script} ${browser.pidFile}`
  f.configure()
  writeFileSync(
    join(
      f.root,
      'page.txt',
    ),
    'page',
  )
  f.commit()

  return {
    f,
    browser,
  }
}

test(
  'a ui try turn gets a debugging endpoint to a browser deslop runs outside the agent and stops afterwards',
  t => {
    const {
      f,
      browser,
    } = uiRepo({ t: t })
    const state = f.load()
    state.actions = [
      {},
      { browse: '/page' },
    ]
    f.save({ value: state })
    passed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
    })
    const call = f.load().calls[1]
    assert.match(
      call.browserUrl,
      /^http:\/\/127\.0\.0\.1:\d+$/,
    )
    assert.ok(call.prompt.includes(call.browserUrl))
    assert.equal(
      call.browsed,
      '<h1>fake page</h1>',
    )
    assert.equal(
      running({
        pid: Number(readFileSync(
          browser.pidFile,
          'utf8',
        )),
      }),
      false,
    )
  },
)

test(
  'a code try turn starts no browser',
  t => {
    const {
      f,
      browser,
    } = uiRepo({ t: t })
    f.config.kinds[0].try = 'code'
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
    assert.equal(
      f.load().calls[1].browserUrl,
      undefined,
    )
    assert.throws(() => readFileSync(browser.pidFile))
  },
)

test(
  'a browser that never serves the endpoint ends the run red',
  t => {
    const { f } = uiRepo({ t: t })
    f.config.tryBrowser = 'exit 1'
    f.configure()
    f.commit()
    const result = f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    })
    failed({
      result,
      code: 'TRY_BROWSER',
    })
  },
)

test(
  'a Codex-sandboxed reviewer opens a page through the endpoint',
  {
    skip: process.platform !== 'darwin' || !realCodex
      ? 'needs the Codex macOS sandbox'
      : false,
  },
  t => {
    const { f } = uiRepo({ t: t })
    const codex = join(
      f.bin,
      'codex',
    )
    writeFileSync(
      codex,
      `#!/usr/bin/env node
const cp = require('node:child_process');
const fs = require('node:fs');
const args = process.argv.slice(2);
let prompt = '';
process.stdin.on('data', value => prompt += value);
process.stdin.on('end', () => {
  console.log(JSON.stringify({ type: 'thread.started', thread_id: 'session-fixture' }));
  const url = process.env.DESLOP_BROWSER_URL;
  if (!url) return;
  const profile = args.flatMap((arg, index) => args[index - 1] === '-c' && /^(default_permissions|permissions\\.)/.test(arg) ? ['-c', arg] : []);
  const page = cp.spawnSync(${JSON.stringify(realCodex)}, ['sandbox', ...profile, '--', process.execPath, '-e', "require('http').get(process.argv[1] + '/page', r => { let b = ''; r.on('data', c => b += c); r.on('end', () => console.log(b)); }).on('error', e => console.log('ERR ' + e.code))", url], { encoding: 'utf8' });
  fs.appendFileSync(process.env.DESLOP_FINDINGS_FILE, 'sandboxed page: ' + page.stdout.trim() + '\\n');
});
`,
      { mode: 0o755 },
    )
    passed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'codex',
        ],
      }),
    })
    assert.match(
      f.runs().at(-1).findings,
      /sandboxed page: <h1>fake page<\/h1>/,
    )
  },
)
