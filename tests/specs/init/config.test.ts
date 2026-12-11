import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { passed, failed } from '../../helpers/run-deslop.ts'

test(
  'init creates repo config without a workflow and shape works outside a repository',
  t => {
    const f = createScratchRepo({ t: t })
    rmSync(join(
      f.root,
      'deslop.config.json',
    ))
    f.commit()
    const missing = f.call({ args: ['init'] })
    failed({
      result: missing,
      code: 'USAGE',
    })
    assert.match(
      missing.stderr,
      /Missing --command; pass --command tests="npm test"/,
    )
    failed({
      result: f.call({
        args: [
          'init',
          '--command',
          'npm test',
        ],
      }),
      code: 'USAGE',
    })
    passed({
      result: f.call({
        args: [
          'init',
          '--command',
          'tests=npm test',
          '--check',
          'Tests',
        ],
      }),
    })
    assert.equal(
      existsSync(join(
        f.root,
        '.github/workflows',
      )),
      false,
    )
    const template = join(
      f.root,
      '.github',
      'pull_request_template.md',
    )
    const written = readFileSync(
      template,
      'utf8',
    )
    assert.match(
      written,
      /^<!--\nHow to write this:/,
    )
    assert.deepEqual(
      written.match(/^#{2,3} .+/gm),
      [
        '## What and why',
        '## How to try it',
        '## Evidence',
        '## Where to focus',
        '### Intent',
        '### Intentional slop',
      ],
    )
    assert.match(
      written,
      /<details>\n<summary>deslop \(for agents\)<\/summary>/,
    )
    assert.match(
      written,
      /<!-- deslop:begin -->\n<!-- deslop:end -->/,
    )
    failed({
      result: f.call({
        args: [
          'init',
          '--command',
          'tests=npm test',
        ],
      }),
      code: 'CONFIG',
    })

    const reinit = ({ args = [] }: { args?: string[] } = {}) => {
      rmSync(join(
        f.root,
        'deslop.config.json',
      ))
      passed({
        result: f.call({
          args: [
            'init',
            '--command',
            'tests=npm test',
            '--check',
            'Tests',
            ...args,
          ],
        }),
      })
    }

    rmSync(template)
    mkdirSync(join(
      f.root,
      'docs',
    ))
    const existing = join(
      f.root,
      'docs',
      'PULL_REQUEST_TEMPLATE.txt',
    )
    const repoTemplate = '## Repository checklist\n\nKeep our checks.\n\n## What changed\n\nOur changes.\n'
    writeFileSync(
      existing,
      repoTemplate,
    )
    reinit({ args: ['--no-pr-template'] })
    assert.equal(
      readFileSync(
        existing,
        'utf8',
      ),
      repoTemplate,
    )
    reinit()
    assert.equal(
      existsSync(template),
      false,
    )
    const merged = readFileSync(
      existing,
      'utf8',
    )
    assert.ok(merged.startsWith(repoTemplate))
    assert.equal(
      merged.match(/## What changed/g).length,
      1,
    )
    assert.match(
      merged,
      /## What and why/,
    )
    assert.match(
      merged,
      /## Evidence/,
    )
    assert.match(
      merged,
      /## How to try it/,
    )
    assert.match(
      merged,
      /<summary>deslop \(for agents\)<\/summary>/,
    )
    reinit()
    assert.equal(
      readFileSync(
        existing,
        'utf8',
      ),
      merged,
    )
    const alternatives = join(
      f.root,
      '.github',
      'PULL_REQUEST_TEMPLATE',
    )
    mkdirSync(alternatives)
    writeFileSync(
      join(
        alternatives,
        'fix.md',
      ),
      '## Bug details\n',
    )
    reinit()
    assert.match(
      readFileSync(
        join(
          alternatives,
          'fix.md',
        ),
        'utf8',
      ),
      /^## Bug details\n[\s\S]*<summary>deslop \(for agents\)/,
    )
    rmSync(
      alternatives,
      { recursive: true },
    )
    rmSync(
      join(
        f.root,
        'docs',
      ),
      { recursive: true },
    )
    writeFileSync(
      join(
        f.root,
        'docs',
      ),
      'a file, not a folder',
    )
    reinit()
    assert.ok(existsSync(template))
    rmSync(template)
    reinit({ args: ['--no-pr-template'] })
    assert.equal(
      existsSync(template),
      false,
    )
    const external = join(
      f.home,
      'external-template.md',
    )
    writeFileSync(
      external,
      'External template stays unchanged.',
    )
    symlinkSync(
      external,
      template,
    )
    rmSync(join(
      f.root,
      'deslop.config.json',
    ))
    failed({
      result: f.call({
        args: [
          'init',
          '--command',
          'tests=npm test',
          '--check',
          'Tests',
        ],
      }),
      code: 'CONFIG',
    })
    assert.equal(
      readFileSync(
        external,
        'utf8',
      ),
      'External template stays unchanged.',
    )
    assert.equal(
      existsSync(join(
        f.root,
        'deslop.config.json',
      )),
      false,
    )
    const result = spawnSync(
      process.execPath,
      [
        f.cli,
        'shape',
      ],
      {
        cwd: f.home,
        env: f.env,
        encoding: 'utf8',
      },
    )
    passed({ result: result })
    assert.match(
      result.stdout,
      /Potentially long/,
    )
    assert.match(
      result.stdout,
      /20 lines/,
    )
  },
)
test(
  'init accepts an explicit config and repeated command/check options',
  t => {
    const f = createScratchRepo({ t: t })
    const source = join(
      f.home,
      'source.json',
    )
    writeFileSync(
      source,
      JSON.stringify(f.config),
    )
    rmSync(join(
      f.root,
      'deslop.config.json',
    ))
    passed({
      result: f.call({
        args: [
          'init',
          '--config',
          source,
        ],
      }),
    })
    assert.deepEqual(
      JSON.parse(readFileSync(
        join(
          f.root,
          'deslop.config.json',
        ),
        'utf8',
      )),
      f.config,
    )
    rmSync(join(
      f.root,
      'deslop.config.json',
    ))
    passed({
      result: f.call({
        args: [
          'init',
          '--command',
          'tests=npm test',
          '--command=lint=npm run lint',
          '--check',
          'Tests',
          '--check=Lint',
        ],
      }),
    })
    const config = JSON.parse(
      readFileSync(
        join(
          f.root,
          'deslop.config.json',
        ),
        'utf8',
      ),
    )
    assert.deepEqual(
      config.commands,
      {
        tests: 'npm test',
        lint: 'npm run lint',
      },
    )
    assert.deepEqual(
      config.kinds.at(-1).checks,
      [
        'Tests',
        'Lint',
      ],
    )
  },
)
test(
  'a machine-only config with no CI checks runs with local proof and no template',
  t => {
    const f = createScratchRepo({ t: t })
    rmSync(join(
      f.root,
      'deslop.config.json',
    ))
    f.commit()
    f.push()
    const init = f.call({
      args: [
        'init',
        '--machine',
        '--command',
        'tests=node check.cjs',
      ],
    })
    passed({ result: init })
    assert.match(
      init.stdout,
      /checks: none, so proof stays a local git note/,
    )
    assert.equal(
      existsSync(join(
        f.root,
        '.github',
      )),
      false,
    )
    const repos = join(
      f.home,
      '.deslop',
      'repos',
    )
    const config = JSON.parse(readFileSync(
      join(
        repos,
        readdirSync(repos)[0],
        'config.json',
      ),
      'utf8',
    ))
    assert.deepEqual(
      config.kinds.at(-1).checks,
      [],
    )
    assert.match(
      f.call({
        args: [
          'init',
          '--command',
          'tests=npm test',
        ],
      }).stderr,
      /Config already exists/,
    )
    const run = f.call({
      args: [
        'run',
        '--reviewer',
        'codex',
      ],
    })
    passed({ result: run })
    assert.match(
      run.stdout,
      /proof: local git note/,
    )
    assert.match(
      run.stdout,
      /agents: run deslop help/,
    )
    assert.equal(
      f.load().github.some(args => args.includes('--method')),
      false,
    )
  },
)
test(
  'an existing Intentional slop section is not added twice',
  t => {
    const f = createScratchRepo({ t: t })
    rmSync(join(
      f.root,
      'deslop.config.json',
    ))
    f.commit()
    const template = join(
      f.root,
      '.github',
      'pull_request_template.md',
    )
    const existing = '## Intent\n\n<details>\n<summary>Intentional slop</summary>\n\n</details>\n'
    mkdirSync(join(
      f.root,
      '.github',
    ))
    writeFileSync(
      template,
      existing,
    )
    passed({
      result: f.call({
        args: [
          'init',
          '--command',
          'tests=npm test',
        ],
      }),
    })
    const merged = readFileSync(
      template,
      'utf8',
    )
    assert.ok(merged.startsWith(existing))
    assert.equal(
      merged.match(/Intentional slop/g).length,
      1,
    )
    assert.match(
      merged,
      /<summary>deslop \(for agents\)<\/summary>[\s\S]*### Intent/,
    )
  },
)
