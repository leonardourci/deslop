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
const [task, ...rest] = process.argv.slice(2)
const cut = rest.indexOf('--')
const options = rest.slice(0, cut)
const [separator, command, ...args] = rest.slice(cut)
const input = !__filename.endsWith('heavy-run') || options.includes('--stdin') ? 'inherit' : 'ignore'
fs.appendFileSync(process.env.HOME + '/wrapper-calls', JSON.stringify({task, options, separator, command, args}) + '\\n')
const result = spawnSync(command, args, {stdio: [input, 'inherit', 'inherit']})
process.exitCode = result.status ?? 1
`,
    { mode: 0o755 },
  )
}
