import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function mergeMain(f, {
  file,
  content
}) {
  f.git('switch', 'main');
  writeFileSync(join(f.root, file), content);
  f.commit();
  f.git('switch', 'change');
  f.git('merge', 'main', '--no-edit');
}
