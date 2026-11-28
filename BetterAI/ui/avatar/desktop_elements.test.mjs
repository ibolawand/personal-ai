import test from 'node:test';
import assert from 'node:assert/strict';
import { pickDesktopInteraction, createDesktopAction, stepDesktopAction } from './desktop_elements.mjs';

test('pickDesktopInteraction chooses uncovered desktop icons and skips disabled pushWindow', () => {
  const windows = [
    { id: 101, title: 'Terminal', leftX: 0.25, rightX: 0.95, topY: 0.85, bottomY: 0.15, movable: true },
  ];
  const icons = [
    { id: 'school', name: 'school', path: '/home/lala/Desktop/school', kind: 'dir', x: -0.25, y: 0.45, covered: false },
    { id: 'hidden', name: 'hidden', path: '/home/lala/Desktop/hidden', kind: 'dir', x: 0.50, y: 0.45, covered: true },
  ];
  const pickWin = pickDesktopInteraction({ windows, icons: [], herX: 0, minX: -0.8, maxX: 0.8, t: 30 }, 0.1, 0.5);
  assert.equal(pickWin, null);

  const pickIcon = pickDesktopInteraction({ windows: [], icons, herX: 0, minX: -0.8, maxX: 0.8, t: 30 }, 0.2, 0.5);
  assert.equal(pickIcon?.kind, 'pokeIcon');
  assert.equal(pickIcon?.targetId, 'school');
});

test('stepDesktopAction walks to target, plays multi-beat anime gesture, emits VFX/nudge, and finishes cleanly', () => {
  const act = createDesktopAction('pushWindow', {
    targetId: 42, targetX: 0.30, focusX: 0.44, pushDir: 1, t: 10,
  });
  const s1 = stepDesktopAction(act, { herX: 0, t: 10.1, walking: false });
  assert.equal(s1.walkToX, 0.30);

  const s2 = stepDesktopAction(act, { herX: 0.30, t: 11.2, walking: false });
  assert.equal(s2.gesture, 'pushWindow');
  assert.equal(s2.gestureSide, 1);

  const s2b = stepDesktopAction(act, { herX: 0.30, t: 12.60, walking: false, doing: true });
  assert.equal(s2b.vfx, 'sweat');

  const s3 = stepDesktopAction(act, { herX: 0.30, t: 13.50, walking: false, doing: true });
  assert.equal(s3.desktopEvent?.type, 'nudgeWindow');
  assert.equal(s3.desktopEvent?.id, 42);
  assert.equal(s3.desktopEvent?.dxPx, 32);
  assert.equal(s3.vfx, 'surprise');

  const s3b = stepDesktopAction(act, { herX: 0.30, t: 14.60, walking: false, doing: false });
  assert.equal(s3b.vfx, 'star');
  assert.equal(s3b.bodyMood, 'happy');
  assert.equal(s3b.done, false);

  const s4 = stepDesktopAction(act, { herX: 0.30, t: 15.20, walking: false, doing: false });
  assert.equal(s4.done, true);
});

test('stepDesktopAction aborts safely when interrupted', () => {
  const act = createDesktopAction('pokeIcon', { targetId: 'steam', targetX: -0.2, focusX: -0.3, t: 1 });
  const abort = stepDesktopAction(act, { herX: 0, t: 1.5, interrupted: true });
  assert.equal(abort.done, true);
});
