import type { Linter } from 'eslint'
import * as base from './base/index.ts'
import { readOptionalJson, validateFacts, validateMopSettings } from './settings.ts'
import { packageContext } from './workspaces.ts'
import type { Facts, Mop, MopSettings } from './types.ts'

const registry: Record<string, Mop> = { base }

export function createConfig({
  root,
  config = readOptionalJson({
    root,
    name: 'deslop.config.json',
  }) as MopSettings,
  facts = readOptionalJson({
    root,
    name: 'deslop.facts.json',
  }) as Facts,
}: {
  root: string
  config?: MopSettings
  facts?: Facts
}): Linter.Config[] {
  validateMopSettings({ config })
  validateFacts({ facts })
  const current = packageContext({ root })
  const context = {
    ...current,
    packages: [current],
  }

  return Object.entries(registry).flatMap(([
    name,
    mop,
  ]) => {
    const mode = config.mops?.[name] ?? 'auto'

    if (mode === 'off' || (mode === 'auto' && !mop.detect(context))) {
      return []
    }

    return mop.flatConfig({
      ...config,
      facts,
    })
  })
}
