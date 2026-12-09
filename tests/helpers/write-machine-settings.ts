import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function writeMachineSettings(f, settings: object) {
  mkdirSync(join(f.home, '.deslop'), { recursive: true });
  writeFileSync(join(f.home, '.deslop', 'settings.json'), JSON.stringify(settings));
}
