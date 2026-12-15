import { migrations, oldestVersion } from '../upgrade/migrations.ts'
import { compareVersions, installedVersion } from '../upgrade/release.ts'

const PROCESS_ARGS_START = 2
const [
  root,
  from,
  target,
] = process.argv.slice(PROCESS_ARGS_START)

async function migrate() {
  const installed = installedVersion()

  if (installed !== target) {
    throw new Error(`Expected deslop ${target} for migration, found ${installed}.`)
  }

  if (compareVersions({
    left: from,
    right: oldestVersion,
  }) < 0) {
    throw new Error(`Cannot migrate deslop ${from}; oldest supported version is ${oldestVersion}.`)
  }

  const selected = migrations
    .filter(({ version }) => compareVersions({
      left: version,
      right: from,
    }) > 0 && compareVersions({
      left: version,
      right: target,
    }) <= 0)
    .sort((
      a,
      b,
    ) => compareVersions({
      left: a.version,
      right: b.version,
    }))

  for (const migration of selected) {
    const changes = await migration.run({ root })
    console.log(`migration ${migration.version}: ${changes.length ? changes.join('; ') : 'no changes'}`)
  }
}

await migrate()
