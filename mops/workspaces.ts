import { readOptionalJson } from './settings.ts'
import type { PackageContext } from './types.ts'

export function packageContext({ root }: { root: string }): PackageContext {
  const manifest = readOptionalJson({
    root,
    name: 'package.json',
  })

  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('package.json must be an object')
  }

  const dependencies: Record<string, string> = {}

  ;([
    'dependencies',
    'devDependencies',
    'peerDependencies',
    'optionalDependencies',
  ]).forEach(key => {
    const entries = manifest[key]

    if (entries && typeof entries === 'object' && !Array.isArray(entries)) {
      Object.assign(
        dependencies,
        entries,
      )
    }
  })

  return {
    root,
    dependencies,
  }
}
