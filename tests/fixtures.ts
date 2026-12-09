import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { delimiter, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import type { Config, Provider } from '../src/types.ts';
const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
export function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'deslop-test-'));
  t.after(() =>
    rmSync(home, {
      recursive: true,
      force: true,
    }),
  );
  const root = join(home, 'repo'),
    bin = join(home, 'bin'),
    stateFile = join(home, 'state.json');
  mkdirSync(root);
  mkdirSync(bin);
  const gitBin = process.env.PATH.split(delimiter)
    .map((path) => join(path, 'git'))
    .find((path) => existsSync(path));
  symlinkSync(gitBin, join(bin, 'git'));
  symlinkSync(process.execPath, join(bin, 'node'));
  const env: NodeJS.ProcessEnv = {
    HOME: home,
    USERPROFILE: home,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    PATH: bin,
    TMPDIR: home,
    TMP: home,
    TEMP: home,
    DESLOP_TEST_STATE: stateFile,
  };
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  const save = (value) =>
    writeFileSync(
      stateFile,
      JSON.stringify({
        ...value,
        github: [],
      }),
    );
  const load = () => ({
    ...JSON.parse(readFileSync(stateFile, 'utf8')),
    github: readdirSync(home)
      .filter((name) => name.startsWith('gh-call-'))
      .map((name) => JSON.parse(readFileSync(join(home, name), 'utf8'))),
  });
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: root,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  const commit = () => {
    git('add', '.');
    git('commit', '-m', 'fixture change');
    return git('rev-parse', 'HEAD');
  };
  git('init', '-b', 'main');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  writeFileSync(join(root, 'base.txt'), 'base');
  const base = commit();
  git('switch', '-c', 'change');
  const agent = join(home, 'agent.cjs');
  const agentSource = `#!/usr/bin/env node
const fs = require('node:fs');
const cp = require('node:child_process');
const path = process.env.DESLOP_TEST_STATE;
let prompt = '';
process.stdin.on('data', value => prompt += value);
process.stdin.on('end', () => {
  const state = JSON.parse(fs.readFileSync(path));
  state.calls.push({
    prompt,
    args: process.argv.slice(2),
    model: process.env.DESLOP_REVIEWER_MODEL,
    effort: process.env.DESLOP_REVIEWER_EFFORT,
    parent: process.env.CODEX_THREAD_ID,
    pnyx: process.env.PNYX_TASK,
    findings: fs.readFileSync(process.env.DESLOP_FINDINGS_FILE, 'utf8'),
    tryDir: process.env.DESLOP_TRY_DIR,
    tryEnv: [process.env.TMPDIR, process.env.GH_CONFIG_DIR, process.env.GIT_CONFIG_KEY_0 + '=' + process.env.GIT_CONFIG_VALUE_0],
  });
  const action = state.actions.shift() || {};
  if (action.block) {
    fs.writeFileSync(action.block + '.ready', String(process.pid));
    while (!fs.existsSync(action.block)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  }
  if (action.edit) fs.writeFileSync('work.txt', action.edit);
  if (action.newFile) fs.writeFileSync(action.newFile.path, action.newFile.content);
  if (action.files) {
    for (const [name, content] of Object.entries(action.files)) {
      fs.mkdirSync(require('node:path').dirname(name), { recursive: true });
      fs.writeFileSync(name, content);
    }
  }
  if (action.config) cp.execFileSync('git', ['config', ...action.config]);
  if (action.checks) state.checks = action.checks;
  if (action.git) cp.execFileSync('git', ['commit', '--allow-empty', '-m', 'agent must not commit']);
  if (action.unfixed) fs.writeFileSync(require('node:path').join(process.env.DESLOP_TRY_DIR, 'unfixed.md'), action.unfixed);
  if (action.findings) fs.appendFileSync(process.env.DESLOP_FINDINGS_FILE, action.findings);
  fs.writeFileSync(path, JSON.stringify(state));
  if (action.exit) {
    console.error('agent failed');
    process.exit(action.exit);
  }
  const args = process.argv.slice(2);
  if (args.includes('--json')) {
    console.log(JSON.stringify({ type: 'thread.started', thread_id: 'session-fixture' }));
    if (action.usage) console.log(JSON.stringify({ type: 'turn.completed', usage: action.usage }));
  }
  else if (args.includes('--output-format')) console.log(JSON.stringify({ result: '', session_id: 'session-fixture', ...action.envelope }));
  else console.log(JSON.stringify({ sessionId: 'session-fixture' }));
});`;
  writeFileSync(agent, agentSource, { mode: 0o755 });
  writeFileSync(join(bin, 'codex'), agentSource, { mode: 0o755 });
  writeFileSync(join(bin, 'claude'), agentSource, { mode: 0o755 });
  writeFileSync(
    join(bin, 'gh'),
    `#!/usr/bin/env node
const fs=require('node:fs');const path=process.env.DESLOP_TEST_STATE,args=process.argv.slice(2),s=JSON.parse(fs.readFileSync(path));fs.writeFileSync(require('node:path').join(require('node:path').dirname(path),'gh-call-'+process.pid+'-'+require('node:crypto').randomUUID()),JSON.stringify(args));
if (args[0] === 'pr') {
  if (!s.pr) {
    console.error('no pull request');
    process.exit(1);
  }
  console.log(JSON.stringify(s.pr));
} else if (args[0] === 'repo') {
  console.log(JSON.stringify({ nameWithOwner: s.defaultRepo && args[2] !== s.origin ? s.defaultRepo : 'example/project' }));
} else if (args.includes('--method')) {
  if (s.publicationHang) {
    setInterval(() => {}, 1000);
    return;
  }
  if (s.publicationOutage) {
    console.error('GitHub unavailable');
    process.exit(1);
  }
  console.log('{}');
} else if (args.some(a => a.includes('/check-runs?'))) {
  if (s.transientPoll && !fs.existsSync(path + '.polled')) {
    fs.writeFileSync(path + '.polled', '1');
    console.error('HTTP 502: Bad Gateway');
    process.exit(1);
  }
  console.log(JSON.stringify([{ check_runs: s.checks }]));
} else if (args.some(a => a.includes('/statuses?'))) {
  console.log(JSON.stringify([s.statuses || []]));
} else if (args[0] === 'run') {
  console.log('FAIL synthetic CI failure\\nassertion failed');
} else {
  console.error('unexpected gh args');
  process.exit(2);
}
`,
    { mode: 0o755 },
  );
  save({
    actions: [],
    calls: [],
    github: [],
    checks: [
      {
        id: 1,
        name: 'Tests',
        status: 'completed',
        conclusion: 'success',
      },
    ],
  });
  const config: Config & { reviewers: Record<string, Provider> } = {
    fallbackLint: false,
    commands: { tests: 'node check.cjs' },
    kinds: [
      {
        name: 'code',
        match: ['**'],
        commands: ['tests'],
        checks: ['Tests'],
      },
    ],
    reviewers: {
      fixture: {
        command: ['node', agent],
        resume: ['node', agent, '--resume', '{sessionId}'],
      },
    },
  };
  const configure = () =>
    writeFileSync(join(root, 'deslop.config.json'), JSON.stringify(config));
  configure();
  writeFileSync(join(root, 'work.txt'), 'good');
  writeFileSync(
    join(root, 'check.cjs'),
    "if(require('node:fs').readFileSync('work.txt','utf8')!=='good'){console.error('FAIL work: expected good\\n'+Array(40).fill('failure detail').join('\\n'));process.exit(1)}console.log('passed')",
  );
  commit();
  const call = (...args) =>
    spawnSync(process.execPath, [cli, ...args], {
      cwd: root,
      env,
      encoding: 'utf8',
    });
  const repos = join(home, '.deslop', 'repos');
  const runs = () =>
    readdirSync(repos)
      .flatMap((repo) =>
        readdirSync(join(repos, repo, 'reviews')).flatMap((branch) =>
          readdirSync(join(repos, repo, 'reviews', branch))
            .filter((name) => name.endsWith('.json'))
            .map((name) => join(repos, repo, 'reviews', branch, name)),
        ),
      )
      .sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs)
      .map((file) => JSON.parse(readFileSync(file, 'utf8')));
  const push = () => {
    const remote = join(home, 'remote.git');
    execFileSync('git', ['init', '--bare', remote], {
      env,
      stdio: 'ignore',
    });
    git('remote', 'add', 'origin', remote);
    git('push', 'origin', `${base}:refs/heads/main`);
    git('push', '-u', 'origin', 'HEAD:refs/heads/change');
    git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  };
  const questions = () => {
    const [repo] = readdirSync(repos);
    const branch = encodeURIComponent(git('symbolic-ref', '--short', 'HEAD'));
    return join(repos, repo, 'reviews', branch, 'questions.md');
  };
  return {
    questions,
    home,
    root,
    bin,
    gitBin,
    env,
    config,
    configure,
    git,
    commit,
    call,
    load,
    save,
    runs,
    push,
    cli,
  };
}
