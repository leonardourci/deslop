import type { AgentCost, Cost, Settings, Tokens } from './types.ts'

const TOKENS_PER_PRICE_UNIT = 1_000_000
const COST_PRECISION = 10_000
const THOUSAND = 1_000
const DISPLAY_DECIMALS = 2

function usageEvent({ line }: { line: string }) {
  try {
    return JSON.parse(line)
  } catch {
    return undefined
  }
}

function codexUsage({ output }: { output: string }) {
  const tokens: Tokens = {
    in: 0,
    cached: 0,
    out: 0,
  }
  let found = false

  output.split('\n').forEach(line => {
    const event = usageEvent({ line })

    if (event?.type !== 'turn.completed' || !event.usage) {
      return
    }

    found = true
    const cached = event.usage.cached_input_tokens ?? 0
    tokens.in += (event.usage.input_tokens ?? 0) - cached
    tokens.cached += cached
    tokens.out += event.usage.output_tokens ?? 0
  })

  return found ? tokens : undefined
}

function claudeUsage({
  provider,
  output,
  model,
  previousSessionUsd,
}: {
  provider: string
  output: string
  model?: string
  previousSessionUsd?: number
}): Omit<AgentCost, 'call'> & { sessionUsd?: number } {
  let envelope

  try {
    envelope = JSON.parse(output)
  } catch {
    return {
      provider,
      model,
      usd: null,
    }
  }

  const usage = envelope?.usage
  const reportedUsd = envelope?.total_cost_usd
  const sessionUsd = Number.isFinite(reportedUsd) && reportedUsd >= 0 ? reportedUsd : undefined
  const unknownCallCost =
    sessionUsd === undefined || previousSessionUsd === undefined || sessionUsd < previousSessionUsd
  const callUsd = unknownCallCost
    ? null
    : sessionUsd - previousSessionUsd

  return {
    provider,
    model: model ?? Object.keys(envelope?.modelUsage ?? {})[0],
    tokens: usage ? {
      in: (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
      cached: usage.cache_read_input_tokens ?? 0,
      out: usage.output_tokens ?? 0,
    } : undefined,
    usd: callUsd,
    sessionUsd,
  }
}

function callTokens({
  session,
  previous,
}: {
  session?: Tokens
  previous?: Tokens
}) {
  return session && previous && session.out >= previous.out
    ? {
      in: session.in - previous.in,
      cached: session.cached - previous.cached,
      out: session.out - previous.out,
    }
    : session
}

export function agentUsage({
  provider,
  output,
  model,
  settings,
  previousSessionUsd,
  previousSessionTokens,
}: {
  provider: string
  output: string
  model?: string
  settings: Settings
  previousSessionUsd?: number
  previousSessionTokens?: Tokens
}): Omit<AgentCost, 'call'> & {
  sessionUsd?: number
  sessionTokens?: Tokens
} {
  if (provider === 'claude') {
    return claudeUsage({
      provider,
      output,
      model,
      previousSessionUsd,
    })
  }

  const sessionTokens = provider === 'codex' ? codexUsage({ output }) : undefined
  const tokens = callTokens({
    session: sessionTokens,
    previous: previousSessionTokens,
  })
  const prices = settings.prices ?? {}
  const modelPrice = model && Object.hasOwn(
    prices,
    model,
  ) ? prices[model] : undefined
  const providerPrice = Object.hasOwn(
    prices,
    provider,
  ) ? prices[provider] : undefined
  const price = modelPrice ?? providerPrice

  return {
    provider,
    model,
    tokens,
    sessionTokens,
    usd: tokens && price
      ? (
        tokens.in * price.in + tokens.cached * price.cached + tokens.out * price.out
      ) / TOKENS_PER_PRICE_UNIT
      : null,
  }
}

export function addCost({
  cost,
  call,
}: {
  cost?: Cost
  call: AgentCost
}): Cost {
  const calls = [
    ...(cost?.calls ?? []),
    call,
  ]
  const tokens = calls.reduce(
    (
      sum,
      entry,
    ) => ({
      in: sum.in + (entry.tokens?.in ?? 0),
      cached: sum.cached + (entry.tokens?.cached ?? 0),
      out: sum.out + (entry.tokens?.out ?? 0),
    }),
    {
      in: 0,
      cached: 0,
      out: 0,
    },
  )
  const known = calls.filter(entry => entry.usd !== null)

  return {
    calls,
    total: {
      tokens,
      usd: known.length ? Math.round(known.reduce(
        (
          sum,
          entry,
        ) => sum + entry.usd,
        0,
      ) * COST_PRECISION) / COST_PRECISION : null,
      partial: known.length < calls.length,
    },
  }
}

function count({ value }: { value: number }) {
  if (value >= TOKENS_PER_PRICE_UNIT) {
    return `${(value / TOKENS_PER_PRICE_UNIT).toFixed(DISPLAY_DECIMALS)}M`
  }

  if (value >= THOUSAND) {
    return `${(value / THOUSAND).toFixed(1)}k`
  }

  return String(value)
}

export function costLine({ cost }: { cost?: Cost }) {
  if (!cost?.calls.length) {
    return 'cost: 0 agent calls'
  }

  const {
    tokens,
    usd,
    partial,
  } = cost.total
  const dollars = usd === null ? 'cost unavailable' : `$${usd.toFixed(DISPLAY_DECIMALS)}${partial ? ' (partial)' : ''}`
  const calls = `${cost.calls.length} call${cost.calls.length === 1 ? '' : 's'}`

  return `cost: ${count({ value: tokens.in })} in, ${count({ value: tokens.cached })} cached, ${count({ value: tokens.out })} out, ${dollars} (${calls})`
}
