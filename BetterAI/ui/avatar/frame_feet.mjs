// A frame of her: her feet holding her up, the walk clip crossfaded in, her legs solved to planted feet,
// and the settling steps after a walk.
import * as THREE from 'three';
import { walkFootPose, createWalkFeet, walkFeetStep, rebaseWalkFeet, strideWarp, strideScale, footLockStep,
         reachableAnkle, spring, ease, feetOnFloor, footPlantStep, weightOffset, settleStep, walkStart } from './logic.mjs';
import { makeFeet } from './legs.mjs';
import { rig, t, now, walkStartNow, smooth01, F, her } from './her.mjs';
import { atDesk, stageY, held, visit, hide, atPiano } from './frame_behaviour.mjs';
import { standClipW } from './frame_attention.mjs';

const SETTLE_S = 0.30;
const settleFrom = { left: [0, 0, 0], right: [0, 0, 0] }, settleTo = { left: [0, 0, 0], right: [0, 0, 0] };
const settleAim = { left: new THREE.Vector3(), right: new THREE.Vector3() };
const settleOrient = { left: { yaw: 0, pitch: 0 }, right: { yaw: 0, pitch: 0 } };
const settlePoint = [0, 0, 0], settleTmp = new THREE.Vector3();
const walkFeet = createWalkFeet();
const WALK_FEET_IK = true;               // world-planted feet for her coded steps (turns; the old walk: window.ariaWalkAs = null)
const walkTargets = { left: new THREE.Vector3(), right: new THREE.Vector3() };
const warpHips = new THREE.Vector3(), warpFoot = new THREE.Vector3(), warpOut = [0, 0, 0];
const footLock = { left: { locked: false }, right: { locked: false } };
let footLockSeeded = false;
const clipPoles = { left: new THREE.Vector3(), right: new THREE.Vector3() };     // where the clip's knees point (IK joint targets)
const poleHip = new THREE.Vector3(), poleKnee = new THREE.Vector3(), poleMid = new THREE.Vector3(), poleOut = new THREE.Vector3();
let standHipsH = 0.54, clipFloor = Infinity;      // her hips' height standing (stride warping), the walk clip's lowest ankle
let clipLift = 0, clipLiftApplied = 0;             // how far her hips go up under the walk clip (its legs aren't hers)
let clipMix = 0, clipRaw = 0;                        // 0 her coded steps … 1 the walk clip (crossfaded, see clipLegs)
const walkOrient = { left: { yaw: 0, pitch: 0 }, right: { yaw: 0, pitch: 0 } };
const walkRestL = new THREE.Vector3(), walkRestR = new THREE.Vector3();
const walkCurL = new THREE.Vector3(), walkCurR = new THREE.Vector3();
let prevWalkRoot = null;
const lastWalkFoot = { left: null, right: null };
// Her hips' offset (rig.setHipsOffset) comes from whichever of walking, a settle step or standing has her: when that
// changes, the difference is carried over and fades out (inertialization, as game engines blend animation states),
// so her body never jumps the few mm between them in one frame (she rose 4 mm as a walk ended).
let hipsBy = null, hipsDt = 1 / 60;
const hipsLast = [0, 0, 0], hipsCarry = [0, 0, 0];
function hipsTo(by, x, y, z) {
  const want = [x || 0, y || 0, z || 0];
  const fade = Math.exp(-hipsDt / 0.08);
  for (let i = 0; i < 3; i++) {
    hipsCarry[i] = by !== hipsBy && hipsBy != null ? hipsLast[i] - want[i] : hipsCarry[i] * fade;
    hipsLast[i] = want[i] + hipsCarry[i];
  }
  hipsBy = by;
  rig.setHipsOffset?.(hipsLast[0], hipsLast[1], hipsLast[2]);
}
const feetIK = makeFeet(THREE);
const heelAim = { left: new THREE.Vector3(), right: new THREE.Vector3() };   // (her planted feet, one ankle raised)
let lean = [0, 0];                                  // the spring of her forward lean as she walks and stops [angle, speed]

/** Her feet holding her up while she stands, and the walk: crossfading the walk clip and solving her legs to
 *  planted feet. */
function stepFootPlant(dt) {
  const { act, bobbing, desk, going, peeking, stage, steps } = F;
  // Standing free on the floor, her feet are what holds her up: her pelvis moves over them (weightOffset) and each
  // leg is solved back to where the foot already is (legs.mjs). So a weight shift, a breath or a small gesture
  // never skates her. Walking, sitting, perching, jumping, being carried or lifted, the piano and the desk have
  // their own fitted feet and release this (the release fades, so nothing pops). The built-in figure has no foot
  // bones, so it keeps its own feet, as before.
  const standing = !her.tuning && !her.settleFeet && !!rig.node?.('leftFoot') && !!rig.node?.('rightFoot') && feetOnFloor({
    walking: !!her.walk, seated: !!her.sit, perched: !!her.perched, jumping: !!her.jumping, carried: !!her.carry || held > 0.001,
    hiding: !!hide, visiting: !!visit, atPiano: atPiano || stage.show > 0.001, atDesk: atDesk || desk.show > 0.001,
    lifted: (act?.lift || 0) > 0.002 || now.ledge > 0.01, bobbing: !!bobbing,
  });
  her.footPlant = footPlantStep(her.footPlant, { standing, dt });
  const plantW = her.footPlant?.w || 0;
  // Walking & turning on the floor: solve both legs to world-space foot targets (`rig.root.position.x` already includes
  // `going.x` for both strolls and desktop trips) so planted boots stay 0 mm/frame locked without double-counting scroll.
  // Her walk is motion capture (Mixamo's "Female Normal Walk", motions/README.md), the way games do it: the clip
  // moves all of her while she walks straight, and code only layers on top (stride warping + leg IK so the clip's
  // feet land where her real steps go). Turning on the spot stays her coded stepping. window.ariaWalkAs = null
  // shows the coded walk alone, or 'catwalk' the other clip.
  const walkKey = window.ariaWalkAs === undefined ? 'walk' : window.ariaWalkAs;
  const clipLegs = !!(walkKey && rig.clipsReady && !her.tuning && rig.hasClip?.(walkKey) && going && !going.turnDir &&
                      !her.jumping && !her.carry && held < 0.001 && !hide && !visit && !peeking && stage.show < 0.001 &&
                      desk.show < 0.001 && !her.sit && !her.perched && rig.node?.('leftFoot') && rig.node?.('rightFoot'));
  // A walk starts and stops on her coded steps (they start from standing, with an anticipation step, and come to
  // rest with the feet together); the clip takes over only at walking speed, crossfaded both ways over ~0.3 s while
  // both run (a clip starting from standing would show a mid-stride pose with both feet down, and she'd lean back
  // over her planted feet as her body moved on, which is how game engines' start transitions came about).
  // Engage the walk clip smoothly across straight walking (with strideWarp scaled by speed below) so both 0.30 m box
  // strolls and desktop trips settle into one coherent gait instead of thrashing mid-crossfade.
  const clipWanted = clipLegs && going.amount > (clipMix > 0.01 ? 0.25 : 0.50);
  const clipMixBefore = clipMix;
  clipRaw = clipLegs ? Math.max(0, Math.min(1, clipRaw + (clipWanted ? 1 : -1) * dt / 0.26)) : 0;
  clipMix = clipRaw * clipRaw * (3 - 2 * clipRaw);
  const canWalkIK = (window.ariaFeetIK ?? WALK_FEET_IK) && !!(going && !her.tuning && !her.jumping && !her.carry && held < 0.001 && !her.sit && !her.perched &&
                       rig.node?.('leftFoot') && rig.node?.('rightFoot') && rig.footRest);
  let walkIK = null;
  if (canWalkIK) {
    const rx = rig.root.position.x, rz = rig.root.position.z, ryaw = rig.root.rotation.y;
    const vx = prevWalkRoot ? (rx - prevWalkRoot[0]) / Math.max(dt, 1e-4) : 0;
    const vz = prevWalkRoot ? (rz - prevWalkRoot[1]) / Math.max(dt, 1e-4) : 0;
    const yawVel = prevWalkRoot ? (ryaw - prevWalkRoot[2]) / Math.max(dt, 1e-4) : 0;
    prevWalkRoot = [rx, rz, ryaw];
    const rL = rig.footRest('left', walkRestL), rR = rig.footRest('right', walkRestR);
    let curFeet = null;
    if (!walkFeet.active) {
      rig.root.updateMatrixWorld(true);
      rig.node('leftFoot').getWorldPosition(walkCurL);
      rig.node('rightFoot').getWorldPosition(walkCurR);
      curFeet = { left: [walkCurL.x, walkCurL.y, walkCurL.z], right: [walkCurR.x, walkCurR.y, walkCurR.z] };
    }
    // the clip just let go of her legs: her coded steps go on from where its foot lock left her feet (no pop)
    if (clipMixBefore > 0.001 && clipMix <= 0.001) rebaseWalkFeet(walkFeet, lastWalkFoot);
    if (rL && rR) {
      walkIK = walkFeetStep(walkFeet, {
        going,
        root: { x: rx, y: stageY, z: rz, yaw: ryaw, vx, vz, yawVel },
        restFeet: { left: [rL.x, rL.y, rL.z], right: [rR.x, rR.y, rR.z] },
        curFeet,
        dt,
      });
      if (walkIK) {
        lastWalkFoot.left = [walkIK.left.pos[0], walkIK.left.pos[1], walkIK.left.pos[2]];
        lastWalkFoot.right = [walkIK.right.pos[0], walkIK.right.pos[1], walkIK.right.pos[2]];
      }
    }
  } else {
    walkFeetStep(walkFeet, { going: null });
    prevWalkRoot = null;
  }
  walkStart(her.walk ? t - her.walk.start : 9, her.walk?.side || 1, walkStartNow);
  // a heel lift (gesture 'heelLift'): that ankle rises with the foot turned toes-down, so the toe stays on the floor
  const heel = act?.heel && her.footPlant?.targets ? act.heel : null;
  const heelW = heel ? Math.max(0, Math.min(1, act.weight || 0)) : 0;
  clipLiftApplied = 0;
  hipsDt = dt;
  if (walkIK) {
    // (under the walk clip, her hips sit where the clip's legs reach her floor: clipLift, measured below)
    clipLiftApplied = clipLift * clipMix;
    hipsTo('walk', walkIK.hipSway * (1 - clipMix) + (walkStartNow.hipShift || 0),
                        walkIK.hipDrop * (1 - clipMix) + clipLiftApplied + (walkStartNow.lift || 0), 0);
  } else if (going && !her.jumping && !her.carry && held < 0.001) {
    // With world-planted feet off (WALK_FEET_IK = false), keep lateral pelvic weight sway & start-anticipation shift
    // over the stepping legs (y stays 0 so boots never dip below the floor; steps.lift handles vertical bob).
    const swayX = (steps ? steps.hipOffset[0] * going.amount : 0) + (walkStartNow.hipShift || 0);
    hipsTo('step', swayX, 0, 0);
  } else if (her.settleFeet) {
    const mover = her.settleFeet.order[her.settleFeet.step];
    const u = Math.max(0, Math.min(1, (t - her.settleFeet.start - her.settleFeet.step * SETTLE_S) / SETTLE_S));
    const sw = mover ? (mover === 'left' ? -1 : 1) * 0.008 * Math.sin(Math.PI * u) : 0;
    hipsTo('settle', sw, -0.003 * Math.sin(Math.PI * u), 0);
  } else if (plantW > 0) {
    const shift = weightOffset(t);
    const leanShift = (heel ? heel.shift * 0.022 * heelW : 0) + (act?.shift || 0);
    const own = plantW * (1 - standClipW);            // the standing clip has its own weight shifts
    hipsTo('stand', shift[0] * own + leanShift * plantW, shift[1] * own, shift[2] * own);
  } else hipsTo('none', 0, 0, 0);
  // walking she leans a little into her speed (a spring, so it eases in and out). Nothing for speeding up or slowing
  // down: leaning back looked like being towed, tipping forward like the start of a sprint; a calm walk does neither.
  lean = spring(lean[0], lean[1], going ? 0.028 * going.speed : 0, dt, 1.6, 0.85);
  F.heel = heel; F.heelW = heelW; F.walkIK = walkIK; F.walkKey = walkKey;
}

/** Her planted feet and the settling steps after a walk. */
function stepFeetIK(dt) {
  const { desk, stage } = F;
  if (her.footPlant && her.footPlant.wait <= 0 && !her.footPlant.targets) {   // settled: this is where her feet are
    rig.root.updateMatrixWorld(true);
    her.footPlant.targets = {};
    for (const side of ['left', 'right']) {
      // the stance the file was modelled in, not the clip's wide mannequin stance: her feet are put there once and
      // the clip's hips sway over them
      const rest = rig.footRest?.(side);
      const foot = rig.node?.(`${side}Foot`);
      if (rest) her.footPlant.targets[side] = rig.root.localToWorld(rest.clone());
      else if (foot) her.footPlant.targets[side] = foot.getWorldPosition(new THREE.Vector3());
    }
    if (!Object.keys(her.footPlant.targets).length) her.footPlant = null;
  }
  // The walk has stopped: one foot, then the other, lifts and steps to its resting spot (a real step, not a slide).
  if (her.settleRequested) {
    her.settleRequested = false;
    if (!her.jumping && !her.carry && held < 0.001 && !atPiano && !atDesk && stage.show < 0.001 && desk.show < 0.001 && rig.node && rig.footRest) {
      rig.root.updateMatrixWorld(true);
      const far = [], dist = {};
      for (const side of ['left', 'right']) {
        const foot = rig.node(`${side}Foot`), rest = rig.footRest(side);
        if (!foot || !rest) { far.length = 0; break; }
        if (lastWalkFoot[side]) {
          settleFrom[side][0] = lastWalkFoot[side][0];
          settleFrom[side][1] = lastWalkFoot[side][1];
          settleFrom[side][2] = lastWalkFoot[side][2];
        } else {
          foot.getWorldPosition(settleTmp);
          settleFrom[side][0] = settleTmp.x; settleFrom[side][1] = settleTmp.y; settleFrom[side][2] = settleTmp.z;
        }
        rig.root.localToWorld(rest);
        settleTo[side][0] = rest.x; settleTo[side][1] = rest.y; settleTo[side][2] = rest.z;
        dist[side] = Math.hypot(settleFrom[side][0] - settleTo[side][0], settleFrom[side][1] - settleTo[side][1],
                                settleFrom[side][2] - settleTo[side][2]);
        if (dist[side] > 0.012 && dist[side] < 0.28) far.push(side);
      }
      lastWalkFoot.left = lastWalkFoot.right = null;
      if (far.length) {
        far.sort((a, b) => dist[b] - dist[a]);
        her.settleFeet = { start: t, step: 0, order: far };
        her.footPlant = null;
      } else {
        her.footPlant = { w: 1, wait: 0, targets: { left: new THREE.Vector3(...settleTo.left), right: new THREE.Vector3(...settleTo.right) } };
      }
    } else {
      lastWalkFoot.left = lastWalkFoot.right = null;
    }
  }
  if (her.settleFeet) {
    for (const side of ['left', 'right']) {
      const idx = her.settleFeet.order.indexOf(side);
      let at, pitch = 0;
      if (idx < 0 || idx < her.settleFeet.step) at = settleTo[side];
      else if (idx > her.settleFeet.step) at = settleFrom[side];
      else {
        const u = (t - her.settleFeet.start - her.settleFeet.step * SETTLE_S) / SETTLE_S;
        if (u >= 1) { her.settleFeet.step++; at = settleTo[side]; }
        else {
          at = settleStep(settleFrom[side], settleTo[side], u, settlePoint);
          pitch = -0.08 * Math.sin(Math.PI * Math.max(0, Math.min(1, u)));
        }
      }
      settleAim[side].fromArray(at);
      settleOrient[side].yaw = rig.root.rotation.y + (side === 'left' ? 0.03 : -0.03);
      settleOrient[side].pitch = pitch;
    }
    feetIK.plant(rig, settleAim, 1, ['left', 'right'], settleOrient, { softLimit: true });
    if (her.settleFeet.step >= her.settleFeet.order.length) {
      her.footPlant = { w: 1, wait: 0, targets: { left: new THREE.Vector3(...settleTo.left), right: new THREE.Vector3(...settleTo.right) } };
      her.settleFeet = null;
    }
  }
}

/** Her legs under the walk clip: stride warping, foot locking and leg IK so the clip's feet land where her steps
 *  go. */
function stepWalkClipLegs(dt) {
  const { going, heel, heelW, walkIK, walkKey } = F;
  const lerpYaw = (a, b, u) => a + ((((b - a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI) * u;
  if (clipMix <= 0.001) {
    footLock.left = { locked: false }; footLock.right = { locked: false };
    footLockSeeded = false;
    if (!going && !her.sit && !her.perched && !her.jumping && !her.carry && held < 0.001 && rig.node?.('hips')) {
      rig.root.updateMatrixWorld(true);
      standHipsH = ease(standHipsH, rig.node('hips').getWorldPosition(warpHips).y - stageY, dt, 0.5);
      clipFloor = Infinity;
    }
  }
  if (clipMix > 0.001) {
    // stride warping + single-authority foot locking AFTER blending raw swing targets so planted boots hold 0 mm/frame
    // across start/stop crossfades, with grounded hip height preserving natural Down-pose knee cushion.
    rig.root.updateMatrixWorld(true);
    const hipsAt = rig.node('hips').getWorldPosition(warpHips).toArray();
    const k = strideScale((rig.clipTiming?.(walkKey)?.step || 0) * standHipsH);
    const speedScale = 0.22 + 0.78 * smooth01((going?.amount || 0) / 0.65);
    const liftScale = k * (0.30 + 0.70 * (going?.amount || 0));
    const yaw = rig.root.rotation.y, travel = Math.sign(going.yaw || 1);
    const sideOn = Math.abs(going.yaw) > 0.3;
    const dirX = sideOn ? travel : Math.sin(yaw), dirZ = sideOn ? 0 : Math.cos(yaw);
    const travelYaw = sideOn ? (travel >= 0 ? Math.PI / 2 : -Math.PI / 2) : yaw;
    const poleTurn = lerpYaw(yaw, travelYaw, 0.52) - yaw;
    const cpCos = Math.cos(poleTurn), cpSin = Math.sin(poleTurn);
    const rollAmt = smooth01((going?.amount || 0) / 0.35);
    if (!footLockSeeded) {
      footLockSeeded = true;
      for (const side of ['left', 'right']) {
        const fpSeed = walkFootPose(going.phase, side);
        const rest = rig.footRest(side, walkRestL);
        const ankleY = rest ? stageY + rest.y : -Infinity;
        const seed = walkIK?.[side]?.pos || rig.node(side + 'Foot').getWorldPosition(warpFoot).toArray();
        // Only seed a floor lock on the actual stance foot; locking a swinging foot at takeoff glues both boots behind her
        const grounded = fpSeed.planted && Number.isFinite(ankleY) && (seed[1] - ankleY) < 0.016;
        footLock[side] = {
          locked: grounded,
          fade: 0,
          at: [seed[0], grounded ? Math.max(ankleY, seed[1]) : seed[1], seed[2]],
          prev: [seed[0], seed[1], seed[2]],
        };
      }
    }
    for (const side of ['left', 'right']) {
      const sign = side === 'left' ? 1 : -1;
      const rest = rig.footRest(side, walkRestL);
      const ankleY = rest ? stageY + rest.y : -Infinity;
      const at = rig.node(side + 'Foot').getWorldPosition(warpFoot).toArray();
      clipFloor = Math.min(clipFloor + 0.004 * dt, at[1] - clipLiftApplied);
      // Grounded +5 mm clearance keeps ankles on the floor at heel strike while preserving ~20–24° Down-pose knee flexion
      if (side === 'right' && Number.isFinite(clipFloor) && Number.isFinite(ankleY)) clipLift = ease(clipLift, ankleY - clipFloor + 0.005, dt, 0.35);
      if (Number.isFinite(clipFloor) && Number.isFinite(ankleY)) at[1] = ankleY + (at[1] - clipLiftApplied - clipFloor);
      strideWarp(at, hipsAt, [dirX, dirZ], k * speedScale, ankleY, warpOut, [Math.sin(yaw), Math.cos(yaw)], side, 0.032, liftScale);
      // Blend raw swing paths BEFORE footLockStep so any planted foot stays 100% stationary on its locked world anchor
      if (clipMix < 0.999 && walkIK) {
        const ikP = walkIK[side].pos;
        warpOut[0] += (ikP[0] - warpOut[0]) * (1 - clipMix);
        warpOut[1] += (ikP[1] - warpOut[1]) * (1 - clipMix);
        warpOut[2] += (ikP[2] - warpOut[2]) * (1 - clipMix);
      }
      {
        const hipP = rig.node(side + 'UpperLeg').getWorldPosition(poleHip), kneeP = rig.node(side + 'LowerLeg').getWorldPosition(poleKnee);
        const mid = poleMid.copy(hipP).add(warpFoot.fromArray(at)).multiplyScalar(0.5);
        const outward = poleOut.subVectors(kneeP, mid);
        if (outward.lengthSq() > 1e-8) {
          outward.normalize();
          const ox = outward.x * cpCos + outward.z * cpSin;
          const oz = -outward.x * cpSin + outward.z * cpCos;
          outward.set(ox, outward.y, oz);
          clipPoles[side].copy(kneeP).addScaledVector(outward, 0.25);
        } else {
          clipPoles[side].copy(kneeP).add(poleOut.set(dirX, 0, dirZ).multiplyScalar(0.25));
        }
      }
      const fp = walkFootPose(going.phase, side);
      const thigh = rig.node(side + 'UpperLeg'), shin = rig.node(side + 'LowerLeg');
      const hipJ = thigh.getWorldPosition(warpFoot).toArray();
      const legLen = warpFoot.distanceTo(shin.getWorldPosition(warpHips)) + warpHips.distanceTo(rig.node(side + 'Foot').getWorldPosition(warpFoot));
      reachableAnkle(warpOut, hipJ, 0.996 * legLen, warpOut);
      const stopping = (going?.amount || 0) < 0.35;
      footLockStep(footLock[side], warpOut, ankleY, dt, {
        down: 0.013, up: stopping ? 0.042 : 0.030, release: 0.18, reach: stopping ? 0.24 : 0.185,
        settled: 0.50, hips: [hipsAt[0], hipsAt[2]],
        canLock: fp.planted || stopping, forceRelease: !stopping && !fp.planted && fp.swingU > 0.10,
      }, warpOut);
      reachableAnkle(warpOut, hipJ, 0.999 * legLen, warpOut);
      walkTargets[side].set(warpOut[0], warpOut[1], warpOut[2]);
      lastWalkFoot[side] = [warpOut[0], warpOut[1], warpOut[2]];

      // Continuous travel-aligned boot heading & heel-strike -> flat-sole -> toe-off pitch across all clipMix (no 0.5 cliff)
      const clipBootYaw = lerpYaw(yaw, travelYaw, 0.58) + sign * 0.03;
      let clipPitch = fp.pitch * rollAmt;
      if (footLock[side].locked && Number.isFinite(ankleY) && (warpOut[1] - ankleY) < 0.006 && clipPitch > 0) {
        clipPitch *= Math.max(0, (warpOut[1] - ankleY) / 0.006);
      }
      walkOrient[side].yaw = walkIK && clipMix < 0.999 ? lerpYaw(walkIK[side].yaw, clipBootYaw, clipMix) : clipBootYaw;
      walkOrient[side].pitch = walkIK && clipMix < 0.999 ? walkIK[side].pitch * (1 - clipMix) + clipPitch * clipMix : clipPitch;
    }
    for (let pass = 0; pass < 3; pass++) feetIK.plant(rig, walkTargets, 1, ['left', 'right'], walkOrient,
                                                      { softLimit: true, poles: clipPoles, poleBlend: clipMix });
  } else if (walkIK) {
    walkTargets.left.set(walkIK.left.pos[0], walkIK.left.pos[1], walkIK.left.pos[2]);
    walkTargets.right.set(walkIK.right.pos[0], walkIK.right.pos[1], walkIK.right.pos[2]);
    walkOrient.left.yaw = walkIK.left.yaw; walkOrient.left.pitch = walkIK.left.pitch;
    walkOrient.right.yaw = walkIK.right.yaw; walkOrient.right.pitch = walkIK.right.pitch;
    feetIK.plant(rig, walkTargets, 1, ['left', 'right'], walkOrient, { softLimit: true });
  } else if (her.footPlant?.targets && her.footPlant.w > 0.001) {
    if (heel && her.footPlant.targets[heel.side]) {
      heelAim.left.copy(her.footPlant.targets.left);
      heelAim.right.copy(her.footPlant.targets.right);
      heelAim[heel.side].y += heel.plant * heelW;      // the ankle comes up as the heel does
      feetIK.plant(rig, heelAim, her.footPlant.w, ['left', 'right'], null, { softLimit: true });
    } else if (her.footPlant.w * (1 - standClipW) > 0.001) {
      // (the standing clip's own legs hold her up: its feet stay put, pinning them to her modelled stance bent her knees)
      feetIK.plant(rig, her.footPlant.targets, her.footPlant.w * (1 - standClipW), ['left', 'right'], null, { softLimit: true });
    }
  }
}

export { clipMix, lean, stepFeetIK, stepFootPlant, stepWalkClipLegs };
