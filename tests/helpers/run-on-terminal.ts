import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cli } from './run-deslop.ts';

// Runs deslop as if a person typed `input` at a terminal.
export function runOnTerminal(f, {
  args,
  input,
}: {
  args: string[];
  input: string;
}) {
  const preload = join(f.home, 'terminal.cjs');
  writeFileSync(preload, 'process.stdin.isTTY = true;');
  return spawnSync(process.execPath, ['--require', preload, cli, ...args], {
    cwd: f.root,
    env: f.env,
    input,
    encoding: 'utf8',
  });
}
