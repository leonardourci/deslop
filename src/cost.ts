import type { AgentCost, Cost, Settings, Tokens } from './types.ts';

function codexUsage({ output }: { output: string }) {
  const tokens: Tokens = {
    in: 0,
    cached: 0,
    out: 0,
  };
  let found = false;
  for (const line of output.split('\n')) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event?.type !== 'turn.completed' || !event.usage) continue;
    found = true;
    const cached = event.usage.cached_input_tokens ?? 0;
    tokens.in += (event.usage.input_tokens ?? 0) - cached;
    tokens.cached += cached;
    tokens.out += event.usage.output_tokens ?? 0;
  }
  return found ? tokens : undefined;
}
// Claude's total_cost_usd covers the whole session, so a resumed call subtracts what the session already cost.
export function agentUsage({
  provider,
  output,
  model,
  settings,
  previousUsd = 0,
}: {
  provider: string;
  output: string;
  model?: string;
  settings: Settings;
  previousUsd?: number;
}): Omit<AgentCost, 'call'> & { sessionUsd?: number } {
  if (provider === 'claude') {
    let envelope;
    try {
      envelope = JSON.parse(output);
    } catch {
      return {
        provider,
        model,
        usd: null,
      };
    }
    const usage = envelope.usage ?? {};
    const sessionUsd = typeof envelope.total_cost_usd === 'number' ? envelope.total_cost_usd : undefined;
    return {
      provider,
      model: model ?? Object.keys(envelope.modelUsage ?? {})[0],
      tokens: {
        in: (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
        cached: usage.cache_read_input_tokens ?? 0,
        out: usage.output_tokens ?? 0,
      },
      usd: sessionUsd === undefined ? null : Math.max(0, sessionUsd - previousUsd),
      sessionUsd,
    };
  }
  const tokens = provider === 'codex' ? codexUsage({ output }) : undefined;
  const price = settings.prices?.[model] ?? settings.prices?.[provider];
  return {
    provider,
    model,
    tokens,
    usd: tokens && price
      ? (tokens.in * price.in + tokens.cached * price.cached + tokens.out * price.out) / 1_000_000
      : null,
  };
}
export function addCost({
  cost,
  call
}: {
  cost?: Cost;
  call: AgentCost;
}): Cost {
  const calls = [...(cost?.calls ?? []), call];
  const tokens = calls.reduce(
    (sum, entry) => ({
      in: sum.in + (entry.tokens?.in ?? 0),
      cached: sum.cached + (entry.tokens?.cached ?? 0),
      out: sum.out + (entry.tokens?.out ?? 0),
    }),
    {
      in: 0,
      cached: 0,
      out: 0,
    },
  );
  const known = calls.filter((entry) => entry.usd !== null);
  return {
    calls,
    total: {
      tokens,
      usd: known.length ? Math.round(known.reduce((sum, entry) => sum + entry.usd, 0) * 10_000) / 10_000 : null,
      partial: known.length < calls.length,
    },
  };
}
function count(value: number) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
}
export function costLine({ cost }: { cost?: Cost }) {
  if (!cost?.calls.length) return 'cost: 0 agent calls';
  const {
    tokens,
    usd,
    partial
  } = cost.total;
  const dollars = usd === null ? 'no price' : `$${usd.toFixed(2)}${partial ? ' (partial; add prices to ~/.deslop/settings.json)' : ''}`;
  const calls = `${cost.calls.length} call${cost.calls.length === 1 ? '' : 's'}`;
  return `cost: ${count(tokens.in)} in, ${count(tokens.cached)} cached, ${count(tokens.out)} out, ${dollars} (${calls})`;
}
