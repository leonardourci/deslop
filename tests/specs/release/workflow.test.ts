import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'

test(
  'only a version bump with notes publishes a release the installer can pin',
  t => {
    const project = fileURLToPath(new URL(
      '../../..',
      import.meta.url,
    ))
    const f = createScratchRepo({ t: t })
    const root = f.home
    const remote = join(
      root,
      'remote.git',
    )
    const checkout = f.root
    const bin = f.bin
    const releases = join(
      root,
      'releases',
    )
    mkdirSync(releases)
    const git = ({ args = [] }: { args?: string[] }) => execFileSync(
      'git',
      args,
      { encoding: 'utf8' },
    ).trim()
    git({
      args: [
        'clone',
        '--bare',
        '--no-local',
        '--no-tags',
        '--single-branch',
        checkout,
        remote,
      ],
    })
    git({
      args: [
        '-C',
        checkout,
        'remote',
        'add',
        'origin',
        remote,
      ],
    })
    const packagePaths = [
      '.changeset',
      'bin',
      'src',
      'docs',
      'eslint',
      'mops',
      'skills',
      'README.md',
      'package.json',
      'package-lock.json',
    ]

    for (const path of packagePaths) {
      cpSync(
        join(
          project,
          path,
        ),
        join(
          checkout,
          path,
        ),
        { recursive: true },
      )
    }

    git({
      args: [
        '-C',
        checkout,
        'add',
        '--',
        ...packagePaths,
      ],
    })
    git({
      args: [
        '-C',
        checkout,
        'commit',
        '-m',
        'Add package to release fixture',
      ],
    })
    symlinkSync(
      join(
        project,
        'node_modules',
      ),
      join(
        checkout,
        'node_modules',
      ),
      'dir',
    )
    const workflow = readFileSync(
      join(
        project,
        '.github/workflows/release.yml',
      ),
      'utf8',
    )
    const script = workflow.split('        run: |\n')[1].replace(
      /^ {10}/gm,
      '',
    )
    writeFileSync(
      join(
        bin,
        'gh',
      ),
      `#!/usr/bin/env node
const { execFileSync } = require('node:child_process');
const { copyFileSync, mkdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const args = process.argv.slice(2);
const root = process.env.RELEASE_TEST_ROOT;
if (args[0] === 'api' && args[1].endsWith('/pulls')) {
  process.stdout.write(readFileSync(join(root, 'pulls.json')));
} else if (args[0] === 'api') {
  assert.equal(args[2], 'POST');
  assert.equal(args[3], 'repos/fixture/deslop/git/refs');
  const ref = args.find((arg) => arg.startsWith('ref=')).slice(4);
  const sha = args.find((arg) => arg.startsWith('sha=')).slice(4);
  execFileSync('git', ['--git-dir', join(root, 'remote.git'), 'update-ref', ref, sha, '']);
} else {
  assert.deepEqual(args.slice(0, 2), ['release', 'create']);
  const tag = args[2];
  assert.ok(args.includes('--verify-tag'));
  execFileSync('git', ['--git-dir', join(root, 'remote.git'), 'rev-parse', 'refs/tags/' + tag]);
  const destination = join(root, 'releases', tag);
  mkdirSync(destination);
  copyFileSync(args[3], join(destination, 'deslop.tgz'));
  copyFileSync(args[args.indexOf('--notes-file') + 1], join(destination, 'notes.md'));
}
`,
      { mode: 0o755 },
    )
    writeFileSync(
      join(
        bin,
        'curl',
      ),
      `#!/usr/bin/env node
const { copyFileSync } = require('node:fs');
const { join } = require('node:path');
const args = process.argv.slice(2);
const url = args.find((arg) => arg.startsWith('https://'));
require('node:assert/strict').equal(url, 'https://github.com/leonardourci/deslop/releases/download/v' + process.env.RELEASE_TEST_VERSION + '/deslop.tgz');
copyFileSync(join(process.env.RELEASE_TEST_ROOT, 'releases/v' + process.env.RELEASE_TEST_VERSION, 'deslop.tgz'), args[args.indexOf('-o') + 1]);
`,
      { mode: 0o755 },
    )
    const env = {
      ...process.env,
      PATH: `${bin}${delimiter}${process.env.PATH}`,
      RELEASE_TEST_ROOT: root,
      GH_REPO: 'fixture/deslop',
      RUNNER_TEMP: root,
      npm_config_prefix: join(
        root,
        'installed',
      ),
      npm_config_ignore_scripts: 'true',
      npm_config_cache: join(
        root,
        'npm-cache',
      ),
      npm_config_userconfig: join(
        root,
        'npmrc',
      ),
      npm_config_audit: 'false',
    }
    const current = JSON.parse(readFileSync(
      join(
        checkout,
        'package.json',
      ),
      'utf8',
    )).version
    const [
      major,
      minor,
    ] = current.split('.').map(Number)
    const version = `${major}.${minor + 1}.0`
    writeFileSync(
      join(
        checkout,
        '.changeset/answer-once.md',
      ),
      "---\n'deslop': minor\n---\n\nAnswer questions in one file.\n",
    )
    execFileSync(
      'npm',
      [
        'run',
        'version-packages',
      ],
      {
        cwd: checkout,
        env,
      },
    )
    assert.equal(
      existsSync(join(
        checkout,
        '.changeset/answer-once.md',
      )),
      false,
    )
    assert.equal(
      existsSync(join(
        checkout,
        'CHANGELOG.md',
      )),
      false,
    )
    git({
      args: [
        '-C',
        checkout,
        'add',
        '--all',
        '--',
        ...packagePaths,
      ],
    })
    git({
      args: [
        '-C',
        checkout,
        'commit',
        '-m',
        `release: ${version}`,
      ],
    })
    const sha = git({
      args: [
        '-C',
        checkout,
        'rev-parse',
        'HEAD',
      ],
    })
    git({
      args: [
        '-C',
        checkout,
        'push',
        'origin',
        'HEAD:refs/heads/proof',
      ],
    })

    const publish = ({
      body,
      head = sha,
    }: {
      body: string
      head?: string
    }) => {
      writeFileSync(
        join(
          root,
          'pulls.json',
        ),
        JSON.stringify([{
          merge_commit_sha: head,
          body,
        }]),
      )

      return spawnSync(
        'bash',
        [
          '-euo',
          'pipefail',
          '-c',
          script,
        ],
        {
          cwd: checkout,
          env: {
            ...env,
            GITHUB_SHA: head,
          },
          encoding: 'utf8',
        },
      )
    }

    const tags = () => git({
      args: [
        '--git-dir',
        remote,
        'tag',
        '--list',
      ],
    })
    const notes = `**deslop ${version}: answer once**\n\n- One file. (#1)`

    const unwritten = publish({ body: 'Bump the version.' })
    assert.equal(
      unwritten.status,
      1,
      unwritten.stdout + unwritten.stderr,
    )
    assert.equal(
      tags(),
      '',
    )

    const released = publish({ body: notes })
    assert.equal(
      released.status,
      0,
      released.stdout + released.stderr,
    )
    assert.equal(
      git({
        args: [
          '--git-dir',
          remote,
          'rev-parse',
          `refs/tags/v${version}`,
        ],
      }),
      sha,
    )
    assert.equal(
      git({
        args: [
          '--git-dir',
          remote,
          'rev-parse',
          'refs/heads/proof',
        ],
      }),
      sha,
    )
    assert.equal(
      readFileSync(
        join(
          releases,
          `v${version}`,
          'notes.md',
        ),
        'utf8',
      ),
      `${notes}\n`,
    )
    const archive = join(
      releases,
      `v${version}`,
      'deslop.tgz',
    )
    const metadata = JSON.parse(execFileSync(
      'tar',
      [
        '-xOf',
        archive,
        'package/package.json',
      ],
      { encoding: 'utf8' },
    ))
    assert.equal(
      metadata.version,
      version,
    )
    git({
      args: [
        '-C',
        checkout,
        'fetch',
        '--tags',
        'origin',
      ],
    })
    const rerun = publish({ body: notes })
    assert.equal(
      rerun.status,
      0,
      rerun.stdout + rerun.stderr,
    )
    git({
      args: [
        '-C',
        checkout,
        'tag',
        '--delete',
        `v${version}`,
      ],
    })
    git({
      args: [
        '-C',
        checkout,
        'commit',
        '--allow-empty',
        '-m',
        'fix: later change',
      ],
    })
    const later = publish({
      body: notes,
      head: git({
        args: [
          '-C',
          checkout,
          'rev-parse',
          'HEAD',
        ],
      }),
    })
    assert.equal(
      later.status,
      0,
      later.stdout + later.stderr,
    )
    assert.equal(
      tags(),
      `v${version}`,
    )

    const installed = spawnSync(
      'sh',
      [
        join(
          project,
          'docs/install.sh',
        ),
        `v${version}`,
      ],
      {
        env: {
          ...env,
          RELEASE_TEST_VERSION: version,
        },
        encoding: 'utf8',
      },
    )
    assert.equal(
      installed.status,
      0,
      installed.stdout + installed.stderr,
    )
    const reported = execFileSync(
      join(
        root,
        'installed/bin/deslop',
      ),
      ['--version'],
      { encoding: 'utf8' },
    ).trim()
    assert.equal(
      reported,
      version,
    )
  },
)
