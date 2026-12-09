import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts';
import { passed } from '../../helpers/run-deslop.ts';

test('a GitHub publication outage cannot block local proof and status can retry later', (t) => {
  const f = createScratchRepo(t);
  f.config.publishLocal = true;
  f.configure();
  f.commit();
  f.push();
  const s = f.load();
  s.publicationOutage = true;
  f.save(s);
  const result = f.call('run', '--local', '--reviewer', 'fixture');
  passed(result);
  assert.match(result.stdout, /proof: local/);
  assert.match(result.stdout, /status: not published yet/);
  assert.equal(f.runs()[0].published, false);
  passed(f.call('status'));
  assert.equal(
    f.load().github.some((args) => args.includes('state=pending')),
    false,
  );
  const recovered = f.load();
  recovered.publicationOutage = false;
  f.save(recovered);
  passed(f.call('status', '--publish'));
  assert.ok(f.load().github.some((args) => args.includes('state=success')));
});
test('publication outage preserves proof until a red verdict', (t) => {
  const f = createScratchRepo(t);
  f.push();
  passed(f.call('run', '--reviewer', 'fixture'));
  const s = f.load();
  s.publicationOutage = true;
  f.save(s);
  passed(f.call('run', '--reviewer', 'fixture'));
  passed(f.call('status'));
  assert.equal(f.load().calls.length, 1);
});
test('status publication timeouts preserve successful local proof', (t) => {
  const f = createScratchRepo(t);
  f.config.publishLocal = true;
  f.configure();
  f.commit();
  f.push();
  const preloader = join(f.home, 'timeouts.cjs');
  const statusPostLimitMs = 60 * 1000;
  writeFileSync(
    preloader,
    `const original=setTimeout;global.setTimeout=(fn,ms,...args)=>original(fn,ms===${statusPostLimitMs}?1000:ms,...args);`,
  );
  f.env.NODE_OPTIONS = `--require=${preloader}`;
  const s = f.load();
  s.publicationHang = true;
  f.save(s);
  const r = f.call('run', '--local', '--reviewer', 'fixture');
  passed(r);
  assert.match(r.stdout, /proof: local git note/);
  assert.match(f.runs()[0].publicationError, /timed out/);
  passed(f.call('status'));
  const publication = f.call('status', '--publish');
  assert.equal(publication.status, 1);
  assert.match(publication.stdout, /proof: local git note/);
});
test('red rerun removes a previous note and publishes failure together', (t) => {
  const f = createScratchRepo(t);
  f.push();
  passed(f.call('run', '--reviewer', 'fixture'));
  const s = f.load();
  s.checks = [
    {
      id: 1,
      name: 'Tests',
      status: 'completed',
      conclusion: 'failure',
    },
  ];
  f.save(s);
  assert.equal(f.call('run', '--reviewer', 'fixture').status, 1);
  assert.equal(f.call('status').status, 1);
  assert.ok(f.load().github.some((args) => args.includes('state=failure')));
  assert.equal(
    f.load().github.some((args) => args.includes('state=pending')),
    false,
  );
});
