import { configDiagnostics, pointer } from './config/diagnostics.ts'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import picomatch from 'picomatch'
import { git, DeslopError } from './process.ts'
import { regularFile } from './scope.ts'
import { optionalGit } from './git.ts'
import type { Config, Kind, Places, Selection, Settings } from './types.ts'
import {
  DEFAULT_SKILLS,
  canonicalSkill,
  defaultSkills,
  instructionPaths,
} from './instructions.ts'
import { testLayoutRule } from './test-layout.ts'

export type InstructionSource = {
  scope: 'project' | 'machine' | 'environment'
  path: string
  pointer: string
}
const MILLISECONDS_PER_MINUTE = 60_000
const ORIGIN_COMPONENTS = 2
const REPO_HASH_LENGTH = 8

export const CONFIG_FILE = 'deslop.config.json'

function fail({ message }: { message: string }): never {
  throw new DeslopError(
    'CONFIG',
    message,
  )
}

function object({ value }: { value: unknown }) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function readJson({ path }: { path: string }) {
  try {
    return JSON.parse(readFileSync(
      path,
      'utf8',
    ))
  } catch (error) {
    fail({ message: `Cannot read ${path}: ${error.message}` })
  }
}

export function agentTimeoutDelay({
  minutes,
  setting = 'agentTimeoutMinutes',
}: {
  minutes: unknown
  setting?: string
}) {
  const maximumDelay = 2_147_483_647
  const requirement = `${setting} must be a positive number of minutes with a delay of at most ${maximumDelay} ms`

  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) {
    fail({ message: requirement })
  }

  if (minutes > maximumDelay / MILLISECONDS_PER_MINUTE) {
    fail({ message: requirement })
  }

  return Math.max(
    1,
    Math.min(
      maximumDelay,
      minutes * MILLISECONDS_PER_MINUTE,
    ),
  )
}

export function validateConfig({
  config,
  root,
}: {
  config: unknown
  root: string
}) {
  const errors = configDiagnostics({
    value: config,
    root,
  })

  if (errors.length) {
    fail({ message: errors.map(error => error.message).join('\n') })
  }

  return config as Config
}

export function select({
  config,
  paths,
  hasTests = false,
}: {
  config: Config
  paths: Iterable<string>
  hasTests?: boolean
}) {
  const selected = new Set<Kind>()
  const instructions = new Set<string>()
  const skillPaths: Record<string, string[]> = Object.create(null)

  Array.from(paths).forEach(path => {
    const kind = config.kinds.find(kind =>
      picomatch(
        kind.match,
        { dot: true },
      )(path))

    if (!kind) {
      fail({ message: `No change kind matches ${path}` })
    }

    selected.add(kind)
    const names =
      kind.instructions ||
      defaultSkills({
        kind,
        path,
        hasTests,
      })

    ;(new Set(names.map(name => canonicalSkill({ name })))).forEach(skill => {
      instructions.add(skill)

      if (!skillPaths[skill]) {
        skillPaths[skill] = []
      }

      skillPaths[skill].push(path)
    })
  })

  const kinds = [...selected]

  return {
    kinds: kinds.map(kind => kind.name),
    commands: [...new Set(kinds.flatMap(kind => kind.commands))],
    checks: [...new Set(kinds.flatMap(kind => kind.checks))],
    requiredChecks: [
      ...new Set(
        kinds.filter(kind => kind.ciRequired).flatMap(kind => kind.checks),
      ),
    ],
    skillPaths,
    instructions: [
      ...Object.keys(DEFAULT_SKILLS).filter(name => instructions.has(name)),
      ...Array.from(instructions).filter(
        name => !Object.hasOwn(
          DEFAULT_SKILLS,
          name,
        ),
      ),
    ],
  }
}

export function instructionsFor({
  root,
  config,
  selection,
}: {
  root: string
  config: Config
  selection: Selection
}) {
  const paths = {
    ...DEFAULT_SKILLS,
    ...instructionPaths({
      root,
      instructions: config.instructions,
    }),
  }
  const enabled = selection.instructions.filter(name => paths[name] !== false)
  const skills = enabled.map(name => `${name}:\n${readFileSync(
    paths[name],
    'utf8',
  )}`)

  if (enabled.some(name => [
    'review-code',
    'audit-tests',
  ].includes(name))) {
    skills.push(testLayoutRule({ config }))
  }

  return skills.join('\n\n')
}

function validateInstructions({
  instructions,
  root,
}: {
  instructions: Record<string, string | false>
  root: string
}) {
  if (!object({ value: instructions })) {
    fail({ message: 'instructions must map skill names to files or false' })
  }

  ;(Object.entries(instructions)).forEach(([
    name,
    file,
  ]) => {
    if (file === false) {
      return
    }

    if (
      typeof file !== 'string' ||
      !file.trim() ||
      !existsSync(resolve(
        root,
        file,
      ))
    ) {
      fail({ message: `Missing instructions file: ${name}` })
    }
  })
}

export function repoKey({
  origin,
  root,
}: {
  origin?: string | null
  root: string
}) {
  const parts = origin?.replace(
    /\.git\/?$/,
    '',
  ).split(/[/:]/)
    .filter(Boolean) ?? []
  const ownerAndRepoOrCheckout = parts.length >= ORIGIN_COMPONENTS
    ? parts.slice(-ORIGIN_COMPONENTS).join('--')
    : `${basename(root)}-${createHash('sha256').update(root)
      .digest('hex')
      .slice(
        0,
        REPO_HASH_LENGTH,
      )}`

  return ownerAndRepoOrCheckout.replace(
    /[^\w.-]+/g,
    '-',
  )
}

export async function locations({ cwd }: { cwd: string }) {
  const root = await git({
    cwd,
    args: [
      'rev-parse',
      '--show-toplevel',
    ],
  })
  const common = await git({
    cwd: root,
    args: [
      'rev-parse',
      '--path-format=absolute',
      '--git-common-dir',
    ],
  })
  const origin = await optionalGit({
    cwd: root,
    args: [
      'remote',
      'get-url',
      'origin',
    ],
  })
  const home = join(
    homedir(),
    '.deslop',
  )
  const lock = resolve(
    root,
    await git({
      cwd: root,
      args: [
        'rev-parse',
        '--git-path',
        'deslop.lock',
      ],
    }),
  )

  return {
    root,
    common,
    home,
    repoHome: join(
      home,
      'repos',
      repoKey({
        origin,
        root,
      }),
    ),
    lock,
  }
}

export function loadSettings({ home }: { home: string }): Settings {
  const file = join(
    home,
    'settings.json',
  )
  const settings: Settings = existsSync(file) ? readJson({ path: file }) : {}
  const errors = configDiagnostics({
    value: settings,
    root: home,
    scope: 'person',
  })

  if (errors.length) {
    fail({ message: errors.map(error => error.message).join('\n') })
  }

  return settings
}

async function repoSkills({ root }: { root: string }) {
  const candidates = Object.keys(DEFAULT_SKILLS).flatMap(name =>
    [
      '.agents',
      '.claude',
    ].map(folder => ({
      name,
      path: `${folder}/skills/${name}/SKILL.md`,
    })))
  const tracked = new Set(
    (
      await git({
        cwd: root,
        args: [
          'ls-files',
          '-z',
          '--',
          ...candidates.map(({ path }) => path),
        ],
      })
    ).split('\0'),
  )
  const found: Record<string, string> = {}

  ;(candidates).forEach(({
    name,
    path,
  }) => {
    const file = tracked.has(path) && regularFile({
      cwd: root,
      path,
    })

    if (file && !found[name]) {
      found[name] = file
    }
  })

  return found
}

export async function loadConfig({
  places,
  env = process.env,
}: {
  places: Places
  env?: NodeJS.ProcessEnv
}) {
  const file = [
    join(
      places.root,
      CONFIG_FILE,
    ),
    join(
      places.repoHome,
      'config.json',
    ),
  ].find(path => existsSync(path))

  if (!file) {
    fail({ message: 'No config; run deslop init' })
  }

  const config = validateConfig({
    root: places.root,
    config: readJson({ path: file }),
  })

  return await resolveConfig({
    places,
    config,
    env,
    source: {
      scope: file === join(
        places.root,
        CONFIG_FILE,
      ) ? 'project' : 'machine',
      path: file,
    },
  })
}

export async function resolveConfig({
  places,
  config,
  env = process.env,
  origins = {},
  source = {
    scope: 'project',
    path: join(
      places.root,
      CONFIG_FILE,
    ),
  },
}: {
  places: Places
  config: Config
  env?: NodeJS.ProcessEnv
  origins?: Record<string, InstructionSource>
  source?: Pick<InstructionSource, 'scope' | 'path'>
}) {
  const tracked = await repoSkills({ root: places.root })
  Object.entries(tracked).forEach(([
    name,
    path,
  ]) => {
    origins[name] = {
      scope: 'project',
      path,
      pointer: '',
    }
  })
  Object.keys(config.instructions || {}).forEach(name => {
    origins[canonicalSkill({ name })] = {
      ...source,
      pointer: pointer({
        parts: [
          'instructions',
          name,
        ],
      }),
    }
  })
  config.instructions = {
    ...tracked,
    ...instructionPaths({
      root: places.root,
      instructions: config.instructions,
    }),
  }
  const localSkills = join(
    places.repoHome,
    'skills',
  )

  if (existsSync(localSkills) && statSync(localSkills).isDirectory()) {
    const local = instructionPaths({
      root: localSkills,
      instructions: Object.fromEntries(
        readdirSync(localSkills)
          .filter(name => {
            const file = join(
              localSkills,
              name,
              'SKILL.md',
            )

            return existsSync(file) && statSync(file).isFile()
          })
          .map(name => [
            name,
            join(
              name,
              'SKILL.md',
            ),
          ]),
      ),
    })
    Object.entries(local).forEach(([
      name,
      path,
    ]) => {
      origins[name] = {
        scope: 'machine',
        path: String(path),
        pointer: '',
      }
    })
    config.instructions = {
      ...config.instructions,
      ...local,
    }
  }

  if (env.DESLOP_INSTRUCTIONS) {
    const localFile = resolve(env.DESLOP_INSTRUCTIONS)
    const instructions = readJson({ path: localFile })
    const root = dirname(localFile)
    validateInstructions({
      instructions,
      root,
    })
    Object.keys(instructions).forEach(name => {
      origins[canonicalSkill({ name })] = {
        scope: 'environment',
        path: localFile,
        pointer: pointer({ parts: [name] }),
      }
    })
    config.instructions = {
      ...config.instructions,
      ...instructionPaths({
        root,
        instructions,
      }),
    }
  }

  return config
}
