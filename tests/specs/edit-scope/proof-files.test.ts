import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts';

for (const turn of ['check fixes', 'try turns'])
  for (const path of ['deslop.config.json', 'instructions.md'])
    test(`${turn} cannot change ${path}`, (t) => {
      const f = createScratchRepo(t);
      if (path === 'instructions.md') {
        writeFileSync(join(f.root, path), 'rules');
        f.config.instructions = { code: path };
      }
      if (turn === 'try turns') f.config.kinds[0].try = 'code';
      f.configure();
      if (turn === 'check fixes') writeFileSync(join(f.root, 'work.txt'), 'bad');
      f.commit();
      const s = f.load();
      s.actions = [{}, { files: { [path]: 'changed' } }];
      f.save(s);
      const r = f.call('run', '--reviewer', 'fixture');
      assert.equal(r.status, 1);
      assert.match(r.stderr, /PROOF_EDIT/);
      assert.ok(f.runs()[0].left.includes(path));
      assert.match(r.stdout, /left:/);
    });
