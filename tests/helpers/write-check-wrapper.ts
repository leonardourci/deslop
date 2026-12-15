import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export function writeCheckWrapper({ path }: { path: string }) {
  mkdirSync(
    dirname(path),
    { recursive: true },
  )
  writeFileSync(
    path,
    `#!/usr/bin/env node
const fs = require('node:fs')
const { spawnSync } = require('node:child_process')
const [task, separator, command, ...args] = process.argv.slice(2)
fs.appendFileSync(process.env.HOME + '/wrapper-calls', JSON.stringify({task, separator, command, args}) + '\\n')
const result = spawnSync(command, args, {stdio: 'inherit'})
process.exitCode = result.status ?? 1
`,
    { mode: 0o755 },
  )
}
