import { mkdirSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { DeslopError } from './process.ts'

const RUN_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const MAX_PID = 0x7fffffff
const RECLAIM_RACES = [
  'ENOENT',
  'ENOTEMPTY',
  'EEXIST',
]
const EXISTING_LOCK = [
  'EEXIST',
  'ENOTEMPTY',
  'EPERM',
  'ENOTDIR',
]

function alive({ pid }: { pid: number }) {
  try {
    process.kill(
      pid,
      0,
    )

    return true
  } catch (error) {
    return error.code !== 'ESRCH'
  }
}

function parseOwner({ name }: { name: string }) {
  const match = /^([1-9]\d*)-(.+)$/.exec(name)

  if (!match) {
    return undefined
  }

  const pid = Number(match[1])

  if (pid > MAX_PID) {
    return undefined
  }

  return {
    pid,
    name,
    id: RUN_ID.test(match[2]) ? match[2] : undefined,
  }
}

function checkedOwner({ name }: { name: string }) {
  const owner = parseOwner({ name })

  if (!owner) {
    throw new DeslopError(
      'LOCK',
      `Invalid deslop lock owner: ${name}`,
    )
  }

  return owner
}

function ownerNames({ file }: { file: string }) {
  try {
    return readdirSync(file)
  } catch (error) {
    return missingOwners({ error })
  }
}

function missingOwners({ error }) {
  if ([
    'ENOENT',
    'ENOTDIR',
  ].includes(error.code)) {
    return undefined
  }

  throw error
}

export function liveOwner({ file }: { file: string }) {
  const owners = ownerNames({ file })

  const name = owners?.find(name => alive(checkedOwner({ name })))

  return name ? checkedOwner({ name }) : undefined
}

function publishLock({
  prepared,
  file,
}: {
  prepared: string
  file: string
}) {
  try {
    // KEEP: Publishing a populated directory prevents an empty replacement lock.
    renameSync(
      prepared,
      file,
    )

    return true
  } catch (error) {
    return existingLock({ error })
  }
}

function existingLock({ error }) {
  if (!EXISTING_LOCK.includes(error.code)) {
    throw error
  }

  return false
}

function reclaimOwners({ file }: { file: string }) {
  try {
    return readdirSync(file)
  } catch (error) {
    return reclaimReadFailure({ error })
  }
}

function reclaimReadFailure({ error }) {
  if (error.code === 'ENOENT') {
    return undefined
  }

  if (error.code !== 'ENOTDIR') {
    throw error
  }

  throw new DeslopError(
    'LEGACY_LOCK',
    'Legacy deslop lock found; stop older writers and remove it before retrying',
  )
}

function requireDeadOwner({ name }: { name: string }) {
  const owner = checkedOwner({ name })

  if (alive(owner)) {
    throw new DeslopError(
      'RUN_IN_PROGRESS',
      'deslop is already running in this checkout',
    )
  }
}

function deleteDeadOwners({
  file,
  owners,
}: {
  file: string
  owners: string[]
}) {
  owners.forEach(name => unlinkSync(join(
    file,
    name,
  )))

  if (owners.length) {
    console.error(`Recovered deslop lock from dead owner ${owners.join(', ')}`)
  }

  // KEEP: A competing populated replacement makes rmdir fail without removing its lock.
  rmdirSync(file)
}

function allowReclaimRace({ error }) {
  if (!RECLAIM_RACES.includes(error.code)) {
    throw error
  }
}

function reclaimDeadLock({ file }: { file: string }) {
  const owners = reclaimOwners({ file })

  if (!owners) {
    return
  }

  owners.forEach(name => requireDeadOwner({ name }))

  try {
    deleteDeadOwners({
      file,
      owners,
    })
  } catch (error) {
    allowReclaimRace({ error })
  }
}

function claimLock({
  prepared,
  file,
}: {
  prepared: string
  file: string
}) {
  while (!publishLock({
    prepared,
    file,
  })) {
    reclaimDeadLock({ file })
  }
}

function removeEmptyLock({ file }: { file: string }) {
  try {
    rmdirSync(file)
  } catch (error) {
    allowReclaimRace({ error })
  }
}

export async function exclusiveRun<T>({
  file,
  id = randomUUID(),
  work,
}: {
  file: string
  id?: string
  work: () => Promise<T>
}) {
  const owner = `${process.pid}-${id}`
  const prepared = `${file}.${owner}`
  mkdirSync(prepared)
  writeFileSync(
    join(
      prepared,
      owner,
    ),
    '',
  )

  try {
    claimLock({
      prepared,
      file,
    })
  } catch (error) {
    unlinkSync(join(
      prepared,
      owner,
    ))
    rmdirSync(prepared)
    throw error
  }

  const clean = () => {
    unlinkSync(join(
      file,
      owner,
    ))
    removeEmptyLock({ file })
  }

  process.once(
    'exit',
    clean,
  )

  try {
    return await work()
  } finally {
    process.removeListener(
      'exit',
      clean,
    )
    clean()
  }
}
