import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

// deslop polls CI for up to an hour; this makes each pause instant while its clock still advances.
export function fastForwardCiWaits(f) {
  const preload = join(f.home, 'fast-forward.cjs');
  writeFileSync(
    preload,
    `const timers=require('node:timers/promises'),pause=timers.setTimeout,now=Date.now;let skipped=0;
Date.now=()=>now()+skipped;
timers.setTimeout=(ms,value,options)=>{skipped+=ms*20;return pause(1,value,options)};
require('node:module').syncBuiltinESMExports();`,
  );
  f.env.NODE_OPTIONS = `--require=${preload}`;
}
