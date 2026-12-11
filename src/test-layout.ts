import { readFileSync, writeFileSync } from 'node:fs'
import picomatch from 'picomatch'
import { git } from './process.ts'
import { regularFile } from './scope.ts'
import { failureDetails } from './checks.ts'
import type { Check, Config } from './types.ts'

const DEFAULT_LAYOUT = {
  specs: ['tests/specs/*/**'],
  helpers: ['tests/helpers/**'],
}
const STATUS_FIELD_COUNT = 2
const SCRIPT_EXTENSIONS = '{js,jsx,ts,tsx,cjs,mjs,cts,mts}'
const testName = picomatch(
  [
    `**/*.{test,spec}.${SCRIPT_EXTENSIONS}`,
    `**/__tests__/**/*.${SCRIPT_EXTENSIONS}`,
    '**/test_*.py',
    '**/*_test.{py,go,rb,exs}',
    '**/*_spec.rb',
  ],
  { dot: true },
)
const testDefinitions = [
  {
    language: picomatch(
      `**/*.${SCRIPT_EXTENSIONS}`,
      { dot: true },
    ),
    definition: /^[ \t]*(?:test|it|describe)(?:\.(?:only|skip|todo|each|concurrent|serial))*\s*[(`]/m,
  },
  {
    language: picomatch(
      '**/*.py',
      { dot: true },
    ),
    definition: /^[ \t]*(?:async )?def test_/m,
  },
  {
    language: picomatch(
      '**/*.go',
      { dot: true },
    ),
    definition: /^[ \t]*func Test[A-Z_]/m,
  },
]

function definesTests({
  path,
  absolute,
}: {
  path: string
  absolute: string
}) {
  const rule = testDefinitions.find(({ language }) => language(path))

  return Boolean(rule?.definition.test(readFileSync(
    absolute,
    'utf8',
  )))
}

function testLayout({ config }: { config: Pick<Config, 'testLayout'> }) {
  return {
    ...DEFAULT_LAYOUT,
    ...(typeof config.testLayout === 'object' ? config.testLayout : {}),
    ...(config.testLayout === 'colocated' ? { specs: ['**/*'] } : {}),
  }
}

export function testLayoutRule({ config }: { config: Pick<Config, 'testLayout'> }) {
  const {
    specs,
    helpers,
  } = testLayout({ config })

  return `Test layout for this repository: behavior specs match ${specs.join(' or ')}; shared test helpers match ${helpers.join(' or ')}.`
}

async function addedOrEdited({
  cwd,
  base,
}: {
  cwd: string
  base: string
}) {
  const fields = (
    await git({
      cwd,
      args: [
        'diff',
        '--name-status',
        '--find-renames=100%',
        '-l0',
        '-z',
        base,
        'HEAD',
      ],
    })
  ).split('\0')
  const paths: string[] = []

  for (let index = 0; index < fields.length - 1; index += STATUS_FIELD_COUNT) {
    const status = fields[index][0]

    paths.push(...(status === 'R' || status === 'D' ? [] : [fields[index + 1]]))
    index += Number(status === 'R')
  }

  return paths
}

export async function checkTestLayout({
  cwd,
  base,
  config,
  file,
}: {
  cwd: string
  base: string
  config: Config
  file: string
}): Promise<Check | undefined> {
  const {
    specs,
    helpers,
  } = testLayout({ config })
  const isSpec = picomatch(
    specs,
    { dot: true },
  )
  const isHelper = picomatch(
    helpers,
    { dot: true },
  )
  let checked = 0
  const problems: string[] = []

  ;(await addedOrEdited({
    cwd,
    base,
  })).forEach(path => {
    const absolute = regularFile({
      cwd,
      path,
    })
    const helper = isHelper(path)

    if (!absolute || !(helper || testName(path))) {
      return
    }

    checked++

    if (helper && (testName(path) || definesTests({
      path,
      absolute,
    }))) {
      problems.push(`FAIL ${path}: a helper must not define tests; move the cases into a feature's spec`)
    }

    if (!helper && !isSpec(path)) {
      problems.push(`FAIL ${path}: a test outside a feature spec folder (${specs.join(', ')}); move its cases into that feature's spec`)
    }
  })

  if (!checked) {
    return undefined
  }

  const name = 'deslop test layout'
  const output = problems.join('\n') || 'ok'
  writeFileSync(
    file,
    `${output}\n`,
  )

  return {
    name,
    ok: !problems.length,
    log: file,
    failures: problems.length
      ? failureDetails({
        name,
        output,
      })
      : [],
  }
}
