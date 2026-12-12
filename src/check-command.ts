import { spawn } from 'node:child_process'

const [
  , ,
  command,
  ...args
] = process.argv

process.stdout.write(process.env.DESLOP_CHECK_START)
delete process.env.DESLOP_CHECK_START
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
