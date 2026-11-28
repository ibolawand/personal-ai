// A frame of her: every bone's angle laid together, then her arms placed by IK.
import * as THREE from 'three';
import { BONES, FIDGETS, seatedIdle, perchArmWeights, dangle, carryPose, jumpLength, JUMP_PREP, JUMP_LAND, LEDGE_Y,
         withinLimits, ease, breathAt, weightShift, jumpSquash, walkingIdleScale, POCKET, pocketWanted } from './logic.mjs';
import { makeIK } from './piano.mjs';
import { poseTransitionTime } from './presence.mjs';
import { rig, t, now, walkStartNow, speechStartNow, aimChain, exactBones, pocketW, dyn, typingMicroNow,
         quietBreathNow, listenContourNow, smooth01, F, her } from './her.mjs';
import { focus, stageY, held, sway, visit, hide, idleClock, previousState, piano } from './frame_behaviour.mjs';
import { phraseW, walkClipW, standClipW, ambientBeat } from './frame_attention.mjs';
import { clipMix, lean } from './frame_feet.mjs';
import { catching, catchSide } from './frame_hands.mjs';

const perchHandW = { left: 0, right: 0 };           // smooth per-side IK weight while perched (yields to fidgets and hops)
// a mood's arms (angry crossed over her chest, hands resting on her knees): its targets are points in her own frame
const moodIK = makeIK(THREE), moodTarget = new THREE.Vector3(), moodPole = new THREE.Vector3();
const moodDir = new THREE.Vector3();
const upperChestAngles = [0, 0, 0, 0];
const BREATHING = new Set(['spine', 'chest', 'neck', 'head']);   // where her idle breath is (forward and back: x)
const LEGS = new Set(['leftUpperLeg', 'rightUpperLeg', 'leftLowerLeg', 'rightLowerLeg', 'leftFoot', 'rightFoot']);
const FOLLOW_S = 0.045;     // every joint follows what it is told this closely: a new action can never make one pop
let seatHandW = 0, thinkFaceW = 0;   // eased floor-sit, speech, and thinking-chin IK weights
// Smoothed absolute arm pose for body moods: eases angles on mood switches and eases weights out in natural
// upperArm -> lowerArm -> hand order so changing or clearing a mood never pops.
const MOOD_ARM_NAMES = ['leftShoulder', 'rightShoulder', 'leftUpperArm', 'rightUpperArm', 'leftLowerArm', 'rightLowerArm', 'leftHand', 'rightHand'];
const moodArmNow = Object.fromEntries(MOOD_ARM_NAMES.map(n => [n, [0, 0, 0, 0]]));
const moodArmW = Object.fromEntries(MOOD_ARM_NAMES.map(n => [n, 0]));
const activeBones = Object.fromEntries(BONES.map(name => [name, [0, 0, 0, 0]]));

/** Every bone's angle: her pose, idle motion, gestures, moods, sitting, perching and more laid together, then lift
 *  and squash. */
function poseBones(dt) {
  const { accent, ack, act, active, air, asleep, base, beatPhaseNow, bobbing, body, bodyFree, desk, deskBody,
        explicitBodyStrength, facing, going, heel, heelW, hoverScale, huh, idle, language, laughing, legsOut,
        onEdge, peeking, perchLift, perchRestNow, phrase, pianoBody_, seat, seatStep, seatYaw, settle, spokenBeat,
        stage, state, steps, talking, tap, torsoWalk, turnBones, visiting, walkIK } = F;
  const follow = 1 - Math.exp(-dt / (FOLLOW_S * dyn.followScale));
  const dangled = her.perched ? dangle(t, her.perched.corner, perchRestNow) : held > 0.001 ? carryPose(held, sway.a * held) : {};
  // Organic breathing and slow asymmetric weight shifts while sitting on the floor or perched on a window edge
  const sitIdleW = her.perched && !air ? now.ledge : (seat ? seat.w : 0);
  const sitIdle = sitIdleW > 0.01 ? seatedIdle(idleClock, { perched: !!her.perched, dress: legsOut }) : null;
  const perchTalkCalm = her.perched ? Math.min(0.60, 0.55 * now.talk) : 0;
  // The sitting clip turns her head and chest aside on its own. On the floor, the moods that place both hands
  // (body.ik) own her upper body instead, so her face stays toward you; explicit moods also soften the clip's turn.
  const moodUpper = !!seat && !!body.ik;
  exactBones.clear();
  for (const name of BONES) {
    const cur = now.bones[name], want = base.bones[name], out = [0, 0, 0, 0];
    // sitting, perching, walking and settle steps follow leg IK/FK tightly (0.02 s) so thigh, knee and foot pitch
    // stay phase-locked together without low-pass smear causing ankle wobble or floor clipping
    const exact = (seat || onEdge || !!walkIK || clipMix > 0.001 || !!her.settleFeet || (!!going && !her.walk?.trip && !walkClipW)) && LEGS.has(name);
    if (exact) exactBones.add(name);
    const hipGround = (seat || onEdge) && name === 'hips' ? 0.22 : 1;
    const idleScale = walkingIdleScale(name, going ? going.amount : 0) * hipGround * (1 - 0.8 * standClipW) * (sitIdleW > 0.01 && /^(spine|chest|neck|head|leftShoulder|rightShoulder)$/.test(name) ? (1 - 0.55 * sitIdleW) : 1);
    const talkScale = going && /Arm|Hand/.test(name) ? 0.35 : 1;
    const bodyBoneScale = her.perched && !air && (name === 'leftShoulder' || name === 'rightShoulder') ? 0.20 : 1;
    for (let i = 0; i < 4; i++) {
      cur[i] = exact ? want[i] : ease(cur[i], want[i], dt, poseTransitionTime(state, previousState, name));
      let bb = (body.bones[name]?.[i] || 0) * bodyBoneScale;
      if (her.perched && !air && i === 0 && (name === 'spine' || name === 'chest') && bb < 0) bb *= 0.25;
      activeBones[name][i] = ease(activeBones[name][i], (active[name]?.[i] || 0) + (turnBones[name]?.[i] || 0) +
        bb + (phrase.bones?.[name]?.[i] || 0) * phraseW +
        ((bodyFree || her.perched || seat) ? (language.bones[name]?.[i] || 0) + (quietBreathNow.bones[name]?.[i] || 0) : 0) +
        (bodyFree ? (accent.bones[name]?.[i] || 0) : 0) +
        (walkStartNow.bones[name]?.[i] || 0) + (speechStartNow.bones[name]?.[i] || 0), dt, state === 'listening' ? 0.2 : 0.3);
      out[i] = cur[i] + activeBones[name][i] + (visiting?.bones[name]?.[i] || 0) + (exact && (onEdge || i === 0) ? 0 : (idle[name]?.[i] || 0) * idleScale * (i === 0 && BREATHING.has(name) ? settle.idle : 1)) + (talking?.[name]?.[i] || 0) * talkScale + (POCKET.bones[name]?.[i] || 0) * Math.min(pocketW.left, pocketW.right) +
               (exact ? 0 : bobbing?.[name]?.[i] || 0) + (huh[name]?.[i] || 0) + (settle.bones[name]?.[i] || 0) + (tap.bones?.[name]?.[i] || 0);
      if (sitIdle?.[name]) out[i] += (sitIdle[name][i] || 0) * sitIdleW;
      if (act?.adds?.[name]) {
        const dozeSitDamp = seat && her.doing?.name === 'doze' && (name === 'spine' || name === 'chest') ? 0.40 : 1;
        out[i] += (act.adds[name][i] || 0) * Math.max(0, act.addWeight ?? act.weight) * dozeSitDamp;
      }
      if (her.perched && !air) {
        const calm = Math.max(perchTalkCalm, Math.min(1, (act?.calm || 0) * Math.max(0, act?.weight || 0)));
        out[i] += (dangled[name]?.[i] || 0) * now.ledge * (1 - calm);
      }
      else if (!her.perched) out[i] += dangled[name]?.[i] || 0;          // carried (already weighted by how far she's held)
      if (steps?.bones[name]) {
        // turning on the spot her body follows the step a little; her arms don't swing (a walking arm swing while she
        // only turns read as getting ready to run)
        const turnCarry = going.turnDir && !LEGS.has(name) && !/Arm|Shoulder|Hand/.test(name) ? 0.35 * Math.sin(Math.PI * (going.turnU || 0)) : 0;
        out[i] += steps.bones[name][i] * Math.max(going.amount, turnCarry) * (1 - walkClipW);
      }
      if (torsoWalk?.[name]) out[i] += torsoWalk[name][i] || 0;
      if (seatStep?.bones[name] && LEGS.has(name)) out[i] += seatStep.bones[name][i] * seat.stepAmount;
    }
    if (name in moodArmW) {
      // A mood arm is an absolute target; ease both its pose and weight so switching or clearing moods glides
      // smoothly instead of snapping, with upper arms leading on entry and letting go before forearms and hands.
      const armTarget = !visit && !her.jumping && !her.carry && !hide && !her.walk && !her.doing ? body.arms?.[name] : null;
      const wantW = armTarget ? body.armWeight : 0;
      const inTau = name.endsWith('Hand') ? 0.48 : name.endsWith('LowerArm') ? 0.42 : 0.34;
      const outTau = name.endsWith('Hand') ? 0.54 : name.endsWith('LowerArm') ? 0.46 : 0.36;
      const wasW = moodArmW[name];
      moodArmW[name] = ease(wasW, wantW, dt, wantW > wasW ? inTau : outTau);
      if (armTarget) {
        if (wasW < 0.01) for (let i = 0; i < 4; i++) moodArmNow[name][i] = armTarget[i] || 0;
        else for (let i = 0; i < 4; i++) moodArmNow[name][i] = ease(moodArmNow[name][i], armTarget[i] || 0, dt, 0.45);
      }
      const bw = moodArmW[name];
      if (bw > 0.001) for (let i = 0; i < 4; i++) out[i] = out[i] * (1 - bw) + moodArmNow[name][i] * bw;
    }
    if (name === 'head') {                            // head leads neck & torso, pitches, and tilts softly into turns
      out[1] += aimChain.head[0] * 0.29 * facing - 0.55 * seatYaw;
      out[0] += -aimChain.head[1] * 0.165 * facing + 0.055 * spokenBeat;
      out[2] += aimChain.head[0] * 0.042 * (1 - 0.35 * Math.min(1, Math.abs(aimChain.head[1]))) * facing;
      out[0] += ack?.nod || 0;
      if (catching?.look > 0.01) {
        const cSign = catchSide === 'left' ? 1 : -1;
        out[2] += cSign * 0.08 * catching.look;
      }
      if (going) {                                    // walking: it turns before her body does, and at the edge it
        out[1] += 0.45 * going.ahead;                  // looks out past it, then back over her shoulder at you
        out[1] += Math.sign(going.yaw) * (0.25 * going.peek - 0.75 * going.glance);
        out[0] += 0.08 * going.peek;
      }
      if (!asleep) {
        out[0] += her.cursorBreeze.headPitch + her.seatBalance.headPitch + her.hoverNotice.headPitch * hoverScale + typingMicroNow.headPitch + listenContourNow.headPitch;
        out[1] += her.cursorBreeze.headYaw + her.seatBalance.headYaw + typingMicroNow.headYaw;
        out[2] += her.cursorBreeze.headTilt + her.hoverNotice.headTilt * hoverScale + typingMicroNow.headTilt + listenContourNow.headTilt;
      }
    } else if (name === 'neck') {
      out[0] += -aimChain.neck[1] * 0.062 * facing + 0.02 * spokenBeat;
      out[1] += aimChain.neck[0] * 0.115 * facing - 0.25 * seatYaw;
      out[2] += aimChain.neck[0] * 0.016 * facing;
      if (going) out[1] += 0.2 * going.ahead - Math.sign(going.yaw) * 0.3 * going.glance;
    } else if (name === 'leftUpperArm' && her.seatBalance.armOut > 0.001) {
      out[2] += her.seatBalance.armOut;
      out[0] -= her.seatBalance.armOut * 0.35;
    } else if (name === 'rightUpperArm' && her.seatBalance.armOut > 0.001) {
      out[2] -= her.seatBalance.armOut;
      out[0] -= her.seatBalance.armOut * 0.35;
    } else if (name === 'leftShoulder' && !asleep) {
      out[2] += her.cursorBreeze.shoulderHitch;
    } else if (name === 'rightShoulder' && !asleep) {
      out[2] -= her.cursorBreeze.shoulderHitch;
    } else if (name === 'chest') {                    // trailing torso aim + spoken/typing lean
      out[0] += -aimChain.torso[1] * 0.028 * facing + 0.02 * spokenBeat + 0.045 * now.typing;
      out[1] += aimChain.torso[0] * 0.055 * facing - 0.1 * seatYaw;
      if (catching?.look > 0.01) {
        const cSign = catchSide === 'left' ? 1 : -1;
        out[0] += 0.03 * catching.look;
        out[1] += cSign * 0.05 * catching.look;
      }
      if (going) {
        out[0] += 0.045 * going.peek;
        out[1] += 0.12 * going.ahead - Math.sign(going.yaw) * 0.15 * going.glance;
      }
      if (!asleep) {
        out[0] += her.hoverNotice.chestPitch * hoverScale;
        out[2] += her.cursorBreeze.leanZ + her.seatBalance.leanZ * 0.65;
      }
    } else if (name === 'spine') {
      out[0] += -aimChain.torso[1] * 0.016 * facing + lean[0] * (1 - 0.80 * walkClipW) + (seat ? seat.lean : 0) + (air ? air.lean : 0) + (going ? 0.04 * going.peek : 0) + her.seatBalance.leanX;
      out[1] += aimChain.torso[0] * 0.030 * facing;
      out[2] += her.seatBalance.leanZ;
    } else if (name === 'rightFoot' && her.perched && !air && ambientBeat > 0.12 &&
               !perchRestNow?.value && her.doing?.name !== 'crossAnkles' && her.doing?.name !== 'ankleEase') {
      out[0] += 0.045 * ambientBeat * Math.max(0, Math.sin(Math.PI * beatPhaseNow));
    }
    // Her pose, the idle movement, walking and talking are small angles that add up. A gesture is different: it
    // says where a bone should BE, so it is blended in as a rotation (the short way round, by its weight) and not
    // by mixing the angle numbers, which swings a turned arm through places no arm goes.
    for (let i = 0; i < 3; i++) out[i] += laughing.bones[name]?.[i] || 0;
    if (peeking?.bones[name]) for (let i = 0; i < 3; i++) out[i] += peeking.bones[name][i];
    if (heel && name === `${heel.side}Foot`) out[0] += heel.angle * heelW;      // (IK keeps the world angle: toes down)
    if (her.tuning?.[name]) { rig.setBone(name, withinLimits(name, her.tuning[name]), null, 0, 1); continue; }
    // peeking, a wave uses her waving right arm only so her balance arm keeps clearing her tilted thigh
    let target = peeking && !(her.doing?.name === 'wave' ? /^right(Shoulder|UpperArm|LowerArm|Hand)$/.test(name) : /Shoulder|Arm|Hand/.test(name)) ? null : act?.bones[name];
    let weight = act?.weights?.[name] ?? act?.weight ?? 0;       // (a gesture may lead with some bones: their own weight)
    if (pianoBody_?.[name]) [target, weight] = [pianoBody_[name], Math.min(1, stage.show * 1.5)];
    if (deskBody?.[name]) [target, weight] = [deskBody[name], Math.min(1, desk.show * 1.5)];
    // (a little under 0 and over 1 is meant: a gesture winds up the other way first, and goes a touch too far)
    const moodHeadFade = seat && explicitBodyStrength > 0.01 && /^(spine|chest|neck|head)$/.test(name) ? 1 - 0.78 * explicitBodyStrength : 1;
    const armFade = name in moodArmW ? (1 - moodArmW[name]) : 1;
    const targetFade = target ? (1 - Math.max(0, Math.min(1, weight))) : 1;
    const clipScale = (moodUpper ? 1 - body.armWeight : armFade) * moodHeadFade * targetFade;
    const deferFollow = rig.smoothBones ? -1 : follow;
    if (target) rig.setBone(name, withinLimits(name, out), withinLimits(name, target), Math.max(-0.08, Math.min(1.1, weight)), deferFollow, dt, cur, clipScale);
    else rig.setBone(name, withinLimits(name, out), null, 0, deferFollow, dt, cur, clipScale);
  }
  // Drive VRM 1.0's upperChest (skipped safely on built-in figure) BEFORE hand/face IK passes so chin/ledge/knee IK
  // stay 100% surface-locked while her upper ribcage breathes and trails her gaze smoothly.
  if (her.tuning?.upperChest) {
    rig.setBone('upperChest', withinLimits('upperChest', her.tuning.upperChest), null, 0, 1);
  } else {
    const upperCalm = 1 - Math.max(stage.show, desk.show, act?.bones?.chest ? Math.min(1, Math.max(0, act.weight || 0)) : 0);
    const upperIdle = walkingIdleScale('chest', going ? going.amount : 0) * (1 - 0.55 * sitIdleW) * upperCalm;
    upperChestAngles[0] = (-aimChain.torso[1] * 0.038 * facing + 0.012 * spokenBeat + 0.020 * now.typing) * upperCalm
                        - 0.014 * breathAt(idleClock, 0.08) * upperIdle * settle.idle + (torsoWalk?.upperChest?.[0] || 0);
    upperChestAngles[1] = (aimChain.torso[0] * 0.052 * facing - 0.05 * seatYaw) * upperCalm + (torsoWalk?.upperChest?.[1] || 0);
    upperChestAngles[2] = -0.012 * weightShift(idleClock - 0.30) * upperIdle + (torsoWalk?.upperChest?.[2] || 0);
    upperChestAngles[3] = 0;
    rig.setBone('upperChest', upperChestAngles, null, 0, rig.smoothBones ? -1 : follow, dt);
  }

  // When walkIK is active, hip bob & start dip are applied on the pelvis over planted boots; without walkIK, apply
  // grounded hipOffset[1] (<= 0, dipping slightly at wide stride contact instead of lifting boots off the floor).
  const walkY = steps && !walkIK ? (rig.node?.('leftFoot') ? steps.hipOffset[1] : steps.lift) * going.amount * (1 - walkClipW) : 0;
  const lift = (act?.lift || 0) + (act?.crouch || 0) + walkY + (seatStep ? seatStep.lift * seat.stepAmount : 0) + (seat ? seat.lift : 0) + perchLift +
    (!walkIK ? walkStartNow.lift : 0) + speechStartNow.lift +
               (piano ? piano.layout.lift * stage.sit : 0) +
               (focus ? focus.layout.lift * desk.sit : 0) +
               (bobbing && !seat && !onEdge ? bobbing.lift : 0);
  const liftSpeed = (lift - now.lift) / dt;
  now.lift = lift;
  rig.root.position.y = stageY + lift;
  // a jump (or joyful hop) squashes and stretches her a little; the scale is around her feet, so landings stay grounded
  let squash = her.jumping ? jumpSquash(t - her.jumping.start, her.jumping.dy) : null;
  if (!squash && her.doing?.name === 'hop' && her.doing.cut == null) {
    const ht = t - her.doing.start;
    const pre = ht < 0.18 ? smooth01(ht / 0.14) * (1 - smooth01((ht - 0.14) / 0.04)) : 0;
    const stretch = ht >= 0.16 && ht < 0.35 ? smooth01((ht - 0.16) / 0.07) * (1 - smooth01((ht - 0.24) / 0.11)) : 0;
    const land = ht >= 0.42 && ht < 0.65 ? smooth01((ht - 0.42) / 0.05) * (1 - smooth01((ht - 0.47) / 0.18)) : 0;
    const upS = 1 - 0.04 * pre + 0.045 * stretch - 0.055 * land;
    const sideS = 1 + 0.022 * pre - 0.022 * stretch + 0.03 * land;
    squash = { side: sideS, up: upS };
  }
  rig.root.scale.set(squash?.side ?? 1, squash?.up ?? 1, squash?.side ?? 1);
  F.dangled = dangled; F.follow = follow; F.liftSpeed = liftSpeed;
}

/** Arms placed by IK: mood arms against her body, hands on her knees or the ledge, a hand at her face, hands in her
 *  pocket, tuning. */
function stepArmIK(dt) {
  const { act, body, going, legsOut, perchRestNow, phrase, seat, standingClip, state } = F;
  // A mood may place her arms against her own body (crossed over her chest, hands on her knees). Its targets are
  // points in her own frame, solved now that her root is where it belongs; a real gesture wins, and an idle fidget
  // gives way, as the coded arm pose does.
  const moodIk = !her.tuning && !her.walk && !going && !her.jumping && !her.carry && !hide && !visit && body.armWeight > 0.001 &&
    (!her.doing || FIDGETS.includes(her.doing.name)) ? body.ik : null;
  // On the floor with her legs out, the dress sit also needs hands on her thighs; the clothing pose alone would put
  // them in her lap between her knees. The measured base sits under a mood's own IK, which blends over it.
  // knees up (no dress): her hands rest around her shins (rig.kneeHandIK), easing in/out smoothly as she folds
  const wantSeatIK = !her.tuningIK && seat ? smooth01((seat.w - 0.32) / 0.58) : 0;
  seatHandW = ease(seatHandW, wantSeatIK, dt, 0.28);
  const seatIk = seatHandW > 0.002 && seat ? (legsOut ? rig.dressHandIK?.() : rig.kneeHandIK?.()) ?? null : null;
  // Perched on a window edge: place her hands from her real hip/thigh/knee joints (bracing on the ledge beside
  // her hips, or resting loosely on her thighs while her legs stay calm), starting softly as she settles on landing
  // and yielding smoothly on hop-down, per-side fidgets or speaking hand phrases.
  const landingOnEdge = !!(her.jumping && !her.jumping.low && her.jumping.dy > 0 && (t - her.jumping.start) >= jumpLength(her.jumping.dy) - JUMP_LAND);
  const pushingOffEdge = !!(her.jumping && !her.jumping.low && her.jumping.dy < 0 && (t - her.jumping.start) < JUMP_PREP * 0.55);
  const rawLedgeIK = !her.tuning && !her.tuningIK && !her.walk && !going && (!her.jumping || landingOnEdge || pushingOffEdge) && !her.carry && held < 0.01 && !hide && !visit && !seat && (!!her.perched || landingOnEdge || pushingOffEdge) ? now.ledge : 0;
  const wantLedgeIK = her.seatBalance.weight > 0.12 ? rawLedgeIK * (1 - 0.55 * her.seatBalance.weight) : rawLedgeIK;
  const armNeed = perchArmWeights(wantLedgeIK, act, her.perched && phraseW > 0.05 ? phrase : null);
  for (const side of ['left', 'right']) {
    const w = armNeed[side];
    perchHandW[side] = ease(perchHandW[side], w, dt, w > perchHandW[side] ? 0.36 : 0.14);
  }
  const ledgeIk = !her.tuningIK && (perchHandW.left > 0.001 || perchHandW.right > 0.001) ? rig.ledgeHandIK?.(perchRestNow, LEDGE_Y) ?? null : null;
  // Shared bone-measured face contact IK ('chin', 'mouth', 'temple'): tracks her real head bone so intentional face
  // touches land ON the surface (0-1.5 cm, zero penetration) even when she tilts, nods, breathes, or sits on a ledge.
  const wantThinkFace = !her.tuning && !her.tuningIK && !her.walk && !going && !her.jumping && !her.carry && !hide && !visit && !seat && !her.perched && !her.doing && state === 'thinking' ? 1 : 0;
  thinkFaceW = ease(thinkFaceW, wantThinkFace, dt, wantThinkFace > thinkFaceW ? 0.45 : 0.35);
  let faceIk = null, faceIkW = 0;
  if (!her.tuning && !her.tuningIK && !her.walk && !going && !her.jumping && !her.carry && !hide && !visit && rig.faceHandIK) {
    if (act?.faceIk && act.faceIk.weight > 0.001) {
      faceIk = rig.faceHandIK(act.faceIk.kind, act.faceIk.side, act.faceIk.sweep || 0);
      faceIkW = Math.min(1, act.faceIk.weight);
    } else if (body.faceIk && !seat && !her.perched && (!her.doing || FIDGETS.includes(her.doing.name))) {
      const fSide = body.faceIk.side || 'right';
      const fw = Math.min(1, Math.max(moodArmW[fSide + 'Hand'] || 0, (moodArmW[fSide + 'LowerArm'] || 0) * 0.9));
      if (fw > 0.01) {
        faceIk = rig.faceHandIK(body.faceIk.kind, fSide, 0);
        faceIkW = fw;
      }
    } else if (thinkFaceW > 0.01) {
      faceIk = rig.faceHandIK('chin', 'right', 0);
      faceIkW = thinkFaceW;
    }
  }
  // standing still: her hands in her hoodie's pocket (logic.mjs pocketWanted); they ease in slowly and come out quicker
  // (a face touch takes both hands out, unless it is a one-hand move's own: the other stays in)
  const wantPocket = !her.tuningIK && standingClip && standClipW > 0.3 && (!faceIk || POCKET.oneHand.has(her.doing?.name)) ?
    pocketWanted({ standing: true, hoodie: !!rig.hoodie, state, doing: her.doing?.name, side: her.doing?.side, moodArms: body.armWeight }) : { left: 0, right: 0 };
  for (const side of ['left', 'right'])
    pocketW[side] = ease(pocketW[side], wantPocket[side], dt, wantPocket[side] > pocketW[side] ? 0.5 : 0.22);
  const pocketAll = Math.max(pocketW.left, pocketW.right);
  const pocketIk = pocketAll > 0.002 ? rig.pocketHandIK?.(window.ariaPocket || POCKET.fit) ?? null : null;
  rig.setGuardFree?.(pocketW);                      // ({ left, right })
  if (her.tuningIK) {
    rig.root.updateMatrixWorld(true);
    for (const side of ['left', 'right']) {
      const spec = her.tuningIK[side];
      if (!spec?.at || !spec?.pole) continue;
      moodTarget.fromArray(spec.at);
      moodPole.fromArray(spec.pole);
      rig.root.localToWorld(moodTarget);
      rig.root.localToWorld(moodPole);
      const point = spec.point ? moodDir.fromArray(spec.point).applyQuaternion(rig.root.quaternion) : null;
      moodIK.reach(rig, side, moodTarget, moodPole, 1, point);
    }
  } else {
    rig.root.updateMatrixWorld(true);
    for (const [targets, weight] of [[seatIk, seatHandW], [ledgeIk, perchHandW], [pocketIk, pocketW], [moodIk, { left: body.armWeight * (1 - pocketW.left), right: body.armWeight * (1 - pocketW.right) }], [faceIk, faceIkW]]) {
      if (!targets) continue;
      for (const side of ['left', 'right']) {
        const w = typeof weight === 'number' ? weight : (weight?.[side] || 0);
        if (w <= 0.001) continue;
        const spec = targets[side];
        if (!spec?.at || !spec?.pole) continue;
        moodTarget.fromArray(spec.at);
        moodPole.fromArray(spec.pole);
        rig.root.localToWorld(moodTarget);
        rig.root.localToWorld(moodPole);
        const point = spec.point ? moodDir.fromArray(spec.point).applyQuaternion(rig.root.quaternion) : null;
        moodIK.reach(rig, side, moodTarget, moodPole, w, point);
      }
    }
  }
}

export { poseBones, stepArmIK };
