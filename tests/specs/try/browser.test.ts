import { test } from 'node:test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { realCodex } from '../../helpers/find-real-codex.ts'
import { writeFakeBrowser } from '../../helpers/fake-browser.ts'
import { until } from '../../helpers/watch-detached-run.ts'
import { running } from '../../helpers/is-process-running.ts'
import { failed, passed } from '../../helpers/run-deslop.ts'

const BROWSER_START_LIMIT_MS = 30_000

function expireAfterBrowserResponse({ f }: { f: ReturnType<typeof createScratchRepo> }) {
  const preload = join(
    f.home,
    'browser-clock.cjs',
  )
  writeFileSync(preload, `const http = require('node:http'), get = http.get;
const now = performance.now.bind(performance);
let elapsed = 0;
performance.now = () => now() + elapsed;
http.get = (options, callback) => get(options, response => {
  if (options.path === '/json/version') {
    response.once('end', () => { elapsed += ${BROWSER_START_LIMIT_MS}; });
  }
  callback(response);
});
require('node:module').syncBuiltinESMExports();`)
  f.env.NODE_OPTIONS += ` --require=${preload}`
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
    assert.match(
      call.prompt,
      /Never click, open or navigate to a link whose scheme is not http or https/,
    )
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
      code: 'REVIEW_UNAVAILABLE',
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

for (const [
  reason,
  flag,
] of [
    [
      'keeps returning 503',
      '--never-ready',
    ],
    [
      'answers 200 without a DevTools WebSocket',
      '--html',
    ],
  ]) {
  test(
    `a browser that ${reason} is stopped before the reviewer can try the change`,
    t => {
      const {
        f,
        browser,
      } = uiRepo({ t })
      f.config.tryBrowser += ` ${flag}`
      expireAfterBrowserResponse({ f })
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
}

test(
  'SIGTERM during a ui try turn stops the browser too',
  { skip: process.platform === 'win32' },
  async t => {
    const {
      f,
      browser,
    } = uiRepo({ t })
    const gate = join(
      f.home,
      'gate',
    )
    const state = f.load()
    state.actions = [
      {},
      { block: gate },
    ]
    f.save({ value: state })
    const child = spawn(
      process.execPath,
      [
        f.cli,
        'run',
        '--reviewer',
        'fixture',
      ],
      {
        cwd: f.root,
        env: f.env,
        stdio: 'ignore',
      },
    )
    t.after(() => child.kill('SIGKILL'))
    const exited = once(
      child,
      'exit',
    )
    await until({
      directories: [f.home],
      signal: t.signal,
      condition: () => existsSync(`${gate}.ready`),
    })
    child.kill('SIGTERM')
    await exited
    assertBrowserStopped(browser)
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
  if (!process.env.DESLOP_TRY_DIR) {
    fs.appendFileSync(process.env.DESLOP_FINDINGS_FILE, 'Review complete: yes, opened: work.txt\\n');
    return;
  }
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
