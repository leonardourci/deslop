import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import {
  CONFIG_FILE,
  locations,
  readJson,
  validateConfig,
  agentTimeoutDelay,
  loadConfig,
  loadSettings,
  select,
} from './config.ts';
import { git, DeslopError } from './process.ts';
import { currentRun, readRun, run } from './run.ts';
import { liveOwner } from './local.ts';
import { dirtyPaths, optionalGit } from './git.ts';
import { initAnswers, requiredValue } from './prompt.ts';
import { DEFAULT_SKILLS, canonicalSkill } from './instructions.ts';
import { runningAgent } from './review.ts';
import { branchInfo, originBranch } from './github.ts';
import { publishSuccess } from './publication.ts';
import type { Places, RunOptions } from './types.ts';

type CliOptions = RunOptions & {
  publish?: boolean;
  help?: boolean;
  version?: boolean;
  config?: string;
  command?: string[];
  check?: string[];
  noPrTemplate?: boolean;
  machine?: boolean;
};
const PR_GUIDE = `<!--
How to write this:
- The top four sections are for humans: 1-3 short lines each, plain words.
- Evidence uses one standard per line: what you ran or opened -> what you saw.
- Agents read the folded deslop section.
- No filler, no em dashes, no restating the diff.
-->
`;
const PR_SECTIONS = [
  {
    names: ['What and why'],
    body: '## What and why\n\n<!-- e.g. Merging main no longer reruns the full review, so PRs reach green faster. -->\n',
  },
  {
    names: ['How to try it', 'How to try this'],
    body: '## How to try it\n\n<!-- A line "Try: none", "Try: code" or "Try: ui" overrides the repository default for this PR.\ne.g. Merge main into a reviewed PR, run deslop, see "review: reused".\nUI: open /settings, toggle Dark, reload, see it stay on. -->\n',
  },
  {
    names: ['Evidence'],
    body: '## Evidence\n\n<!-- One line per claim: ran/opened -> saw.\ne.g. deslop on PR #571 -> "review: reused", 0 agent calls.\nUI: a screenshot, or a short recording when behavior changes, before -> after.\nBoth the author and deslop add lines; deslop marks its own "(deslop try)". -->\n',
  },
  {
    names: ['Where to focus'],
    body: '## Where to focus\n\nRead closely:\n<!-- e.g. src/run.ts: the reuse check. -->\n\nSafe to skim:\n<!-- e.g. 40 renamed files, lockfile, generated types, formatting only. -->\n',
  },
];
function deslopSection({ intentionalSlop }: { intentionalSlop: boolean }) {
  return [
    '<details>\n<summary>deslop (for agents)</summary>\n',
    '### Intent\n\n<!-- e.g. Keep proof across main merges; rerun local checks and CI. -->\n',
    intentionalSlop ? '' : '### Intentional slop\n\n<!-- One item per line: file, what is kept, and why. -->\n',
    '<!-- deslop:begin -->\n<!-- deslop:end -->\n\n</details>\n',
  ]
    .filter(Boolean)
    .join('\n');
}
function prTemplates({ root }: { root: string }) {
  const templates: string[] = [];
  function collect(directory: string, nested = false) {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
      if (!nested && !/^pull_request_template(\..+)?$/i.test(entry.name)) continue;
      const path = join(directory, entry.name);
      if (entry.isSymbolicLink())
        throw new DeslopError('CONFIG', `Cannot merge a symlinked PR template: ${path}`);
      if (entry.isFile()) templates.push(path);
      else if (entry.isDirectory() && !nested) collect(path, true);
    }
  }
  for (const folder of ['', '.github', 'docs']) {
    const directory = join(root, folder);
    if (lstatSync(directory, { throwIfNoEntry: false })?.isSymbolicLink())
      throw new DeslopError('CONFIG', `Cannot merge PR templates through a symlink: ${directory}`);
    if (existsSync(directory) && statSync(directory).isDirectory()) collect(directory);
  }
  return templates.length ? templates : [join(root, '.github', 'pull_request_template.md')];
}
function mergePrSections(text: string) {
  const sections = new Set([
    ...[...text.matchAll(/^\s*#{1,6}\s+(.+?)\s*#*\s*$/gm)].map((match) => match[1].toLowerCase()),
    ...[...text.matchAll(/<summary>\s*(.*?)\s*<\/summary>/gi)].map((match) => match[1].toLowerCase()),
  ]);
  const missing = PR_SECTIONS.filter(({ names }) => !names.some((name) => sections.has(name.toLowerCase()))).map(({ body }) => body);
  if (!sections.has('deslop (for agents)'))
    missing.push(deslopSection({ intentionalSlop: sections.has('intentional slop') }));
  if (!missing.length) return text;
  const prefix = text ? `${text}\n\n` : `${PR_GUIDE}\n`;
  return `${prefix}${missing.join('\n')}`;
}

const SHAPE = {
  id: 'run id',
  date: '2026-01-31T12:00:00.000Z',
  repo: '/path/to/repo',
  branch: 'branch',
  pr: 12,
  mode: 'run|clean',
  paths: ['src'],
  intent: {
    source: 'file|pr|none',
    pr: 12,
  },
  verdict: 'passed|failed|stopped',
  head: 'commit',
  checks: [
    {
      name: 'tests',
      ok: false,
      log: '/path/to/repo/.deslop/runs/id/checks-0-0.log',
      failures: [
        {
          test: 'test name',
          message: 'short failure',
          excerpt: 'at most 20 lines',
        },
      ],
    },
  ],
  commits: ['commit'],
  newFiles: ['new.test.js'],
  findings: 'the agent findings text, verbatim',
  review: {
    reusedFrom: 'commit whose passed review this run reused',
    record: '/path/to/that/record.json',
  },
  cost: {
    calls: [
      {
        call: 'review|check-fix 1|try',
        provider: 'codex',
        model: 'model name',
        tokens: {
          in: 70000,
          cached: 410000,
          out: 2300,
        },
        usd: 0.16,
      },
    ],
    total: {
      tokens: {
        in: 70000,
        cached: 410000,
        out: 2300,
      },
      usd: 0.16,
      partial: false,
    },
  },
  try: {
    mode: 'code|ui',
    source: 'kind|intent',
    seconds: 42,
    unfixed: 'what still fails, when the try could not fix it',
  },
  left: ['uncommitted.txt'],
  unstableCommands: ['pnpm lint:fix'],
};
async function init({
  places,
  options
}: {
  places: Places;
  options: CliOptions;
}) {
  const repoConfig = join(places.root, CONFIG_FILE);
  const machineConfig = join(places.repoHome, 'config.json');
  for (const file of [repoConfig, machineConfig])
    if (existsSync(file)) throw new DeslopError('CONFIG', `Config already exists: ${file}`);
  if (!options.config && !options.command) {
    if (!process.stdin.isTTY)
      throw new DeslopError('USAGE', 'Missing --command; pass --command tests="npm test" (repeat it for each command; --check "CI name" is optional)');
    const answers = await initAnswers(options);
    Object.assign(options, answers);
  }
  const commands = Object.fromEntries(
    (options.command || []).map((value) => {
      const split = value.indexOf('=');
      if (split <= 0 || !value.slice(split + 1).trim())
        throw new DeslopError('USAGE', `Use --command name="shell command", not ${JSON.stringify(value)}`);
      return [value.slice(0, split), value.slice(split + 1)];
    }),
  );
  const config = options.config
    ? readJson({ path: options.config })
    : {
        commands,
        kinds: [
          {
            name: 'docs',
            match: ['**/*.md'],
            commands: [],
            checks: [],
            instructions: ['kill-ai-slop'],
          },
          {
            name: 'code',
            match: ['**'],
            commands: Object.keys(commands),
            checks: options.check ?? [],
          },
        ],
        checkFixAttempts: 1,
      };
  validateConfig({
    config,
    root: places.root,
  });
  const target = options.machine ? machineConfig : repoConfig;
  const templates = options.noPrTemplate || options.machine ? [] : prTemplates({ root: places.root });
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(config, null, 2)}\n`, { flag: 'wx' });
  console.log(`wrote: ${target}`);
  for (const template of templates) {
    const before = existsSync(template) ? readFileSync(template, 'utf8') : '';
    const after = mergePrSections(before);
    if (after === before) continue;
    mkdirSync(dirname(template), { recursive: true });
    writeFileSync(template, after);
    console.log(`wrote: ${template}`);
  }
  console.log(
    options.machine
      ? 'next: this config stays on this machine; commit your work, then run deslop'
      : 'next: review commands and kinds, commit the config, then run deslop',
  );
  if (!config.kinds.some((kind) => kind.checks.length))
    console.log('checks: none, so proof stays a local git note with no GitHub status and no CI wait');
}
function copySkill({
  places,
  positionals
}: {
  places: Places;
  positionals: string[];
}) {
  const [action, requested, ...extra] = positionals;
  const name = canonicalSkill(requested ?? '');
  if (action !== 'copy' || extra.length || !Object.hasOwn(DEFAULT_SKILLS, name))
    throw new DeslopError(
      'USAGE',
      `Use deslop skill copy <name> with one of: ${Object.keys(DEFAULT_SKILLS).join(', ')}`,
    );
  const [target, claudeSkill] = ['.agents', '.claude'].map((folder) =>
    join(places.root, folder, 'skills', name, 'SKILL.md'),
  );
  for (const file of [target, claudeSkill])
    if (existsSync(file))
      throw new DeslopError('SKILL_EXISTS', `${file} already exists`);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, readFileSync(DEFAULT_SKILLS[name]), { flag: 'wx' });
  console.log(`wrote: ${target}\nnext: edit it and commit; it replaces the shipped ${name}`);
}
function describeRun(current: ReturnType<typeof currentRun>) {
  const {
    owner,
    file,
    run
  } = current;
  if (!run) return owner ? `run: starting, process ${owner.pid}` : 'run: none';
  const state = run.status === 'running' && !owner ? 'died' : run.status;
  return `run: ${state} at ${run.step}, ${run.id}\nrun file: ${file}`;
}
async function stop({ places }: { places: Places }) {
  const file = places.lock;
  const owner = liveOwner({ file });
  if (!owner) {
    console.log('run: none in progress');
    return;
  }
  try {
    process.kill(owner.pid, 'SIGTERM');
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
  while (liveOwner({ file })?.name === owner.name)
    await new Promise((resolve) => setTimeout(resolve, STOP_POLL_MS));
  const ended = owner.id ? readRun({
    places,
    id: owner.id,
  }) : undefined;
  console.log(ended ? describeRun(ended) : `run: process ${owner.pid} released the checkout`);
}
async function detach({
  cwd,
  argv,
}: {
  cwd: string;
  argv: string[];
}) {
  const child = spawn(
    process.execPath,
    [
      ...process.execArgv,
      process.argv[1],
      ...argv,
    ],
    {
      cwd,
      detached: true,
      env: {
        ...process.env,
        DESLOP_DETACHED: '1',
      },
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    },
  );
  const started: {
    id?: string;
    file?: string;
    error?: string;
    code?: string;
  } = await new Promise((resolve, reject) => {
    child.once('message', resolve);
    child.once('error', reject);
    child.once('disconnect', () =>
      reject(new DeslopError('DETACH', 'deslop run exited before starting')),
    );
  });
  if (child.connected) child.disconnect();
  child.unref();
  if (started.error) throw new DeslopError(started.code, started.error);
  console.log(
    `run: ${started.id}\nrun file: ${started.file}\nprogress: deslop status\nstop: deslop stop`,
  );
}
async function status({
  places,
  options
}: {
  places: Places;
  options: CliOptions;
}) {
  if (!options.publish) console.log(describeRun(currentRun({ places })));
  const cwd = places.root,
    head = await git({
      cwd,
      args: ['rev-parse', 'HEAD'],
    });
  let marker;
  try {
    marker = JSON.parse(
      await optionalGit({
        cwd,
        args: ['notes', '--ref=deslop', 'show', head],
      }),
    );
  } catch (error) {
    if (error.code !== 'COMMAND' && !(error instanceof SyntaxError))
      throw error;
  }
  const dirty = (await dirtyPaths({ cwd })).length;
  const valid =
    !dirty &&
    marker?.version === 1 &&
    marker.head === head &&
    marker.verdict === 'passed' &&
    Array.isArray(marker.checks) &&
    marker.checks.every((check) => check?.ok === true);
  if (!valid) {
    console.log(`marker: missing or stale, head ${head}`);
    process.exitCode = 1;
    return;
  }
  const scope =
    marker.mode === 'clean'
      ? `scope: deslop clean ${marker.paths.join(' ')}\n`
      : '';
  console.log(
    `marker: current, head ${head}\n${scope}details: ${marker.run}\nshape: deslop shape\nlogs: checks[].log (full logs can be large)`,
  );
  if (marker.questions?.open) {
    console.log(`questions: ${marker.questions.blockers} blocker, ${marker.questions.open - marker.questions.blockers} later; answer them, then run deslop answer`);
    process.exitCode = 2;
  }
  if (options.publish) {
    try {
      const config = await loadConfig({ places });
      let remoteBranch;
      let selection;
      if (Array.isArray(marker.ciChecks) && Array.isArray(marker.requiredCI)) {
        const branch = await git({
          cwd,
          args: ['symbolic-ref', '--short', 'HEAD'],
        });
        remoteBranch = await originBranch({
          cwd,
          branch,
        });
        selection = {
          checks: marker.ciChecks,
          requiredChecks: marker.requiredCI,
        };
      } else {
        const info = await branchInfo({ cwd });
        remoteBranch = info.remoteBranch;
        const paths = (
          await git({
            cwd,
            args: [
              'diff',
              '--name-only',
              '--no-renames',
              '-z',
              info.base,
              head,
            ],
          })
        )
          .split('\0')
          .filter(Boolean);
        selection = select({
          config,
          paths,
        });
      }
      const {
        published,
        statusReason
      } = await publishSuccess({
        cwd,
        head,
        branch: remoteBranch,
        config,
        selection,
        blockers: marker.questions?.blockers ?? 0,
      });
      console.log(`status: ${published ? 'published' : statusReason}`);
      if (!published) process.exitCode = 1;
    } catch (error) {
      if (!['COMMAND', 'COMMAND_TIMEOUT', 'ENOENT'].includes(error.code))
        throw error;
      console.log(
        'proof: local git note\nstatus: not published yet; retry deslop status --publish when GitHub recovers',
      );
      process.exitCode = 1;
    }
  }
}
async function main({
  argv = process.argv.slice(2),
  cwd = process.cwd(),
}: {
  argv?: string[];
  cwd?: string;
} = {}) {
  const args = argv.flatMap((arg) =>
    arg.startsWith('--') && arg.includes('=')
      ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)]
      : [arg === '-h' ? '--help' : arg],
  );
  const command = args[0] && !args[0].startsWith('-') ? args.shift() : 'run';
  const options: CliOptions = {};
  const booleans = ['local', 'detach', 'fresh', 're-review', 'publish', 'help', 'version', 'no-pr-template', 'machine'];
  const values = [
    'base',
    'intent',
    'reviewer',
    'reviewer-model',
    'reviewer-effort',
    'agent-timeout',
    'config',
    'command',
    'check',
  ];
  const positionals: string[] = [];
  while (args.length) {
    const flag = args.shift();
    if (!flag.startsWith('--')) {
      positionals.push(flag);
      continue;
    }
    const name = flag.slice(2),
      key = name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    if (booleans.includes(name)) options[key] = true;
    else if (values.includes(name) && args[0] && !args[0].startsWith('--')) {
      const value = args.shift();
      if (['command', 'check'].includes(name))
        (options[key] ||= []).push(value);
      else if (name === 'agent-timeout') {
        options.agentTimeoutMinutes = Number(value);
        agentTimeoutDelay({
          minutes: options.agentTimeoutMinutes,
          setting: '--agent-timeout',
        });
      } else options[key] = value;
    } else
      throw new DeslopError('USAGE', `Unknown or incomplete option: ${flag}`);
  }
  if (options.version) {
    console.log(
      JSON.parse(
        readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
      ).version,
    );
    return;
  }
  if (command === 'help') options.help = true;
  if (options.help) {
    console.log(
      'deslop [run] [--fresh] [--re-review] [--detach] [--local] [--base ref] [--intent file] [--reviewer provider] [--reviewer-model name] [--reviewer-effort effort] [--agent-timeout minutes]\ndeslop clean <path>... [run options]\ndeslop answer [run options]\ndeslop init [--config file | --command name=command [--check name]] [--no-pr-template] [--machine]\ndeslop status [--publish]\ndeslop stop\ndeslop skill copy <name>\ndeslop shape',
    );
    console.log(`\n${readFileSync(new URL('../docs/agents.md', import.meta.url), 'utf8')}`);
    return;
  }
  const runOptions = [
    'local', 'detach', 'base', 'intent', 'reviewer', 'reviewerModel', 'reviewerEffort',
    'agentTimeoutMinutes',
  ];
  const allowed = {
    run: [...runOptions, 'fresh', 'reReview'],
    clean: runOptions,
    answer: runOptions.filter((option) => option !== 'detach'),
    init: ['config', 'command', 'check', 'noPrTemplate', 'machine'],
    status: ['publish'],
    stop: [],
    skill: [],
    shape: [],
  };
  if (!allowed[command])
    throw new DeslopError('USAGE', `Unknown command: ${command}`);
  for (const key of Object.keys(options))
    if (!allowed[command].includes(key))
      throw new DeslopError(
        'USAGE',
        `Option ${key} is not valid for ${command}`,
      );
  if (command === 'clean') {
    if (!positionals.length)
      throw new DeslopError('USAGE', 'Name at least one path: deslop clean <path>...');
    options.paths = positionals;
  } else if (positionals.length && command !== 'skill')
    throw new DeslopError('USAGE', `Unexpected argument: ${positionals[0]}`);
  if (command === 'shape') {
    console.log(JSON.stringify(SHAPE, null, 2));
    console.log(
      'Potentially long: findings, try.unfixed, checks[], checks[].failures[], commits[]. Excerpts <=20 lines. Full logs can be large.',
    );
    return;
  }
  const places = await locations({ cwd });
  if (options.paths)
    options.paths = options.paths.map((path) => {
      const inside = relative(places.root, resolve(realpathSync(cwd), path));
      if (inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside))
        throw new DeslopError('USAGE', `Path is outside the repository: ${path}`);
      return inside || '.';
    });
  if (command === 'init')
    return await init({
      places,
      options,
    });
  if (command === 'skill')
    return copySkill({
      places,
      positionals,
    });
  if (command === 'status')
    return await status({
      places,
      options,
    });
  if (command === 'stop') return await stop({ places });
  let prompted;
  if (
    !options.reviewer &&
    !loadSettings({ home: places.home }).reviewer &&
    !runningAgent()
  )
    options.reviewer = prompted = await requiredValue({
      flag: '--reviewer',
      question: 'Reviewer',
    });
  if (options.detach && !announce)
    return await detach({
      cwd,
      argv: prompted ? [...argv, '--reviewer', prompted] : argv,
    });
  options.onStart = announce;
  if (command === 'answer') options.answer = true;
  const result = await run({
    places,
    options,
  });
  if (result.verdict !== 'passed') process.exitCode = 1;
  else if (result.questions?.open) process.exitCode = 2;
}
let announce =
  process.env.DESLOP_DETACHED && process.send
    ? (message: object) => {
        announce = undefined;
        if (!process.connected) return;
        process.send(message, (error) => {
          if (error && process.connected) process.disconnect();
        });
      }
    : undefined;
delete process.env.DESLOP_DETACHED;
const STOP_POLL_MS = 100;
main().catch((error) => {
  announce?.({
    error: error.message,
    code: error.code || 'ERROR',
  });
  console.error(error.message);
  if (error.code !== 'DIRTY') console.error(`code: ${error.code || 'ERROR'}`);
  process.exitCode = 1;
});
