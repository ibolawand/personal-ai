// A frame of her: talking and music, where she looks, her body language and moods, and her motion clips.
import { typingAttention, typingMicro, FIDGETS, TIRED, walkTorsoPolish, jumpClipWeight, talkMotion, bobMotion,
         phraseGesture, grooveStep, afterMusic, beatsAt, saccade, lookBlink, aimChainStep, crossfadeStep, gazeWander,
         ease, speechShapes, speechBeat, laughMotion, speechOnset, blinkStrengthFor, thinkingDarts, pianoBody } from './logic.mjs';
import { listenStep, listenAway, listenNod, acknowledgement, focusBody, activeBody, bodyLanguage, FACE_MOOD_CHANNELS,
         bodyMood, bodyMoodFor, bodyMoodFace, bodyMoodChoice, characterAccent, characterMood, moodDynamics,
         cursorBreezeStep, seatBalanceStep, triggerMicroBlink, hoverNoticeStep, quietMicroBreath, listenContour } from './presence.mjs';
import { orbit } from './world.mjs';
import { rig, told, t, now, speechStartNow, aimChain, microExpr, expressionNow, dyn, typingMicroNow, quietBreathNow,
         listenContourNow, smooth01, F, her } from './her.mjs';
import { held, visit, hide, idleSince, tired, activeSince, turnNumber, piano } from './frame_behaviour.mjs';
import { clipMix } from './frame_feet.mjs';
import { catching } from './frame_hands.mjs';

let lookMovedAt = 0, lastLook = [0, 0];             // when the mouse last moved: left alone, her gaze wanders
const languageOut = { bones: {} }, bodyOut = { bones: {}, hands: null };
let bodyFreeW = 1, phraseW = 1;
const saccadeOut = [0, 0], thinkDart = [0, 0], gazeOut = [0, 0];   // reused, so the eye path makes no array per frame
let sitClipW = 0, standClipW = 0, jumpClipW = 0, danceClipW = 0, walkClipW = 0, talkW = 0, clipClock = 0;
const sitCf = { w: 0, v: 0 }, standCf = { w: 0, v: 0 }, jumpCf = { w: 0, v: 0 }, danceCf = { w: 0, v: 0 }, talkCf = { w: 0, v: 0 };
let listen = null;
const bodyFaceScratch = {};
let ambientBeat = 0;
let prevUserTalking = false;
let groove = null;

/** Talking (her voice's timeline of sounds, laughter) and bobbing along to music with a beat. */
function stepVoiceAndMusic(dt) {
  const { act, asleep, desk, going, stage, state } = F;
    // side-on, keep light ambient gaze awareness without snapping sideways
  now.talk = ease(now.talk, state === 'speaking' ? Math.min(1, told.out * 5) : 0, dt, 0.18);
  const talking = now.talk > 0.01 ? talkMotion(t, now.talk, her.speech ? 0.3 : 1) : null;   // with her speech timeline the phrases move her arms: only a little twitch on top
  // what she is saying right now, from her voice's timeline of sounds (Engines/LipSync.py): her mouth takes its
  // shapes from it, and her head dips on the stressed syllables instead of nodding on a sine
  const saying = her.speech && state === 'speaking' ? performance.now() / 1000 - her.speech.start : null;
  const said = saying != null ? speechShapes(her.speech.segments, saying) : null;
  const laughing = laughMotion(saying != null && !her.walk && !her.jumping && !her.carry && !hide && !visit &&
    held < 0.01 && stage.show < 0.01 && desk.show < 0.01 ? her.speech.segments : null, saying);
  const spokenBeat = said ? speechBeat(her.speech.segments, saying) : 0;
  if (said && talking) talking.head = [0.3 * talking.head[0], talking.head[1], talking.head[2]];
  // music with a clear beat: she bobs along, standing, sitting or perched, but not on the move, mid-gesture,
  // behind a window or while she speaks; no report for 2 s (the music stopped, Aria quit) and it fades out
  const musicLive = !!(her.beat && her.beat.bpm > 0 && t - her.beatTold < 2);
  ambientBeat = ease(ambientBeat, musicLive && !asleep ? Math.min(1, 0.35 + her.beat.conf) : 0, dt, musicLive ? 0.55 : 0.4);
  const beatPhaseNow = musicLive ? beatsAt(her.beat, t) : 0;
  const grooving = told.state !== 'sleeping' && musicLive && state !== 'speaking' && !going && !her.jumping &&
                   !hide && desk.show < 0.001 && stage.show < 0.001 && !(act && !FIDGETS.includes(her.doing?.name));
  // she gets into it bit by bit (head, then shoulders, then body), and a song she was into stopping gets a "huh?"
  const free = !going && !her.jumping && !her.carry && !hide && !visit && !(act && her.doing?.cut == null) &&
               desk.show < 0.001 && stage.show < 0.001 && (state === 'idle' || state === 'listening');
  groove = grooveStep(groove, grooving, dt, !musicLive, free);
  now.bob = ease(now.bob, grooving ? Math.min(1, 0.4 + her.beat.conf) * groove.depth : 0, dt, grooving ? 0.6 : 0.3);
  const bobbing = now.bob > 0.01 && her.beat?.bpm ? bobMotion(beatPhaseNow, now.bob, her.beat.bpm, groove) : null;
  const huh = afterMusic(groove.after);
  F.beatPhaseNow = beatPhaseNow; F.bobbing = bobbing; F.huh = huh; F.laughing = laughing; F.said = said;
  F.spokenBeat = spokenBeat; F.talking = talking;
}

/** Where she looks (the mouse, wandering, typing, the desk or the piano, a gesture) and her eyes and head getting
 *  there. */
function stepGaze(dt) {
  const { act, asleep, cue, desk, huh, noticing, perf, stage, state, visiting, waiting } = F;
  // where she looks: the mouse; when it has been still a while, wherever her eyes wander; during some fidgets, there
  if (Math.abs(told.lookX - lastLook[0]) + Math.abs(told.lookY - lastLook[1]) > 0.03) {
    lastLook = [told.lookX, told.lookY];
    lookMovedAt = t;
  }
  const drifting = waiting && !her.walk && t - lookMovedAt > 5 && cue.attention === 0 && !(catching?.look > 0);
  now.wander = ease(now.wander, drifting ? 1 : 0, dt, drifting ? 1.2 : 0.25);
  const away = gazeWander(t, gazeOut);
  let lookX = told.lookX + (away[0] - told.lookX) * now.wander, lookY = told.lookY + (away[1] - told.lookY) * now.wander;
  if (noticing) { lookX += (noticing.x - lookX) * noticing.weight; lookY += (noticing.y - lookY) * noticing.weight; }
  if (visiting) { lookX += (visiting.look[0] - lookX) * visiting.weight; lookY += (visiting.look[1] - lookY) * visiting.weight; }
  if (huh.look) [lookX, lookY] = [lookX + huh.look[0], lookY + huh.look[1]];   // the music stopped: a glance up and aside
  // you're typing to her: she watches the box under her, looks back at you in a pause, glances aside in a long one
  const typingSince = her.typedAt == null ? null : t - her.typedAt;
  const typingActive = her.typingOpen && (state === 'idle' || state === 'listening');
  const typing = typingAttention(typingSince, typingActive);
  typingMicro(typingSince, typingActive, her.typingSide, her.typingKeys, t, typingMicroNow);
  now.typing = ease(now.typing, typing.lean, dt, typing.lean > now.typing ? 0.35 : 0.6);
  if (typing.down > 0) { lookX += (0 - lookX) * typing.down; lookY += (-0.85 - lookY) * typing.down; }
  if (typing.aside > 0) { lookX += (0.45 * her.typingSide - lookX) * typing.aside; lookY += (0.2 - lookY) * typing.aside; }
  if (desk.hands > 0.01) { lookX *= 1 - desk.hands; lookY += (-0.7 - lookY) * desk.hands; }
  if (stage.hands > 0.01) {                          // at the piano she looks down at her hands, or over at you
    const g = perf.glance;
    lookX += (0 - lookX) * stage.hands;
    lookY += (-0.8 * (1 - g) - lookY) * stage.hands;
  }
  her.cursorBreeze = cursorBreezeStep(her.cursorBreeze, undefined, undefined, false, t, dt);
  her.hoverNotice = hoverNoticeStep(her.hoverNotice, undefined, undefined, t, dt);
  const hoverW = (!asleep && her.cursorBreeze.weight < 0.25) ? her.hoverNotice.weight * Math.max(0, 1 - her.cursorBreeze.weight * 4) : 0;
  const hoverScale = her.hoverNotice.weight > 1e-6 ? hoverW / her.hoverNotice.weight : 0;
  her.seatBalance = (her.perched && !asleep && !her.jumping) ? seatBalanceStep(her.seatBalance, null, t, dt) : seatBalanceStep(null, null, t, dt);
  if (her.edgeGlance && t >= her.edgeGlance.until) her.edgeGlance = null;
  if (her.edgeGlance && waiting && !her.walk && !hide && !visit) {
    const age = t - her.edgeGlance.at, w = smooth01(age / 0.14) * smooth01((her.edgeGlance.until - t) / 0.40);
    lookX += (0.72 * her.edgeGlance.dir - lookX) * 0.78 * w;
    lookY += 0.08 * w;
  }
  if (her.cursorBreeze.weight > 0.01 && !asleep) {
    lookX += her.cursorBreeze.lookX;
  }
  if (her.seatBalance.weight > 0.01 && her.perched && !asleep) {
    lookY += her.seatBalance.lookY;
  }
  if (act?.look) {
    const w = Math.min(1, act.weights?.head ?? act.weight);     // (her eyes go with her head when that leads)
    lookX += (act.look[0] - lookX) * w;
    lookY += (act.look[1] - lookY) * w;
  }

  // her eyes get there first, in small darts; her head turns after them and more slowly. A big jump of her gaze
  // comes with a blink, as in people (it hides the eyes snapping across)
  if (t < microExpr.blinkAt && lookBlink(now.eyes, [lookX, lookY], t - microExpr.lastBlink)) {
    her.blinkStrength = blinkStrengthFor(Math.hypot(lookX - now.eyes[0], lookY - now.eyes[1]));
    triggerMicroBlink(microExpr, t, her.blinkStrength, 0, 0.95);
    her.blinkAt = microExpr.blinkAt;
  }
  const dart = saccade(t, saccadeOut);
  const think = thinkingDarts(t, state === 'thinking', thinkDart);
  now.eyes[0] = ease(now.eyes[0], lookX + dart[0] + think[0], dt, 0.07);
  now.eyes[1] = ease(now.eyes[1], lookY + dart[1] + think[1], dt, 0.07);
  // (her head, neck, and upper torso are on coupled phase-lagged springs: eyes arrive first, head overshoots a touch
  // and settles, neck bridges, and upperChest/chest/spine trail ~100 ms behind instead of stopping like a motor)
  const headHz = (now.wander > 0.5 ? 0.75 : 1.15) * dyn.headHzScale;
  aimChainStep(aimChain, lookX, lookY, dt, headHz);
  now.look[0] = aimChain.head[0]; now.look[1] = aimChain.head[1];
  now.lookV[0] = aimChain.headV[0]; now.lookV[1] = aimChain.headV[1];
  F.hoverScale = hoverScale; F.hoverW = hoverW; F.typing = typing; F.typingSince = typingSince;
}

/** Body language: free arms or not, listening nods, phrases with her speech, moods from what she says, the face
 *  moods. */
function stepBodyLanguage(dt) {
  const { act, asleep, cue, desk, going, legsOut, perf, seat, settling, spokenBeat, stage, state, waiting } = F;
  // Hold through short gaps between syllables; let the whole gesture settle in silence.
  const voice = state === 'listening' ? told.mic * 10 : state === 'speaking' ? told.out * 5 : 0;
  her.voiceActivity = ease(her.voiceActivity, Math.max(0, Math.min(1, voice)), dt, voice > her.voiceActivity ? 0.18 : 0.8);
  const armsFreeFromGesture = !her.doing || (her.doing.spoken && ['nod', 'headShake', 'smile', 'sigh', 'shoulderRoll'].includes(her.doing.name));
  const bodyFree = !her.walk && !her.sit && !her.perched && !her.jumping && !hide && !visit && armsFreeFromGesture && !her.carry && held < 0.01 && stage.show < 0.01 && desk.show < 0.01;
  bodyFreeW = ease(bodyFreeW, bodyFree ? 1 : 0, dt, bodyFree ? 0.30 : 0.20);
  // Perched on a window edge she can still gesture naturally with one speaking hand while the other stays braced
  const canPhrase = bodyFree || (!!her.perched && !her.walk && !her.sit && !her.jumping && !hide && !visit && armsFreeFromGesture && !her.carry && held < 0.01 && stage.show < 0.01 && desk.show < 0.01);
  phraseW = ease(phraseW, canPhrase ? 1 : 0, dt, canPhrase ? 0.28 : 0.18);
  // listening, she nods (or tilts her head) when you pause after saying something, and tracks your voice contour live
  listen = state === 'listening' ? listenStep(listen, told.mic, dt) : listenAway(listen, dt);
  const voiceStarted = !!(listen?.talking && !prevUserTalking);
  prevUserTalking = !!listen?.talking;
  listenContour(state === 'listening' ? listen : null, told.mic, t, listenContourNow);
  quietMicroBreath(t, waiting ? t - idleSince : 0, {
    asleep,
    busy: !!(her.doing || her.walk || going || her.jumping || her.carry || held > 0.01 || hide || visit || settling || state !== 'idle'),
    tired,
  }, quietBreathNow);
  // speaking with her voice's timeline, her arm moves with her phrases (phraseGesture) instead of on a clock
  const timed = !!her.speech && state === 'speaking';
  const active = bodyFree && !timed ? activeBody(state, t - activeSince, her.voiceActivity, turnNumber) : {};
  if (her.phrasing && state !== 'speaking' && her.phrasing.stopAt === Infinity) her.phrasing.stopAt = performance.now() / 1000 - her.phrasing.start;
  const phrase = phraseW > 0.005 && her.phrasing ? phraseGesture(her.phrasing.plan, performance.now() / 1000 - her.phrasing.start, her.phrasing.stopAt, { perched: !!her.perched }) : {};
  for (const [bone, v] of Object.entries((bodyFree || her.perched || seat) ? listenNod(listen) : {}))
    active[bone] = (active[bone] || [0, 0, 0]).map((x, i) => x + (v[i] || 0));
  const turnBones = (bodyFree || her.perched || seat) ? cue.bones : {};

  // at the piano: only standing on the floor (perched, sitting, walking or behind a window she comes to it later)
  const pianoBody_ = piano && stage.show > 0.001 ? pianoBody(stage, perf) : null;
  const deskBody = desk.show > 0.001 ? focusBody(desk, t) : null;
  const ack = orbit.ack ? acknowledgement(orbit.ack.name, t - orbit.ack.start) : null;

  if (her.moodCue && t - her.moodCue.start >= 3.2) her.moodCue = null;
  const moodAge = her.moodCue ? t - her.moodCue.start : 0;
  const mood = her.moodCue?.name || characterMood(state, her.doing?.name);
  const strength = her.moodCue ? smooth01(moodAge / 0.45) * (1 - smooth01((moodAge - 2.1) / 1.1))
    : state === 'thinking' ? 0.55 : Math.max(0, Math.min(0.75, act?.weight || 0));
  if (her.bodyCue && t - her.bodyCue.start >= 3.2) her.bodyCue = null;
  const bodyAge = her.bodyCue ? t - her.bodyCue.start : 0;
  const autoBody = state === 'thinking' ? null : bodyMoodFor({ state, gesture: her.doing?.name || act?.name, mood, tired });
  // A mood from Python (the voice's emotion, or the slow overall base) wins over the automatic guess while it lasts.
  const spokenMood = bodyMoodChoice(her.bodySayCue, her.bodyBaseCue, null, t);
  const sentenceMood = spokenMood?.from === 'sentence' ? spokenMood : null;
  const bodyName = sentenceMood?.name || her.bodyCue?.name || spokenMood?.name || autoBody;
  const bodyStrength = sentenceMood ? sentenceMood.strength
    : her.bodyCue ? smooth01(bodyAge / 0.45) * (1 - smooth01((bodyAge - 2.1) / 1.1))
    : spokenMood ? spokenMood.strength
    : autoBody ? (state === 'thinking' ? 0.45 : 1) : 0;
  const bodyAllowed = !her.jumping && !her.carry && held < 0.01 && !hide && !visit && stage.show < 0.001 && desk.show < 0.001;
  const body = bodyAllowed && bodyName
    ? bodyMood(bodyName, bodyStrength * (her.doing ? 0.25 : 1), { sitting: !!seat, perched: !!her.perched, walking: !!her.walk || !!going, bellSleeves: !!rig.dressSit, dressSit: !!rig.dressSit, legsOut, hoodie: !!rig.hoodie, t }, bodyOut)
    : bodyMood('', 0, {}, bodyOut);
  const accent = characterAccent(mood, strength);
  const explicitBodyName = sentenceMood?.name || her.bodyCue?.name || spokenMood?.name || null;
  const explicitBodyStrength = sentenceMood ? sentenceMood.strength
    : her.bodyCue ? smooth01(bodyAge / 0.45) * (1 - smooth01((bodyAge - 2.1) / 1.1))
    : spokenMood ? spokenMood.strength : 0;
  const bodyFace = bodyMoodFace(explicitBodyName, explicitBodyStrength, bodyFaceScratch);
  moodDynamics(explicitBodyName || bodyName || mood || '',
               explicitBodyName ? explicitBodyStrength : bodyName ? bodyStrength : strength, tired, dyn);
  for (let i = 0; i < FACE_MOOD_CHANNELS.length; i++) {
    const name = FACE_MOOD_CHANNELS[i];
    const actFace = (act?.face?.[name] || 0) * Math.max(0, Math.min(1, act?.weight || 0));
    const want = Math.max(accent.face[name] || 0, bodyFace[name] || 0, actFace);
    const rate = actFace > 0.05 ? (want > expressionNow[name] ? 0.14 : 0.22) : (want > expressionNow[name] ? 0.30 : 0.45);
    expressionNow[name] = ease(expressionNow[name], want, dt, rate);
  }
  const language = (bodyFree || her.perched || seat) ? bodyLanguage({ state, mood, strength, tired, beat: spokenBeat, activity: her.voiceActivity, t }, languageOut) : languageOut;
  speechOnset(her.phrasing ? t - her.phrasing.start : 9, speechStartNow);
  F.accent = accent; F.ack = ack; F.active = active; F.body = body; F.bodyFree = bodyFree; F.bodyName = bodyName;
  F.bodyStrength = bodyStrength; F.deskBody = deskBody; F.explicitBodyName = explicitBodyName;
  F.explicitBodyStrength = explicitBodyStrength; F.language = language; F.mood = mood; F.phrase = phrase;
  F.pianoBody_ = pianoBody_; F.strength = strength; F.turnBones = turnBones; F.voiceStarted = voiceStarted;
}

/** Her motion clips (sitting, jumping, dancing, walking, talking): how much each one shows. */
function stepClips(dt) {
  const { act, air, desk, going, peeking, seat, stage, state, walkKey } = F;
  // Under all of it, motion clips (motions.mjs, vrmrig.mjs setMotion), each where it fits:
  // - sitting still on the floor: the sitting clips on her body above the hips (her legs keep the pose fitted to the
  //   floor). Perched on a window edge she keeps her own fitted LEDGE pose, idle motion and leg swing so her hands stay
  //   resting cleanly on her thighs without the clip's torso slouch pushing them into her chest.
  // - walking: Mixamo's female walk under her, run by her own steps (going.phase) so its stride keeps pace with how
  //   fast she moves; her coded walk cycle fades out by the same amount. Standing still: the standing clip (`stand`).
  // Jumping, sitting down or getting up, being carried, peeking, the piano and the desk are poses fitted to where
  // she is: no clip. A clip fades in slowly and gives way fast.
  const ready = rig.clipsReady && !her.tuning;
  const unheld = !her.jumping && !her.carry && held < 0.001 && !hide && !visit && !peeking && stage.show < 0.001 && desk.show < 0.001;
  const seated = unheld && !her.walk && !her.perched && !!(seat && seat.w > 0.999 && seat.standAt == null);
  // Standing stays her own coded motion: Quaternius Idle_Loop tucks her hands behind her oversized hoodie.
  const standingClip = false;
  const airJumpW = her.jumping ? jumpClipWeight(air) : 0;   // (in the air only: the crouch, the tuck and the landing are fitted poses)
  const danceWant = !her.walk && !going && !her.perched && !seat && !her.carry && !hide && !visit && her.doing?.name === 'dance' ? Math.max(0, Math.min(1, act?.weight || 0)) : 0;
  sitClipW = crossfadeStep(sitCf, ready && seated ? 1 : 0, dt, 0.75, 0.42);
  standClipW = crossfadeStep(standCf, ready && standingClip ? 1 : 0, dt, 0.55, 0.22);
  jumpClipW = crossfadeStep(jumpCf, ready && !her.carry && airJumpW > 0.01 ? airJumpW : 0, dt, 0.14, 0.22);
  danceClipW = crossfadeStep(danceCf, ready && danceWant > 0.01 ? danceWant : 0, dt, 0.22, 0.30);
  // (the walk clip: see clipLegs above) eased in and out, so going into or out of a coded turn doesn't pop
  walkClipW = ready && unheld && going ? clipMix * going.amount : 0;
  talkW = crossfadeStep(talkCf, state === 'speaking' ? 1 : 0, dt, 0.32, 0.35);
  clipClock += dt * (1 - TIRED.idleSlow * tired);
  rig.setMotion?.([
    [walkKey || 'walk', { phase: going?.phase ?? 0 }, walkClipW, 'walkBody'],
    // blend pre-IK clip legs smoothly with clipMix so fading out never feeds full-twist clip legs into non-clip poles
    [walkKey || 'walk', { phase: going?.phase ?? 0 }, ready && unheld ? clipMix : 0, 'walkLegs'],
    ['sit', clipClock, sitClipW * (1 - talkW), 'sit'], ['sitTalk', clipClock, sitClipW * talkW, 'sit'],
    // (talking she keeps the standing clip: her arms then move with what she says, phraseGesture, not a looped clip)
    ['stand', clipClock, standClipW, 'stand'],
    ['jumpLoop', clipClock, jumpClipW, 'jump'],
    ['dance', her.doing?.name === 'dance' ? t - her.doing.start : clipClock, danceClipW, 'dance'],
  ]);

  const torsoWalk = going && !going.turnDir ? walkTorsoPolish(going.phase, going.amount, walkClipW) : null;
  F.standingClip = standingClip; F.torsoWalk = torsoWalk;
}

export { ambientBeat, groove, phraseW, standClipW, stepBodyLanguage, stepClips, stepGaze, stepVoiceAndMusic,
         walkClipW };
