export const fakeAgent = `#!/usr/bin/env node
const fs = require('node:fs');
const cp = require('node:child_process');
const path = process.env.DESLOP_TEST_STATE;
let prompt = '';
process.stdin.on('data', value => prompt += value);
process.stdin.on('end', () => {
  const state = JSON.parse(fs.readFileSync(path));
  const look = prompt.match(/^: > .*look\\.cjs.*$/m);
  if (look) {
    state.looks = [...(state.looks || []), process.argv.slice(2)];
    fs.writeFileSync(path, JSON.stringify(state));
    if (!state.ignoresLook) cp.execFileSync('/bin/sh', ['-c', look[0]]);
    const answer = process.argv.includes('--json') ? { type: 'thread.started', thread_id: 'session-look' } : { result: '', session_id: 'session-look' };
    return console.log(JSON.stringify(answer));
  }
  state.calls.push({
    prompt,
    args: process.argv.slice(2),
    model: process.env.DESLOP_REVIEWER_MODEL,
    effort: process.env.DESLOP_REVIEWER_EFFORT,
    parent: process.env.CODEX_THREAD_ID,
    pnyx: process.env.PNYX_TASK,
    findings: fs.readFileSync(process.env.DESLOP_FINDINGS_FILE, 'utf8'),
    tryDir: process.env.DESLOP_TRY_DIR,
    browserUrl: process.env.DESLOP_BROWSER_URL,
    tryEnv: [process.env.TMPDIR, process.env.GH_CONFIG_DIR, process.env.GIT_CONFIG_KEY_0 + '=' + process.env.GIT_CONFIG_VALUE_0, process.env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS],
  });
  const action = state.actions.shift() || {};
  if (action.block) {
    fs.writeFileSync(action.block + '.ready', String(process.pid));
    while (!fs.existsSync(action.block)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  }
  if (action.computerSleeps) {
    const wait = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    const deslop = Number(process.env.DESLOP_PID);
    process.kill(deslop, 'SIGSTOP');
    wait(action.computerSleeps);
    process.kill(deslop, 'SIGCONT');
    wait(500);
  }
  if (action.browse) {
    state.calls[state.calls.length - 1].browsed = cp.execFileSync(process.execPath, ['-e', "require('http').get(process.env.DESLOP_BROWSER_URL + process.argv[1], r => { let b = ''; r.on('data', c => b += c); r.on('end', () => process.stdout.write(b)); })", action.browse]).toString();
  }
  if (action.leavesRunning) {
    const left = cp.spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
    left.unref();
    state.leftRunning = left.pid;
  }
  if (action.edit) fs.writeFileSync('work.txt', action.edit);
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
  const complete = 'complete' in action ? action.complete : 'Review complete: yes, opened: work.txt';
  if (complete && prompt.includes('Review complete: yes, opened:')) fs.appendFileSync(process.env.DESLOP_FINDINGS_FILE, complete + '\\n');
  fs.writeFileSync(path, JSON.stringify(state));
  if (action.exit) {
    console.error('agent failed');
    process.exit(action.exit);
  }
  const args = process.argv.slice(2);
  if (args.includes('--json')) {
    console.log(JSON.stringify({ type: 'thread.started', thread_id: 'session-fixture' }));
    if (action.message) console.log(JSON.stringify({ type: 'item.completed', item: { id: 'item_3', type: 'agent_message', text: action.message } }));
    if (action.usage) console.log(JSON.stringify({ type: 'turn.completed', usage: action.usage }));
  }
  else if (args.includes('--output-format')) console.log(JSON.stringify({ result: '', session_id: 'session-fixture', ...action.envelope }));
  else console.log(JSON.stringify({ sessionId: 'session-fixture' }));
});`
