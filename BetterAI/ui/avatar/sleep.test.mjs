import test from 'node:test';
import assert from 'node:assert/strict';
import { resting, sleepAction, wakeAction, sleepAllowsActivity } from './sleep.mjs';
const free = { asleep: true, busy: false, seated: false, perched: false, sinceRest: 20, sinceDoze: 60 };
test('sleeping mode is disabled so Aria stays awake in companion and standby states', () => {
  for (const state of ['companion', 'sleeping', 'idle', 'listening', 'thinking', 'speaking']) {
    assert.equal(resting(state), false);
    assert.equal(resting(state, 'work'), false);
    assert.equal(sleepAllowsActivity(state), true);
  }
});
test('sleepAction never drops Aria into a dozing sit', () => {
  assert.equal(sleepAction({ ...free, canPerch: true }), null);
  assert.equal(sleepAction(free), null);
  assert.equal(sleepAction({ ...free, seated: true }), null);
});

test('waking stands from the floor and leaves an edge after any jump finishes', () => {
  assert.deepEqual(wakeAction({waking: true, seated: true}), {stand: true});
  assert.deepEqual(wakeAction({waking: true, perched: true}), {hopDown: true});
  assert.equal(wakeAction({waking: true, perched: true, jumping: true}), null);
  assert.equal(wakeAction({waking: false, perched: true}), null);
});
