import { validateMopSettings } from '../mops/settings.ts'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import picomatch from 'picomatch'
import { git, DeslopError } from './process.ts'
import { regularFile } from './scope.ts'
import { optionalGit } from './git.ts'
import type { Config, Kind, ModelChoice, Places, Selection, Settings } from './types.ts'
import {
  DEFAULT_SKILLS,
  canonicalSkill,
  defaultSkills,
  instructionPaths,
} from './instructions.ts'
import { TRY_MODES } from './try.ts'
import { testLayoutRule } from './test-layout.ts'

const MILLISECONDS_PER_MINUTE = 60_000
const ORIGIN_COMPONENTS = 2
const REPO_HASH_LENGTH = 8
const PRICE_COMPONENTS = 3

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

function strings({ value }: { value: unknown }) {
  return (
    Array.isArray(value) &&
    value.every(item => typeof item === 'string' && item.trim())
  )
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

function validateCommandTimeouts({ config }: { config: Config }) {
  const { commandTimeoutMinutes = {} } = config

  if (!object({ value: commandTimeoutMinutes })) {
    fail({ message: 'commandTimeoutMinutes must map command names to minutes' })
  }

  Object.entries(commandTimeoutMinutes).forEach(([
    name,
    minutes,
  ]) => {
    if (!Object.hasOwn(
      config.commands,
      name,
    )) {
      fail({ message: `commandTimeoutMinutes names an unknown command: ${name}` })
    }

    agentTimeoutDelay({
      minutes,
      setting: `commandTimeoutMinutes[${JSON.stringify(name)}]`,
    })
  })
}

export function validateModels({ models = {} }: { models?: Record<string, ModelChoice> }) {
  if (!object({ value: models })) {
    fail({ message: 'reviewerModels must be an object' })
  }

  ;(Object.entries(models)).forEach(([
    provider,
    choice,
  ]) => {
    if (
      !object({ value: choice }) ||
      !Object.keys(choice).every(key => [
        'model',
        'effort',
      ].includes(key)) ||
      !Object.values(choice).every(
        value => typeof value === 'string' && value.trim(),
      )
    ) {
      fail({ message: `Invalid model settings for ${provider}` })
    }
  })
}

const repositoryPath = ({ path }: { path: unknown }) => typeof path === 'string'
  && /^[^/]/.test(path)
  && !path.split('/').includes('..')

export function validateConfig({
  config,
  root,
}: {
  config: Config
  root: string
}) {
  const keys = [
    'commands',
    'kinds',
    'instructions',
    'checkFixAttempts',
    'commandTimeoutMinutes',
    'reviewerModels',
    'agentTimeoutMinutes',
    'reviewers',
    'publishLocal',
    'fallbackLint',
    'tryNotes',
    'tryPaths',
    'tryBrowser',
    'reReview',
    'prBody',
    'reuseIgnoresNames',
    'testLayout',
    'mops',
    'facts',
    'maxLines',
    'comments',
    'logging',
  ]

  if (!object({ value: config }) || Object.keys(config).some(key => !keys.includes(key))) {
    fail({ message: 'Config contains unsupported settings' })
  }

  if (
    !object({ value: config.commands }) ||
    !Object.values(config.commands).every(
      command => typeof command === 'string' && command.trim(),
    )
  ) {
    fail({ message: 'commands must map names to shell commands' })
  }

  if (
    config.checkFixAttempts !== undefined &&
    (!Number.isInteger(config.checkFixAttempts) || config.checkFixAttempts < 0)
  ) {
    fail({ message: 'checkFixAttempts must be a nonnegative integer' })
  }

  if (
    config.publishLocal !== undefined &&
    typeof config.publishLocal !== 'boolean'
  ) {
    fail({ message: 'publishLocal must be boolean' })
  }

  if (
    config.fallbackLint !== undefined &&
    typeof config.fallbackLint !== 'boolean'
  ) {
    fail({ message: 'fallbackLint must be boolean' })
  }

  if (config.reuseIgnoresNames !== undefined && !(Array.isArray(config.reuseIgnoresNames)
    && config.reuseIgnoresNames.every(glob => typeof glob === 'string' && glob.trim()))) {
    fail({ message: 'reuseIgnoresNames must be a list of nonempty globs' })
  }

  if (config.reReview !== undefined && typeof config.reReview !== 'boolean') {
    fail({ message: 'reReview must be boolean' })
  }

  if (config.prBody !== undefined && ![
    'suggest',
    'apply',
    'off',
  ].includes(config.prBody)) {
    fail({ message: 'prBody must be suggest, apply or off' })
  }

  if (
    config.tryNotes !== undefined &&
    !(typeof config.tryNotes === 'string' && config.tryNotes.trim())
  ) {
    fail({ message: 'tryNotes must be a nonempty string' })
  }

  const { tryPaths = [] } = config

  if (!Array.isArray(tryPaths) || !tryPaths.every(path => repositoryPath({ path }))) {
    fail({ message: 'tryPaths must list paths inside the repository' })
  }

  if (
    config.tryBrowser !== undefined &&
    !(typeof config.tryBrowser === 'string' && config.tryBrowser.trim())
  ) {
    fail({ message: 'tryBrowser must be a nonempty string' })
  }

  try {
    validateMopSettings({ config })
  } catch (error) {
    fail({ message: error.message })
  }

  if (config.instructions !== undefined) {
    validateInstructions({
      instructions: config.instructions,
      root,
    })
  }

  if (!Array.isArray(config.kinds) || !config.kinds.length) {
    fail({ message: 'kinds must be nonempty' })
  }

  const names = new Set<string>()

  ;(config.kinds).forEach(kind => {
    if (
      !object({ value: kind }) ||
      typeof kind.name !== 'string' ||
      names.has(kind.name) ||
      !strings({ value: kind.match }) ||
      !kind.match.length ||
      !strings({ value: kind.commands }) ||
      !strings({ value: kind.checks })
    ) {
      fail({ message: 'Each kind needs a unique name, patterns, commands and checks' })
    }

    if (kind.ciRequired !== undefined && typeof kind.ciRequired !== 'boolean') {
      fail({ message: `ciRequired must be boolean in ${kind.name}` })
    }

    if (kind.try !== undefined && !TRY_MODES.includes(kind.try)) {
      fail({ message: `try must be none, code or ui in ${kind.name}` })
    }

    if (kind.ciRequired && !kind.checks.length) {
      fail({ message: `ciRequired needs CI checks in ${kind.name}` })
    }

    names.add(kind.name)

    if (kind.commands.some(name => !Object.hasOwn(
      config.commands,
      name,
    ))) {
      fail({ message: `Unknown command in ${kind.name}` })
    }

    if (
      kind.checks.some(
        name => name === 'deslop' || /^coderabbit(?:ai)?$/i.test(name),
      )
    ) {
      fail({ message: 'Checks cannot include deslop or CodeRabbit' })
    }

    if (
      kind.instructions !== undefined &&
      (!strings({ value: kind.instructions }) ||
        kind.instructions.some(
          name =>
            !Object.hasOwn(
              DEFAULT_SKILLS,
              canonicalSkill({ name }),
            ) &&
            !Object.hasOwn(
              config.instructions || {},
              name,
            ),
        ))
    ) {
      fail({ message: `Unknown instructions in ${kind.name}` })
    }
  })

  if (config.agentTimeoutMinutes !== undefined) {
    agentTimeoutDelay({ minutes: config.agentTimeoutMinutes })
  }

  validateCommandTimeouts({ config })

  validateModels({ models: config.reviewerModels })

  validateReviewers({ reviewers: config.reviewers })

  return config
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
  const settings = existsSync(file) ? readJson({ path: file }) : {}

  if (
    !object({ value: settings }) ||
    Object.keys(settings).some(
      key => ![
        'reviewer',
        'reviewerModels',
        'agentTimeoutMinutes',
        'prices',
      ].includes(key),
    )
  ) {
    fail({ message: 'Unsupported machine settings' })
  }

  if (
    settings.reviewer !== undefined &&
    !(typeof settings.reviewer === 'string' && settings.reviewer.trim()) &&
    !(strings({ value: settings.reviewer }) && settings.reviewer.length)
  ) {
    fail({ message: 'reviewer must be a provider or nonempty list' })
  }

  if (settings.agentTimeoutMinutes !== undefined) {
    agentTimeoutDelay({ minutes: settings.agentTimeoutMinutes })
  }

  validateModels({ models: settings.reviewerModels })

  if (
    settings.prices !== undefined &&
    (!object({ value: settings.prices }) ||
      !Object.values(settings.prices).every(
        price =>
          object({ value: price }) &&
          Object.keys(price).length === PRICE_COMPONENTS &&
          [
            'in',
            'cached',
            'out',
          ].every(
            key => typeof price[key] === 'number' && Number.isFinite(price[key]) && price[key] >= 0,
          ),
      ))
  ) {
    fail({ message: 'prices must map models to {"in", "cached", "out"} dollars per million tokens' })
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
  config.instructions = {
    ...(await repoSkills({ root: places.root })),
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
    config.instructions = {
      ...config.instructions,
      ...instructionPaths({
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
      }),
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

function validateReviewers({ reviewers = {} }: { reviewers?: Config['reviewers'] }) {
  if (!object({ value: reviewers })) {
    fail({ message: 'reviewers must map provider names to commands' })
  }

  ;(Object.values(reviewers)).forEach(reviewer => {
    if (
      !object({ value: reviewer }) ||
        !strings({ value: reviewer.command }) ||
        !reviewer.command.length ||
        (reviewer.resume !== undefined &&
          (!strings({ value: reviewer.resume }) || !reviewer.resume.length))
    ) {
      fail({ message: 'Custom providers need argv command and optional resume arrays' })
    }
  })
}
