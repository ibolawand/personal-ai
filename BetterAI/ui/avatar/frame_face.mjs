// A frame of her: blinks, micro expressions, her mouth from her voice, her face parts and her eyes.
import { GESTURES, typingEyeStep, TIRED, jumpLength, JUMP_PREP, JUMP_LAND, visemes, ease, mouthWeight, FACE_PARTS,
         faceStep, blinkSlowFactor, PIANO } from './logic.mjs';
import { FACE_MOOD_CHANNELS, faceTargets, microExpressionStep } from './presence.mjs';
import { rig, told, t, now, microExpr, blinkPairNow, expressionNow, dyn, typingMicroNow, quietBreathNow,
         listenContourNow, smooth01, F, her } from './her.mjs';
import { held, sway, tired } from './frame_behaviour.mjs';
import { catching } from './frame_hands.mjs';

let lastBlink = -9;
const microCtx = {};
const face = {}, faceTarget = {};                    // the nine face parts, stepped every frame (logic.faceStep)
for (const part of FACE_PARTS) face[part] = faceTarget[part] = 0;
const faceInput = { state: 'idle', mood: null, strength: 0, bodyMood: null, bodyStrength: 0, happy: 0, relaxed: 0, surprised: 0, speechBeat: 0 };

/** Her face: blinks and micro expressions, her mouth from her voice, the face parts and her eyes. */
function stepFace(dt) {
  const { act, airJump, asleep, crouch, explicitBodyName, explicitBodyStrength, facing, going, hoverScale,
        laughing, mood, peeking, perf, pose, said, seat, seatYaw, spokenBeat, stage, state, strength, tap, typing,
        typingSince } = F;
  const blinkSlow = blinkSlowFactor(tired, state === 'listening') * dyn.blinkSlowScale;    // mood & tiredness shape blink cadence
  // a gesture that decides her eyes (nodding off) has them to itself: no blink of her own until it is over
  const holdOpenUntil = (act?.ownBlinks && her.doing) ? her.doing.start + GESTURES[her.doing.name] + 0.4 : null;
  let jumpPrepW = 0, jumpAirW = airJump, jumpLandW = 0;
  if (her.jumping && !her.jumping.low) {
    const jt = t - her.jumping.start, jLen = jumpLength(her.jumping.dy);
    jumpPrepW = jt < JUMP_PREP ? crouch : 0;
    jumpLandW = jt >= jLen - JUMP_LAND ? crouch : 0;
  } else if (her.doing?.name === 'hop' && her.doing.cut == null) {
    const ht = t - her.doing.start;
    jumpPrepW = ht < 0.18 ? smooth01(ht / 0.14) : 0;
    jumpAirW = ht >= 0.18 && ht < 0.42 ? Math.sin(Math.PI * (ht - 0.18) / 0.24) : 0;
    jumpLandW = ht >= 0.42 && ht < 0.68 ? Math.sin(Math.PI * (ht - 0.42) / 0.26) : 0;
  }
  const shut = act?.eyes ? Math.max(0, Math.min(1, act.eyes * act.weight)) : 0;       // a yawn shuts her eyes
  // Sleeping settled on the floor or a window edge: eyelids close peacefully instead of staring wide-eyed
  const wantSleepShut = asleep && ((seat && seat.w > 0.6) || her.perched) ? 1 : 0;
  now.sleepShut = ease(now.sleepShut || 0, wantSleepShut, dt, wantSleepShut ? 0.85 : 0.30);
  const carrySurprise = held > 0.2 ? Math.min(0.45, Math.max(0, Math.abs(sway.a) - 0.10) * 2.2) : 0;
  now.surprised = ease(now.surprised, her.doing?.name === 'hop' ? 1 : Math.max(0, (act?.face?.surprised || 0) * Math.min(1, act?.weight || 0),
                                                                         catching?.face.surprised || 0, tap.face?.surprised || 0, carrySurprise,
                                                                         asleep ? 0 : (her.cursorBreeze.surprised || 0), asleep ? 0 : (her.seatBalance.surprised || 0)), dt, 0.12);
  microCtx.t = t; microCtx.state = state; microCtx.blinkSlow = blinkSlow; microCtx.holdOpenUntil = holdOpenUntil;
  microCtx.asleep = asleep; microCtx.tired = tired;
  microCtx.angry = expressionNow.angry; microCtx.sad = expressionNow.sad; microCtx.surprised = Math.max(now.surprised, expressionNow.surprised);
  microCtx.shock = expressionNow.shock; microCtx.effort = expressionNow.effort;
  microCtx.turnDir = going?.turnDir || 0; microCtx.turnU = going?.turnU || 0; microCtx.headYawV = now.lookV[0];
  microCtx.jumpPrep = jumpPrepW; microCtx.jumpAir = jumpAirW; microCtx.jumpLand = jumpLandW; microCtx.jumpDy = her.jumping?.dy || 0;
  microCtx.talk = now.talk; microCtx.speechBeat = said ? spokenBeat : 0;
  microExpressionStep(microExpr, microCtx, dt);
  her.blinkAt = microExpr.blinkAt; lastBlink = microExpr.lastBlink; her.blinkStrength = microExpr.strength;
  blinkPairNow[0] = microExpr.blinkPair[0]; blinkPairNow[1] = microExpr.blinkPair[1];
  // (at the piano she closes her eyes now and then, feeling the music)
  // her upper lids follow her eyes down (looking down with the lids wide open reads as a stare)
  const lids = 0.32 * Math.max(0, Math.min(1, -now.eyes[1] * facing));
  const heavy = Math.max(laughing.eyes, shut, 0.92 * now.sleepShut, perf ? 0.85 * perf.dreamy * stage.hands : 0, lids,
                         TIRED.lids * tired * (1 - Math.min(1, (act?.alert || 0) * (act?.weight || 0))));   // tired: heavy lids
  if (rig.setBlinkSides) rig.setBlinkSides(Math.max(heavy, blinkPairNow[0]), Math.max(heavy, blinkPairNow[1]));
  else rig.setBlink(Math.max(heavy, blinkPairNow[0], blinkPairNow[1]));
  now.mouth = mouthWeight(now.mouth, state === 'speaking' ? told.out : 0, dt);
  // the sound decides the shape and the loudness how far it opens (a quiet word stays small, silence shuts it);
  // without a timeline (another voice engine) the shapes take turns on their own
  const loud = Math.min(1, 0.45 + 0.8 * now.mouth) * smooth01(now.mouth / 0.08);
  for (const k of Object.keys(now.say)) {
    // Narrow vowels (ih/ee) need slightly fuller lift so they read clearly instead of looking closed
    const gain = (k === 'ih' || k === 'ee') ? 1.48 : 1.35;
    const want = said ? Math.min(1, gain * said[k] * loud) : 0;
    now.say[k] = ease(now.say[k], want, dt, want > now.say[k] ? 0.05 : 0.09);
  }
  const shapes = said ? { ...now.say } : visemes(t, now.mouth);
  if (said && loud > 0.2) shapes.aa = Math.max(shapes.aa, 0.16 * Math.max(shapes.ih || 0, shapes.ee || 0));
  if (act?.mouth) shapes.aa = Math.max(shapes.aa, Math.max(0, Math.min(1, act.mouth * act.weight)));   // a yawn
  rig.setVisemes(shapes);
  const expressionWeight = Math.max(0, Math.min(1, act?.weight || 0));
  now.relaxed = ease(now.relaxed, Math.max(pose.expressions.relaxed || 0, microExpr.baseMood, quietBreathNow.relaxed, (act?.face?.relaxed || 0) * expressionWeight,
                                           0.48 * now.sleepShut, perf ? 0.7 * perf.dreamy * stage.hands : 0), dt);
  // Smiles follow recognizable gestures, not the loudness of a potentially serious reply.
  const smile = her.doing?.name === 'wave' ? 0.5 : Math.max((act?.face?.happy || 0) * expressionWeight, peeking?.face.happy || 0,
                                                       catching?.face.happy || 0, tap.face?.happy || 0,
                                                       going ? 0.28 * going.glance : 0);
  now.happy = ease(now.happy, Math.max(smile, laughing.happy, perf ? perf.glance * stage.hands : 0), dt, 0.2);
  // the face as independent layers: smile (mouth + cheek + eye squint), brows, squint, press; each eases at its
  // own speed into one reused object, so no per-frame allocation
  faceInput.state = state; faceInput.mood = mood; faceInput.strength = strength;
  faceInput.bodyMood = explicitBodyName; faceInput.bodyStrength = explicitBodyStrength;
  faceInput.happy = now.happy; faceInput.relaxed = now.relaxed; faceInput.surprised = now.surprised;
  faceInput.speechBeat = said ? spokenBeat : 0; faceInput.t = t;
  faceTargets(faceTarget, faceInput);
  for (let i = 0; i < FACE_PARTS.length; i++) {
    const p = FACE_PARTS[i];
    faceTarget[p] = Math.min(1, (faceTarget[p] || 0) + (microExpr.parts[p] || 0));
  }
  if (!asleep) {
    faceTarget.browUp = Math.min(1, faceTarget.browUp + typingMicroNow.browUp + her.hoverNotice.browUp * hoverScale + listenContourNow.browUp);
    faceTarget.browTilt = Math.min(1, Math.max(0, faceTarget.browTilt + Math.abs(typingMicroNow.browTilt)));
    faceTarget.eyeWide = Math.min(1, faceTarget.eyeWide + her.hoverNotice.eyeWide * hoverScale + listenContourNow.eyeWide);
    faceTarget.smile = Math.min(1, faceTarget.smile + typingMicroNow.smile + her.hoverNotice.smile * hoverScale);
    faceTarget.mouthPress = Math.min(1, faceTarget.mouthPress + quietBreathNow.mouthPress);
  }
  faceStep(face, faceTarget, dt);
  for (let i = 0; i < FACE_PARTS.length; i++) rig.setExpression(FACE_PARTS[i], face[FACE_PARTS[i]]);
  for (let i = 0; i < FACE_MOOD_CHANNELS.length; i++) rig.setExpression(FACE_MOOD_CHANNELS[i], expressionNow[FACE_MOOD_CHANNELS[i]]);
  rig.setExpression('relaxed', now.relaxed);
  rig.setExpression('happy', now.happy);
  rig.setExpression('surprised', now.surprised);
  // her eyes follow the look while she faces you; side-on they look where she goes, except when she glances back
  let eyeX = now.eyes[0] * facing, eyeY = now.eyes[1] * facing;
  eyeX -= 2 * Math.tan(0.1 * seatYaw);              // what her head doesn't turn back, her eyes do
  if (going && going.glance > 0) eyeX += (-Math.max(-4, Math.min(4, 2 * Math.tan(going.yaw))) - eyeX) * going.glance;
  // at the piano her eyes are on her hands; glancing over, on you (turned away by the piano's angle)
  if (perf && stage.turn > 0.01) eyeX += perf.glance * stage.hands * 2 * Math.tan(-PIANO.yaw * stage.turn * 0.8);
  eyeX += (typingEyeStep(her.typingKeys, typingSince) + typingMicroNow.scanX) * typing.down;
  rig.look(eyeX, eyeY);
  F.heavy = heavy;
}

export { stepFace };
