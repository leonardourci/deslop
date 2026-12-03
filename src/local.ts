import { mkdirSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DeslopError } from './process.ts';

function alive({ pid }: { pid: number }) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

function parseOwner(name: string) {
  const match = /^([1-9]\d*)-(.+)$/.exec(name);
  if (!match) return undefined;
  const pid = Number(match[1]);
  if (pid > 0x7fffffff) return undefined;
  return {
    pid,
    name,
    id: RUN_ID.test(match[2]) ? match[2] : undefined,
  };
}
const RUN_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

export function liveOwner({ file }: { file: string }) {
  let owners: string[];
  try {
    owners = readdirSync(file);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return undefined;
    throw error;
  }
  for (const name of owners) {
    const owner = parseOwner(name);
    if (!owner)
      throw new DeslopError('LOCK', `Invalid deslop lock owner: ${name}`);
    if (alive(owner)) return owner;
  }
  return undefined;
}

export async function exclusiveRun<T>({
  file,
  id = randomUUID(),
  work
}: {
  file: string;
  id?: string;
  work: () => Promise<T>;
}) {
  const owner = `${process.pid}-${id}`;
  const prepared = `${file}.${owner}`;
  mkdirSync(prepared);
  writeFileSync(join(prepared, owner), '');
  try {
    for (;;) {
      try {
        // Publish a populated directory: a replacement lock is never empty.
        renameSync(prepared, file);
        break;
      } catch (error) {
        if (!['EEXIST', 'ENOTEMPTY', 'EPERM', 'ENOTDIR'].includes(error.code)) throw error;
        let owners;
        try {
          owners = readdirSync(file);
        } catch (readError) {
          if (readError.code === 'ENOENT') continue;
          if (readError.code !== 'ENOTDIR') throw readError;
          throw new DeslopError('LEGACY_LOCK', 'Legacy deslop lock found; stop older writers and remove it before retrying');
        }
        for (const name of owners) {
          const existing = parseOwner(name);
          if (!existing)
            throw new DeslopError('LOCK', `Invalid deslop lock owner: ${name}`);
          if (alive(existing))
            throw new DeslopError('RUN_IN_PROGRESS', 'deslop is already running in this checkout');
        }
        try {
          for (const name of owners) unlinkSync(join(file, name));
          if (owners.length) console.error(`Recovered deslop lock from dead owner ${owners.join(', ')}`);
          // A competing replacement contains its unique owner, so rmdir cannot remove it.
          rmdirSync(file);
        } catch (reclaimError) {
          if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(reclaimError.code)) throw reclaimError;
        }
      }
    }
  } catch (error) {
    unlinkSync(join(prepared, owner));
    rmdirSync(prepared);
    throw error;
  }
  const clean = () => {
    unlinkSync(join(file, owner));
    try {
      rmdirSync(file);
    } catch (error) {
      if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
    }
  };
  process.once('exit', clean);
  try {
    return await work();
  } finally {
    process.removeListener('exit', clean);
    clean();
  }
}
