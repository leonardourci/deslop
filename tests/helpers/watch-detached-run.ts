import assert from 'node:assert/strict';
import { readFileSync, watch } from 'node:fs';

export async function until(directories: string[], signal: AbortSignal, condition: () => boolean) {
  const watchers: ReturnType<typeof watch>[] = [];
  try {
    await new Promise<void>((resolve, reject) => {
      const inspect = () => {
        try {
          if (condition()) resolve();
        } catch (error) {
          reject(error);
        }
      };
      for (const directory of directories)
        watchers.push(watch(directory, { signal }, inspect).on('error', reject));
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      if (signal.aborted) reject(signal.reason);
      inspect();
    });
  } finally {
    for (const watcher of watchers) watcher.close();
  }
}
export function started(output: string) {
  const file = output.match(/^run file: (.+)$/m)?.[1];
  assert.ok(file, output);
  return {
    file,
    run: () => JSON.parse(readFileSync(file, 'utf8')),
  };
}
