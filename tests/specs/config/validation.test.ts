import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts'
import { failed, passed } from '../../helpers/run-deslop.ts'
import { writeMachineSettings } from '../../helpers/write-machine-settings.ts'

const OVERFLOW_DELAY = 2_147_483_648
const MILLISECONDS_PER_MINUTE = 60_000
const MAXIMUM_DELAY = 2_147_483_647

function rejectedConfig({
  f,
  config,
}: {
  f: ReturnType<typeof createScratchRepo>
  config: object
}) {
  writeFileSync(
    join(
      f.root,
      'deslop.config.json',
    ),
    JSON.stringify(config),
  )
  f.commit()
  const result = f.call({
    args: [
      'run',
      '--reviewer',
      'fixture',
    ],
  })
  failed({
    result,
    code: 'CONFIG',
  })

  return result.stderr
}

test('invalid repo fields are all reported before any agent call', t => {
  const f = createScratchRepo({ t })
  const valid = structuredClone(f.config)
  const [kind] = valid.kinds
  const errors = rejectedConfig({
    f,
    config: {
      ...valid,
      mode: 'local',
      checkFixAttempts: -1,
      instructions: { code: 'missing' },
      publishLocal: 'yes',
      kinds: [
        {
          ...kind,
          ciRequired: 'yes',
          try: 'browser',
        },
        {
          ...kind,
          name: 'Required',
          ciRequired: true,
          checks: [],
        },
      ],
      tryNotes: '',
      tryPaths: ['../other'],
      testLayout: { specs: [] },
      mops: {
        base: 'sometimes',
        react: 'on',
      },
      maxLines: 1.5,
      comments: 'relaxed',
      logging: true,
      agentTimeoutMinutes: 0,
      commandTimeoutMinutes: {
        tests: 0,
        browser: 30,
      },
    },
  })
  assert.match(
    errors,
    /deslop has no setting called "mode"/,
  )
  assert.match(
    errors,
    /nonnegative/,
  )
  assert.match(
    errors,
    /Missing instructions/,
  )
  assert.match(
    errors,
    /publishLocal must be boolean/,
  )
  assert.match(
    errors,
    /ciRequired must be boolean/,
  )
  assert.match(
    errors,
    /ciRequired needs CI checks/,
  )
  assert.match(
    errors,
    /try must be none, code or ui/,
  )
  assert.match(
    errors,
    /tryNotes must be a nonempty string/,
  )
  assert.match(
    errors,
    /tryPaths must list paths inside the repository/,
  )
  assert.match(
    errors,
    /testLayout takes nonempty/,
  )
  assert.match(
    errors,
    /Mop base must be/,
  )
  assert.match(
    errors,
    /Unknown mop/,
  )
  assert.match(
    errors,
    /maxLines must be/,
  )
  assert.match(
    errors,
    /comments must be/,
  )
  assert.match(
    errors,
    /logging must be/,
  )
  assert.match(
    errors,
    /Reviewer time limit/,
  )
  assert.match(
    errors,
    /commandTimeoutMinutes\["tests"\] must be a positive number/,
  )
  assert.match(
    errors,
    /commandTimeoutMinutes names an unknown command: browser/,
  )
  const inspected = f.call({
    args: [
      'config',
      '--json',
    ],
  })
  passed({ result: inspected })
  const paths = JSON.parse(inspected.stdout).errors.map(error => error.path)

  for (const path of [
    '/mode',
    '/checkFixAttempts',
    '/instructions/code',
    '/publishLocal',
    '/kinds/0/ciRequired',
    '/kinds/0/try',
    '/kinds/1/checks',
    '/tryNotes',
    '/tryPaths/0',
    '/testLayout',
    '/mops/base',
    '/mops/react',
    '/maxLines',
    '/comments',
    '/logging',
    '/agentTimeoutMinutes',
    '/commandTimeoutMinutes/tests',
    '/commandTimeoutMinutes/browser',
  ]) {
    assert.ok(
      paths.some(found => found === path || found.startsWith(`${path}/`)),
      path,
    )
  }

  const otherForms = rejectedConfig({
    f,
    config: {
      ...valid,
      tryNotes: 5,
      tryPaths: 'public',
      testLayout: { spec: ['x'] },
      maxLines: 0,
      agentTimeoutMinutes: null,
      commandTimeoutMinutes: 30,
    },
  })
  assert.match(
    otherForms,
    /tryNotes must be a nonempty string/,
  )
  assert.match(
    otherForms,
    /tryPaths must list paths inside the repository/,
  )
  assert.match(
    otherForms,
    /testLayout takes nonempty/,
  )
  assert.match(
    otherForms,
    /maxLines must be/,
  )
  assert.match(
    otherForms,
    /Reviewer time limit/,
  )
  assert.match(
    otherForms,
    /commandTimeoutMinutes must map command names to minutes/,
  )
  const wrongLayout = rejectedConfig({
    f,
    config: {
      ...valid,
      testLayout: true,
      agentTimeoutMinutes: '45',
    },
  })
  assert.match(
    wrongLayout,
    /testLayout takes nonempty/,
  )
  assert.match(
    wrongLayout,
    /Reviewer time limit/,
  )
  assert.equal(
    f.load().calls.length,
    0,
  )
})

test('invalid machine timeouts are refused and the largest repo timeout is accepted', t => {
  const f = createScratchRepo({ t: t })

  for (const minutes of [
    0,
    -1,
    null,
    '45',
    OVERFLOW_DELAY / MILLISECONDS_PER_MINUTE,
  ]) {
    writeMachineSettings({
      f: f,
      settings: { agentTimeoutMinutes: minutes },
    })
    const result = f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    })
    failed({
      result: result,
      code: 'CONFIG',
    })
    assert.match(
      result.stderr,
      /Reviewer time limit/,
    )
  }

  writeMachineSettings({
    f: f,
    settings: {},
  })
  f.config.agentTimeoutMinutes = MAXIMUM_DELAY / MILLISECONDS_PER_MINUTE
  f.configure()
  f.commit()
  passed({
    result: f.call({
      args: [
        'run',
        '--reviewer',
        'fixture',
      ],
    }),
  })
})
