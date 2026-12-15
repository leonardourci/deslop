import { migrations, oldestVersion } from '../upgrade/migrations.ts'
import { compareVersions } from '../upgrade/release.ts'

const PROCESS_ARGS_START = 2
const [
  root,
  from,
  target,
] = process.argv.slice(PROCESS_ARGS_START)

async function migrate() {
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

await migrate().catch(error => {
  console.error(`Migration failed: ${error.message}. Dependency may already be upgraded; correct the problem and rerun ${process.execPath} ${process.argv[1]} ${root} ${from} ${target}`)
  process.exitCode = 1
})
