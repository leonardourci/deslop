import { test } from 'node:test'
import assert from 'node:assert/strict'
import { accessSync, constants, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { writeFakeBrowser } from '../../helpers/fake-browser.ts'
import { running } from '../../helpers/is-process-running.ts'
import { failed, passed } from '../../helpers/run-deslop.ts'

const realCodex = process.platform === 'darwin' && process.env.PATH?.split(delimiter)
  .map(path => resolve(
    path,
    'codex',
  ))
  .find(path => {
    try {
      accessSync(
        path,
        constants.X_OK,
      )

      return statSync(path).isFile()
    } catch (error) {
      handleLookupError({ error })

      return false
    }
  })

function handleLookupError({ error }: { error: NodeJS.ErrnoException }) {
  if (![
    'ENOENT',
    'ENOTDIR',
    'EACCES',
    'EPERM',
    'ELOOP',
  ].includes(error.code)) {
    throw error
  }
}

function assertBrowserStopped({ pidFile }: { pidFile: string }) {
  const pid = Number(readFileSync(
    pidFile,
    'utf8',
  ))
  assert.equal(
    running({ pid }),
    false,
  )
}

function uiRepo({ t }: { t: Parameters<typeof createScratchRepo>[0]['t'] }) {
  const f = createScratchRepo({ t })
  const browser = writeFakeBrowser({ home: f.home })
  f.config.kinds[0].try = 'ui'
  f.config.tryBrowser = `node "${browser.script}" "${browser.pidFile}"`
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
  'a ui try turn waits for the browser to become ready and deslop stops it afterwards',
  t => {
    const {
      f,
      browser,
    } = uiRepo({ t })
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
    assert.equal(
      readFileSync(
        `${browser.pidFile}.dir`,
        'utf8',
      ),
      call.tryDir,
    )
    assert.equal(
      existsSync(call.tryDir),
      false,
    )
    assert.match(
      call.browserUrl,
      /^http:\/\/127\.0\.0\.1:\d+$/,
    )
    assert.ok(call.prompt.includes(call.browserUrl))
    assert.equal(
      call.browsed,
      '<h1>fake page</h1>',
    )
    assertBrowserStopped(browser)
  },
)

test(
  'a failed ui reviewer leaves no browser or scratch directory behind',
  t => {
    const {
      f,
      browser,
    } = uiRepo({ t })
    const state = f.load()
    state.actions = [
      {},
      { exit: 1 },
    ]
    f.save({ value: state })
    failed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
      code: 'COMMAND',
    })
    assert.equal(
      existsSync(f.load().calls[1].tryDir),
      false,
    )
    assertBrowserStopped(browser)
  },
)

test(
  'a code try turn starts no browser',
  t => {
    const {
      f,
      browser,
    } = uiRepo({ t })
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
    assert.throws(
      () => readFileSync(browser.pidFile),
      { code: 'ENOENT' },
    )
  },
)

for (const [
  reason,
  command,
] of [
    [
      'exits before serving the endpoint',
      'exit 1',
    ],
    [
      'contains a null byte and cannot start',
      'browser\0',
    ],
  ]) {
  test(
    `a browser command that ${reason} ends the run red before the try turn`,
    t => {
      const { f } = uiRepo({ t })
      f.config.tryBrowser = command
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
      assert.equal(
        f.load().calls.length,
        1,
      )
    },
  )
}

test(
  'a browser that keeps returning 503 is stopped before the reviewer can try the change',
  t => {
    const {
      f,
      browser,
    } = uiRepo({ t })
    f.config.tryBrowser += ' --never-ready'
    f.configure()
    f.commit()
    failed({
      result: f.call({
        args: [
          'run',
          '--reviewer',
          'fixture',
        ],
      }),
      code: 'TRY_BROWSER',
    })
    assert.equal(
      f.load().calls.length,
      1,
    )
    assertBrowserStopped(browser)
    assert.equal(
      existsSync(readFileSync(
        `${browser.pidFile}.dir`,
        'utf8',
      )),
      false,
    )
  },
)

test(
  'the Codex macOS sandbox can fetch a page from the fake browser over loopback',
  {
    skip: !realCodex
      ? 'needs the Codex macOS sandbox'
      : false,
  },
  t => {
    const { f } = uiRepo({ t })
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
process.stdin.resume();
process.stdin.on('end', () => {
  console.log(JSON.stringify({ type: 'thread.started', thread_id: 'session-fixture' }));
  if (!process.env.DESLOP_TRY_DIR) return;
  if (!process.env.DESLOP_BROWSER_URL) throw new Error('Missing DESLOP_BROWSER_URL in the UI try turn');
  const profile = args.flatMap((arg, index) => args[index - 1] === '-c' && /^(default_permissions|permissions\\.)/.test(arg) ? ['-c', arg] : []);
  const fetchPage = "fetch(process.env.DESLOP_BROWSER_URL + '/page').then(response => response.text()).then(console.log)";
  const result = cp.spawnSync(${JSON.stringify(realCodex)}, ['sandbox', ...profile, '--', process.execPath, '-e', fetchPage], {
    encoding: 'utf8',
    env: { ...process.env, NODE_OPTIONS: '', PATH: ${JSON.stringify(process.env.PATH)}, CODEX_HOME: ${JSON.stringify(f.home)} },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error('codex sandbox failed (' + (result.signal ?? result.status) + '): ' + result.stderr + result.stdout);
  }
  fs.appendFileSync(process.env.DESLOP_FINDINGS_FILE, 'sandboxed page: ' + result.stdout.trim() + '\\n');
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
