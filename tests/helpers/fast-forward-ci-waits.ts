import type { createScratchRepo } from './create-scratch-repo.ts'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

export function fastForwardCiWaits({
  f,
  speed = 20,
  asleepMs = 0,
}: {
  f: ReturnType<typeof createScratchRepo>
  speed?: number
  asleepMs?: number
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
  writeFileSync(
    preload,
    `const fs=require('node:fs'),file=${JSON.stringify(skippedFile)};
const timers=require('node:timers/promises'),pause=timers.setTimeout,now=Date.now,awake=performance.now.bind(performance),ticks=process.hrtime.bigint;let skipped=Number(fs.readFileSync(file,'utf8')),asleep=0;
Date.now=()=>now()+skipped+asleep;
performance.now=()=>awake()+skipped+asleep;
process.hrtime.bigint=()=>ticks()+BigInt(asleep)*1000000n;
timers.setTimeout=(ms,value,options)=>{asleep=${asleepMs};skipped+=ms*${speed};fs.writeFileSync(file,String(skipped));return pause(1,value,options)};
require('node:module').syncBuiltinESMExports();`,
  )
  f.env.NODE_OPTIONS = `${f.env.NODE_OPTIONS || ''} --require=${preload}`
}
