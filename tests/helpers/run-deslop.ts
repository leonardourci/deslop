import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

const OPEN_QUESTIONS_EXIT_CODE = 2

export const cli = fileURLToPath(new URL(
  '../../src/cli.ts',
  import.meta.url,
))

export function runDeslop({
  cwd,
  env,
  args,
}: {
  cwd: string
  env: NodeJS.ProcessEnv
  args: string[]
}) {
  return spawnSync(
    process.execPath,
    [
      cli,
      ...args,
    ],
    {
      cwd,
      env,
      encoding: 'utf8',
    },
  )
}

export function passed({ result }: { result: ReturnType<typeof runDeslop> }) {
  assert.equal(
    result.status,
    0,
    result.stdout + result.stderr,
  )
}

export function asked({ result }: { result: ReturnType<typeof runDeslop> }) {
  assert.equal(
    result.status,
    OPEN_QUESTIONS_EXIT_CODE,
    result.stdout + result.stderr,
  )
}

export function failed({
  result,
  code,
}: {
  result: ReturnType<typeof runDeslop>
  code: string
}) {
  assert.notEqual(
    result.status,
    0,
    result.stdout,
  )
  assert.match(
    result.stderr,
    new RegExp(
      `^code: ${code}$`,
      'm',
    ),
  )
}
