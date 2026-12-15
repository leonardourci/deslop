import type { TestContext } from 'node:test'
import { execFileSync } from 'node:child_process'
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
} from 'node:fs'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import type { Config, Provider } from '../../src/types.ts'
import { fakeAgent } from './fake-agent.ts'
import { fakeGithub } from './fake-github.ts'
import { cli, runDeslop } from './run-deslop.ts'

export function createScratchRepo({ t }: { t: TestContext }) {
  const home = mkdtempSync(join(
    tmpdir(),
    'deslop-test-',
  ))
  t.after(() =>
    rmSync(
      home,
      {
        recursive: true,
        force: true,
      },
    ))
  const root = join(
      home,
      'repo',
    ),
    bin = join(
      home,
      'bin',
    ),
    stateFile = join(
      home,
      'state.json',
    )
  mkdirSync(root)
  mkdirSync(bin)
  const gitBin = process.env.PATH.split(delimiter)
    .map(path => join(
      path,
      'git',
    ))
    .find(path => existsSync(path))
  symlinkSync(
    gitBin,
    join(
      bin,
      'git',
    ),
  )
  symlinkSync(
    process.execPath,
    join(
      bin,
      'node',
    ),
  )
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
    NODE_OPTIONS: `--import=${fileURLToPath(new URL(
      './disable-network.ts',
      import.meta.url,
    ))}`,
  }

  if (process.env.SystemRoot) {
    env.SystemRoot = process.env.SystemRoot
  }

  const save = ({ value }) =>
    writeFileSync(
      stateFile,
      JSON.stringify({
        ...value,
        github: [],
      }),
    )
  const load = () => ({
    ...JSON.parse(readFileSync(
      stateFile,
      'utf8',
    )),
    github: readdirSync(home)
      .filter(name => name.startsWith('gh-call-'))
      .sort()
      .map(name => JSON.parse(readFileSync(
        join(
          home,
          name,
        ),
        'utf8',
      ))),
  })
  const git = ({ args = [] }: { args?: string[] }) =>
    execFileSync(
      'git',
      args,
      {
        cwd: root,
        env,
        encoding: 'utf8',
        stdio: [
          'ignore',
          'pipe',
          'pipe',
        ],
      },
    ).trim()

  const commit = () => {
    git({
      args: [
        'add',
        '.',
      ],
    })
    git({
      args: [
        'commit',
        '-m',
        'fixture change',
      ],
    })

    return git({
      args: [
        'rev-parse',
        'HEAD',
      ],
    })
  }

  git({
    args: [
      'init',
      '-b',
      'main',
    ],
  })
  git({
    args: [
      'config',
      'user.name',
      'Fixture',
    ],
  })
  git({
    args: [
      'config',
      'user.email',
      'fixture@example.invalid',
    ],
  })
  writeFileSync(
    join(
      root,
      'base.txt',
    ),
    'base',
  )
  const base = commit()
  git({
    args: [
      'switch',
      '-c',
      'change',
    ],
  })
  const agent = join(
    home,
    'agent.cjs',
  )
  writeFileSync(
    agent,
    fakeAgent,
    { mode: 0o755 },
  )
  writeFileSync(
    join(
      bin,
      'codex',
    ),
    fakeAgent,
    { mode: 0o755 },
  )
  writeFileSync(
    join(
      bin,
      'claude',
    ),
    fakeAgent,
    { mode: 0o755 },
  )
  writeFileSync(
    join(
      bin,
      'gh',
    ),
    fakeGithub,
    { mode: 0o755 },
  )
  save({
    value: {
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
    },
  })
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
        command: [
          'node',
          agent,
        ],
        resume: [
          'node',
          agent,
          '--resume',
          '{sessionId}',
        ],
      },
    },
  }
  const configure = () =>
    writeFileSync(
      join(
        root,
        'deslop.config.json',
      ),
      JSON.stringify(config),
    )
  configure()
  writeFileSync(
    join(
      root,
      'work.txt',
    ),
    'good',
  )
  writeFileSync(
    join(
      root,
      'check.cjs',
    ),
    "const { readFileSync } = require('node:fs')\nconst FAILURE_DETAIL_LINES = 40\nconst work = readFileSync(\n  'work.txt',\n  'utf8',\n)\n\nif (work !== 'good') {\n  const failureDetails = Array(FAILURE_DETAIL_LINES).fill('failure detail')\n    .join('\\n')\n  process.stderr.write('FAIL work: expected good\\n' + failureDetails + '\\n')\n  process.exit(1)\n}\n\nprocess.stdout.write('passed\\n')\n",
  )
  commit()
  const call = ({ args = [] }: { args?: string[] }) =>
    runDeslop({
      cwd: root,
      env,
      args,
    })
  const repos = join(
    home,
    '.deslop',
    'repos',
  )
  const runs = () =>
    readdirSync(repos)
      .flatMap(repo =>
        readdirSync(join(
          repos,
          repo,
          'reviews',
        )).flatMap(branch =>
          readdirSync(join(
            repos,
            repo,
            'reviews',
            branch,
          ))
            .filter(name => name.endsWith('.json'))
            .map(name => join(
              repos,
              repo,
              'reviews',
              branch,
              name,
            ))))
      .sort((
        a,
        b,
      ) => statSync(a).mtimeMs - statSync(b).mtimeMs)
      .map(file => JSON.parse(readFileSync(
        file,
        'utf8',
      )))

  const push = () => {
    const remote = join(
      home,
      'remote.git',
    )
    execFileSync(
      'git',
      [
        'init',
        '--bare',
        remote,
      ],
      {
        env,
        stdio: 'ignore',
      },
    )
    git({
      args: [
        'remote',
        'add',
        'origin',
        remote,
      ],
    })
    git({
      args: [
        'push',
        'origin',
        `${base}:refs/heads/main`,
      ],
    })
    git({
      args: [
        'push',
        '-u',
        'origin',
        'HEAD:refs/heads/change',
      ],
    })
    git({
      args: [
        'symbolic-ref',
        'refs/remotes/origin/HEAD',
        'refs/remotes/origin/main',
      ],
    })
  }

  const questions = () => {
    const [repo] = readdirSync(repos)
    const branch = encodeURIComponent(git({
      args: [
        'symbolic-ref',
        '--short',
        'HEAD',
      ],
    }))

    return join(
      repos,
      repo,
      'reviews',
      branch,
      'questions.md',
    )
  }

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
  }
}
