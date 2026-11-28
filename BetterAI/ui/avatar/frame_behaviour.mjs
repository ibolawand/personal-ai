// A frame of her, first part: what state she is in, the desk and the piano, the gesture under way, sitting
// and idling, walking, jumping, perching and being carried, and where her body and the camera are.
// begin()/start() are how anything starts something she does.
import * as THREE from 'three';
import { GESTURES, thoughtStep, detailFits, tapMotion, settles, settleBreath, cutShort, FIDGETS, tiredness, TIRED,
         crossFits, avatarState, poseFor, idleMotion, gesture, walkCycle, stroll, trip, planTrip, cutLeg, legLength,
         perchPose, perchRest, carryInput, carrySwing, setDown, jump, edgeSit, planPerch, resolveWalkJump,
         floorSitInDress, LEDGE_Y, PERCH_YAW, PEEK, planHide, peekOut, beatsAt, chooseIdle, sitting, sitPose, ease,
         PIANO, pianoLayout, pianoStage, pianoPerformance } from './logic.mjs';
import { buildPiano } from './piano.mjs';
import { focusStage, turnCue, planWindowVisit, windowVisitMotion, windowRoutineStep, destinationNotice,
         planIdleFollowUp, triggerMicroBlink } from './presence.mjs';
import { buildFocusDesk } from './focusdesk.mjs';
import { resting, sleepAction, wakeAction, sleepAllowsActivity } from './sleep.mjs';
import { lightingForHour, blendDesktopLight } from './atmosphere.mjs';
import { findNearbyProp } from './scene_props.mjs';
import { pickDesktopInteraction, stepDesktopAction } from './desktop_elements.mjs';
import { RING_Y, strollReach, HOSTED, pxPerUnit, scene, camera, applyLight, animeVfx, resize, props, ring,
         pianoPlayer, applyClip, boxBottom } from './world.mjs';
import { rig, told, t, now, microExpr, dyn, F, her } from './her.mjs';
import { catching } from './frame_hands.mjs';

let wasAsleep = false, waking = false, restSince = 0;
let hourLight = lightingForHour(12);
let activeDesktopAct = null, lastDesktopAt = -99, recentDesktopIds = [];
let focus = null, atDesk = false, focusSince = -99, focusFrom = null;
let thought = null;                                // a long thought, waiting only for the end of its answer
let goingBefore = false;
// Walking across the screen she really moves through her world, and the camera (and her ring of props) go along,
// so she stays in the middle of her box while the overlay moves its window by the same distance (ariaTravel).
// Her hair feels the walk that way. The offset is never reset: that would jolt her hair.
let stageX = 0, stageY = 0;
let perchTarget = null;                             // the window she is on her way up onto (its id), for `perched.on`
let perchSide = 1;                                  // which way she turns a little, sitting there
let held = 0, sway = { a: 0, v: 0 };
let visit = null, lastVisitedWindow = null;
let hide = null;                                    // { id, out, edge (stage x of the edge), phase, start, r, early }
let idleNow = true;                                 // nothing is going on (she may do things of her own)
let idleSince = 0;                                  // since when nothing has been going on (she gets bored and sits)
let recent = [];                                    // what she did last, so she doesn't do it again straight away
const SEAT_YAW = 1.15;      // how far she turns to sit (radians)
let tired = 0, tiredRead = -99, localHour = 12, idleClock = 0, dozeAt = -1e9;
let settledAt = null;
const doneAt = {};                                 // when she last did each thing of her own (for the rare ones)
let activeState = 'idle', previousState = 'idle', activeSince = 0, turnNumber = 0;
let cardAt = -Infinity;                             // when she last held it up (once an hour at most)


// ── her piano, while piano music plays (logic.mjs decides, piano.mjs builds and reaches; ui.set_piano) ──
// The piano is built the first time she plays, measured to her body. `atPiano` is whether she is at it now (told
// to, and standing on the floor); every change of it starts the stage over from where it was, so music stopping
// halfway through her sitting down makes her stand up from there, not jump.
let piano = null;                 // { model, layout } once built
let atPiano = false, pianoSince = -99, pianoFrom = null;
function pianoStageNow() {
  const stage = pianoStage(t - pianoSince, atPiano);
  // started over halfway through: each part carries on from where it was
  if (pianoFrom) for (const k of Object.keys(stage)) stage[k] = atPiano ? pianoFrom[k] + (1 - pianoFrom[k]) * stage[k] : pianoFrom[k] * stage[k];
  return stage;
}

function deskStageNow() { return focusStage(t - focusSince, atDesk, focusFrom); }
let umbrellaAt = -Infinity;                         // when she last brought it out (every 20 min at most)

/** What state she is in this frame: asleep or awake, the state she shows, her turn cue, tiredness, the room's
 *  light, her base pose and breath, and whether nothing is going on (waiting). */
function senseState(dt) {
  const asleep = resting(told.state, her.focusPhase);
  const pianoWanted = told.piano && sleepAllowsActivity(told.state);
  if (asleep && !wasAsleep) {
    restSince = t;
    if (her.doing && her.doing.cut == null) her.doing.cut = t;
    if (visit) visit.cut = t;
    if (hide) hide.early = true;
  }
  if (!asleep && wasAsleep) { waking = true; triggerMicroBlink(microExpr, t, 1, 0.14, 0.1); her.blinkAt = microExpr.blinkAt; her.blinkStrength = 1; }
  if (asleep) waking = false;
  wasAsleep = asleep;
  const getUp = wakeAction({ waking, seated: !!her.sit, perched: !!her.perched, jumping: !!her.jumping });
  if (getUp) begin(getUp);
  visitStep();
  if (waking && !her.sit && !her.perched && !her.jumping && !her.walk && now.ledge < 0.01) waking = false;
  const micOpen = props.get('mic')?.wanted === true;
  const state = avatarState(told.state, micOpen);
  if (state !== activeState) {
    previousState = activeState;
    activeState = state;
    activeSince = t;
    her.voiceActivity = 0;  // her outgoing voice mustn't become the listener's nod
    if (state === 'speaking') {
      turnNumber++;
      if (previousState === 'thinking') { triggerMicroBlink(microExpr, t, 0.72, 0.04, 0.28); her.blinkAt = microExpr.blinkAt; her.blinkStrength = 0.72; }
    }
  }
  const cue = turnCue(previousState, state, t - activeSince);
  if (t - tiredRead > 60) {
    const d = new Date();
    localHour = d.getHours() + d.getMinutes() / 60;
    [tired, tiredRead] = [tiredness(localHour), t];
    hourLight = lightingForHour(localHour);
    if (HOSTED.ownLights) applyLight(blendDesktopLight(hourLight, her.ambientNow));
  }
  if (HOSTED.ownLights && her.ambientTarget) {
    if (!her.ambientNow) {
      her.ambientNow = { ...her.ambientTarget };
      applyLight(blendDesktopLight(hourLight, her.ambientNow));
    } else {
      const k = 1 - Math.exp(-dt / 0.65);
      let movedLight = false;
      for (const ch of ['r', 'g', 'b', 'luma']) {
        const diff = her.ambientTarget[ch] - her.ambientNow[ch];
        if (Math.abs(diff) > 0.002) {
          her.ambientNow[ch] += diff * k;
          movedLight = true;
        }
      }
      if (movedLight) applyLight(blendDesktopLight(hourLight, her.ambientNow));
    }
  }
  idleClock += dt * (1 - TIRED.idleSlow * tired) * dyn.idleTempo;        // mood & tiredness shape breath/sway tempo
  const pose = poseFor(state), idle = idleMotion(idleClock);
  // after a longer walk, one fuller breath (over as soon as something happens)
  if (settledAt != null && (t - settledAt >= 2.8 || state !== 'idle' || told.engaged || her.carry || her.doing || her.walk || her.jumping || her.sit ||
                            her.perched || hide || visit || atPiano || atDesk)) settledAt = null;
  const settle = settleBreath(settledAt == null ? null : t - settledAt);
  const tap = her.carry ? {} : tapMotion(t - her.tappedAt, her.tapSide);   // you clicked her
  // with nothing going on she now and then does something of her own: while idle, and also while she is listening
  // but nobody is talking (an open microphone can mean a long wait). Never while thinking or speaking.
  // (and not while you're dealing with her: the text box open or a card up)
  // (the piano counts as busy: no walks or fidgets, and a walk under way stops)
  const waiting = !waking && !her.carry && !told.engaged && her.focusPhase !== 'work' && !(focus && deskStageNow().show > 0) && !pianoWanted && !(piano && pianoStageNow().show > 0) &&
                  (state === 'idle' || (state === 'listening' && told.mic < 0.012));
  thought = thoughtStep(thought, { state, free: waiting && !her.doing && !her.walk && !her.sit && !her.perched && !her.jumping && !hide && !visit }, dt);
  if (thought.fire) begin({ gesture: 'thoughtRelease', side: turnNumber % 2 ? 1 : -1 });
  F.asleep = asleep; F.cue = cue; F.idle = idle; F.pianoWanted = pianoWanted; F.pose = pose; F.settle = settle;
  F.state = state; F.tap = tap; F.waiting = waiting;
}

/** The focus desk and the piano: whether she goes to them or leaves, and how far each stage has got. */
function stepDeskAndPiano(dt) {
  const { pianoWanted, state, waiting } = F;
  // piano music: once she stands on the floor she goes to the piano (from a window she hops down first)
  const canWork = her.focusPhase === 'work' && !told.engaged && state === 'idle' &&
                  !her.walk && !her.jumping && !hide && !visit && !her.sit && !her.perched && now.ledge < 0.01 && !(piano && pianoStageNow().show > 0.001);
  if (her.focusPhase === 'work' && her.perched && !her.jumping) begin({ hopDown: true });
  if (canWork !== atDesk) {
    if (canWork && !focus) {
      const layout = pianoLayout(pianoPlayer.measure(rig));
      focus = { layout, model: buildFocusDesk(THREE, layout) };
      scene.add(focus.model.group);
    }
    focusFrom = focus ? deskStageNow() : null;
    [atDesk, focusSince] = [canWork, t];
  }
  const desk = focus ? deskStageNow() : { show: 0, turn: 0, sit: 0, hands: 0 };
  if (her.breakStretchAt !== null && t >= her.breakStretchAt) {
    if (t > her.breakStretchAt + 8 || her.focusPhase !== 'break') her.breakStretchAt = null;
    else if (desk.show < 0.001 && !atPiano && state === 'idle' && !told.engaged && !her.walk && !her.jumping && !hide && !visit && !her.doing) {
      start('shoulderRoll');
      her.breakStretchAt = null;
    }
  }
  const canPlay = pianoWanted && her.focusPhase !== 'work' && desk.show < 0.001 && !her.walk && !her.jumping && !hide && !visit && !her.sit && !her.perched && now.ledge < 0.01;
  if (pianoWanted && her.perched && !her.jumping) begin({ hopDown: true });
  if (canPlay !== atPiano) {
    if (canPlay && !piano) {
      const layout = pianoLayout(window.ariaPianoFit = pianoPlayer.measure(rig));
      window.ariaPianoLayout = layout;
      piano = { layout, model: buildPiano(THREE, layout, PIANO.keys) };
      scene.add(piano.model.group);
    }
    pianoFrom = piano ? pianoStageNow() : null;
    [atPiano, pianoSince] = [canPlay, t];
  }
  const stage = piano ? pianoStageNow() : { show: 0, turn: 0, sit: 0, hands: 0 };
  const perf = stage.show > 0 ? pianoPerformance(t, her.beat?.bpm && t - her.beatTold < 2 ? beatsAt(her.beat, t) : null) : null;
  if (!waiting) { idleSince = t; her.idleQuietFor = 0; her.idleFollowUp = null; }
  else her.idleQuietFor += dt;
  const settledCalm = Math.min(1, her.idleQuietFor / 180);
  F.desk = desk; F.perf = perf; F.settledCalm = settledCalm; F.stage = stage;
}

/** The gesture under way (a wave, a fidget): cut short when something happens, and its motion this frame (act). */
function stepGesture(dt) {
  const { asleep, settledCalm, state, waiting } = F;
  // a fidget gives way quickly when something happens (and a non-spoken wave interrupted by speech yields smoothly too);
  // intentional sentence-level speech gestures (`doing.spoken`) play out unless locomotion or carrying interrupts them.
  if (her.doing && !her.doing.spoken && !waiting && (FIDGETS.includes(her.doing.name) || (her.doing.name === 'wave' && state === 'speaking')) && her.doing.cut == null) her.doing.cut = t;
  if (her.doing?.spoken && (her.walk || her.jumping || her.carry || hide || atDesk || atPiano) && her.doing.cut == null) her.doing.cut = t;
  if (her.doing && her.doing.cut == null && !detailFits(her.doing.name, { waiting, walk: her.walk, sit: her.sit, perched: her.perched, jumping: her.jumping, hide, visit, carried: !!her.carry })) her.doing.cut = t;
  // crossed ankles fade out as soon as she isn't sitting on a window edge any more (hopping down, the seat gone,
  // picked up)
  if (['crossAnkles', 'ankleEase'].includes(her.doing?.name) && her.doing.cut == null && !crossFits({ perched: her.perched, jumping: !!her.jumping, carried: !!her.carry })) her.doing.cut = t;
  // (broken off, it stays where it was then: she lets go of that, not of a gesture still going on)
  let act = her.doing ? gesture(her.doing.name, (her.doing.cut ?? t) - her.doing.start, her.doing.side, !!rig.hoodie) : null;
  // broken off, she lets go in order: eyes and head first, hands last (logic.mjs cutShort)
  if (act && her.doing.cut != null) act = cutShort(act, her.doing.name, t - her.doing.cut);
  if (her.doing && !act) {
    if (waiting && !asleep && her.doing.primary && her.doing.cut == null) {
      const fu = planIdleFollowUp(her.doing.name, { perched: !!her.perched, tired, settledCalm }, Math.random(), Math.random());
      if (fu) her.idleFollowUp = { at: t + fu.delay, act: fu.act };
    }
    her.doing = null;
  }
  F.act = act;
}

/** Sitting on the floor, choosing something of her own to do while idle, a desktop interaction, and being called
 *  out of a visit, a hiding place or a trip. */
function stepSitAndIdle(dt) {
  const { asleep, pose, waiting } = F;
  // sitting on the floor: she gets up as soon as something happens
  if (her.sit && !waiting && her.sit.standAt == null) her.sit.standAt = t - her.sit.start;
  const legsOut = !!(rig.dressSit || her.sit?.dress);          // a full dress: legs out in front, never a kneel (shorts/hoodie: knees up)
  const seat = her.sit ? sitting(t - her.sit.start, her.sit.standAt, null, legsOut) : null;
  if (her.sit && !seat) {
    window.ariaTravel = [her.sit.id, 0, false];         // up again: her box is back where it was
    her.sit = null;
  }
  const settling = seat && seat.w > 0.001 && seat.w < 0.999;
  let base = seat ? sitPose(seat.w, pose, legsOut) : pose;

  idleNow = waiting;
  if (!waiting || her.doing || her.walk || settling || her.jumping || hide || visit || now.bob > 0.2 || (catching && catching.phase !== 'off')) her.idleAt = Math.max(her.idleAt, t + 2 + Math.random() * 3);
  else if (asleep && t - restSince > 1) {
    const action = sleepAction({ asleep, busy: !!(her.carry || told.engaged || !waiting || her.doing || her.walk || her.jumping || hide || visit || settling),
      seated: !!her.sit, perched: !!her.perched, canPerch: !!planPerch(her.seatsPx, 0.5, 60, 0.5),
      sinceRest: t - restSince, sinceDoze: t - dozeAt });
    if (action) begin(action);
  }
  if (activeDesktopAct) {
    const activeSurfNow = her.perched ? String(her.perched.on ?? 'window') : 'floor';
    const aborted = asleep || !waiting || !!her.carry || !!her.perched || !!her.jumping || !!hide || !!visit || activeSurfNow !== 'floor';
    const cmd = stepDesktopAction(activeDesktopAct, {
      herX: rig.root.position.x, t, walking: !!her.walk, doing: !!her.doing, interrupted: aborted,
    });
    if (cmd.lookAt != null) her.edgeGlance = { dir: cmd.lookAt >= rig.root.position.x ? 1 : -1, at: t, until: t + 0.6 };
    if (cmd.walkToX != null && !her.walk && !her.jumping && !her.sit && !hide && !her.perched) walkTo(cmd.walkToX);
    if (cmd.gesture) start(cmd.gesture, cmd.gestureSide, false);
    if (cmd.desktopEvent) window.ariaDesktopEvent = cmd.desktopEvent;
    if (cmd.bodyMood) window.aria?.setBodyMood?.(cmd.bodyMood, 0.50, 3.0, false);
    if (cmd.vfx) {
      const h = rig.where?.('head');
      animeVfx.spawn(cmd.vfx, h ? [h[0] + 0.14, h[1] + 0.08, h[2] + 0.08] : [rig.root.position.x + 0.14, stageY + 0.88, 0.08], { cooldown: 0.4, now: t });
    }
    if (cmd.done) {
      recentDesktopIds = [activeDesktopAct.dedupeKey, ...recentDesktopIds].slice(0, 3);
      lastDesktopAt = t;
      activeDesktopAct = null;
    }
  } else if (!asleep && waiting && !her.doing && !her.walk && !settling && !her.jumping && !hide && !visit && her.idleFollowUp && t >= her.idleFollowUp.at) {
    const queued = her.idleFollowUp;
    her.idleFollowUp = null;
    begin(queued.act, { followUp: true });
  } else if (!asleep && t >= her.idleAt) {
    const activeSurfNow = her.perched ? String(her.perched.on ?? 'window') : 'floor';
    const pickedDesktop = waiting && !her.sit && (her.desktopElements.windows.length || her.desktopElements.icons.length)
      ? pickDesktopInteraction({
          windows: her.desktopElements.windows, icons: her.desktopElements.icons,
          herX: rig.root.position.x, activeSurface: activeSurfNow,
          lastAt: lastDesktopAt, t, resting: asleep,
          minX: stageX - her.room.left, maxX: stageX + her.room.right, recentIds: recentDesktopIds,
        }, Math.random(), Math.random())
      : null;
    if (pickedDesktop) {
      activeDesktopAct = pickedDesktop;
      her.idleAt = t + 8;
    } else {
      begin(chooseIdle({ recent, idleFor: t - idleSince, seated: !!her.sit && her.sit.standAt == null,
                         seatedFor: her.sit ? t - her.sit.start : 0, perched: !!her.perched,
                         perchedFor: her.perched ? t - her.perched.since : 0,
                         canPerch: rig.canSit && her.seatsPx.length > 0,
                         canHide: rig.canSit && her.hideoutsPx.length > 0 && !hide,
                         canVisit: !!rig.node && !!planWindowVisit(her.hideoutsPx.map(e => ({ ...e, x: e.x / pxPerUnit })), her.room),
                         canCard: !!her.testCard && t - cardAt > 3600 && !!rig.where?.('leftHand'),
                         canUmbrella: her.rainComing && t - umbrellaAt > 1200 && !!rig.where?.('rightHand'),
                         tired, sinceDoze: t - dozeAt,
                         since: Object.fromEntries(Object.entries(doneAt).map(([k, at]) => [k, t - at])),
                         canCross: crossFits({ perched: her.perched, jumping: !!her.jumping, carried: !!her.carry }) },
                       Math.random(), Math.random()));
    }
  }
  if (visit && !waiting && visit.cut == null) visit.cut = t;
  if (visit?.cut != null && visit.phase !== 'touch') visit = null;
  // spoken to while she is behind a window: she comes out (straight away from the peek, or once she has stopped)
  if (hide && !waiting && !hide.early) {
    hide.early = true;
    if (hide.phase === 'peek') hide.start = Math.min(hide.start, t - (PEEK.length - 0.7));
  }
  // spoken to on her way somewhere, she slows to a stop where she is (a stroll in her box just plays out)
  if (her.walk?.trip && !waiting && !her.walk.cut && !her.walk.keep) {
    const leg = cutLeg(her.walk.leg, t - her.walk.start);
    if (leg !== her.walk.leg) [her.walk.leg, her.walk.peek] = [leg, false];
    her.walk.cut = true;
    her.walk.then = null;                               // and doesn't go on to jump up anywhere
  }
  F.base = base; F.legsOut = legsOut; F.seat = seat; F.settling = settling;
}

/** Moving through her world: walking and trips, the settle step after a walk, window visits, peeking, jumps,
 *  perching and being carried. */
function stepLocomotion(dt) {
  const { asleep, desk, seat, settledCalm, stage, waiting } = F;
  let { base } = F;
  const going = !her.walk ? null
    : her.walk.trip ? trip(t - her.walk.start, her.walk.leg, her.walk.side, her.walk.peek)
    : stroll(t - her.walk.start, strollReach, her.walk.side, her.walk.peek);
  // a walk just ended: after her pose is done, settle her feet with a small step instead of sliding both home
  const stoppedWalking = goingBefore && !going;
  goingBefore = !!going;
  if (stoppedWalking && !her.settleFeet) her.settleRequested = true;
  if (her.settleFeet && (going || her.jumping || her.carry || her.sit || her.perched || atPiano || atDesk || stage.show > 0.001 || desk.show > 0.001)) her.settleFeet = null;
  if (her.walk?.trip) {
    if (going) stageX = her.walk.base + going.x;
    window.ariaTravel = [her.walk.id, (stageX - her.walk.base) * pxPerUnit, !!going];
  }
  if (her.walk && !going) {
    if (her.walk.then != null) {
      const liveRise = resolveWalkJump(her.walk.then, her.walk.seatId, her.seatsPx, pxPerUnit, LEDGE_Y - boxBottom());
      if (liveRise != null) leap(liveRise, false, her.walk.corner, her.walk);   // arrived under the seat: up she goes
      else perchTarget = null;
    }
    const was = her.walk;
    her.walk = null;
    if (settles(was, t - was.start)) settledAt = t;
    if (waiting && !asleep && !was.cut && !was.then && !was.hide && !was.visit) {
      const activeSurf = her.perched ? String(her.perched.on ?? 'window') : 'floor';
      const nearProp = !!findNearbyProp(her.scenePropsList, rig.root.position.x, activeSurf, 0.24, t);
      const fu = planIdleFollowUp('stroll', { perched: !!her.perched, tired, settledCalm, nearProp }, Math.random(), Math.random());
      if (fu) her.idleFollowUp = { at: t + fu.delay, act: fu.act };
    }
    // The routine advances after the walk has completely turned back and settled.
    if (hide && was.hide === 'in') [hide.phase, hide.start] = hide.early ? ['peek', t - PEEK.length] : ['peek', t];
    else if (hide && was.hide === 'out') endHide();
  }
  if (visit && visit.cut == null) {
    const next = windowRoutineStep(visit.phase, t - visit.start, {
      walking: !!her.walk, gesturing: !!her.doing, seated: !!her.sit, restFor: visit.restFor, sitDown: visit.sitDown,
    });
    if (next) {
      visit.phase = next.phase; visit.start = t;
      if (next.action === 'walk') {
        const destination = visit.edge + visit.out * 0.23;
        if (Math.abs(destination - stageX) >= 0.025) { walkTo(destination, null); her.walk.visit = true; }
      } else if (next.action === 'glance') start('quietGlance', -visit.out);
      else if (next.action === 'sit') begin({ sit: true, side: -visit.out });
      else if (next.action === 'stand') begin({ stand: true });
      else if (next.action === 'depart') { visit = null; begin({ stroll: Math.random() < 0.5 ? -1 : 1 }); }
    }
  }
  const noticing = visit?.phase === 'notice' ? destinationNotice(t - visit.start, visit.edge - stageX) : null;
  const visiting = visit?.phase === 'touch' ? windowVisitMotion(t - visit.start, visit.out, visit.cut == null ? null : t - visit.cut) : null;
  if (visit?.phase === 'touch' && visit.cut != null && !visiting) visit = null;
  // the peek, and then out again: she steps out well past the edge she peeked from
  const peeking = hide?.phase === 'peek' ? peekOut(t - hide.start, hide.out, hide.r) : null;
  if (hide?.phase === 'peek' && !peeking) {
    hide.phase = 'out';
    walkTo(hide.edge + hide.out * 0.35, 'out');
  } else if (peeking?.wave && !hide.waved && t - hide.start > 1.3) {
    hide.waved = true;
    start('wave', -hide.out);                        // the hand on the side she peeks out of
  }
  // a jump up onto a window or down from one: her whole world (and the overlay's window) goes up or down with her
  // (onto the bottom panel, `low`, she sits down over its edge and later gets up again: no jump)
  const air = !her.jumping ? null : her.jumping.low ? edgeSit(t - her.jumping.start, her.jumping.dy) : jump(t - her.jumping.start, her.jumping.dy);
  if (her.jumping) {
    stageY = air ? her.jumping.base + air.y : her.jumping.base + her.jumping.dy;
    window.ariaTravel = [her.jumping.id, her.jumping.dx || 0, !!air, -(stageY - her.jumping.base) * pxPerUnit];
    if (!air) {
      her.perched = (her.jumping.low ? her.jumping.dy < 0 : her.jumping.dy > 0) ? { since: t, low: her.jumping.low, corner: her.jumping.corner || 0, on: perchTarget } : null;
      her.perchRestClock = 0;
      if (her.perched && waiting && !asleep) {
        const fu = planIdleFollowUp('perch', { perched: true, canCross: crossFits({ perched: her.perched, jumping: false, carried: !!her.carry }), tired, settledCalm }, Math.random(), Math.random());
        if (fu) her.idleFollowUp = { at: t + fu.delay, act: fu.act };
      }
      // sitting down onto the taskbar's edge drops her fast: settle springs unseen (without resetting smoothed bones)
      if (her.perched?.low) (rig.resetSprings ? rig.resetSprings() : rig.reset?.());
      her.jumping = null;
    }
  }
  now.ledge = air ? air.ledge : ease(now.ledge, her.perched ? 1 : 0, dt, 0.4);
  if (!her.perched && now.ledge < 0.01) her.perchRestClock = 0;
  let perchRestNow = her.perched ? perchRest(her.perchRestClock, { corner: her.perched.corner }) : null;
  if (her.perched && !her.jumping && (!her.doing || perchRestNow.shifting)) {
    her.perchRestClock += dt;
    perchRestNow = perchRest(her.perchRestClock, { corner: her.perched.corner });
  }
  // carried: she swings on the way and her knees give as she is put down (standing free only)
  if (her.carry) her.carry.input = carryInput(her.carry.input, her.carry.at[0] / pxPerUnit, -her.carry.at[1] / pxPerUnit, t);
  held = ease(held, her.carry && !her.sit ? 1 : 0, dt, her.carry ? 0.22 : 0.26);
  sway = carrySwing(sway, her.carry ? her.carry.input.ax : 0, dt);
  const landing = !her.carry && !air && !her.perched && !her.sit && her.setDownAt != null ? setDown(t - her.setDownAt) : 0;
  const crouch = air ? air.crouch : landing;
  const airJump = air?.air || 0;
  const onEdge = now.ledge > 0.001 || crouch > 0.001 || airJump > 0.001;
  const perchLift = onEdge ? (base = perchPose(now.ledge, crouch, base, perchRestNow, airJump)).lift : 0;
  const steps = going && going.amount > 0 ? walkCycle(going.phase) : null;
  const seatStep = seat && seat.stepAmount > 0.001 ? walkCycle(seat.stepPhase) : null;
  F.air = air; F.airJump = airJump; F.base = base; F.crouch = crouch; F.going = going; F.noticing = noticing;
  F.onEdge = onEdge; F.peeking = peeking; F.perchLift = perchLift; F.perchRestNow = perchRestNow;
  F.seatStep = seatStep; F.steps = steps; F.visiting = visiting;
}

/** Where her body and the camera are: her stage offset, turning to sit or play, the piano's view. */
function placeBody(dt) {
  const { desk, going, peeking, seat, stage } = F;
  rig.root.position.x = stageX + (going && !her.walk?.trip ? going.x : 0);
  camera.position.x = ring.position.x = stageX;
  camera.position.y = 0.54 + stageY;
  // at the piano the camera rises a little and looks down, so the keys show (it circles the middle of her box, so
  // she stays where she is on the screen)
  const view = PIANO.view * Math.max(stage.turn, desk.turn);
  camera.position.y += 3.15 * Math.sin(view);
  camera.position.z = 3.15 * Math.cos(view);
  camera.lookAt(camera.position.x, 0.54 + stageY, 0);
  ring.position.y = RING_Y + stageY;
  // sitting, she turns side-on (so her skirt stays put) and her head and eyes turn back to you
  const seatYaw = seat ? her.sit.side * SEAT_YAW * seat.turn : perchSide * PERCH_YAW * now.ledge;
  rig.root.rotation.y = (going ? going.yaw : seatYaw) + PIANO.yaw * Math.max(stage.turn, desk.turn);
  rig.root.position.x += pianoShift(stage) - 0.08 * desk.turn;
  // her body moves back (along the way she faces) as far as her folding legs reach forward, so her feet stay put
  if (seat) {
    rig.root.position.x += seat.back * Math.sin(seatYaw);
    // sitting down she moves back over her planted feet; her box (the camera and the overlay's window together,
    // so nothing moves on the screen) follows most of that, keeping all of her (hair included) in it
    const centre = 0.65 * seat.back * Math.sin(seatYaw);
    camera.position.x = ring.position.x = stageX + centre;
    window.ariaTravel = [her.sit.id, centre * pxPerUnit, true];
  }
  if (peeking) rig.root.position.x += peeking.shift;
  rig.root.position.z = seat ? seat.back * Math.cos(seatYaw) : 0;
  const facing = going ? Math.max(0.20, 1 - 0.76 * Math.abs(going.yaw)) : 1;
  F.facing = facing; F.seatYaw = seatYaw;
}


/** How far she moves sideways while she plays: the piano reaches out to one side (the way she turns) and her box is
 *  narrow, so the two of them are centred together. */
function pianoShift(stage) { return -Math.sign(PIANO.yaw) * 0.14 * stage.turn; }

/** Walk (across the screen, the overlay's window going along) until her middle is at stage x `x`; `tag` marks
 *  the walk as part of hiding ('in' or 'out'). A walk out is never cut short. */
function walkTo(x, tag) {
  const d = x - stageX;
  if (Math.abs(d) < 0.02) {
    her.walk = { start: t, side: 1, leg: 0, trip: true, base: stageX, id: ++her.tripId, cut: true, hide: tag, keep: true };
    return;
  }
  her.walk = { start: t, side: Math.sign(d), leg: legLength(Math.abs(d)), peek: false, trip: true, base: stageX,
           id: ++her.tripId, cut: false, hide: tag, keep: tag === 'out' };
}

/** Go behind a window and peek out from its edge at `x` pixels from her middle (`out`: -1 its left edge, 1 its
 *  right edge). */
function hideBehind(id, x, out) {
  const edge = stageX + x / pxPerUnit;
  hide = { id, out, edge, phase: 'in', start: t, r: Math.random(), early: false, waved: false };
  window.ariaBehind = id;
  walkTo(edge - out * PEEK.inset, 'in');
}

function endHide() {
  hide = null;
  window.ariaBehind = null;
  her.coverRect = null;
  applyClip();
}

/** Jump `dy` units up onto a window (or down off it, negative). */
/** The companion asked her over to a window (the app you just switched to): off the window she sits on, or up from
 *  the floor, then she walks under it and jumps up onto its top edge. Given up after a while, or when that window
 *  has no edge she can sit on (maximized, covered, too close to the top of the screen). */
function visitStep() {
  if (!her.wantVisit) return;
  if (t > her.wantVisit.until || wasAsleep) { her.wantVisit = null; return; }
  if (her.jumping || her.walk || hide || visit || her.carry || held > 0.01) return;      // let what she's doing finish
  if (her.perched) {
    if (her.perched.on === her.wantVisit.id) her.wantVisit = null;                       // there already
    else begin({ hopDown: true });
    return;
  }
  if (her.sit) { if (her.sit.standAt == null) begin({ stand: true }); return; }
  if (!her.seatsPx.some(s => s.id === her.wantVisit.id)) return;                     // (its edge may show up in a moment)
  const id = her.wantVisit.id;
  her.wantVisit = null;
  begin({ perch: true, only: id });
}

function leap(dy, low = false, corner = 0, fromWalk = null) {
  if (her.jumping || Math.abs(dy) < 0.05) return;
  her.jumping = { start: t, dy, base: stageY, id: fromWalk ? fromWalk.id : ++her.tripId,
              dx: fromWalk ? (stageX - fromWalk.base) * pxPerUnit : 0, low, corner };
  if (low ? dy < 0 : dy > 0) perchSide = Math.random() < 0.5 ? -1 : 1;
}

function start(name, side = 1, primary = false) {
  if (!detailFits(name, { walk: her.walk, sit: her.sit, perched: her.perched, jumping: her.jumping, hide, visit, carried: !!her.carry })) return;
  if (name === 'hop' && (her.perched || her.jumping)) return;   // no hopping on top of a window
  if (name === 'crossAnkles' && !crossFits({ perched: her.perched, jumping: !!her.jumping, carried: !!her.carry })) return;   // only on a window's edge
  if (name === 'hop' && her.sit) {                      // she can't hop sitting down: she gets up instead
    if (her.sit.standAt == null) her.sit.standAt = t - her.sit.start;
    return;
  }
  if (GESTURES[name]) her.doing = { name, start: t, side, primary };
}

/** Something of her own (from chooseIdle): { gesture, side } | { stroll: ±1, peek } | { sit } | { stand }. */
function begin(act, { followUp = false } = {}) {
  // In a full dress she never sits on the floor (the skirt can't lie right): she sits on a window's edge instead,
  // legs hanging down, or stays standing when there is no window to sit on.
  if (act.sit && rig.dressSit) act = floorSitInDress(!!planPerch(her.seatsPx, 0.5, 60, 0.5));
  // At the bottom of the screen her feet are a little above the taskbar, so sitting "on the floor" there floated
  // over whatever app was behind her. She sits down onto the taskbar's top edge instead (legs behind it).
  else if (act.sit && her.seatsPx.some(s => s.low)) act = { perch: true, only: 'low' };
  let name = act.gesture;
  if (act.gesture) start(act.gesture, act.side, !followUp);
  if (act.gesture === 'showCard') cardAt = t;
  if (act.gesture === 'doze') dozeAt = t;
  if (act.gesture === 'umbrella') umbrellaAt = t;
  else if (act.windowVisit && !her.sit && !her.walk && !her.perched && !her.jumping && !hide && !visit && rig.node) {
    const plan = planWindowVisit(her.hideoutsPx.map(e => ({ ...e, x: e.x / pxPerUnit })), her.room, Math.random(), lastVisitedWindow);
    if (plan) {
      visit = { id: plan.id, out: plan.out, edge: stageX + plan.x, phase: 'notice', start: t, cut: null,
                restFor: 12 + Math.random() * 8, sitDown: rig.canSit && !rig.dressSit && Math.random() < 0.4 };
      lastVisitedWindow = plan.id;
      name = 'windowVisit';
    }
  }
  else if (act.perch && !her.sit && !her.walk && !her.perched && !her.jumping && !hide && rig.canSit) {
    // the nearest window she can sit on: walk under the spot, then jump up onto it
    // (`only`: the companion asked her onto that window, the one you just switched to)
    if (!HOSTED.hosted && (her.boxSize || window.innerHeight)) resize();
    const seatOff = LEDGE_Y - boxBottom();
    const pool = act.only === 'low' ? her.seatsPx.filter(s => s.low) : act.only != null ? her.seatsPx.filter(s => s.id === act.only) : her.seatsPx;
    const margin = Math.max(18, Math.min(60, Math.round(0.11 * pxPerUnit)));
    const plan = planPerch(pool, Math.random(), margin, act.corner ? 0 : Math.random(), (seatOff + 0.05) * pxPerUnit);
    perchTarget = plan?.id ?? null;
    if (plan) {
      const rise = -plan.y / pxPerUnit - seatOff;
      if (plan.y > 0) leap(rise, true);              // the bottom panel's edge, just below her feet
      else if (rise <= 0.05) { perchTarget = null; } // too low to jump up onto (would play a hop-down from standing)
      else if (Math.abs(plan.dx) < 20) leap(rise, false, plan.corner || 0);
      else her.walk = { start: t, side: Math.sign(plan.dx), leg: legLength(Math.abs(plan.dx) / pxPerUnit), peek: false,
                    trip: true, base: stageX, id: ++her.tripId, cut: false, then: rise, corner: plan.corner || 0,
                    seatId: plan.id ?? null };
      if (plan.y > 0 || rise > 0.05) name = 'perch';
    }
  } else if (act.hide && !her.sit && !her.walk && !her.perched && !her.jumping && !hide && rig.canSit) {
    const plan = planHide(her.hideoutsPx.map(e => ({ ...e, x: e.x / pxPerUnit })), Math.random());
    if (plan) {
      hideBehind(plan.id, (plan.dx + plan.out * PEEK.inset) * pxPerUnit, plan.out);
      name = 'hide';
    }
  } else if (act.hopDown && her.perched && !her.jumping) {
    if (her.perched.low) leap(-her.floorPx / pxPerUnit, true);   // up from the panel's edge (her floor is above her)
    else leap(-Math.max(0.06, her.floorPx / pxPerUnit));
    name = 'hopDown';
  } else if (act.stroll && !her.sit && !her.perched && !her.jumping && !hide) {
    // across the screen when the overlay has said how much room there is; otherwise a stroll in her box
    const plan = act.inBox ? null : planTrip(her.room, Math.random(), Math.random());
    if (plan) her.walk = { start: t, ...plan, trip: true, base: stageX, id: ++her.tripId, cut: false };
    else if (strollReach > 0.02) her.walk = { start: t, side: act.stroll, peek: !!act.peek };
    if (her.walk) name = 'stroll';
  }
  else if (act.sit && !her.sit && !her.walk && !hide && !her.perched && rig.canSit) [her.sit, name] = [{ start: t, standAt: null, side: act.side || 1, id: ++her.tripId }, 'sit'];
  else if (act.stand && her.sit && her.sit.standAt == null) [her.sit.standAt, name] = [t - her.sit.start, 'standUp'];
  if (name) recent = [name, ...recent].slice(0, 3);
  if (name && name in GESTURES || name === 'perch' || name === 'hide' || name === 'windowVisit') doneAt[name] = t;   // (only real moves: a made-up name from act() isn't kept)
  const calmPad = Math.min(3.0, her.idleQuietFor / 60);
  her.idleAt = t + (her.sit ? 9 + Math.random() * 10 : 5 + calmPad + Math.random() * 7);
}

export { activeDesktopAct, activeSince, atDesk, atPiano, begin, deskStageNow, endHide, focus, held, hide,
         hideBehind, hourLight, idleClock, idleNow, idleSince, localHour, perchSide, piano, pianoStageNow, placeBody,
         previousState, senseState, stageX, stageY, start, stepDeskAndPiano, stepGesture, stepLocomotion,
         stepSitAndIdle, sway, tired, turnNumber, visit, waking, walkTo, wasAsleep };
