// A frame of her: her hands and fingers, and hands that reach (a window, her own body, the mouse).
import * as THREE from 'three';
import { inReach, reachPoint, catchStep, perchHands, ease, handPose, HANDS, SIT_HANDS, SIT_DRESS_HANDS, springStep,
         fingerLife, fingerMicroLife, JOINT_SHAPE, handMeaning, handDrag } from './logic.mjs';
import { makeIK } from './piano.mjs';
import { pointerReach, pointerDirection } from './presence.mjs';
import { pxPerUnit, boxBottom } from './world.mjs';
import { rig, t, now, blinkPairNow, dyn, F, her } from './her.mjs';
import { atDesk, stageX, stageY, held, visit, hide, idleNow, tired, turnNumber, atPiano } from './frame_behaviour.mjs';
import { ambientBeat } from './frame_attention.mjs';

const perchHandsNow = perchHands(0);                // reused perched hand pair (no per-frame allocation)
const visitIK = makeIK(THREE), visitTarget = new THREE.Vector3(), visitPole = new THREE.Vector3();
// her fingers: 12 joints per hand (proximal/middle/distal per finger), springed toward the pose plus their own
// slow life; every array here is reused, so the hand path makes nothing per frame
const fingerVel = { left: new Array(12).fill(0), right: new Array(12).fill(0) };
const fingerLifeNow = { left: new Array(12), right: new Array(12) };
const fingerMicroNow = { left: { joints: new Array(12).fill(0), thumb: 0 }, right: { joints: new Array(12).fill(0), thumb: 0 } };
const fingerMicroCtx = { perched: false, sitting: false, thinking: false, busy: false, ambientBeat: 0, beatPhase: 0, asleep: false };
const handTarget = handPose(0), curlScratch = { left: new Array(4), right: new Array(4) };
const springPair = [0, 0];
const handLayers = Array.from({ length: 8 }, () => [null, 0]);
const visitHand = { left: null, right: null }, catchHand = { left: null, right: null };
const swingNow = { left: 0, right: 0 }, dragNow = { left: 0, right: 0 }, dragVel = { left: 0, right: 0 };
const dragPair = [0, 0], meaningHand = { left: null, right: null, weight: 0 }, clearNow = { left: 0, right: 0 };
let catching = null, catchSide = 'right';
const catchPoint = new THREE.Vector3(), catchPointer = new THREE.Vector3();
const catchTarget = new THREE.Vector3(), catchPole = new THREE.Vector3(), catchAt = new THREE.Vector3();
const selfTarget = new THREE.Vector3(), selfPole = new THREE.Vector3(), selfAt = new THREE.Vector3();   // a hand on her own body                                  // following your voice while she listens (presence.mjs listenStep)

/** Her hands and fingers (laid in layers), and hands that reach: touching a window, her own body, the mouse
 *  pointer. */
function stepHands(dt) {
  const { act, air, asleep, beatPhaseNow, bodyName, desk, explicitBodyName, explicitBodyStrength, going, heavy,
        laughing, legsOut, mood, perchRestNow, phrase, pose, seat, spokenBeat, stage, state, steps, strength,
        visiting } = F;
  // her hands: what her pose, her seat and a gesture each want of them, laid over hands hanging relaxed. They get
  // there a little after her arms do (her arms follow within a few frames): fingers are the last thing to settle
  if (Object.keys(pose.hands).length) now.poseHands = pose.hands;
  now.posed = ease(now.posed, Object.keys(pose.hands).length ? 1 : 0, dt, 0.4);
  handLayers[0][0] = now.poseHands; handLayers[0][1] = now.posed;
  handLayers[1][0] = legsOut ? SIT_DRESS_HANDS : SIT_HANDS;     handLayers[1][1] = seat ? seat.w : 0;
  handLayers[2][0] = perchHands(perchRestNow, perchHandsNow); handLayers[2][1] = now.ledge * 0.85;
  handMeaning(meaningHand, { state, mood: bodyName || mood, strength, tired, beat: spokenBeat, perched: !!her.perched, sitting: !!seat });
  handLayers[3][0] = meaningHand;   handLayers[3][1] = meaningHand.weight;
  handLayers[4][0] = phrase.hands;  handLayers[4][1] = 1;
  handLayers[5][0] = act?.hands;    handLayers[5][1] = act?.handWeight ?? act?.weight ?? 0;
  visitHand.left = visiting?.side === 'left' ? HANDS.flat : null;
  visitHand.right = visiting?.side === 'right' ? HANDS.flat : null;
  handLayers[6][0] = visitHand;     handLayers[6][1] = visiting?.weight || 0;
  catchHand.left = catching && catchSide === 'left' ? HANDS.point : null;
  catchHand.right = catching && catchSide === 'right' ? HANDS.point : null;
  handLayers[7][0] = catchHand;     handLayers[7][1] = catching?.point || 0;
  if (held > 0.02) {
    handLayers[8] = [{ left: HANDS.softOpen, right: HANDS.relaxed }, Math.min(1, held * 0.85)];
  } else if (handLayers.length > 8) handLayers.length = 8;
  if (steps) { swingNow.left = steps.swing.left * going.amount; swingNow.right = steps.swing.right * going.amount; }
  const doingName = her.doing?.name || act?.name;
  clearNow.left = clearNow.right = 0;
  if (state === 'thinking') clearNow.right = 1;                         // the chin hand: don't fan across her face
  if (doingName === 'yawn') clearNow.left = clearNow.right = 1;          // hands over her mouth
  for (const side of ['left', 'right']) {
    springStep(dragNow[side], dragVel[side], handDrag(rig.handMotion?.(side) || 0), dt, 2.6, 0.55, dragPair);
    dragNow[side] = dragPair[0]; dragVel[side] = dragPair[1];
  }
  handPose(t, handLayers, { talk: now.talk, swing: steps ? swingNow : null, drag: dragNow, clear: clearNow }, handTarget, curlScratch);
  fingerMicroCtx.perched = !!her.perched && !air;
  fingerMicroCtx.sitting = !!(seat && seat.w > 0.85 && her.sit?.standAt == null);
  fingerMicroCtx.thinking = state === 'thinking';
  fingerMicroCtx.busy = !!(her.doing || her.walk || going || her.jumping || her.carry || held > 0.01 || hide || visit || atPiano || atDesk || stage.show > 0.01 || desk.show > 0.01 || catching?.weight > 0.01);
  fingerMicroCtx.ambientBeat = ambientBeat;
  fingerMicroCtx.beatPhase = beatPhaseNow;
  fingerMicroCtx.asleep = asleep;
  for (const side of ['left', 'right']) {
    const h = now.hands[side], want = her.tuning?.hands?.[side] || handTarget[side];
    fingerLife(t, side, fingerLifeNow[side]);
    fingerMicroLife(t, side, fingerMicroCtx, fingerMicroNow[side]);
    for (let f = 0; f < 4; f++) {
      h.curl[f] = want.curl[f];
      for (let j = 0; j < 3; j++) {
        const k = f * 3 + j;
        const base = want.joints ? (want.joints[k] ?? want.curl[f]) : want.curl[f] * JOINT_SHAPE[j];
        // near her face/chest the joints settle without overshooting, so they cannot push in
        springStep(h.joints[k], fingerVel[side][k], base + fingerLifeNow[side][k] + fingerMicroNow[side].joints[k], dt, 2.4 - 0.2 * j, clearNow[side] ? 1 : 0.68, springPair);
        h.joints[k] = springPair[0];
        fingerVel[side][k] = springPair[1];
      }
    }
    h.spread = ease(h.spread, want.spread, dt, 0.25);
    h.thumb = ease(h.thumb, want.thumb + fingerMicroNow[side].thumb, dt, 0.25);
  }
  rig.setFingers?.(now.hands);
  const happyEyes = Math.max(
    laughing.happy * 0.9,
    her.doing?.name === 'wave' ? 0.50 * (act?.weight || 0) : 0,
    her.doing?.name === 'swayHum' ? 0.45 * (act?.weight || 0) : 0,
    (act?.face?.happy || 0) * (act?.weight || 0) * 0.65,
    explicitBodyName === 'excited' ? 0.55 * explicitBodyStrength : 0,
    dyn.happyEyesBoost,
  );
  const smirkSide = (her.tapSide * (turnNumber % 2 ? 1 : -1)) < 0 ? -1 : 1;
  rig.setFaceContext?.(state === 'speaking' ? now.talk : 0, tired, t - her.tappedAt < 0.22 ? 1 : 0, her.tapSide,
                       Math.max(heavy, blinkPairNow[0], blinkPairNow[1]), smirkSide, happyEyes);
  if (visiting && rig.node && rig.wrist) {
    // Anchor the wrist to the actual window edge. The elbow stays below the
    // shoulder, and the body settles before the hand starts to reach.
    rig.root.updateMatrixWorld(true);
    const shoulder = rig.node(visiting.side + 'UpperArm');
    if (shoulder) {
      shoulder.getWorldPosition(visitPole);
      visitTarget.set(visit.edge + visit.out * 0.012, visitPole.y - 0.07, visitPole.z + 0.035);
      visitPole.x += visit.out * 0.08; visitPole.y -= 0.22; visitPole.z += 0.12;
      visitIK.reach(rig, visiting.side, visitTarget, visitPole, visiting.weight);
    }
  }
  // a gesture with a hand put somewhere on her own body (brushing her sleeve): that hand glides tangent ON TOP of
  // her hoodie sleeve surface (never stabbing inside it) with fingers following the forearm direction
  if (act?.ik && act.ik.weight > 0.001 && rig.node && rig.wrist) {
    rig.root.updateMatrixWorld(true);
    const elbow = rig.node(act.ik.sleeve + 'LowerArm'), shoulder = rig.node(act.ik.hand + 'UpperArm');
    if (elbow && shoulder) {
      elbow.getWorldPosition(selfAt);
      rig.wrist(act.ik.sleeve, selfTarget);
      const armDir = selfTarget.clone().sub(selfAt);
      const armAxis = armDir.clone().normalize();
      selfTarget.copy(selfAt).addScaledVector(armDir, act.ik.along);   // that far along the forearm
      const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(rig.root.quaternion);
      const up = new THREE.Vector3(0, 1, 0);
      const normal = up.clone().multiplyScalar(0.74).addScaledVector(fwd, 0.67).normalize();
      // Hoodie sleeve radius (~2.6 cm) + palm half-thickness (~1.6 cm) + clean contact cushion + stroke lift arc
      // Plus a lateral + forward entry/exit clearance arc so the brushing hand clears her hip & thigh cleanly
      const entryArc = Math.sin(Math.PI * Math.max(0, Math.min(1, act.ik.weight)));
      const lat = new THREE.Vector3(act.ik.hand === 'left' ? 1 : -1, 0, 0).applyQuaternion(rig.root.quaternion);
      selfTarget.addScaledVector(normal, 0.056 + (act.ik.above || 0) + 0.028 * entryArc);
      selfTarget.addScaledVector(fwd, 0.024 + 0.052 * entryArc);
      selfTarget.addScaledVector(lat, 0.068 * entryArc);
      selfTarget.addScaledVector(armAxis, -0.020);                     // wrist slightly behind palm contact point
      shoulder.getWorldPosition(selfPole);
      selfPole.x += (act.ik.hand === 'left' ? 1 : -1) * (0.16 + 0.10 * entryArc); selfPole.y -= 0.18; selfPole.z += 0.18;
      const brushPoint = armAxis.clone().multiplyScalar(0.82).addScaledVector(normal, -0.18).normalize();
      visitIK.reach(rig, act.ik.hand, selfTarget, selfPole, Math.min(1, act.ik.weight), brushPoint, act.ik.weights);
    }
  }
  // the mouse pointer still beside her: now and then she reaches for it (logic.mjs catchStep), her hand put there by IK
  if (rig.node && rig.wrist) {
    rig.root.updateMatrixWorld(true);
    const at = her.pointerPx && [stageX + her.pointerPx.x / pxPerUnit, stageY + boxBottom() + her.pointerPx.y / pxPerUnit];
    const hips = rig.node('hips');
    if (at && hips && (!catching || catching.phase === 'off' || catching.phase === 'dwell')) {
      hips.getWorldPosition(catchAt);
      catchSide = at[0] > catchAt.x ? 'left' : 'right';           // (her left arm is on your right)
    }
    const upper = rig.node(catchSide + 'UpperArm'), lower = rig.node(catchSide + 'LowerArm');
    let near = false, arm = 0;
    if (at && upper && lower) {
      upper.getWorldPosition(catchPole);
      lower.getWorldPosition(catchAt);
      arm = catchPole.distanceTo(catchAt) + catchAt.distanceTo(rig.wrist(catchSide, selfAt));   // (catchTarget keeps where her hand went)
      const out = catchSide === 'left' ? 1 : -1;
      near = inReach([(at[0] - catchPole.x) * out, at[1] - catchPole.y], arm);
    }
    const free = !asleep && idleNow && !her.doing && !her.walk && !her.sit && !her.perched && !her.jumping && !hide && !visit && !her.carry && held < 0.01 &&
                 desk.show < 0.001 && stage.show < 0.001 && state === 'idle';
    catching = catchStep(catching, { near, free, moved: t - her.pointerMovedAt < 0.12 }, dt);
    if (catching.track && at && arm) {
      const [x, y] = reachPoint([catchPole.x, catchPole.y], at, arm);
      catchTarget.set(x, y, catchPole.z + pointerReach(catchPole.toArray(), catchSide).forward);                   // (a little in front of her, toward you)
    }
    if (catching.weight > 0.001 && upper) {
      upper.getWorldPosition(catchPole);
      catchPole.fromArray(pointerReach(catchPole.toArray(), catchSide).pole);
      const pointer = at ? [at[0], at[1], catchTarget.z] : catchTarget.toArray();
      catchPoint.fromArray(pointerDirection(rig.wrist(catchSide, selfAt).toArray(), pointer));
      catchPointer.fromArray(pointer);
      visitIK.reach(rig, catchSide, catchTarget, catchPole, catching.weight, catchPoint, catching.weights, catchPointer);
    }
  }
  F.doingName = doingName;
}

export { catchSide, catching, stepHands };
