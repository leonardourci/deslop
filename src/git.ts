import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { git } from './process.ts'

const STATUS_PATH_OFFSET = 3

function optionalFailure({ error }) {
  if (error.code !== 'COMMAND') {
    throw error
  }

  return null
}

function hookValue({
  hooks,
  name,
}: {
  hooks: string
  name: string
}) {
  const path = join(
    hooks,
    name,
  )

  try {
    return [
      name,
      statSync(path).mode,
      readFileSync(path).toString('base64'),
    ]
  } catch (error) {
    return unreadableHook({ error })
  }
}

function unreadableHook({ error }) {
  if (![
    'EISDIR',
    'ENOENT',
  ].includes(error.code)) {
    throw error
  }

  return undefined
}

export async function optionalGit({
  cwd,
  args,
}: {
  cwd: string
  args: string[]
}) {
  try {
    return await git({
      cwd,
      args,
    })
  } catch (error) {
    return optionalFailure({ error })
  }
}

export async function dirtyPaths({ cwd }: { cwd: string }) {
  const output = await git({
    cwd,
    args: [
      'status',
      '--porcelain',
      '-z',
      '--untracked-files=all',
    ],
  })
  const paths = []
  const records = output.split('\0').filter(Boolean)

  for (let i = 0; i < records.length; i++) {
    paths.push(records[i].slice(STATUS_PATH_OFFSET))
    const renamed = /^[RC]|^.[RC]/.test(records[i])
    paths.push(...renamed ? [records[i + 1]] : [])
    i += renamed ? 1 : 0
  }

  return paths
}

export async function gitState({ cwd }: { cwd: string }) {
  const branch = await git({
    cwd,
    args: [
      'symbolic-ref',
      '--short',
      'HEAD',
    ],
  })
  const commands = [
    [
      'rev-parse',
      'HEAD',
    ],
    [
      'symbolic-ref',
      'HEAD',
    ],
    [
      'ls-files',
      '--stage',
    ],
  ]
  const values: unknown[] = await Promise.all(
    commands.map(args =>
      git({
        cwd,
        args,
      })),
  )
  const configuration =
    (await optionalGit({
      cwd,
      args: [
        'config',
        '--null',
        '--list',
      ],
    })) || ''
  values.push(
    configuration
      .split('\0')
      .filter(entry => {
        const key = entry.split('\n')[0].toLowerCase()

        return (
          key.startsWith(`branch.${branch.toLowerCase()}.`) ||
          /^(core\.hookspath|remote\.origin\.|user\.|commit\.|gpg\.|extensions\.worktreeconfig)/.test(
            key,
          )
        )
      })
      .sort(),
  )

  if (
    (await optionalGit({
      cwd,
      args: [
        'config',
        '--bool',
        '--get',
        'extensions.worktreeConfig',
      ],
    })) === 'true'
  ) {
    const path = await git({
      cwd,
      args: [
        'rev-parse',
        '--git-path',
        'config.worktree',
      ],
    })
    values.push(
      existsSync(resolve(
        cwd,
        path,
      ))
        ? readFileSync(
          resolve(
            cwd,
            path,
          ),
          'utf8',
        )
        : null,
    )
  }

  const hooksPath = await optionalGit({
    cwd,
    args: [
      'config',
      '--get',
      'core.hooksPath',
    ],
  })
  const hooks = resolve(
    cwd,
    hooksPath ||
      (await git({
        cwd,
        args: [
          'rev-parse',
          '--git-path',
          'hooks',
        ],
      })),
  )

  const hooksValues = existsSync(hooks) ? readdirSync(hooks).sort()
    .map(name => hookValue({
      hooks,
      name,
    }))
    .filter(Boolean) : []
  values.push(...hooksValues)

  return createHash('sha256').update(JSON.stringify(values))
    .digest('hex')
}
