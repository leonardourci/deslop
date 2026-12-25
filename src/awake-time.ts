const TICK_MS = 1000
const LONGEST_BUSY_MS = 5000
const NANOSECONDS_PER_MILLISECOND = 1_000_000n
let asleepMs = 0
let lastTick: bigint | undefined

function noticeSleep() {
  const now = process.hrtime.bigint()
  const gap = Number((now - (lastTick ?? now)) / NANOSECONDS_PER_MILLISECOND)

  if (gap > LONGEST_BUSY_MS) {
    asleepMs += gap
  }

  lastTick = now
}

// KEEP: On macOS every clock and timer of Node goes on while the computer sleeps, so a tick that comes far too late is the sign of a sleep.
export function awakeMs() {
  if (lastTick === undefined) {
    setInterval(
      noticeSleep,
      TICK_MS,
    ).unref()
  }

  noticeSleep()

  return performance.now() - asleepMs
}

export function afterAwake({
  ms,
  run,
}: {
  ms: number
  run: () => void
}) {
  const end = awakeMs() + ms
  let timer: ReturnType<typeof setTimeout>

  const wait = () => {
    const left = end - awakeMs()

    if (left <= 0) {
      run()

      return
    }

    timer = setTimeout(
      wait,
      Math.min(
        left,
        TICK_MS,
      ),
    ).unref()
  }

  wait()

  return () => clearTimeout(timer)
}

export function awakeSignal({ ms }: { ms: number }) {
  const controller = new AbortController()
  afterAwake({
    ms,
    run: () => controller.abort(),
  })

  return controller.signal
}
