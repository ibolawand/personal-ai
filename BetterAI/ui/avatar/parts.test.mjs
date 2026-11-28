// The pieces split out of avatar.js (orbit, card, umbrella, piano playing): each builds into a scene and runs a
// frame without the page. (A canvas stands in for the DOM's; what they draw is checked by eye.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from './vendor/three.module.js';
import { buildOrbit } from './orbit.mjs';
import { buildCard } from './card.mjs';
import { buildUmbrella } from './umbrella.mjs';
import { createPianoPlayer } from './piano_play.mjs';

const ctx2d = new Proxy({}, { get: (o, k) => k in o ? o[k] : (k === 'measureText' ? () => ({ width: 10 }) : () => {}), set: (o, k, v) => (o[k] = v, true) });
globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }) };
globalThis.window ??= { innerWidth: 300, innerHeight: 400 };

// a rig with only what these pieces ask of it: where a bone is, and her root
const rig = { root: new THREE.Group(), where: name => name === 'leftHand' ? [-0.1, 0.6, 0.1] : name === 'rightHand' ? [0.1, 0.62, 0.1] : null };

test('orbit: props come and go, the caption shows only for a hovered prop, acknowledgements expire', () => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(22, 0.75, 0.1, 20);
  camera.position.set(0, 0.54, 3.15);
  const captionEl = { textContent: '', style: {} };
  const orbit = buildOrbit(THREE, scene, { camera, captionEl, ringY: 0.52 });
  orbit.setProps([{ kind: 'clock', caption: 'tea in 2 min' }, { kind: 'nope' }]);
  assert.deepEqual([...orbit.props.keys()], ['clock']);
  for (let i = 0; i < 30; i++) orbit.moveProps(1 / 60, i / 60, 0.99, 0.99, 0.4);
  assert.equal(captionEl.style.display, 'none');
  orbit.setProps([]);
  for (let i = 0; i < 400; i++) orbit.moveProps(1 / 60, 1 + i / 60, 0, 0, 0.4);
  assert.equal(orbit.props.size, 0);
  orbit.showAcknowledgement('noteSaved', 0);
  assert.equal(orbit.ack?.name, 'noteSaved');
  orbit.moveAcknowledgement(0.5, 0, 0);
  orbit.moveAcknowledgement(60, 0, 0);
  assert.equal(orbit.ack, null);
});

test('card: hidden until held up, then between her hands', () => {
  const scene = new THREE.Scene();
  const card = buildCard(THREE, scene, q => q.identity());
  card.draw({ big: 'Maths', small: 'in 2 days' });
  const group = scene.children.at(-1);
  card.place(0, rig);
  assert.equal(group.visible, false);
  card.place(1, rig);
  assert.equal(group.visible, true);
  assert.ok(Math.abs(group.position.x) < 0.05);
});

test('umbrella: shown in her hand only while she holds it', () => {
  const scene = new THREE.Scene();
  const umbrella = buildUmbrella(THREE, scene);
  const group = scene.children.at(-1);
  umbrella.place({ shown: 1, open: 1, dir: [0, 1, 0], spin: 0 }, rig);
  assert.equal(group.visible, true);
  assert.deepEqual(group.position.toArray(), [0.1, 0.62, 0.1]);
  umbrella.place(null, rig);
  assert.equal(group.visible, false);
});

test('piano player: nothing to play before the piano is built', () => {
  const player = createPianoPlayer(THREE, new THREE.Scene());
  assert.doesNotThrow(() => player.play(null, { show: 1, hands: 1, turn: 0 }, null, 1 / 60, rig, 0, {}));
});
