// A frame of her, last part: hair, tufts and clothes, the piano and the desk, hands kept out of her body,
// smoothing every joint, her tail, the rig update, and the scene round her.
import { easeToward } from './drape.mjs';
import * as THREE from 'three';
import { BONES, LEDGE_Y, ease, breeze, hairSway, clothSway, capsulePush } from './logic.mjs';
import { makeIK } from './piano.mjs';
import { createTailState, createTailOutput, tailPose } from './tail.mjs';
import { shadowState, cozyFloorPropState, tuftMoodBias, createTuftTwitch, tuftTwitchStep, updateGroundShadow } from './atmosphere.mjs';
import { nudgeSceneProp, findNearbyProp, findCrookedProp, stepSceneProps } from './scene_props.mjs';
import { ringRadius, groundShadow, animeVfx, cozyProps, scenePropsView, orbit, testCardView, umbrellaView,
         pianoPlayer } from './world.mjs';
import { rig, told, t, now, exactBones, pocketW, smooth01, F, her } from './her.mjs';
import { wasAsleep, activeDesktopAct, focus, atDesk, stageY, perchSide, held, sway, visit, hide, tired, localHour,
         piano, atPiano, start } from './frame_behaviour.mjs';
import { ambientBeat, groove } from './frame_attention.mjs';
import { clipMix } from './frame_feet.mjs';
import { catching, catchSide } from './frame_hands.mjs';

const tailState = createTailState(), tailOut = createTailOutput(6);
let prevPropHerX = 0, lastPropPushAt = -99, pendingPropNudge = null;
// UpperLeg and LowerLeg stay un-filtered during IK walks so world ankle positions have 0 mm lag, while Foot stays on
// exactBones + MAX_JOINT_SPEED so boot soles roll smoothly (< 0.07 rad/frame) with zero impact on ankle world position.
const CLIP_LEGS = { leftUpperLeg: true, leftLowerLeg: true, rightUpperLeg: true, rightLowerLeg: true };
const clearIK = makeIK(THREE), clearPoint = new THREE.Vector3(), clearTarget = new THREE.Vector3(), clearPole = new THREE.Vector3();
const clearBest = [0, 0, 0], clearTmp = [0, 0, 0], clearPointArr = [0, 0, 0];
const clearCaps = [{ c: [0, 0, 0], r: 0.12 }, { c: [0, 0, 0], r: 0.15 }, { c: [0, 0, 0], r: 0.16 }];   // head, chest, hips
let prevHipZ = 0, prevBodyYaw = null;
const SMOOTH_BONES = [...BONES, 'upperChest'];
const MAX_JOINT_SPEED = 4.2; // rad/s (~0.070 rad/frame at 60 fps): hard continuity ceiling across all joint & IK handoffs
const clearW = { left: 0, right: 0 };               // eased per-side weight for body-clearance IK (no binary 0 <-> 0.55 snaps)
const breezeNow = [0, 0], hairNow = [0, 0], clothNow = [0, 0];
const tuftTwitch = createTuftTwitch(), tuftTwitchCtx = { t: 0, asleep: false, voiceStarted: false, newWindow: false, typed: false, hoverNotice: false };
const tuftSway = [0, 0];

/** What follows her: hair, ear tufts and clothes in the draft and her movement. */
function stepSecondary(dt) {
  const { act, asleep, bodyName, bodyStrength, explicitBodyName, explicitBodyStrength, going, hoverW, liftSpeed,
        mood, strength, voiceStarted } = F;
  const draft = breeze(t, breezeNow);
  const carryDrag = held > 0.005 ? sway.a * 1.4 + sway.v * 0.3 : 0;
  let bodyYawDelta = prevBodyYaw == null ? 0 : rig.root.rotation.y - prevBodyYaw;
  while (bodyYawDelta > Math.PI) bodyYawDelta -= 2 * Math.PI;
  while (bodyYawDelta < -Math.PI) bodyYawDelta += 2 * Math.PI;
  prevBodyYaw = rig.root.rotation.y;
  const bodyYawV = Math.max(-4, Math.min(4, bodyYawDelta / Math.max(dt, 1e-3)));
  hairSway(draft, now.lookV[0], hairNow, carryDrag, bodyYawV, liftSpeed);
  if (her.cursorBreeze.weight > 0.01 && !asleep) hairNow[0] += her.cursorBreeze.breezeX;
  rig.setBreeze?.(hairNow);
  const tuftBias = tuftMoodBias({
    mood: explicitBodyName || bodyName || mood || ((act?.face?.curious || 0) * (act?.weight || 0) > 0.35 ? 'curious' : ''),
    strength: explicitBodyName ? explicitBodyStrength : bodyName ? bodyStrength : strength,
    tired,
    startled: her.doing?.name === 'brace' || (t - her.startledAt < 0.9) || Math.max(act?.face?.shock || 0, act?.face?.effort || 0) * (act?.weight || 0) > 0.35,
    breeze: asleep ? 0 : her.cursorBreeze.weight,
  });
  tuftTwitchCtx.t = t;
  tuftTwitchCtx.asleep = asleep;
  tuftTwitchCtx.voiceStarted = voiceStarted;
  tuftTwitchCtx.newWindow = her.pendingWindowPerk;
  tuftTwitchCtx.typed = her.pendingTypedPerk;
  tuftTwitchCtx.hoverNotice = her.pendingHoverPerk && hoverW > 0;   // latched: the frame tick clears justTriggered
  her.pendingHoverPerk = false;
  her.pendingWindowPerk = false;
  her.pendingTypedPerk = false;
  tuftTwitchStep(tuftTwitch, tuftTwitchCtx);
  tuftSway[0] = hairNow[0] + tuftTwitch.tiltX; tuftSway[1] = hairNow[1];
  rig.setTufts?.(Math.max(-0.35, Math.min(0.45, tuftBias + tuftTwitch.lift)), tuftSway);
  const hipV = Math.max(-2, Math.min(2, (now.bones.hips[2] - prevHipZ) / Math.max(dt, 1e-3)));
  prevHipZ = now.bones.hips[2];
  clothSway(hipV, going ? going.amount : 0, her.walk?.side || 0, clothNow, carryDrag);
  clothNow[0] += 0.35 * draft[0];                     // the same draft, much softer on the skirt
  clothNow[1] += 0.35 * draft[1];
  rig.setCloth?.(clothNow);
}

/** The last of her pose: the piano and the desk, hands kept out of her body, smoothing every joint, her tail, then
 *  the rig updates. */
function finishPose(dt) {
  const { act, air, beatPhaseNow, bodyName, bodyStrength, dangled, desk, doingName, explicitBodyName,
        explicitBodyStrength, follow, going, hoverW, liftSpeed, mood, perf, seat, spokenBeat, stage, state,
        strength, visiting, walkIK } = F;
  pianoPlayer.play(piano, stage, perf, dt, rig, stageY, now.hands);                       // (before update: a VRM takes its pose from the bones there)
  focus?.model.update(rig, desk, t, stageY, now.hands, localHour);
  // Hands vs her body: if a wrist is inside her head, chest or hip volume and the pose is not an intentional touch,
  // push it just outside with the arm IK. Conservative on purpose: only a clear overlap moves, and thinking/yawn/
  // hair/sleeve touches, visiting, carrying, sitting, the piano and the desk opt out.
  const clearAllowed = !her.tuning && !her.sit && !her.perched && !her.carry && !her.jumping && !atPiano && !atDesk && !visiting && !act?.ik &&
      stage.show < 0.001 && desk.show < 0.001 && rig.node && rig.wrist;
  if (rig.node && rig.wrist) {
    const head = clearAllowed ? rig.node('head') : null;
    const chest = clearAllowed ? rig.node('chest') : null;
    const hips = clearAllowed ? rig.node('hips') : null;
    if (head && chest && hips) {
      rig.root.updateMatrixWorld(true);
      head.getWorldPosition(clearPole);
      clearCaps[0].c[0] = clearPole.x; clearCaps[0].c[1] = clearPole.y + 0.04; clearCaps[0].c[2] = clearPole.z;
      chest.getWorldPosition(clearPole);
      clearCaps[1].c[0] = clearPole.x; clearCaps[1].c[1] = clearPole.y; clearCaps[1].c[2] = clearPole.z;
      hips.getWorldPosition(clearPole);
      clearCaps[2].c[0] = clearPole.x; clearCaps[2].c[1] = clearPole.y; clearCaps[2].c[2] = clearPole.z;
    }
    for (const side of ['left', 'right']) {
      const optOut = !head || !chest || !hips || (state === 'thinking' && side === 'right') || doingName === 'yawn' ||
                     doingName === 'tuckHair' || doingName === 'brushSleeve' || doingName === 'checkWrist' ||
                     pocketW[side] > 0.3;                            // (in her pocket her hands are meant to be inside the hoodie)
      let best = 0;
      clearBest[0] = clearBest[1] = clearBest[2] = 0;
      if (!optOut) {
        rig.wrist(side, clearPoint);
        clearPointArr[0] = clearPoint.x; clearPointArr[1] = clearPoint.y; clearPointArr[2] = clearPoint.z;
        for (const cap of clearCaps) {
          capsulePush(clearPointArr, cap.c, cap.r, clearTmp);
          const d = Math.hypot(clearTmp[0], clearTmp[1], clearTmp[2]);
          if (d > best) { best = d; clearBest[0] = clearTmp[0]; clearBest[1] = clearTmp[1]; clearBest[2] = clearTmp[2]; }
        }
      }
      const want = !optOut && best > 0.002 ? 0.55 * smooth01((best - 0.002) / 0.025) : 0;
      clearW[side] = ease(clearW[side], want, dt, want > clearW[side] ? 0.14 : 0.22);
      if (clearW[side] > 0.002 && best > 0.002) {
        clearTarget.set(clearPoint.x + clearBest[0], clearPoint.y + clearBest[1], clearPoint.z + clearBest[2]);
        const lower = rig.node(side + 'LowerArm');
        if (lower) {
          lower.getWorldPosition(clearPole);
          clearIK.reach(rig, side, clearTarget, clearPole, clearW[side]);
        }
      }
    }
  }
  // Smooth every joint once after all IK passes so IK handoffs, clip fades, mood switches and cut gestures
  // share the exact same follow-through springs and angular-velocity ceiling.
  // walking, her legs are exactly where the leg IK put them (smoothing trailed the planted feet by 2-3 cm and capped
  // the clip's fast knee fold, and switching between the two popped): passed through like pinned bones. The IK's
  // targets are smooth already (her coded steps and the clip's warped feet).
  rig.smoothBones?.(SMOOTH_BONES, dt, follow, MAX_JOINT_SPEED, exactBones, clipMix > 0.001 || walkIK ? { ...her.tuning, ...CLIP_LEGS } : her.tuning);
  her.edgeDrape = easeToward(her.edgeDrape, her.perched && !her.jumping ? 1 : 0, dt);   // settles as she lands, lifts as she hops down
  const tailDangle = her.perched && !air ? ((dangled.leftLowerLeg?.[0] || 0) - (dangled.rightLowerLeg?.[0] || 0)) * 0.5 : 0;
  const tailMoodName = explicitBodyName || bodyName || mood || '';
  const tailMoodW = explicitBodyName ? explicitBodyStrength : bodyName ? bodyStrength : strength;
  tailPose(tailState, {
    t,
    state: told.state === 'sleeping' ? 'sleeping' : state,
    mood: tailMoodName,
    moodStrength: tailMoodW,
    asleep: wasAsleep || told.state === 'sleeping',
    dozing: her.doing?.name === 'doze',
    sitting: seat ? seat.w : 0,
    sitSide: her.sit?.side ?? 1,
    perched: now.ledge,
    perchSide,
    dangleLeg: tailDangle,
    walking: going ? going.amount : 0,
    walkPhase: going?.phase ?? 0,
    hipYaw: now.bones.hips[1],
    hopAge: her.doing?.name === 'hop' && her.doing.cut == null ? t - her.doing.start : null,
    liftSpeed,
    bob: now.bob,
    ambientBob: ambientBeat,
    beatPhase: beatPhaseNow,
    talk: now.talk,
    spokenBeat,
    held,
    carrySway: sway.a,
    gesture: her.doing?.name || '',
    gestureW: act?.weight || 0,
    gestureSide: her.doing?.side ?? 1,
    hoverPerk: hoverW,
  }, dt, tailOut);
  rig.setTail?.(tailOut);
  rig.update(dt, liftSpeed, Math.max(seat?.w ?? 0, her.edgeDrape), stageY);
}

/** The scene round her: effects, her shadow, cozy props, the books and props she can nudge, the card, the umbrella
 *  and her orbit. */
function stepScene(dt) {
  const { act, air, airJump, asleep, desk, going, laughing, legsOut, seat, stage, waiting } = F;
  const vfxSpot = (dx = 0.14, dy = 0.88) => {
    const h = rig.where?.('head');
    return h ? [h[0] + dx, h[1] + 0.08, h[2] + 0.08] : [rig.root.position.x + dx, stageY + Math.max(0, now.lift) + dy, rig.root.position.z + 0.08];
  };
  if (her.running) {
    if (catching?.phase === 'escape') animeVfx.spawn('curious', vfxSpot(0.14 * (catchSide === 'left' ? 1 : -1), 0.86), { cooldown: 4.0, now: t });
    if (groove.after != null && groove.after >= 0.45 && groove.after < 0.65) animeVfx.spawn('curious', vfxSpot(0.14, 0.88), { cooldown: 4.0, now: t });
    if (laughing.happy > 0.65) animeVfx.spawn('happy', vfxSpot(0.14, 0.88), { cooldown: 2.2, now: t });
    if ((asleep && ((seat && seat.w > 0.85) || her.perched)) || (her.doing?.name === 'doze' && t - her.doing.start > 1.2 && t - her.doing.start < 2.4)) {
      animeVfx.spawn('sleepy', vfxSpot(0.12, 0.82), { life: 1.9, rise: 0.17, size: 0.068, cooldown: 3.6, now: t });
    }
    if (orbit.ack?.name === 'taskDone' && t - orbit.ack.start < 0.25) {
      animeVfx.spawn('happy', vfxSpot(-0.14, 0.88), { cooldown: 2.0, now: t });
    }
    if ((her.doing?.name === 'swayHum' && her.doing.cut == null) || now.bob > 0.35) {
      animeVfx.spawn('music', vfxSpot(-0.14, 0.90), { cooldown: 1.5, now: t });
    }
  }
  animeVfx.update(dt);
  updateGroundShadow(
    groundShadow,
    rig.root.position.x,
    stageY,
    rig.root.position.z,
    shadowState({
      lift: airJump > 0 ? Math.max(0, air?.y || 0) : Math.max(0, act?.lift || 0),
      sitW: seat ? seat.w : 0,
      perchW: now.ledge,
      held,
      hidden: !!hide && !!her.coverRect,
      ledgeY: LEDGE_Y,
    }),
  );
  cozyProps.update(
    dt, t, rig.root.position.x, stageY, rig.root.position.z, her.sit?.side ?? 1,
    cozyFloorPropState({
      sitW: seat ? seat.w : 0,
      dress: legsOut,
      asleep: wasAsleep || told.state === 'sleeping',
      tired,
      hour: localHour,
      atPiano: atPiano || stage.show > 0.001,
      atDesk: atDesk || desk.show > 0.001,
      perched: !!her.perched || now.ledge > 0.05,
      carried: !!her.carry || held > 0.05,
    }),
  );
  // Physical interaction with books/props on her current surface (floor, window edge, or app table)
  const activeSurface = her.perched ? String(her.perched.on ?? 'window') : 'floor';
  const herVx = dt > 1e-4 ? (rig.root.position.x - prevPropHerX) / dt : 0;
  prevPropHerX = rig.root.position.x;
  if (pendingPropNudge && t >= pendingPropNudge.at) {
    nudgeSceneProp(her.scenePropsList, pendingPropNudge.id, pendingPropNudge.dir, 0.44, t);
    pendingPropNudge = null;
  }
  if (waiting && !activeDesktopAct && !her.doing && !her.walk && !her.sit && !her.jumping && !hide && !visit && her.scenePropsList.length && t - lastPropPushAt > 14) {
    const nearby = findNearbyProp(her.scenePropsList, rig.root.position.x, activeSurface, 0.24, t);
    if (nearby) {
      const dir = nearby.x >= rig.root.position.x ? 1 : -1;
      lastPropPushAt = t;
      start('pushBook', dir);
      pendingPropNudge = { id: nearby.id, dir, at: t + 0.55 };
    } else {
      const crooked = findCrookedProp(her.scenePropsList, rig.root.position.x, activeSurface, 0.34, t);
      if (crooked) {
        const dir = crooked.homeX >= crooked.x ? 1 : -1;
        lastPropPushAt = t;
        start('pushBook', dir);
        pendingPropNudge = { id: crooked.id, dir, at: t + 0.55 };
      }
    }
  }
  const propEv = stepSceneProps(her.scenePropsList, {
    dt, t, herX: rig.root.position.x, herVx, herSurface: activeSurface, herSpeed: going ? going.speed : 0,
  });
  if (propEv.length) window.ariaPropEvents = [...window.ariaPropEvents.slice(-16), ...propEv];
  scenePropsView.sync(her.scenePropsList, stageY, LEDGE_Y, activeSurface, t);
  testCardView.place(her.doing?.name === 'showCard' && act ? Math.min(act.card ?? 0, act.weight) : 0, rig);   // cut short: it goes down with her hands
  // cut short: it folds as it fades, going down with her arm
  umbrellaView.place(her.doing?.name === 'umbrella' && act ? { ...act.umbrella, shown: Math.min(act.umbrella.shown, act.weight),
                                                         open: act.umbrella.open * act.weight ** 2 } : null, rig);
  orbit.moveProps(dt, t, told.lookX, told.lookY, ringRadius);
  orbit.moveAcknowledgement(t, rig.root.position.x, stageY);
}

export { finishPose, stepScene, stepSecondary };
