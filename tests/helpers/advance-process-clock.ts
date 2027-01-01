import type { createScratchRepo } from './create-scratch-repo.ts'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ADVANCE_MS = 3_600_000
export const LIMIT_SHORTER_THAN_ADVANCE_MINUTES = 15

export const requestClockAdvance = `const fs = require('node:fs')
const request = process.env.HOME + '/clock-request'
const acknowledged = request + '.ack'
const ACKNOWLEDGEMENT_LIMIT_MS = 30000
const end = performance.now() + ACKNOWLEDGEMENT_LIMIT_MS
fs.writeFileSync(request, '')
while (!fs.existsSync(acknowledged)) {
  process.kill(Number(process.env.DESLOP_PID), 0)
  if (performance.now() >= end) throw new Error('deslop did not acknowledge the clock advance')
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
}
`

export function advanceClockOnRequest({
  f,
  asleep = false,
}: {
  f: ReturnType<typeof createScratchRepo>
  asleep?: boolean
}) {
  const preload = join(
    f.home,
    'advance-clock.cjs',
  )
  writeFileSync(
    preload,
    `if (!process.env.DESLOP_PID) {
  process.env.DESLOP_PID = String(process.pid)
  const fs = require('node:fs')
  const request = ${JSON.stringify(join(
    f.home,
    'clock-request',
  ))}
  const now = performance.now.bind(performance)
  const date = Date.now
  const ticks = process.hrtime.bigint
  const schedule = globalThis.setTimeout
  const cancel = globalThis.clearTimeout
  const pending = new Map()
  let elapsedMs = 0
  Date.now = () => date() + elapsedMs
  performance.now = () => now() + elapsedMs
  process.hrtime.bigint = () => ticks() + BigInt(${asleep ? 'elapsedMs' : '0'}) * 1000000n
  globalThis.setTimeout = (callback, ms, ...args) => {
    const fire = () => {
      pending.delete(timer)
      callback(...args)
    }
    const timer = schedule(fire, ms)
    pending.set(timer, { at: performance.now() + ms, fire })
    return timer
  }
  globalThis.clearTimeout = timer => {
    pending.delete(timer)
    cancel(timer)
  }
  const watcher = fs.watch(${JSON.stringify(f.home)}, () => {
    if (!fs.existsSync(request)) return
    watcher.close()
    elapsedMs = ${ADVANCE_MS}
    for (const [timer, {at, fire}] of [...pending].sort((a, b) => a[1].at - b[1].at)) {
      if (!pending.has(timer) || at > performance.now()) continue
      cancel(timer)
      fire()
    }
    fs.writeFileSync(request + '.ack', '')
  })
  watcher.unref()
}
`,
  )
  f.env.NODE_OPTIONS = `${f.env.NODE_OPTIONS || ''} --require=${preload}`
}
