// Aria's avatar page. The overlay (ui/avatar_view.py, AvatarLink) talks to it through window.aria; what she does
// with her body is decided in logic.mjs; her shape is figure.mjs, or a VRM file when one is given (vrmrig.mjs).
// It reports once through window.ariaStatus: "ready" after the first frame, or "failed: <why>".
//
// This file is the page: her model, the frame loop and window.aria. Her world (canvas, scene, camera, lights) is
// world.mjs, her shared state her.mjs, and one frame of her (move) runs the stages in frame_*.mjs in order:
// behaviour, attention, feet, pose, face, hands, finish.
import * as THREE from 'three';
import { buildFigure } from './figure.mjs';
import { BONES, TAP, mayStartle, typingKeyCount, cutLeg, LEDGE_Y, PERCH_HEADROOM, reactionFor, speechGestureFor,
         cardText, phrasePlan, beatClock } from './logic.mjs';
import { ACKNOWLEDGEMENTS, CHARACTER_MOODS, BODY_MOODS, bodyCueStep, cutBodyCue, cursorBreezeStep, trackWindowEdges,
         seatBalanceStep, triggerMicroBlink, hoverNoticeStep } from './presence.mjs';
import { sleepAllowsActivity } from './sleep.mjs';
import { lightingForHour, blendDesktopLight } from './atmosphere.mjs';
import { normalizeSceneProps, nudgeSceneProp } from './scene_props.mjs';
import { HOSTED, HOST, pxPerUnit, canvas, captionEl, postfx, renderer, scene, camera, applyLight, animeVfx,
         scenePropsView, resize, hostStageQ, orbit, testCardView, applyClip, boxBottom } from './world.mjs';
import { rig, told, t, now, microExpr, setRig, her, tick } from './her.mjs';
import { wasAsleep, waking, hourLight, atDesk, focus, stageX, stageY, held, visit, hide, idleNow, tired, localHour,
         piano, atPiano, pianoStageNow, deskStageNow, senseState, stepDeskAndPiano, stepGesture, stepSitAndIdle,
         stepLocomotion, placeBody, walkTo, hideBehind, endHide, start, begin } from './frame_behaviour.mjs';
import { walkClipW, stepVoiceAndMusic, stepGaze, stepBodyLanguage, stepClips } from './frame_attention.mjs';
import { poseBones, stepArmIK } from './frame_pose.mjs';
import { stepFootPlant, stepFeetIK, stepWalkClipLegs } from './frame_feet.mjs';
import { stepFace } from './frame_face.mjs';
import { catching, stepHands } from './frame_hands.mjs';
import { stepSecondary, finishPose, stepScene } from './frame_finish.mjs';

const FPS = 60;                     // a frame's length when there is no real one to go by (advance, the first pose)
// how often she draws: the screen's own refresh rate, from the overlay (ui/avatar_view.screen_hz; 60 without it).
// The overlay can lower it on battery (window.aria.setHz), never below 60.
let HZ = Math.max(60, +new URLSearchParams(location.search).get('hz') || 60);
const drawScene = (cam = camera) => postfx ? postfx.render(scene, cam) : renderer.render(scene, cam);
// ── who she is: a VRM when the overlay names one and it loads, the built-in figure otherwise ──
setRig(buildFigure(THREE));
scene.add(rig.root);
const modelUrl = HOSTED.hosted ? HOST.model || HOSTED.base + 'aria_new.vrm' : new URLSearchParams(location.search).get('model');
let waitingForModel = !!modelUrl;                   // not "ready" until we know who she is: no flash of the other figure
if (modelUrl) {
  import('./vrmrig.mjs').then(m => m.loadVrm(THREE, modelUrl, HOSTED.hosted ? { motionsBase: HOSTED.base + 'motions/' } : {})).then(loaded => {
    scene.remove(rig.root);
    setRig(loaded);
    scene.add(rig.root);
    if (HOSTED.hosted) rig.root.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    window.ariaModel = 'loaded';
  }).catch(e => {                                   // she keeps her built-in figure; the overlay reports why
    window.ariaModel = 'failed: ' + (e?.message || e);
  }).finally(() => {
    waitingForModel = false;
    firstFrame();
  });
}

// ── what the overlay told her ──
let closeUp = null;         // [x, y, height, yaw]: what snapshot() shows instead of all of her (window.aria.closeUp)
let raf = 0, last = 0, reported = false, readyResolve = null;
const MOOD_IK_WEIGHTS = { UpperArm: 1, LowerArm: 1, Hand: 1 };
window.ariaBehind = null;
window.ariaTravel = null;                           // [trip id, pixels walked, still walking]: read by the overlay
// how tired she is (logic.mjs tiredness: late at night), read from the clock once a minute; her idle movement runs
// on its own clock, slower when she is tired; when she last nodded off
// her motion clips (motions.mjs): how much they show, how much of that is the talking one, and their clock
/** The idle moves that play on top of her standing clip (upper body and face only). */
const ON_STAND_CLIP = new Set(['quietGlance', 'lookAround', 'tuckHair', 'smile', 'yawn']);
const knownWindowIds = new Set();

// One frame of her, stage by stage: each stage below reads what the ones before it worked out (F).
function move(dt) {
  senseState(dt);
  stepDeskAndPiano(dt);
  stepGesture(dt);
  stepSitAndIdle(dt);
  stepLocomotion(dt);
  placeBody(dt);
  stepVoiceAndMusic(dt);
  stepFootPlant(dt);
  stepGaze(dt);
  stepBodyLanguage(dt);
  stepClips(dt);
  poseBones(dt);
  stepArmIK(dt);
  stepFeetIK(dt);
  stepFace(dt);
  stepHands(dt);
  stepWalkClipLegs(dt);
  stepSecondary(dt);
  finishPose(dt);
  stepScene(dt);
}

// She draws at the screen's own rate, awake or asleep. Chromium's own 60 fps pacing is off (ui/avatar_view
// unlock_frame_rate), so she paces herself: the next frame is asked for only when it is due. (Asking at once and
// skipping the early ones didn't work: a frame that draws nothing sends Chromium back to its 60 Hz timing, ~50 fps.)
let timer = 0, due = 0;
function nextFrame() {
  // each frame is due one screen period after the last one was DUE (not after it came): a timer that fires a little
  // early only moves that one frame, and on average she draws exactly at the screen's rate (measured: 161 fps on a
  // 144 Hz screen when timed from when frames came)
  const now = performance.now();
  due = Math.max(due + 1000 / HZ, now - 1000 / HZ);
  timer = setTimeout(() => { timer = 0; if (her.running) raf = requestAnimationFrame(frame); }, Math.max(0, due - now));
}

function frame() {
  if (!her.running) return;
  const time = performance.now();
  window.ariaFrames = (window.ariaFrames || 0) + 1;   // (frames drawn: tools/avatar_look.py can measure her frame rate)
  const dt = Math.min(0.1, last ? (time - last) / 1000 : 1 / FPS);
  last = time;
  nextFrame();                                      // (before drawing: an error in this frame doesn't stop her)
  tick(dt);
  move(dt);
  drawScene(camera);
  if (!reported && !waitingForModel) {
    reported = true;
    window.ariaStatus = 'ready';
  }
}

window.aria = {
  /** Pin bones to these angles ({ name: [x, y, z, twist] }) until called again without them: for fitting a pose.
   *  `hands: { left, right }` pins a hand's shape ({ curl: [4], spread, thumb }, logic.mjs HANDS) the same way.
   *  The second argument pins hand targets instead ({ side: { at: [x, y, z], pole: [x, y, z] } }, her own frame). */
  tune(bones, ik = null) { her.tuning = bones || null; her.tuningIK = ik || null; },
  drapeInfo() { return rig.drapeInfo?.(); },
  handIK() { return rig.dressHandIK?.(); },
  /** How many pixels of screen there are beside her box, to the left and to the right: room for walking about. */
  setBox(w, h) {
    her.boxSize = Number.isFinite(+w) && Number.isFinite(+h) && +w > 0 && +h > 0 ? [+w, +h] : null;
    if (!HOSTED.hosted) resize();
  },
  boxHeight() { return HOSTED.hosted ? 400 : her.boxSize?.[1] || window.innerHeight || 400; },
  setRoom(left, right) { her.room = { left: Math.max(0, +left || 0) / pxPerUnit, right: Math.max(0, +right || 0) / pxPerUnit }; },
  /** Someone is dragging her window: a trip under way ends where she is. */
  /** Her window is being dragged and is now at screen pixels `x`, `y`; `carried(null)` when she is put down. */
  carried(x, y) {
    if (x == null || !Number.isFinite(+x) || !Number.isFinite(+y)) {
      if (her.carry && held > 0.3) her.setDownAt = t;        // (a short nudge is no landing)
      her.carry = null;
      return;
    }
    if (!her.carry) {
      her.carry = { at: [+x, +y], input: null };
      her.setDownAt = null;                             // picked up again straight away: no landing in the air
      if (her.walk && !her.walk.trip) her.walk = null;          // a stroll in her box ends: her feet are off the floor
    }
    her.carry.at = [+x, +y];
  },
  stopTrip() {
    if (her.walk?.trip) window.ariaTravel = [her.walk.id, (stageX - her.walk.base) * pxPerUnit, false];
    if (her.jumping) window.ariaTravel = [her.jumping.id, 0, false, -(stageY - her.jumping.base) * pxPerUnit];
    [her.walk, her.jumping, her.perched] = [null, null, null];    // picked up or stepped in/out: she stands where she's put
    her.perchRestClock = 0;
    her.sit = her.wantVisit = her.idleFollowUp = her.footPlant = her.settleFeet = null;
    if (typeof now !== 'undefined') now.ledge = 0;
    her.edgeDrape = 0;
    if (hide) endHide();
    if (visit) visit.cut = t;
    if (typeof rig !== 'undefined') rig.resetSprings?.();
  },
  /** Where she could sit on top of other windows ([{ x, half, y }] pixels from the middle of the bottom of her
   *  box) and how far below her box the floor is (pixels). */
  setSeats(list, floor) {
    her.seatsPx = Array.isArray(list) ? list.filter(s => [s?.x, s?.half, s?.y].every(Number.isFinite)) : [];
    her.floorPx = Number.isFinite(+floor) ? +floor : 0;   // (negative: her floor is above her, sitting on the panel)
    const dir = trackWindowEdges(knownWindowIds, her.seatsPx, her.hideoutsPx);
    if (dir && !wasAsleep) { her.edgeGlance = { dir, at: t, until: t + 0.85 }; her.pendingWindowPerk = true; }
  },
  /** The side edges of windows she could go behind: [{ id, x (pixels from the middle of her box), out }]. */
  setHideouts(list) {
    her.hideoutsPx = Array.isArray(list) ? list.filter(e => Number.isFinite(e?.x) && (e.out === 1 || e.out === -1)) : [];
    const dir = trackWindowEdges(knownWindowIds, her.seatsPx, her.hideoutsPx);
    if (dir && !wasAsleep) { her.edgeGlance = { dir, at: t, until: t + 0.85 }; her.pendingWindowPerk = true; }
    if (visit && visit.cut == null) {
      const edge = her.hideoutsPx.find(e => e.id === visit.id && e.out === visit.out);
      // A moved, closed or covered window is no longer a reliable hand target.
      if (!edge || Math.abs(stageX + edge.x / pxPerUnit - visit.edge) > 0.12) {
        visit.cut = t;
        if (her.walk?.visit && !her.walk.cut) { her.walk.leg = cutLeg(her.walk.leg, t - her.walk.start); her.walk.cut = true; }
      }
    }
  },
  /** A window was opened or raised over her ({ id, left, right }: its edges in pixels from the middle of her box):
   *  she is behind it, walks to the nearer edge and peeks out. */
  hiddenBy(win) {
    if (!sleepAllowsActivity(told.state) || !win || !idleNow || hide || her.sit || her.perched || her.jumping || her.walk || visit || !rig.canSit) return;
    const left = Math.abs(win.left) <= Math.abs(win.right);
    hideBehind(win.id, left ? win.left : win.right, left ? -1 : 1);
  },
  /** A window just came up right beside her (-1: on the left of the screen, 1: on the right): she flinches away
   *  from it and looks at it, standing about with nothing else going on. */
  startle(side) {
    const busy = !!(her.doing || her.walk || her.jumping || hide || visit || her.sit || her.perched || her.carry || atDesk || atPiano);
    if (!sleepAllowsActivity(told.state) || !mayStartle({ idle: idleNow, busy, sinceLast: t - her.startledAt })) return false;
    her.startledAt = t;
    start('brace', side < 0 ? 1 : -1);              // (on your left is on her right)
    const h = rig.where?.('head');
    animeVfx.spawn('surprise', h ? [h[0] + (side < 0 ? 0.14 : -0.14), h[1] + 0.09, h[2] + 0.08] : [rig.root.position.x, stageY + 0.90, 0.08], { cooldown: 1.5, now: t });
    return true;
  },
  /** The part of her box an app covers ({ left, top, right, bottom } in pixels of her box) is not drawn; null:
   *  all of her is. */
  setCover(rect) {
    const ok = hide && rect && [rect.left, rect.top, rect.right, rect.bottom].every(Number.isFinite);
    her.coverRect = ok ? { left: +rect.left, top: +rect.top, right: +rect.right, bottom: +rect.bottom } : null;
    applyClip();
  },
  /** Inside an app: only the part of her box within its window shows ({left, top, right, bottom} in her box's
   *  pixels); null: all of her again. */
  setClip(rect) {
    const ok = rect && [rect.left, rect.top, rect.right, rect.bottom].every(Number.isFinite);
    her.keepRect = ok ? { left: +rect.left, top: +rect.top, right: +rect.right, bottom: +rect.bottom } : null;
    applyClip();
  },
  /** The app she was behind went away (closed, minimized, moved off her): she stops where she is. */
  unhide() {
    if (!hide) return;
    if (her.walk?.hide) her.walk.hide = null;               // a walk under way just ends there
    endHide();
  },
  /** The window she sits on went away (closed, covered, made full-size): she hops down. */
  seatJolt(dx, dy, lost) {
    if (!her.perched || wasAsleep || her.jumping) return;
    her.seatBalance = seatBalanceStep(her.seatBalance, { dx: +dx || 0, dy: +dy || 0, lost: !!lost }, t, 1 / 60);
    if (her.seatBalance.justTriggered && (lost || Math.hypot(dx || 0, dy || 0) >= 45)) {
      triggerMicroBlink(microExpr, t, 0.72, 0.02, 0.45);
      her.blinkAt = microExpr.blinkAt; her.blinkStrength = microExpr.strength;
    }
  },
  dropDown() { if (her.perched && !her.jumping) begin({ hopDown: true }); },
  /** How high above the bottom of her box the edge goes when she sits on one (pixels), for the overlay. */
  seatHeight() {
    if (!HOSTED.hosted && window.innerHeight) resize();
    return (LEDGE_Y - boxBottom()) * pxPerUnit;
  },
  /** How far above the edge she sits on her head reaches, ribbons included (pixels). */
  seatHeadroom() { return PERCH_HEADROOM * pxPerUnit; },
  setState(state) { told.state = String(state); },
  setEngaged(on) { told.engaged = !!on; },
  /** You clicked her: a quick blink and a little give, then she turns her attention to you. Not again while one is
   *  still going on (a few clicks in a row don't make her bounce). */
  tapped() {
    if (t - her.tappedAt < TAP.every) return;
    [her.tappedAt, her.tapSide] = [t, Math.random() < 0.5 ? -1 : 1];
    triggerMicroBlink(microExpr, t, 0.95, 0, 0.15);
    her.blinkAt = microExpr.blinkAt;
    her.idleFollowUp = null;
    her.idleQuietFor = 0;
  },
  /** Where the mouse pointer is: pixels from the middle of the bottom of her box (y up), and whether it moved
   *  (the pointer itself, not her box moving under it). */
  setPointer(x, y, moved) {
    her.pointerPx = Number.isFinite(+x) && Number.isFinite(+y) ? { x: +x, y: +y } : null;
    if (moved) her.pointerMovedAt = t;
    const h = rig.where?.('head');
    const headX = h ? h[0] - stageX : 0;
    const headY = h ? h[1] - (stageY + boxBottom()) : 0.85;
    her.cursorBreeze = cursorBreezeStep(her.cursorBreeze, her.pointerPx ? her.pointerPx.x / pxPerUnit : null,
      her.pointerPx ? her.pointerPx.y / pxPerUnit : null, !!moved, t, 1 / 60, headX, headY);
    her.hoverNotice = hoverNoticeStep(her.hoverNotice, her.pointerPx ? her.pointerPx.x / pxPerUnit : null,
      her.pointerPx ? her.pointerPx.y / pxPerUnit : null, t, 1 / 60, headX, headY);
    if (her.hoverNotice.justTriggered && !wasAsleep) her.pendingHoverPerk = true;
    if (her.cursorBreeze.justTriggered && !wasAsleep) {
      triggerMicroBlink(microExpr, t, 0.72, 0.02, 0.45);
      her.blinkAt = microExpr.blinkAt; her.blinkStrength = microExpr.strength;
    }
  },
  /** The text box opened or closed (opening, nothing is typed yet). */
  setTyping(open) {
    if (!!open !== her.typingOpen) [her.typingOpen, her.typedAt, her.typingKeys] = [!!open, null, 0];
  },
  /** A key typed in the text box (what, she isn't told). */
  typed() {
    if (her.typedAt == null || t - her.typedAt > 2.5) her.pendingTypedPerk = true;
    if (her.typedAt == null || t - her.typedAt > 3) her.typingSide = Math.random() < 0.5 ? -1 : 1;   // which way she glances, this pause
    her.typingKeys = typingKeyCount(her.typingKeys, her.typedAt == null ? null : t - her.typedAt);
    her.typedAt = t;
  },
  /** Piano music is playing (Spotify): she plays along on a keyboard while she stands on the floor. */
  setPiano(on) { told.piano = !!on; },
  setFocus(phase) {
    if (phase === 'break' && her.focusPhase === 'work') her.breakStretchAt = t + 1.9;
    her.focusPhase = ['work', 'break'].includes(phase) ? phase : 'off';
    if (her.focusPhase !== 'break') her.breakStretchAt = null;
  },
  setLevel(mic, out) { told.mic = +mic || 0; told.out = +out || 0; },
  /** What she is saying, from Python (Engines/VoiceStyle.py): a body mood for `seconds`, or `base` for the slow
   *  overall mood under it. An empty name clears that layer. */
  setBodyMood(name, strength, seconds, base = false) {
    const mood = BODY_MOODS.includes(String(name)) ? String(name) : "";
    const w = Math.max(0, Math.min(1, +strength || 0));
    const life = Math.max(0, +seconds || 0);
    if (base) {
      if (!mood) her.bodyBaseCue = null;
      else if (her.bodyBaseCue?.name === mood) {
        her.bodyBaseCue.strength = Math.max(her.bodyBaseCue.strength, w);
        her.bodyBaseCue.until = Math.max(her.bodyBaseCue.until, t + life);
      } else her.bodyBaseCue = { name: mood, strength: w, start: t, until: t + life };
      return;
    }
    her.bodySayCue = bodyCueStep(her.bodySayCue, mood ? { name: mood, strength: w, seconds: life } : null, t);
  },
  /** The sounds of the speech that started playing `elapsed` seconds ago ([start, end, shape, open, stress, optional laugh cue],
   *  seconds; Engines/LipSync.py), or null when nothing is being said. */
  setSpeech(segments, elapsed = 0) {
    her.speech = Array.isArray(segments) && segments.length ? { segments, start: performance.now() / 1000 - (+elapsed || 0) } : null;
    // her arms' gestures, planned once; kept after the speech is over so the last one is let go of properly
    if (her.speech) her.phrasing = { plan: phrasePlan(segments), start: her.speech.start, stopAt: Infinity };
    else {
      if (her.doing?.spoken && her.doing.cut == null) her.doing.cut = t;
      her.bodySayCue = cutBodyCue(her.bodySayCue, t);
    }
  },
  lookAt(x, y) { told.lookX = Math.max(-1, Math.min(1, +x || 0)); told.lookY = Math.max(-1, Math.min(1, +y || 0)); },
  setProps: orbit.setProps,
  /** The next test for her card ({ subject, when }) or null. */
  setTest(test) { her.testCard = cardText(test); testCardView.draw(her.testCard); },
  /** Rain is coming: she brings out her umbrella now and then. */
  setRain(on) { her.rainComing = !!on; },
  setBeat(bpm, nextIn, conf) {
    her.beatTold = bpm > 0 ? t : -1e9;
    if (bpm > 0) her.beat = { ...beatClock(her.beat, +bpm, +nextIn, t), conf: +conf };   // stopped: the old clock fades out
  },
  /** Her picture as a PNG data URL, drawn now (for tools/avatar_look.py when the screen can't be grabbed). */
  snapshot() {
    if (!closeUp) drawScene(camera);
    else {                                            // a close look at one part of her (hands, hair): closeUp()
      const [x, y, height, yaw] = closeUp, cam = camera.clone();
      const at = new THREE.Vector3(rig.root.position.x + x, rig.root.position.y + y, rig.root.position.z);
      cam.fov = 2 * Math.atan(height / 2 / 3.15) * 180 / Math.PI;
      cam.position.set(at.x + 3.15 * Math.sin(yaw), at.y, at.z + 3.15 * Math.cos(yaw));
      cam.lookAt(at);
      cam.updateProjectionMatrix();
      drawScene(cam);
    }
    return canvas.toDataURL('image/png');
  },
  /** For tools/avatar_look.py: its shots show only the part of her `height` units high around (x, y) from her
   *  feet, seen from `yaw` radians round her (0: the front). Without arguments: all of her again. */
  closeUp(x, y, height, yaw = 0) { closeUp = height ? [+x, +y, +height, +yaw] : null; },
  /** Move her on by `seconds` without waiting for the screen (a locked screen pauses the page's frames): for
   *  tools/avatar_look.py, which then drives her itself. */
  /** A motion clip's { duration, lead, cycles, step } (motions.mjs), for tuning. */
  clipTiming(key) { return rig.clipTiming?.(key) || null; },
  debug() { const hq = new THREE.Quaternion(), face = new THREE.Vector3();
             rig.node?.('head')?.getWorldQuaternion(hq);
             face.set(0, 0, 1).applyQuaternion(hq);
             return { root: [+rig.root.position.x.toFixed(3), +rig.root.position.y.toFixed(3), +rig.root.position.z.toFixed(3), +rig.root.rotation.y.toFixed(3)],
                     headYaw: +Math.atan2(face.x, face.z).toFixed(3), face: rig.faceDebug?.(), tired: +tired.toFixed(2), eyes: now.eyes?.map(v => +v.toFixed(2)),
                     body: her.bodyCue && { name: her.bodyCue.name, age: +(t - her.bodyCue.start).toFixed(2) },
                     asleep: wasAsleep, waking, seated: !!her.sit, perched: !!her.perched, perchedOn: her.perched?.on ?? null, wantVisit: her.wantVisit, edgeDrape: +her.edgeDrape.toFixed(2), t: +t.toFixed(3), doing: her.doing && { ...her.doing }, visit: visit && { ...visit },
                     walkClip: +walkClipW.toFixed(2), settle: her.settleFeet && { step: her.settleFeet.step, order: her.settleFeet.order.join('/') },
                     walk: her.walk && { start: +her.walk.start.toFixed(2), side: her.walk.side, trip: !!her.walk.trip, peek: !!her.walk.peek },
                     catching: catching && { phase: catching.phase, t: +catching.t.toFixed(2), weight: +catching.weight.toFixed(2) } }; },    // for tools/avatar_look.py
  /** A hash of everything drawn (every object's transform, visibility, morph weights and opacity) and of what the
   *  overlay reads: tools/avatar_trace.py compares it frame by frame before and after a refactor. */
  trace() {
    // each object hashed on its own (with its depth), then summed: the order objects were added in doesn't count
    const f = new Float64Array(1), u = new Uint32Array(f.buffer);
    let h1, h2, s1 = 0, s2 = 0;
    const add = v => { f[0] = +v || 0; h1 = Math.imul(h1 ^ u[0], 16777619) >>> 0; h2 = Math.imul(h2 ^ u[1], 2246822519) >>> 0; };
    const addText = s => { for (const c of String(s ?? '')) add(c.codePointAt(0)); add(-1); };
    const begin = () => { h1 = 0x811c9dc5; h2 = 0x01000193; }, end = () => { s1 = (s1 + h1) >>> 0; s2 = (s2 + h2) >>> 0; };
    scene.traverse(o => {
      begin();
      let depth = 0; for (let p = o.parent; p; p = p.parent) depth++;
      add(depth);
      for (const v of [o.position, o.quaternion, o.scale]) v.toArray().forEach(add);
      add(o.visible ? 1 : 0);
      o.morphTargetInfluences?.forEach(add);
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) add(m.opacity);
      end();
    });
    begin();
    [camera.position, camera.quaternion].forEach(v => v.toArray().forEach(add));
    addText(JSON.stringify([window.ariaTravel, window.ariaBehind, window.ariaDesktopEvent, canvas.style.clipPath,
                            captionEl.textContent, captionEl.style?.display]));
    end();
    return s1.toString(16).padStart(8, '0') + s2.toString(16).padStart(8, '0');
  },
  advance(seconds) {
    for (let left = +seconds || 0; left > 1e-6; left -= 1 / FPS) {
      const dt = Math.min(1 / FPS, left);
      tick(dt);
      move(dt);
    }
    drawScene(camera);
  },
  fade(visible) { canvas.style.opacity = visible ? '1' : '0'; },
  /** How often she draws (the overlay lowers this on battery); 60 is the floor. */
  setHz(hz) { HZ = Math.max(60, Math.min(360, Math.round(+hz) || 60)); },
  /** The most pixels per CSS pixel to draw (2 at full quality, 1.5 on battery; never past the screen's own). */
  setPixelRatio(cap) {
    const ratio = Math.min(2, Math.max(0.5, +cap || 1), window.devicePixelRatio || 1);
    renderer.setPixelRatio(ratio);
    postfx?.setBattery((+cap || 2) <= 1.55);
  },
  setBloom(on = true) { postfx?.setEnabled(!!on); },
  hop() { start('hop'); },
  wave() { start('wave'); },
  /** A normal blink now (or `delay` seconds from now), for filming: both eyelids, together. */
  blink(delay = 0) {
    microExpr.blinkAt = t + Math.max(0, +delay || 0);
    microExpr.strength = 1;
    microExpr.wasDouble = false;
    her.blinkAt = microExpr.blinkAt; her.blinkStrength = 1;
  },
  /** Where bones really are right now, for checking a movement with numbers: { name: [x, y, z] }. */
  where(...names) { scene.updateMatrixWorld(true); return Object.fromEntries(names.map(n => [n, rig.where?.(n) ?? null])); },
  /** Raw bone local quaternions right now, for measuring per-frame angular continuity. */
  boneQuats(names = BONES) { return rig.boneQuats?.(names) ?? {}; },
  bodyRadii() { return rig.bodyRadii?.() ?? []; },
  tailColliders() { return rig.tailColliders?.() ?? null; },
  clipStats() { scene.updateMatrixWorld(true); return rig.clipStats?.() ?? { max: 0, sides: {} }; },
  guard(on = true) { rig.guard?.(on); },
  springs() { return rig.springs?.() ?? null; },
  tailDebug() { return rig.tailDebug?.() ?? null; },
  vfx(kind) {
    const h = rig.where?.('head');
    return animeVfx.spawn(String(kind || 'happy'), h ? [h[0] + 0.14, h[1] + 0.09, h[2] + 0.08] : [rig.root.position.x + 0.14, stageY + 0.90, 0.08], { cooldown: 0, now: t });
  },
  lights() { return blendDesktopLight(lightingForHour(localHour), her.ambientNow); },
  setAmbientLight(ambient) {
    if (!ambient || typeof ambient !== 'object' || !Number.isFinite(+ambient.luma)) {
      her.ambientTarget = her.ambientNow = null;
      if (HOSTED.ownLights) applyLight(hourLight);
      return;
    }
    her.ambientTarget = {
      r: Math.max(0, Math.min(1, +ambient.r || 0)),
      g: Math.max(0, Math.min(1, +ambient.g || 0)),
      b: Math.max(0, Math.min(1, +ambient.b || 0)),
      luma: Math.max(0, Math.min(1, +ambient.luma || 0)),
    };
  },
  setSceneProps(list) {
    const incoming = Array.isArray(list) ? list : [];
    const converted = incoming.map((p, i) => ({
      ...p,
      // Accept pixel offsets from overlay (`xPx`, `minPx`, `maxPx`) or direct stage units (`x`).
      x: Number.isFinite(+p?.xPx) ? stageX + (+p.xPx) / pxPerUnit : p?.x,
      minX: Number.isFinite(+p?.minPx) ? stageX + (+p.minPx) / pxPerUnit : (p?.minX ?? stageX - 0.55),
      maxX: Number.isFinite(+p?.maxPx) ? stageX + (+p.maxPx) / pxPerUnit : (p?.maxX ?? stageX + 0.55),
      surface: p?.surface ?? 'floor',
    }));
    her.scenePropsList = normalizeSceneProps(converted, her.scenePropsList);
  },
  setDesktopElements(data) {
    const d = data && typeof data === 'object' ? data : {};
    const windows = (Array.isArray(d.windows) ? d.windows : []).map(w => ({
      id: w.id, title: w.title || '', movable: !!w.movable,
      leftX: stageX + (+w.leftPx || 0) / pxPerUnit,
      rightX: stageX + (+w.rightPx || 0) / pxPerUnit,
      topY: (+w.topPx || 0) / pxPerUnit,
      bottomY: (+w.bottomPx || 0) / pxPerUnit,
    }));
    const icons = (Array.isArray(d.icons) ? d.icons : []).map(ic => ({
      id: ic.id || ic.name || '', name: ic.name || '', path: ic.path || '', kind: ic.kind || 'file',
      x: stageX + (+ic.xPx || 0) / pxPerUnit,
      y: (+ic.yPx || 0) / pxPerUnit,
      covered: !!ic.covered,
    }));
    her.desktopElements = { windows, icons };
  },
  nudgeProp(id, dir = 1) { return nudgeSceneProp(her.scenePropsList, String(id), dir, 0.45, t); },
  clickScene(ndcX, ndcY) {
    const activeSurface = her.perched ? String(her.perched.on ?? 'window') : 'floor';
    const hit = scenePropsView.pick(+ndcX || 0, +ndcY || 0, camera, activeSurface);
    if (!hit) return { hit: null };
    const prop = her.scenePropsList.find(p => p.id === hit.id);
    const dir = prop && prop.x >= rig.root.position.x ? 1 : -1;
    nudgeSceneProp(her.scenePropsList, hit.id, dir, 0.28, t);
    her.edgeGlance = { dir, at: t, until: t + 0.70 };
    return { hit: hit.id, title: hit.title || '' };
  },
  scenePropsDebug() { return her.scenePropsList.map(p => ({ id: p.id, title: p.title, surface: p.surface, x: +p.x.toFixed(3), vx: +p.vx.toFixed(3), rotZ: +p.rotZ.toFixed(3) })); },
  /** Do one of her own movements now (used when trying them out): a gesture's name ("curious:-1" for its other
   *  side), "stroll", "strollPeek", "sit", "stand", "perch" or "perchCorner" (sitting on a window's top corner). */
  /** The companion: go over to this window (an X window id) and sit on top of it. */
  visitWindow(id) { if (Number.isFinite(+id)) her.wantVisit = { id: +id, until: t + 25 }; },
  act(name) {
    const [what, side] = String(name).split(':');
    const dir = side ? +side : Math.random() < 0.5 ? -1 : 1;
    if (what === 'stroll' || what === 'strollPeek') begin({ stroll: dir, peek: what === 'strollPeek', inBox: true });
    else if (what === 'trip') begin({ stroll: dir });
    else if (what === 'perchCorner') begin({ perch: true, corner: true });
    else if (what === 'perch' || what === 'hopDown' || what === 'hide' || what === 'windowVisit') begin({ [what]: true });
    else if (what === 'sit') begin({ sit: true, side: dir });
    else if (what === 'sitDress' && !her.sit && !her.walk && !hide && !her.perched && rig.canSit) her.sit = { start: t, standAt: null, side: dir, id: ++her.tripId, dress: true };
    else if (what === 'stand') begin({ stand: true });
    else if (what === 'happy') { this.emote('happy'); begin({ gesture: 'smile', side: dir }); }
    else if (what === 'dance') { this.emote('happy'); begin({ gesture: 'dance', side: dir }); }
    else begin({ gesture: what, side: dir });
  },
  // a reaction from the companion (Engines/Companion.py): only one that fits what she's doing right now
  emote(name) {
    if (!CHARACTER_MOODS.includes(name) && !BODY_MOODS.includes(name)) return false;
    if (CHARACTER_MOODS.includes(name)) her.moodCue = { name, start: t };
    if (BODY_MOODS.includes(name)) her.bodyCue = { name, start: t };
    return true;
  },
  setSpeechGesture(name) {
    const g = speechGestureFor(String(name || ''), {
      walking: !!her.walk, jumping: !!her.jumping, hiding: !!hide,
      seated: !!her.sit, perched: !!her.perched,
      atDesk: atDesk || !!(focus && deskStageNow().show > 0.001),
      atPiano: atPiano || !!(piano && pianoStageNow().show > 0.001),
    });
    if (!g) return false;
    her.doing = { name: g, start: t, side: Math.random() < 0.5 ? -1 : 1, primary: false, spoken: true };
    return true;
  },
  react(name) {
    if (ACKNOWLEDGEMENTS.includes(name)) { orbit.showAcknowledgement(name, t); return; }
    if (atDesk || (focus && deskStageNow().show > 0.001) || atPiano) return;
    const g = reactionFor(String(name), { walking: !!her.walk, jumping: !!her.jumping, hiding: !!hide, gesturing: !!her.doing || !!visit,
                                          seated: !!her.sit, perched: !!her.perched });
    if (g) begin({ gesture: g, side: Math.random() < 0.5 ? -1 : 1 });
  },
  pause() { her.running = false; cancelAnimationFrame(raf); clearTimeout(timer); },
  resume() {
    if (her.running) return;
    her.running = true;
    her.footPlant = null;                                 // feet re-anchor where she is now
    last = 0;                                         // no jump after a pause
    rig.reset?.();                                    // and her hair hangs from where she is now, already settled
    if (HOSTED.ownLoop) raf = requestAnimationFrame(frame);
  },
  /** Hosted: one frame of her, without drawing (the host draws its scene, her in it). */
  step(dt) {
    if (!her.running) return;
    const d = Math.min(0.1, Math.max(0, +dt || 0));
    // Her pose code (IK, the body guard, hair) works in world units and expects her world unscaled. The host's
    // stage may be moved, turned and scaled to fit the room, so while she moves her world is the stage's own frame
    // (set to identity for the step), then the stage goes back where the host put it for drawing.
    scene.getWorldQuaternion(hostStageQ);
    const parent = scene.parent;
    const keep = [scene.position.clone(), scene.quaternion.clone(), scene.scale.clone()];
    if (parent) parent.remove(scene);
    scene.position.set(0, 0, 0); scene.quaternion.identity(); scene.scale.set(1, 1, 1);
    scene.updateMatrixWorld(true);
    try {
      tick(d);
      move(d);
    } finally {
      scene.position.copy(keep[0]); scene.quaternion.copy(keep[1]); scene.scale.copy(keep[2]);
      if (parent) parent.add(scene);
      scene.updateMatrixWorld(true);
    }
  },
  /** Hosted: walk to x in her own world (units); false when she's busy (sitting, jumping, hiding, already walking). */
  walkToX(x) {
    if (her.walk || her.jumping || her.sit || hide || her.perched || !Number.isFinite(+x)) return false;
    walkTo(+x, null);
    return true;
  },
  /** Hosted: where she is in her own world (units) and whether she's walking. */
  herX() { return stageX; },
  walking() { return !!her.walk; },
  /** Resolves once she knows who she is (the model loaded or failed) and has her first pose. */
  ready: new Promise(resolve => { readyResolve = resolve; }),
};

// one frame as soon as we know who she is, so the overlay learns she is ready even while she waits hidden and paused
function firstFrame() {
  move(1 / FPS);                                    // her first pose, so her hair settles on it and not on a T-pose
  rig.reset?.();
  drawScene(camera);
  reported = true;
  window.ariaStatus = 'ready';
  readyResolve?.();
}
if (!waitingForModel) firstFrame();
