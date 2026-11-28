// Her playing the piano (piano.mjs builds it, logic.mjs decides the performance): after the rest of her is posed,
// the piano grows in where she sits, her arms reach the keys (IK), keys go down and notes float up.
import { spring, PIANO, keyUnder, mixHand } from './logic.mjs';
import { makeIK, makeNotes } from './piano.mjs';

export function createPianoPlayer(THREE, scene) {
  const pianoIK = makeIK(THREE), notes = makeNotes(THREE, scene);
  const pianoV = { a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), d: new THREE.Vector3(),
                   e: new THREE.Vector3(), f: new THREE.Vector3(), x: new THREE.Vector3(1, 0, 0), q: new THREE.Quaternion() };
  const pianoHands = {};                              // each hand's spring: { p (where the wrist is), v }
  let lastPress = { L: 0, R: 0 };

  function measureForPiano(rig) {
    const at = name => new THREE.Vector3(...(rig.where(name) || [0, 0, 0]));
    const y0 = rig.root.position.y;
    const hip = at('leftUpperLeg'), knee = at('leftLowerLeg'), shoulder = at('leftUpperArm'), elbow = at('leftLowerArm');
    return { hip: hip.y - y0, thigh: hip.distanceTo(knee), shin: knee.y - y0, shoulder: shoulder.y - hip.y,
             upperArm: shoulder.distanceTo(elbow) };
  }

  /** The piano and her hands on it, after the rest of her is posed: the piano grows in where she sits, her arms
   *  reach the keys the performance chooses (IK), the keys under her fingers go down and notes float up. */
  function playPiano(piano, stage, perf, dt, rig, stageY, hands) {
    notes.update(dt);
    if (!piano) return;
    const m = piano.model;
    m.group.visible = stage.show > 0.01;
    if (!m.group.visible) { notes.hide(); return; }
    const grow = stage.show < 1 ? 1 + 2.2 * (stage.show - 1) ** 3 + 1.2 * (stage.show - 1) ** 2 : 1;    // a small pop
    m.group.position.set(rig.root.position.x, stageY, 0);
    m.group.rotation.y = PIANO.yaw;
    m.group.scale.setScalar(Math.max(0.01, grow));
    m.group.updateMatrixWorld(true);
    const pressed = [];
    if (perf && stage.hands > 0.001) {
      const { a, b, c, f } = pianoV;
      f.set(Math.sin(PIANO.yaw), 0, Math.cos(PIANO.yaw));                    // the way she faces at the piano
      const kw = m.kw, fingers = !!rig.fingerTip;
      for (const [side, hand, sign] of [['left', perf.L, 1], ['right', perf.R, -1]]) {
        // where the wrist should be: over the note, behind the fingers, dipping into the note (the arm's weight),
        // lifted between notes and at a phrase's breath; on the way to the keys it comes down from above
        const up = kw * (1.3 + 3.2 * hand.lift - 1.1 * hand.dip) + 0.1 * (1 - stage.hands);
        m.keyPoint(hand.x, up, a);
        m.group.localToWorld(a);
        a.addScaledVector(f, -(fingers ? 0.045 : 0.012) - 0.035 * hand.lift);   // lifting, the hand comes up and back
        // the hand follows that point on a spring: it travels with a little lag and settles (follow-through); the
        // elbow is aimed at the raw point, so it leads and the hand comes after it
        const st = pianoHands[side] ??= { p: a.clone(), v: new THREE.Vector3() };
        for (const k of ['x', 'y', 'z']) [st.p[k], st.v[k]] = spring(st.p[k], st.v[k], a[k], dt, 6, 0.75);
        // elbows: out to the side, a little below the keys, a touch behind; drawn toward where the hand is heading
        rig.node(`${side}UpperArm`).getWorldPosition(b);
        c.set(sign * Math.cos(PIANO.yaw), 0, -sign * Math.sin(PIANO.yaw));    // her left (or right), at the piano
        b.addScaledVector(c, 0.28).add(pianoV.d.set(0, -0.2, 0)).addScaledVector(f, -0.04);
        b.addScaledVector(pianoV.d.subVectors(a, st.p), 2.5);
        // the fingers point into the keys: further down as the wrist drops into a note, and hanging from the wrist
        // when the hand lifts off (the wrist leads, the fingers trail)
        const tilt = 0.45 + 0.45 * hand.dip + 0.8 * Math.min(1, hand.lift);
        const point = pianoV.e.copy(f).multiplyScalar(Math.cos(tilt)).setY(-Math.sin(tilt)).normalize();
        pianoIK.reach(rig, side, st.p, b, stage.hands, point);
        // the forearm rolls a little from note to note (thumb side, little-finger side)
        const lower = rig.node(`${side}LowerArm`);
        if (lower) lower.quaternion.multiply(pianoV.q.setFromAxisAngle(pianoV.x, 0.3 * hand.roll * stage.hands * sign));
        pressed.push([keyUnder(hand.x), hand.press * stage.hands]);
      }
      // her fingers: curved over the keys; the one playing curls down into its key, the others lift a little
      if (rig.setFingers) {
        const curl = hand => [0, 1, 2, 3].map(i => 1.15 + (i === hand.finger ? 0.8 * hand.press : -0.2 * hand.press) - 0.5 * Math.min(1, hand.lift));
        const mix = (side, hand) => mixHand(hands[side], { curl: curl(hand), spread: 0.4, thumb: 0.7 }, stage.hands);
        rig.setFingers({ left: mix('left', perf.L), right: mix('right', perf.R) });
      }
      // a note floats up now and then as her right hand strikes, more of them when it's loud
      if (perf.R.press > 0.9 && lastPress.R <= 0.9 && Math.random() < 0.15 + 0.35 * perf.intensity && stage.hands > 0.9) {
        m.keyPoint(perf.R.x, 0.12, a);
        notes.spawn(m.group.localToWorld(a), 0.07);
      }
      lastPress = { L: perf.L.press, R: perf.R.press };
    } else {
      pianoHands.left = pianoHands.right = null;
    }
    m.press(pressed);
  }

  return { play: playPiano, measure: measureForPiano };
}
