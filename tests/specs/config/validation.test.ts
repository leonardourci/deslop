import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createScratchRepo } from '../../helpers/create-scratch-repo.ts';
import { failed, passed } from '../../helpers/run-deslop.ts';
import { writeMachineSettings } from '../../helpers/write-machine-settings.ts';

test('an invalid repo config is refused before any agent call', (t) => {
  const f = createScratchRepo(t);
  const valid = structuredClone(f.config);
  const [kind] = valid.kinds;
  for (const [change, message] of [
    [{ mode: 'local' }, /unsupported/],
    [{ checkFixAttempts: -1 }, /nonnegative/],
    [{ instructions: { code: 'missing' } }, /Missing instructions/],
    [{ publishLocal: 'yes' }, /publishLocal must be boolean/],
    [{ kinds: [{
      ...kind,
      ciRequired: 'yes',
    }] }, /ciRequired must be boolean/],
    [{ kinds: [{
      ...kind,
      ciRequired: true,
      checks: [],
    }] }, /ciRequired needs CI checks/],
    [{ kinds: [{
      ...kind,
      try: 'browser',
    }] }, /try must be none, code or ui/],
    [{ tryNotes: '' }, /tryNotes must be a nonempty string/],
    [{ tryNotes: 5 }, /tryNotes must be a nonempty string/],
    [{ testLayout: { specs: [] } }, /testLayout takes nonempty/],
    [{ testLayout: { spec: ['x'] } }, /testLayout takes nonempty/],
    [{ testLayout: true }, /testLayout takes nonempty/],
    [{ agentTimeoutMinutes: 0 }, /agentTimeoutMinutes/],
    [{ agentTimeoutMinutes: -1 }, /agentTimeoutMinutes/],
    [{ agentTimeoutMinutes: null }, /agentTimeoutMinutes/],
    [{ agentTimeoutMinutes: '45' }, /agentTimeoutMinutes/],
    [{ agentTimeoutMinutes: 2_147_483_648 / 60_000 }, /agentTimeoutMinutes/],
  ] as const) {
    writeFileSync(join(f.root, 'deslop.config.json'), JSON.stringify({
      ...valid,
      ...change,
    }));
    f.commit();
    const result = f.call('run', '--reviewer', 'fixture');
    failed(result, 'CONFIG');
    assert.match(result.stderr, message);
  }
  assert.equal(f.load().calls.length, 0);
});

test('invalid machine timeouts are refused and the largest repo timeout is accepted', (t) => {
  const f = createScratchRepo(t);
  for (const minutes of [0, -1, null, '45', 2_147_483_648 / 60_000]) {
    writeMachineSettings(f, { agentTimeoutMinutes: minutes });
    const result = f.call('run', '--reviewer', 'fixture');
    failed(result, 'CONFIG');
    assert.match(result.stderr, /agentTimeoutMinutes/);
  }
  writeMachineSettings(f, {});
  f.config.agentTimeoutMinutes = 2_147_483_647 / 60_000;
  f.configure();
  f.commit();
  passed(f.call('run', '--reviewer', 'fixture'));
});
