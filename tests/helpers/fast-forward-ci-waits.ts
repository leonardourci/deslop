import type { createScratchRepo } from './create-scratch-repo.ts'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

export function fastForwardCiWaits({
  f,
  speed = 20,
}: {
  f: ReturnType<typeof createScratchRepo>
  speed?: number
}) {
  const preload = join(
    f.home,
    'fast-forward.cjs',
  )
  const skippedFile = join(
    f.home,
    'skipped-ms',
  )
  writeFileSync(
    skippedFile,
    '0',
  )
  // KEEP: child processes read the skipped time, so the fake GitHub shares deslop's clock.
  writeFileSync(
    preload,
    `const fs=require('node:fs'),file=${JSON.stringify(skippedFile)};
const timers=require('node:timers/promises'),pause=timers.setTimeout,now=Date.now;let skipped=Number(fs.readFileSync(file,'utf8'));
Date.now=()=>now()+skipped;
timers.setTimeout=(ms,value,options)=>{skipped+=ms*${speed};fs.writeFileSync(file,String(skipped));return pause(1,value,options)};
require('node:module').syncBuiltinESMExports();`,
  )
  f.env.NODE_OPTIONS = `${f.env.NODE_OPTIONS} --require=${preload}`
}
