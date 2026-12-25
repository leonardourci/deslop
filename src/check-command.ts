import { spawn } from 'node:child_process'

const [
  , ,
  command,
  ...args
] = process.argv

const admissionMarker = process.env.DESLOP_CHECK_START

if (!admissionMarker) {
  throw new Error('Missing check admission marker')
}

process.stdout.write(admissionMarker)
delete process.env.DESLOP_CHECK_START
delete process.env.DESLOP_CHECK_LIMIT_SECONDS
const child = spawn(
  command,
  args,
  { stdio: 'inherit' },
)
child.on('error', error => {
  process.stderr.write(`${error.message}\n`)
  process.exitCode = 1
})
child.on('exit', code => {
  process.exitCode = code ?? 1
})
