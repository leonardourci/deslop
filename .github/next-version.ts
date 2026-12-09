import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const git = (...args: string[]) => execFileSync('git', args, {
  encoding: 'utf8',
  maxBuffer: Infinity
});
const latest = git('tag', '--list', '--sort=-v:refname')
  .split('\n')
  .find((tag) => /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag));
const base: string = latest ? latest.slice(1) : JSON.parse(readFileSync('package.json', 'utf8')).version;
const [major, minor, patch] = base.split(/[-+]/, 1)[0].split('.').map(BigInt);

const messages = git('log', '-z', '--format=%B', latest ? `${latest}..HEAD` : 'HEAD').split('\0');
const breaking = messages.some(
  (message) => /^\w+(\([^)]*\))?!:/.test(message) || /^BREAKING[ -]CHANGE: /m.test(message),
);
const feature = messages.some((message) => /^feat(\([^)]*\))?:/i.test(message));

if (breaking && major > 0n) console.log(`${major + 1n}.0.0`);
else if (breaking || feature) console.log(`${major}.${minor + 1n}.0`);
else console.log(`${major}.${minor}.${patch + 1n}`);
