import { existsSync, lstatSync, readdirSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve, relative, sep } from 'node:path'
import { git, DeslopError } from './process.ts'
import { testFile } from './instructions.ts'
import type { Config, Scope } from './types.ts'

const INSTRUCTION_ROOTS = [
  '.agents',
  '.claude',
  '.codex',
  'skills',
]
const TOOL_FOLDERS = {
  '/opt': 'read',
  '/opt/homebrew/var': 'deny',
  '/usr/local': 'read',
  '/usr/local/var': 'deny',
  '/Applications/Xcode.app': 'read',
  '/Library/Developer': 'read',
  '/private/var/db/xcode_select_link': 'read',
  '/private/var/select': 'read',
}
const APP_FOLDER = /(?:^|\/)(?:node_modules|\.pnpm-store|\.venv|venv|vendor|target|dist|build|out|coverage|\.next|\.turbo|\.vite|\.expo|\.react-router|\.cache)\/$/
// KEEP: Claude's sandbox lets every command write into the temporary folder that all its sessions share.
const OTHER_SESSIONS = process.platform === 'darwin' ? [`${realpathSync('/tmp')}/claude-${process.getuid()}/-*`] : []
const NESTED_SECRETS = [
  '.env',
  '.env.*',
  '.dev.vars',
  '*.pem',
  '*.key',
  '*.p12',
  '*.pfx',
  '*.jks',
  '*.keystore',
].map(name => `**/${name}`)
const SECRET_VARIABLE = /token|secret|key|password|credential/i
const ROOT_TEST_FOLDERS = [
  'test',
  'tests',
  '__tests__',
]
const TEST_FOLDER = /^(?:.*?\/)??(?:tests?|__tests__|specs?)(?=\/)/
const split = ({ value }: { value: string }) => value.split('\0').filter(Boolean)

export function regularFile({
  cwd,
  path,
}: {
  cwd: string
  path: string
}) {
  const absolute = resolve(
    cwd,
    path,
  )

  if (!absolute.startsWith(cwd + sep) || !existsSync(absolute)) {
    return null
  }

  if (!lstatSync(absolute).isFile()) {
    return null
  }

  let parent = dirname(absolute)

  while (parent !== cwd && !lstatSync(parent).isSymbolicLink()) {
    parent = dirname(parent)
  }

  if (parent !== cwd) {
    return null
  }

  return absolute
}

export function instructionPath({
  path,
  configured = [],
}: {
  path: string
  configured?: string[]
}) {
  return (
    INSTRUCTION_ROOTS.includes(path.split('/')[0]) ||
    /(^|\/)(AGENTS|CLAUDE)\.md$/.test(path) ||
    configured.includes(path)
  )
}

function projectPath({
  cwd,
  path,
}: {
  cwd: string
  path: string
}) {
  const absolute = resolve(
    cwd,
    path,
  )

  if (
    !absolute.startsWith(cwd + sep) ||
    relative(
      cwd,
      absolute,
    )
      .split(sep)
      .some(part => part.toLowerCase() === '.git')
  ) {
    throw new DeslopError(
      'EDITOR_SCOPE',
      'Git metadata and paths outside the project are not editable',
    )
  }

  return regularFile({
    cwd,
    path,
  })
}

export const inside = ({
  folder,
  path,
}: {
  folder: string
  path: string
}) => `${path}/`.replace(
  '//',
  '/',
).startsWith(`${folder}/`.replace(
  '//',
  '/',
))

export async function reviewScope({
  cwd,
  base,
  paths,
  wholeFiles = [],
  config,
}: {
  cwd: string
  base: string
  paths?: string[]
  wholeFiles?: string[]
  config: Config
}) {
  const [
    diff,
    tracked,
    ignored,
    untracked,
  ] = await Promise.all([
    paths
      ? paths.join('\0')
      : git({
        cwd,
        args: [
          'diff',
          '--name-only',
          '--no-renames',
          '-z',
          base,
          'HEAD',
        ],
      }),
    git({
      cwd,
      args: [
        'ls-files',
        '-z',
      ],
    }),
    git({
      cwd,
      args: [
        'ls-files',
        '--others',
        '--ignored',
        '--exclude-standard',
        '--directory',
        '-z',
      ],
    }),
    git({
      cwd,
      args: [
        'ls-files',
        '--others',
        '--exclude-standard',
        '--directory',
        '-z',
      ],
    }),
  ])
  const configured = Object.values(config.instructions || {})
    .filter(file => typeof file === 'string')
    .map(path => relative(
      cwd,
      resolve(
        cwd,
        path,
      ),
    ).split(sep)
      .join('/'))
  const trackedFiles = new Set(split({ value: tracked }))
  const instructionFiles = split({ value: diff }).filter(
    path =>
      trackedFiles.has(path) &&
      instructionPath({
        path,
        configured,
      }) &&
      (configured.includes(path) || /\.(md|mdx|rst|txt)$/i.test(path)) &&
      projectPath({
        cwd,
        path,
      }),
  )

  if (instructionFiles.some(path => /[*?[\]\r\n]/.test(path))) {
    throw new DeslopError(
      'EDITOR_SCOPE',
      'Instruction filenames with glob characters cannot receive a literal write grant',
    )
  }

  const excluded = [...new Set([
    ...split({ value: ignored }),
    ...split({ value: untracked }),
  ])]
  const opened = ({ path }: { path: string }) => APP_FOLDER.test(path)
    || config.tryPaths?.some(folder => inside({
      folder,
      path,
    }))
  const closedToTry = excluded.filter(path => !opened({ path }))
  const protectedInstructions = split({ value: tracked }).filter(
    path =>
      instructionPath({
        path,
        configured,
      }) && !instructionFiles.includes(path),
  )
  const normalDirectories = readdirSync(
    cwd,
    { withFileTypes: true },
  )
    .filter(
      entry =>
        entry.isDirectory() &&
        !INSTRUCTION_ROOTS.includes(entry.name) &&
        entry.name !== '.git' &&
        !excluded.some(path => path.replace(
          /\/$/,
          '',
        ) === entry.name),
    )
    .map(entry => entry.name)
  const sourceDirectories = [
    ...new Set([
      ...normalDirectories,
      'src',
      ...ROOT_TEST_FOLDERS,
    ]),
  ]

  return {
    writable: writablePaths({
      cwd,
      covered: [
        ...split({ value: diff }),
        ...wholeFiles,
      ],
      tracked: [...trackedFiles],
      configured,
      newSources: Boolean(paths),
    }),
    instructionFiles,
    protectedInstructions,
    excluded,
    closedToTry,
    normalDirectories: sourceDirectories,
    configured,
  }
}

function writablePaths({
  cwd,
  covered,
  tracked,
  configured,
  newSources,
}: {
  cwd: string
  covered: string[]
  tracked: string[]
  configured: string[]
  newSources: boolean
}) {
  const files = covered.filter(path => regularFile({
    cwd,
    path,
  }))
  const folders = [
    ...ROOT_TEST_FOLDERS,
    ...tracked.filter(testFile).map(path => path.match(TEST_FOLDER)?.[0] ?? dirname(path)),
    ...(newSources ? files.map(path => dirname(path)) : []),
  ].filter(folder => folder !== '.')

  return [...new Set([
    ...files,
    ...folders,
  ])].filter(path => !instructionPath({
    path,
    configured,
  }))
}

export function codexFilesystem({
  cwd,
  common,
  scope,
  findingsFile,
  program,
  tryDir,
}: {
  cwd: string
  common: string
  scope: Scope
  findingsFile: string
  program: string
  tryDir?: string
}) {
  const rules: Record<string, string> = {
    ':minimal': 'read',
    ':tmpdir': tryDir ? 'write' : 'deny',
    ':slash_tmp': 'deny',
    ...toolFolders(),
    [program.endsWith('.js') ? dirname(dirname(program)) : program]: 'read',
    [cwd]: tryDir ? 'write' : 'read',
    ...Object.fromEntries((tryDir ? [] : scope.writable).map(path => [
      resolve(
        cwd,
        path,
      ),
      'write',
    ])),
    [join(
      cwd,
      '.git',
    )]: 'read',
    [common]: 'read',
  }

  for (const root of INSTRUCTION_ROOTS) {
    rules[join(
      cwd,
      root,
    )] = 'read'
  }

  for (const file of [
    'AGENTS.md',
    'CLAUDE.md',
    ...scope.protectedInstructions,
  ]) {
    rules[resolve(
      cwd,
      file,
    )] = 'read'
  }

  for (const path of scope.instructionFiles) {
    rules[resolve(
      cwd,
      path,
    )] = 'write'
  }

  const hidden = tryDir ? [
    '.deslop',
    ...hiddenFromTry({ scope }),
  ] : scope.excluded

  for (const path of hidden) {
    rules[resolve(
      cwd,
      path,
    )] = 'deny'
  }

  rules[findingsFile] = 'write'

  if (tryDir) {
    rules[tryDir] = 'write'
  }

  return rules
}

const toolFolders = () => Object.fromEntries(Object.entries(TOOL_FOLDERS)
  .filter(([path]) => existsSync(path)))

const hiddenFromTry = ({ scope }: { scope: Scope }) => [
  ...scope.closedToTry,
  ...NESTED_SECRETS,
]

export function claudeSandbox({
  cwd,
  common,
  scope,
  tryDir,
  env,
}: {
  cwd: string
  common: string
  scope: Scope
  tryDir: string
  env: NodeJS.ProcessEnv
}) {
  const inside = ({ path }: { path: string }) => resolve(
    cwd,
    path,
  )

  return {
    enabled: true,
    failIfUnavailable: true,
    allowUnsandboxedCommands: false,
    autoAllowBashIfSandboxed: true,
    filesystem: {
      denyRead: [
        homedir(),
        realpathSync('/tmp'),
        inside({ path: '.deslop' }),
        ...hiddenFromTry({ scope }).map(path => inside({ path })),
      ],
      allowRead: [
        cwd,
        common,
        tryDir,
      ],
      allowWrite: [tryDir],
      denyWrite: [
        common,
        inside({ path: '.git' }),
        ...OTHER_SESSIONS,
      ],
    },
    network: { allowLocalBinding: true },
    credentials: {
      envVars: Object.keys(env).filter(name => SECRET_VARIABLE.test(name))
        .map(name => ({
          name,
          mode: 'deny',
        })),
    },
  }
}

export function claudeEdits({
  cwd,
  common,
  scope,
  findingsFile,
  tryDir,
}: {
  cwd: string
  common: string
  scope: Scope
  findingsFile: string
  tryDir?: string
}) {
  const absolute = ({ path }: { path: string }) => '/' + resolve(
    cwd,
    path,
  )
  const literalPath = ({ path }: { path: string }) => absolute({ path }).replace(
    /[\\*?[\]]/g,
    '\\$&',
  )
  const editable = tryDir
    ? [
      absolute({ path: '*' }),
      ...scope.normalDirectories.map(path => `${absolute({ path })}/**`),
    ]
    : scope.writable.flatMap(path => [
      literalPath({ path }),
      `${literalPath({ path })}/**`,
    ])
  const allow = [
    ...editable.map(path => `Edit(${path})`),
    ...scope.instructionFiles.map(path => `Edit(${absolute({ path })})`),
    `Edit(${literalPath({ path: findingsFile })})`,
    ...(tryDir ? [`Edit(${literalPath({ path: tryDir })}/**)`] : []),
  ]
  allow.push(
    ...allow.map(rule => rule.replace(
      /^Edit\(/,
      'Write(',
    )),
    `Read(${literalPath({ path: findingsFile })})`,
    ...(tryDir ? [`Read(${literalPath({ path: tryDir })}/**)`] : []),
  )
  const hidden = tryDir ? scope.closedToTry : scope.excluded
  const denied = new Set([
    '.git',
    common,
    ...hidden,
    ...scope.protectedInstructions,
    ...[
      'AGENTS.md',
      'CLAUDE.md',
    ].filter(
      path => !scope.instructionFiles.includes(path),
    ),
  ])
  const deny = [
    ...(tryDir ? NESTED_SECRETS.map(path => `Read(${absolute({ path })})`) : []),
    ...(tryDir ? [
      'Bash(git:*)',
      'Bash(gh:*)',
    ] : ['Bash']),
    'Agent',
  ]

  for (const path of denied) {
    deny.push(
      `Edit(${literalPath({ path })})`,
      `Edit(${literalPath({ path }).replace(
        /\/$/,
        '',
      )}/**)`,
      `Write(${literalPath({ path })})`,
      `Write(${literalPath({ path }).replace(
        /\/$/,
        '',
      )}/**)`,
    )
  }

  for (const path of hidden) {
    const literal = literalPath({ path })
    deny.push(
      `Read(${literal})`,
      `Read(${literal.replace(
        /\/$/,
        '',
      )}/**)`,
    )
  }

  return {
    allow,
    deny,
  }
}

export async function assertInstructionScope({
  cwd,
  scope,
}: {
  cwd: string
  scope: Scope
}) {
  const [
    diff,
    untracked,
  ] = await Promise.all([
    git({
      cwd,
      args: [
        'diff',
        '--name-only',
        '-z',
        'HEAD',
      ],
    }),
    git({
      cwd,
      args: [
        'ls-files',
        '--others',
        '--exclude-standard',
        '-z',
      ],
    }),
  ])
  const outside = [
    ...split({ value: diff }),
    ...split({ value: untracked }),
  ].find(
    path =>
      instructionPath({
        path,
        configured: scope.configured,
      }) && !scope.instructionFiles.includes(path),
  )

  if (outside) {
    throw new DeslopError(
      'EDITOR_SCOPE',
      `Instruction file is outside the reviewed diff: ${outside}`,
    )
  }
}
