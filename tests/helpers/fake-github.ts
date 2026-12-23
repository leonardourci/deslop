export const fakeGithub = `#!/usr/bin/env node
const fs=require('node:fs');const {dirname,join}=require('node:path');const {createHash,randomUUID}=require('node:crypto');
const path=process.env.DESLOP_TEST_STATE,home=dirname(path),args=process.argv.slice(2),s=JSON.parse(fs.readFileSync(path));
fs.writeFileSync(join(home,'gh-call-'+String(process.hrtime.bigint()).padStart(20,'0')+'-'+randomUUID()),JSON.stringify(args));
const once = (name, value) => {
  const file = join(home, name);
  if (!fs.existsSync(file)) fs.writeFileSync(file, String(value));
  return Number(fs.readFileSync(file));
};
const api = args[0] === 'api';
const url = args.find(a => a.includes('/commits/') || a.includes('/statuses/')) || args.slice(0, 2).join(' ');
const log = status => fs.appendFileSync(join(home, 'gh-answers.log'), JSON.stringify({ url, status }) + '\\n');
const reply = ({ status, reason, headers = {}, body = '', error }) => {
  log(status);
  if (api && args.includes('--include')) {
    const lines = Object.entries({ 'Content-Type': 'application/json; charset=utf-8', ...headers });
    process.stdout.write('HTTP/2.0 ' + status + ' ' + reason + '\\n' + lines.map(([name, value]) => name + ': ' + value + '\\r\\n').join('') + '\\r\\n');
  }
  process.stdout.write(body);
  if (error) {
    console.error(error);
    process.exit(1);
  }
};
const answer = body => {
  const etag = '"' + createHash('sha256').update(JSON.stringify(body.items)).digest('hex') + '"';
  const headers = { 'X-Ratelimit-Limit': 5000, 'X-Ratelimit-Remaining': 4782, 'X-Ratelimit-Resource': 'core', ...(body.next ? { Link: '<' + body.next + '>; rel="next", <' + body.next + '>; rel="last"' } : {}) };
  if (args.includes('If-None-Match: W/' + etag)) {
    reply({ status: 304, reason: 'Not Modified', headers: { Etag: etag, ...headers }, error: 'gh: HTTP 304' });
  } else {
    reply({ status: 200, reason: 'OK', headers: { Etag: 'W/' + etag, ...headers }, body: JSON.stringify(body.items) });
  }
};
const refusal = s.refusal;
if (refusal && args.some(a => a.includes(refusal.call))) {
  const until = once('gh-refused-until', Math.ceil(Date.now() / 1000) + refusal.minutes * 60);
  if (Date.now() < until * 1000) {
    const message = refusal.retryAfter ? 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.' : 'API rate limit exceeded for user ID 1.';
    reply({
      status: refusal.status || 403,
      reason: refusal.status === 429 ? 'Too Many Requests' : 'Forbidden',
      headers: refusal.retryAfter
        ? { 'Retry-After': until - Math.floor(Date.now() / 1000), 'X-Ratelimit-Remaining': 4782 }
        : { 'X-Ratelimit-Limit': 5000, 'X-Ratelimit-Remaining': 0, 'X-Ratelimit-Reset': until, 'X-Ratelimit-Resource': 'core' },
      body: api ? JSON.stringify({ message }) : '',
      error: api ? 'gh: ' + message + ' (HTTP ' + (refusal.status || 403) + ')' : 'GraphQL: API rate limit already exceeded for user ID 1.',
    });
  }
}
if (args[0] === 'pr') {
  if (!s.pr) {
    console.error('no pull request');
    process.exit(1);
  }
  console.log(JSON.stringify(s.pr));
} else if (args[0] === 'repo') {
  const lookups = fs.readdirSync(home).filter(name => name.startsWith('gh-call-') && JSON.parse(fs.readFileSync(join(home, name)))[0] === 'repo').length;
  if (s.repoOutage === 'always' || s.repoOutage === lookups) {
    console.error('HTTP 502: repository unavailable');
    process.exit(1);
  }
  console.log(JSON.stringify({ nameWithOwner: s.defaultRepo && args[2] !== s.origin ? s.defaultRepo : 'example/project' }));
} else if (args.includes('--method')) {
  if (s.publicationHang) {
    setInterval(() => {}, 1000);
    return;
  }
  if (s.publicationOutage) {
    console.error('GitHub unavailable');
    process.exit(1);
  }
  reply({ status: 201, reason: 'Created', body: '{}' });
} else if (args.some(a => a.includes('/check-runs?'))) {
  if (s.transientPoll && !fs.existsSync(path + '.polled')) {
    fs.writeFileSync(path + '.polled', '1');
    console.error('HTTP 502: Bad Gateway');
    process.exit(1);
  }
  const minutes = (Date.now() - once('gh-first-asked', Date.now())) / 60000;
  const { checks } = (s.checksLater || []).findLast(later => minutes >= later.minute) || s;
  answer({ items: { total_count: checks.length, check_runs: checks } });
} else if (args.some(a => a.includes('/statuses?'))) {
  const second = url.includes('&page=2');
  const minutes = (Date.now() - once('gh-first-asked', Date.now())) / 60000;
  const statusesPage2 = minutes >= (s.statusesPage2After || 0) && s.statusesPage2;
  answer({
    items: second ? s.statusesPage2 : s.statuses || [],
    next: !second && statusesPage2 && 'https://api.github.com/' + url + '&page=2',
  });
} else if (args[0] === 'run') {
  console.log('FAIL synthetic CI failure\\nassertion failed');
} else {
  console.error('unexpected gh args');
  process.exit(2);
}
`
