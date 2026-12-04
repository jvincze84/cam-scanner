import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLog } from '../../js/log.js';

test('ring buffer keeps the newest entries', () => {
  const log = createLog(3, null);
  for (let i = 0; i < 5; i++) log.info('e', i);
  assert.deepEqual(log.getEntries().map((e) => e.data), [2, 3, 4]);
});

test('errors are serialized with their stack', () => {
  const log = createLog(3, null);
  log.error('boom', new TypeError('bad'));
  const [entry] = log.getEntries();
  assert.equal(entry.level, 'error');
  assert.equal(entry.data.name, 'TypeError');
  assert.match(entry.data.stack, /bad/);
});
