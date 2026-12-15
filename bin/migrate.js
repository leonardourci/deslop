#!/usr/bin/env node
import { createJiti } from 'jiti'

try {
  await createJiti(import.meta.url).import('../src/cli/migrate.ts')
} catch (error) {
  const retry = process.argv.map(argument => `'${argument.replaceAll(
    "'",
    "'\\''",
  )}'`).join(' ')
  console.error(`Migration failed: ${error.message}. Dependency may already be upgraded; correct the problem and rerun ${retry}`)
  process.exitCode = 1
}
