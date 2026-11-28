import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeSceneProps,
  nudgeSceneProp,
  findNearbyProp,
  findCrookedProp,
  stepSceneProps,
} from './scene_props.mjs';

test('normalizeSceneProps clamps bounds, assigns colors/defaults, and preserves live kinematics', () => {
  const first = normalizeSceneProps([
    { id: 'b1', kind: 'book', title: 'Linear Algebra', x: 9.0, width: 2.0 },
    { id: 'b2', kind: 'book', surface: 'app:table-1', x: -0.2 },
  ]);
  assert.equal(first.length, 2);
  assert.equal(first[0].surface, 'floor');
  assert.ok(first[0].x <= 0.55);
  assert.ok(first[0].width <= 0.22);
  assert.equal(first[1].surface, 'app:table-1');
  assert.equal(typeof first[1].color, 'number');

  // Re-normalizing with existing props keeps current velocity/position for matching id
  first[0].x = 0.25;
  first[0].vx = 0.3;
  const second = normalizeSceneProps([{ id: 'b1', title: 'Linear Algebra', x: 0.0 }], first);
  assert.equal(second[0].x, 0.25);
  assert.equal(second[0].vx, 0.3);
});

test('stepSceneProps pushes book when Aria walks into it, transfers momentum to neighbors, and clamps edges', () => {
  let props = normalizeSceneProps([
    { id: 'b1', title: 'Calc', x: 0.05, surface: 'floor' },
    { id: 'b2', title: 'Physics', x: 0.19, surface: 'floor' },
    { id: 'other', title: 'Remote Table', x: 0.06, surface: 'app:table-1' },
  ]);

  // Aria walks rightward through b1
  for (let i = 0; i < 6; i++) {
    stepSceneProps(props, { dt: 0.033, t: i * 0.033, herX: -0.02 + i * 0.015, herVx: 0.55, herSurface: 'floor' });
  }
  assert.ok(props[0].x > 0.05, 'b1 should be pushed rightward');
  assert.ok(props[1].x > 0.19, 'b2 should collide and slide rightward');
  // Cross-surface prop must not be affected
  assert.equal(props[2].x, 0.06);

  // Explicit nudge sets velocity & settle friction brings it to rest within surface bounds
  assert.equal(nudgeSceneProp(props, 'b2', 1, 1.5, 1.0), true);
  for (let i = 0; i < 120; i++) {
    stepSceneProps(props, { dt: 0.033, t: 1.0 + i * 0.033, herX: -0.9, herVx: 0, herSurface: 'floor' });
  }
  assert.ok(props[1].x <= 1.15 && props[1].x >= -1.15);
  assert.equal(props[1].vx, 0);
});

test('findNearbyProp finds closest non-cooling prop on the matching surface', () => {
  const props = normalizeSceneProps([
    { id: 'a', x: -0.5, surface: 'floor' },
    { id: 'b', x: 0.12, surface: 'floor' },
    { id: 'c', x: 0.04, surface: 'app:table-1' },
  ]);
  const hit = findNearbyProp(props, 0.05, 'floor', 0.2, 1.0);
  assert.equal(hit?.id, 'b');

  nudgeSceneProp(props, 'b', 1, 0.4, 1.0);
  assert.equal(findNearbyProp(props, 0.05, 'floor', 0.2, 1.2), null);
});

test('findCrookedProp picks a prop moved far from homeX after staleS seconds so Aria can tidy it back', () => {
  const props = normalizeSceneProps([{ id: 'b1', x: 0.0, surface: 'floor' }]);
  assert.equal(props[0].homeX, 0);
  assert.equal(findCrookedProp(props, 0.1, 'floor', 0.34, 20), null);
  props[0].x = 0.22;
  props[0].lastPushedAt = 2.0;
  assert.equal(findCrookedProp(props, 0.1, 'floor', 0.34, 10), null, 'not stale yet');
  const crooked = findCrookedProp(props, 0.1, 'floor', 0.34, 20);
  assert.equal(crooked?.id, 'b1');
});
