// Aria's avatar page. The overlay (ui/avatar_view.py, AvatarLink) talks to it through window.aria; what she does
// with her body is decided in logic.mjs; her shape is figure.mjs, or a VRM file when one is given (vrmrig.mjs).
// It reports once through window.ariaStatus: "ready" after the first frame, or "failed: <why>".
import { easeToward } from './drape.mjs';
import * as THREE from 'three';
import { BONES, GESTURES, thoughtStep, detailFits, TAP, tapMotion, settles, settleBreath, CATCH, inReach, reachPoint, catchStep, cutShort, mayStartle, typingAttention, typingEyeStep, typingKeyCount, FIDGETS, tiredness, TIRED, crossFits, avatarState, poseFor, idleMotion, seatedIdle, gesture, walkCycle, walkTorsoPolish, walkFootPose, createWalkFeet, walkFeetStep, rebaseWalkFeet, strideWarp, strideScale, footLockStep, reachableAnkle, stroll, trip, planTrip, cutLeg, legLength, perchPose, perchRest, perchHands, perchArmWeights, perchSwingCalm, dangle, carryInput, carrySwing, carryPose, setDown, jump, jumpLength, jumpClipWeight, JUMP_PREP, JUMP_LAND, edgeSit, planPerch, resolveWalkJump, floorSitInDress, LEDGE_Y, PERCH_YAW, PERCH_HEADROOM, PEEK, planHide, peekOut, talkMotion, visemes, reactionFor, speechGestureFor, cardText, bobMotion, phrasePlan, phraseGesture, grooveStep, afterMusic, beatClock, beatsAt,
         saccade, lookBlink, BLINK, chooseIdle, sitting, sitPose, spring, createAimChain, aimChainStep, crossfadeStep, gazeWander, withinLimits, ease, nextBlink, blinkWeight,
         mouthWeight, speechShapes, speechBeat, laughMotion, ringPosition, handPose, mixHand, HANDS, SIT_HANDS, SIT_DRESS_HANDS, LEDGE_HANDS, breeze, breathAt, weightShift,
         feetOnFloor, footPlantStep, weightOffset, jumpSquash, walkingIdleScale, settleStep, springStep, fingerLife,
         walkStart, speechOnset, hairSway, clothSway, capsulePush,
         JOINT_SHAPE, handMeaning, handDrag, FACE_PARTS, faceStep, blinkStrengthFor, blinkSlowFactor, thinkingDarts,
         POCKET, pocketWanted, PIANO, pianoLayout, pianoStage, pianoPerformance, pianoBody, keyUnder } from './logic.mjs';
import { buildPiano, makeIK, makeNotes } from './piano.mjs';
import { buildFigure } from './figure.mjs';
import { listenStep, listenAway, listenNod, ACKNOWLEDGEMENTS, acknowledgement, focusStage, focusBody, activeBody, bodyLanguage, turnCue, planWindowVisit, windowVisitMotion, CHARACTER_MOODS, BODY_MOODS, FACE_MOOD_CHANNELS, bodyMood, bodyMoodFor, bodyMoodFace, bodyCueStep, bodyCueActive, cutBodyCue, bodyCueLevel, bodyMoodChoice, characterAccent, characterMood, faceTargets, poseTransitionTime, windowRoutineStep, destinationNotice, pointerReach, pointerDirection, blinkWeights, moodDynamics, planIdleFollowUp, cursorBreezeStep, trackWindowEdges, seatBalanceStep, createMicroExpressions, triggerMicroBlink, microExpressionStep } from './presence.mjs';
import { buildFocusDesk } from './focusdesk.mjs';
import { makeFeet } from './legs.mjs';

import { resting, sleepAction, wakeAction, sleepAllowsActivity } from './sleep.mjs';
import { createTailState, createTailOutput, tailPose } from './tail.mjs';
import { lightingForHour, blendDesktopLight, shadowState, cozyFloorPropState, tuftMoodBias, buildGroundShadow, updateGroundShadow, buildAnimeVfx, buildCozyProps } from './atmosphere.mjs';
import { buildPostProcessor } from './postfx.mjs';
import { normalizeSceneProps, nudgeSceneProp, findNearbyProp, findCrookedProp, stepSceneProps, buildSceneProps } from './scene_props.mjs';
import { pickDesktopInteraction, createDesktopAction, stepDesktopAction } from './desktop_elements.mjs';
import { hostConfig } from './host.mjs';
import { clipPath } from './clip.mjs';

const tailState = createTailState(), tailOut = createTailOutput(6);

let wasAsleep = false, waking = false, restSince = 0;
const FPS = 60, RING_Y = 0.52;                     // a frame's length when there is no real one to go by (advance, the first pose)
// how often she draws: the screen's own refresh rate, from the overlay (ui/avatar_view.screen_hz; 60 without it).
// The overlay can lower it on battery (window.aria.setHz), never below 60.
let HZ = Math.max(60, +new URLSearchParams(location.search).get('hz') || 60);
let ringRadius = 0.4;                               // set from what the camera can see (a tall box is narrow)
let strollReach = 0.2;                              // how far to each side she has room to walk
// Hosted (host.mjs): inside another app's scene (MyNotion's room), which renders, lights and steps her.
const HOST = globalThis.ariaHost || null, HOSTED = hostConfig(HOST);
let pxPerUnit = HOSTED.pxPerUnit;                   // screen pixels per unit of her world, where she stands
let boxSize = null;                                 // [w, h] CSS px told explicitly by the overlay on resize
const canvas = HOSTED.hosted ? document.createElement('canvas') : document.getElementById('stage');
const captionEl = HOSTED.hosted ? document.createElement('div') : document.getElementById('caption');

let renderer, postfx = null;
if (HOSTED.ownRenderer) {
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, premultipliedAlpha: true });
  } catch (e) {
    window.ariaStatus = 'failed: no WebGL';
    throw e;
  }
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  postfx = buildPostProcessor(THREE, renderer, { ownRenderer: true });
} else {
  renderer = { render() {}, setSize() {}, setPixelRatio() {}, setClearColor() {} };   // the host draws her
}
const drawScene = (cam = camera) => postfx ? postfx.render(scene, cam) : renderer.render(scene, cam);

// Her own world. Hosted, it is the host's stage group: everything she adds goes where the host put the stage.
const scene = HOSTED.hosted ? HOST.stage : new THREE.Scene();
const camera = new THREE.PerspectiveCamera(22, 0.75, 0.1, 20);
camera.position.set(0, 0.54, 3.15);
camera.lookAt(0, 0.54, 0);
// Cel-shaded characters want one clear light from the front and above (it draws the shade line under the chin
// and on the far cheek), restrained fill so warm/cool shadeColorFactor bands read crisply, and a soft back-rim light
// so MToon's silhouette rim highlights separate her cleanly from any desktop behind her.
const hemi = new THREE.HemisphereLight(0xffffff, 0x887cb0, 0.56);
if (HOSTED.ownLights) scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 1.80);
sun.position.set(1.15, 1.75, 2.35);
if (HOSTED.ownLights) scene.add(sun);
const rimLight = new THREE.DirectionalLight(0xf2eeff, 0.42);
rimLight.position.set(-1.35, 1.65, -2.1);
if (HOSTED.ownLights) scene.add(rimLight);
let ambientTarget = null, ambientNow = null, hourLight = lightingForHour(12);
const applyLight = lit => {
  hemi.color.setHex(lit.hemiSky);
  hemi.groundColor.setHex(lit.hemiGround);
  hemi.intensity = lit.hemiIntensity;
  sun.color.setHex(lit.keyColor);
  sun.intensity = lit.keyIntensity;
  rimLight.color.setHex(lit.rimColor);
  rimLight.intensity = lit.rimIntensity;
};
const groundShadow = buildGroundShadow(THREE);
if (HOSTED.ownLights) scene.add(groundShadow);      // hosted: the room's own shadows
const animeVfx = buildAnimeVfx(THREE, scene);
const cozyProps = buildCozyProps(THREE, scene);
const scenePropsView = buildSceneProps(THREE, scene);
let scenePropsList = [], prevPropHerX = 0, lastPropPushAt = -99, pendingPropNudge = null;
let desktopElements = { windows: [], icons: [] };
let activeDesktopAct = null, lastDesktopAt = -99, recentDesktopIds = [];
window.ariaPropEvents = [];
window.ariaDesktopEvent = null;

function resize() {
  const w = HOSTED.hosted ? 300 : boxSize?.[0] || window.innerWidth || 300;
  const h = HOSTED.hosted ? 400 : boxSize?.[1] || window.innerHeight || 400;
  renderer.setSize(w, h, false);
  postfx?.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  const halfWidth = Math.tan(camera.fov * Math.PI / 360) * camera.position.z * camera.aspect;
  ringRadius = Math.max(0.2, Math.min(0.4, halfWidth - 0.075));
  strollReach = Math.max(0, Math.min(0.3, halfWidth - 0.21));    // room for her hair swinging out at the edge
  pxPerUnit = HOSTED.hosted ? HOSTED.pxPerUnit : h / (2 * Math.tan(camera.fov * Math.PI / 360) * camera.position.z);
}
window.addEventListener('resize', resize);
resize();

// ── who she is: a VRM when the overlay names one and it loads, the built-in figure otherwise ──
let rig = buildFigure(THREE);
scene.add(rig.root);
const modelUrl = HOSTED.hosted ? HOST.model || HOSTED.base + 'aria_new.vrm' : new URLSearchParams(location.search).get('model');
let waitingForModel = !!modelUrl;                   // not "ready" until we know who she is: no flash of the other figure
if (modelUrl) {
  import('./vrmrig.mjs').then(m => m.loadVrm(THREE, modelUrl, HOSTED.hosted ? { motionsBase: HOSTED.base + 'motions/' } : {})).then(loaded => {
    scene.remove(rig.root);
    rig = loaded;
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
let tuning = null;           // bones pinned to fixed angles while fitting a pose (window.aria.tune)
let tuningIK = null;         // hand targets pinned in her own frame while fitting an arm pose (window.aria.tune)
const told = { state: 'idle', mic: 0, out: 0, lookX: 0, lookY: 0, props: [], piano: false };
let focusPhase = 'off', focus = null, atDesk = false, focusSince = -99, focusFrom = null;
let acknowledgementNow = null;
let breakStretchAt = null;
let running = false, raf = 0, last = 0, t = 0, reported = false, readyResolve = null;
let thought = null;                                // a long thought, waiting only for the end of its answer
let doing = null;                                   // { name, start, side, cut } of a gesture under way (a wave, a fidget)
let footPlant = null;                               // { w, targets } while her feet hold her up (legs.mjs)
let settleFeet = null, settleRequested = false, goingBefore = false;   // the settling step(s) after a walk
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
// UpperLeg and LowerLeg stay un-filtered during IK walks so world ankle positions have 0 mm lag, while Foot stays on
// exactBones + MAX_JOINT_SPEED so boot soles roll smoothly (< 0.07 rad/frame) with zero impact on ankle world position.
const CLIP_LEGS = { leftUpperLeg: true, leftLowerLeg: true, rightUpperLeg: true, rightLowerLeg: true };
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
let walk = null;                                    // { start, side, peek } of a stroll under way; a trip across
                                                    // the screen also has { trip: true, leg, base, id, cut }
// Walking across the screen she really moves through her world, and the camera (and her ring of props) go along,
// so she stays in the middle of her box while the overlay moves its window by the same distance (ariaTravel).
// Her hair feels the walk that way. The offset is never reset: that would jolt her hair.
let stageX = 0, stageY = 0;
// Sitting on top of a window: the overlay says where she could sit ({ x, half, y } in pixels from the middle of the
// bottom of her box) and how far below her the floor is; she walks under a seat, jumps up onto it and sits there
// (perched) until she hops down or the window goes. The overlay keeps her window on the seat while it moves.
let seatsPx = [], floorPx = 0;
let jumping = null;                                 // { start, dy (units), base, id } of a jump under way
let perched = null;                                 // { since, on (the window's id) } while she sits on top of a window
let perchTarget = null;                             // the window she is on her way up onto (its id), for `perched.on`
let wantVisit = null;                               // { id, until }: the companion asked her over to that window
let edgeDrape = 0;                                  // 0…1: how far her skirt is draped for sitting on a window's edge
let perchSide = 1;                                  // which way she turns a little, sitting there
let perchRestClock = 0;                             // seconds spent settled on this ledge (drives brace <-> knees rest shifts)
const perchHandW = { left: 0, right: 0 };           // smooth per-side IK weight while perched (yields to fidgets and hops)
const perchHandsNow = perchHands(0);                // reused perched hand pair (no per-frame allocation)
// carried: her window dragged ({ at: [x, y] screen pixels, input (carryInput) }), how far she is picked up (0…1),
// her swing (carrySwing) and when she was put down
let carry = null, held = 0, sway = { a: 0, v: 0 }, setDownAt = null;
// Peeking out from behind an app: the overlay says which side edges of windows she could go behind ({ id, x
// (pixels from the middle of her box), out }); she walks to just behind one, peeks out and walks back out. While
// she is behind a window, ariaBehind is its id and the overlay sends its rectangle (setCover): that part of her
// isn't drawn.
let hideoutsPx = [];
let visit = null, lastVisitedWindow = null;
const visitIK = makeIK(THREE), visitTarget = new THREE.Vector3(), visitPole = new THREE.Vector3();
// a mood's arms (angry crossed over her chest, hands resting on her knees): its targets are points in her own frame
const moodIK = makeIK(THREE), moodTarget = new THREE.Vector3(), moodPole = new THREE.Vector3();
const moodDir = new THREE.Vector3();
const MOOD_IK_WEIGHTS = { UpperArm: 1, LowerArm: 1, Hand: 1 };
const clearIK = makeIK(THREE), clearPoint = new THREE.Vector3(), clearTarget = new THREE.Vector3(), clearPole = new THREE.Vector3();
const clearBest = [0, 0, 0], clearTmp = [0, 0, 0], clearPointArr = [0, 0, 0];
const clearCaps = [{ c: [0, 0, 0], r: 0.12 }, { c: [0, 0, 0], r: 0.15 }, { c: [0, 0, 0], r: 0.16 }];   // head, chest, hips
const feetIK = makeFeet(THREE);
const heelAim = { left: new THREE.Vector3(), right: new THREE.Vector3() };   // (her planted feet, one ankle raised)
let hide = null;                                    // { id, out, edge (stage x of the edge), phase, start, r, early }
window.ariaBehind = null;
let idleNow = true;                                 // nothing is going on (she may do things of her own)
let room = null;                                    // { left, right }: how far she may walk each way (units)
let tripId = 0;
window.ariaTravel = null;                           // [trip id, pixels walked, still walking]: read by the overlay
let sit = null;                                     // { start, standAt, side } while she sits on the floor (or gets up)
let idleAt = 6 + Math.random() * 6;                 // when she next does something of her own while idle
let idleSince = 0;                                  // since when nothing has been going on (she gets bored and sits)
let idleQuietFor = 0;                               // continuous cozy/settled time beside you (calms idle cadence)
let idleFollowUp = null;                            // { at, act } queued multi-beat follow-up after a primary idle act
let recent = [];                                    // what she did last, so she doesn't do it again straight away
let lookMovedAt = 0, lastLook = [0, 0];             // when the mouse last moved: left alone, her gaze wanders
let lean = [0, 0];                                  // the spring of her forward lean as she walks and stops [angle, speed]
// she starts standing relaxed, not in the T-pose her model is built in (her arms used to drop from straight out)
const now = { bones: poseFor('idle').bones, look: [0, 0], lookV: [0, 0], eyes: [0, 0], mouth: 0, surprised: 0, relaxed: 0, happy: 0,
              lift: 0, talk: 0, wander: 0, ledge: 0, bob: 0, typing: 0,
              hands: handPose(0), posed: 0, poseHands: {}, say: { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 } };
// her fingers: 12 joints per hand (proximal/middle/distal per finger), springed toward the pose plus their own
// slow life; every array here is reused, so the hand path makes nothing per frame
const fingerVel = { left: new Array(12).fill(0), right: new Array(12).fill(0) };
const fingerLifeNow = { left: new Array(12), right: new Array(12) };
const handTarget = handPose(0), curlScratch = { left: new Array(4), right: new Array(4) };
const springPair = [0, 0];
const handLayers = Array.from({ length: 8 }, () => [null, 0]);
const visitHand = { left: null, right: null }, catchHand = { left: null, right: null };
const swingNow = { left: 0, right: 0 }, dragNow = { left: 0, right: 0 }, dragVel = { left: 0, right: 0 };
const dragPair = [0, 0], meaningHand = { left: null, right: null, weight: 0 }, clearNow = { left: 0, right: 0 };
const languageOut = { bones: {} }, bodyOut = { bones: {}, hands: null };
const walkStartNow = walkStart(9), speechStartNow = speechOnset(9);
for (const side of ['left', 'right']) {
  const h = now.hands[side];
  h.joints = new Array(12);
  for (let f = 0; f < 4; f++) for (let j = 0; j < 3; j++) h.joints[f * 3 + j] = h.curl[f] * JOINT_SHAPE[j];
}
let prevHipZ = 0, prevBodyYaw = null;
const SMOOTH_BONES = [...BONES, 'upperChest'];
const aimChain = createAimChain(), upperChestAngles = [0, 0, 0, 0];
const BREATHING = new Set(['spine', 'chest', 'neck', 'head']);   // where her idle breath is (forward and back: x)
const LEGS = new Set(['leftUpperLeg', 'rightUpperLeg', 'leftLowerLeg', 'rightLowerLeg', 'leftFoot', 'rightFoot']);
const SEAT_YAW = 1.15;      // how far she turns to sit (radians)
const FOLLOW_S = 0.045;     // every joint follows what it is told this closely: a new action can never make one pop
const MAX_JOINT_SPEED = 4.2; // rad/s (~0.070 rad/frame at 60 fps): hard continuity ceiling across all joint & IK handoffs
const exactBones = new Set();
const clearW = { left: 0, right: 0 };               // eased per-side weight for body-clearance IK (no binary 0 <-> 0.55 snaps)
const pocketW = { left: 0, right: 0 };              // each hand in her hoodie pocket (eased 0…1)
let seatHandW = 0, bodyFreeW = 1, phraseW = 1, thinkFaceW = 0;   // eased floor-sit, speech, and thinking-chin IK weights
let blinkAt = nextBlink(0, Math.random()), lastBlink = -9, blinkStrength = 1;
const microExpr = createMicroExpressions(Math.random()), microCtx = {};
const blinkPairNow = [0, 0];
const saccadeOut = [0, 0], thinkDart = [0, 0], gazeOut = [0, 0];   // reused, so the eye path makes no array per frame
const breezeNow = [0, 0], hairNow = [0, 0], clothNow = [0, 0];
const face = {}, faceTarget = {};                    // the nine face parts, stepped every frame (logic.faceStep)
for (const part of FACE_PARTS) face[part] = faceTarget[part] = 0;
const faceInput = { state: 'idle', mood: null, strength: 0, bodyMood: null, bodyStrength: 0, happy: 0, relaxed: 0, surprised: 0, speechBeat: 0 };
// how tired she is (logic.mjs tiredness: late at night), read from the clock once a minute; her idle movement runs
// on its own clock, slower when she is tired; when she last nodded off
// her motion clips (motions.mjs): how much they show, how much of that is the talking one, and their clock
/** The idle moves that play on top of her standing clip (upper body and face only). */
const ON_STAND_CLIP = new Set(['quietGlance', 'lookAround', 'tuckHair', 'smile', 'yawn']);
let sitClipW = 0, standClipW = 0, jumpClipW = 0, danceClipW = 0, walkClipW = 0, talkW = 0, clipClock = 0;
const sitCf = { w: 0, v: 0 }, standCf = { w: 0, v: 0 }, jumpCf = { w: 0, v: 0 }, danceCf = { w: 0, v: 0 }, talkCf = { w: 0, v: 0 };
let tired = 0, tiredRead = -99, localHour = 12, idleClock = 0, dozeAt = -1e9, startledAt = -1e9;
// the text box: open, and when you last typed in it (null: nothing yet since it opened); how far she leans in
let typingOpen = false, typedAt = null, typingSide = 1, typingKeys = 0;
let listen = null;
let settledAt = null;
let tappedAt = -1e9, tapSide = 1;                  // when you last clicked her (a little reaction)                               // when she stopped after a longer walk (a settling breath)
// the mouse pointer beside her ({ x, y } pixels from the middle of the bottom of her box), when it last moved, and
// her trying to catch it (logic.mjs catchStep) with which hand
let pointerPx = null, pointerMovedAt = -1e9, catching = null, catchSide = 'right';
const catchPoint = new THREE.Vector3(), catchPointer = new THREE.Vector3();
const catchTarget = new THREE.Vector3(), catchPole = new THREE.Vector3(), catchAt = new THREE.Vector3();
const selfTarget = new THREE.Vector3(), selfPole = new THREE.Vector3(), selfAt = new THREE.Vector3();   // a hand on her own body                                  // following your voice while she listens (presence.mjs listenStep)
const doneAt = {};                                 // when she last did each thing of her own (for the rare ones)
let moodCue = null, bodyCue = null;
let bodySayCue = null, bodyBaseCue = null;   // what she is saying (Python) and the slow overall base under it
const expressionNow = Object.fromEntries(FACE_MOOD_CHANNELS.map(name => [name, 0]));
const bodyFaceScratch = {};
const dyn = moodDynamics();
let ambientBeat = 0;
let cursorBreeze = cursorBreezeStep(null, null, null, false, 0);
let seatBalance = seatBalanceStep(null, null, 0);
let edgeGlance = null;                              // { dir, at, until } when a new desktop window appears beside her
const knownWindowIds = new Set();
// Smoothed absolute arm pose for body moods: eases angles on mood switches and eases weights out in natural
// upperArm -> lowerArm -> hand order so changing or clearing a mood never pops.
const MOOD_ARM_NAMES = ['leftShoulder', 'rightShoulder', 'leftUpperArm', 'rightUpperArm', 'leftLowerArm', 'rightLowerArm', 'leftHand', 'rightHand'];
const moodArmNow = Object.fromEntries(MOOD_ARM_NAMES.map(n => [n, [0, 0, 0, 0]]));
const moodArmW = Object.fromEntries(MOOD_ARM_NAMES.map(n => [n, 0]));
let activeState = 'idle', previousState = 'idle', activeSince = 0, voiceActivity = 0, turnNumber = 0;
const activeBones = Object.fromEntries(BONES.map(name => [name, [0, 0, 0, 0]]));
let speech = null;
let phrasing = null;                                // { plan, start, stopAt }: her arms' gestures for what she says (phrasePlan)                                  // { segments, start (performance.now() s) }: what she says now

// ── the things in orbit ──
const propMat = color => new THREE.MeshBasicMaterial({ color, transparent: true });
const makers = {
  clock() {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.012, 28), propMat(0xf6f3ff)).rotateX(Math.PI / 2));
    g.add(new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.008, 8, 28), propMat(0xb9a3ff)));
    const hour = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.028, 0.004), propMat(0x2b2740));
    hour.position.set(0, 0.012, 0.009);
    const minute = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.036, 0.004), propMat(0x2b2740));
    minute.position.set(0.013, 0.008, 0.009);
    minute.rotation.z = -1.0;
    g.add(hour, minute);
    return g;
  },
  note() {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.085, 0.008), propMat(0xffd866)));
    for (const y of [0.018, 0, -0.018]) {
      const line = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.006, 0.002), propMat(0x9a7412));
      line.position.set(-0.004, y, 0.006);
      g.add(line);
    }
    g.rotation.z = 0.12;
    return g;
  },
  mic() {
    const g = new THREE.Group();
    const head = new THREE.Mesh(new THREE.CapsuleGeometry(0.024, 0.035, 6, 14), propMat(0x45bdf5));
    head.position.y = 0.022;
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.04, 8), propMat(0xf6f3ff));
    stem.position.y = -0.04;
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.006, 16), propMat(0xf6f3ff));
    foot.position.y = -0.06;
    g.add(head, stem, foot, new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.004, 6, 20, Math.PI), propMat(0xf6f3ff)).rotateZ(Math.PI));
    return g;
  },
  dots() {
    const g = new THREE.Group();
    [-0.045, 0, 0.045].forEach((x, i) => {
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.017, 14, 10), propMat(0xb9a3ff));
      dot.position.x = x;
      dot.userData.phase = i;
      g.add(dot);
    });
    return g;
  },
};
const ring = new THREE.Group();
ring.position.y = RING_Y;
scene.add(ring);
const hostQ = new THREE.Quaternion(), hostStageQ = new THREE.Quaternion();   // hosted: the stage's real turn
const props = new Map();                            // kind -> { group, caption, shown (0…1), wanted, scale }

function setProps(list) {
  const wanted = new Map((Array.isArray(list) ? list : []).filter(p => makers[p?.kind]).map(p => [p.kind, String(p.caption ?? '')]));
  for (const [kind, caption] of wanted) {
    if (!props.has(kind)) {
      const g = makers[kind]();
      ring.add(g);
      props.set(kind, { group: g, shown: 0, scale: 1 });
    }
    Object.assign(props.get(kind), { caption, wanted: true });
  }
  for (const [kind, prop] of props) if (!wanted.has(kind)) prop.wanted = false;
}

// ── the test card she holds up now and then (Engines/Companion.py sends the next test) ──
const CARD_W = 0.2, CARD_H = 0.13;           // her hands hold its bottom edge, a little in from the corners
let testCard = null;                                // { big, small } while a test is coming up
let cardAt = -Infinity;                             // when she last held it up (once an hour at most)
const cardCanvas = document.createElement('canvas');
cardCanvas.width = 512; cardCanvas.height = 360;
const cardTexture = new THREE.CanvasTexture(cardCanvas);
cardTexture.colorSpace = THREE.SRGBColorSpace;
cardTexture.anisotropy = 4;
function cardShape(w, h, r) {
  const s = new THREE.Shape();
  s.moveTo(-w / 2 + r, -h / 2);
  s.lineTo(w / 2 - r, -h / 2); s.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
  s.lineTo(w / 2, h / 2 - r); s.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
  s.lineTo(-w / 2 + r, h / 2); s.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
  s.lineTo(-w / 2, -h / 2 + r); s.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
  return s;
}
function bentCard(w, h, r) {
  // a paper card bowed a little toward her (the middle further back than the edges she holds)
  const g = new THREE.ShapeGeometry(cardShape(w, h, r), 10);
  const pos = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i);
    pos.setZ(i, -0.012 * Math.cos(Math.PI * x / w));
    uv.setXY(i, x / w + 0.5, y / h + 0.5);
  }
  g.computeVertexNormals();
  return g;
}
const cardGroup = new THREE.Group();
const cardFace = new THREE.Mesh(bentCard(CARD_W, CARD_H, 0.014),
  new THREE.MeshBasicMaterial({ map: cardTexture, transparent: true, side: THREE.DoubleSide }));
// her outline: the same card a little bigger, dark, drawn behind (like the line round her body)
const cardLine = new THREE.Mesh(bentCard(CARD_W + 0.008, CARD_H + 0.008, 0.017),
  new THREE.MeshBasicMaterial({ color: 0x3a2a4a, transparent: true, side: THREE.DoubleSide }));
cardLine.position.z = -0.002;
cardGroup.add(cardLine, cardFace);
cardGroup.visible = false;
scene.add(cardGroup);

/** Sets the font for `text` (as big as fits, down to a size that can still be read from her box) and returns the
 *  text, cut short with "…" when even that size doesn't fit. */
function fitText(ctx, text, weight, size, maxW, least = 50) {
  const font = px => { ctx.font = `${weight} ${px}px "Nunito", "Segoe UI", "Noto Sans", sans-serif`; };
  for (; size > least; size -= 4) {
    font(size);
    if (ctx.measureText(text).width <= maxW) return text;
  }
  font(least);
  let cut = text;
  while (cut.length > 1 && ctx.measureText(cut + '…').width > maxW) cut = cut.slice(0, -1);
  return cut === text ? text : cut.trimEnd() + '…';
}
function drawCard() {
  const c = cardCanvas.getContext('2d'), W = cardCanvas.width, H = cardCanvas.height;
  c.clearRect(0, 0, W, H);
  c.fillStyle = '#fff6e8';                          // paper
  c.fillRect(0, 0, W, H);
  c.fillStyle = 'rgba(185, 163, 255, 0.35)';        // a pale stripe across the top, like an index card
  c.fillRect(0, 34, W, 10);
  if (!testCard) return;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = '#5b3fa0';                          // above her fingers (they hold the bottom edge)
  c.fillText(fitText(c, testCard.big, 800, 100, W - 70, 62), W / 2, H * 0.35);   // text only, never markup
  if (testCard.small) {
    c.fillStyle = '#2b2740';
    c.fillText(fitText(c, testCard.small, 700, 58, W - 140, 44), W / 2, H * 0.58);
  }
  // a little star doodle in the corner
  c.save();
  c.translate(W - 58, 78);
  c.rotate(0.2);
  c.fillStyle = '#ffb3d1';
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 11 : 26, a = -Math.PI / 2 + i * Math.PI / 5;
    c.lineTo(r * Math.cos(a), r * Math.sin(a));
  }
  c.closePath();
  c.fill();
  c.restore();
  cardTexture.needsUpdate = true;
}
drawCard();

const handL = new THREE.Vector3(), handR = new THREE.Vector3(), cardMid = new THREE.Vector3();
/** The card goes where her hands are, every frame: it stays in her grip whatever her arms do. */
function placeCard(up) {
  const both = up > 0.01 ? rig.where?.('leftHand') && rig.where?.('rightHand') : null;
  if (!both) { cardGroup.visible = false; return; }
  handL.fromArray(rig.where('leftHand'));
  handR.fromArray(rig.where('rightHand'));
  cardMid.addVectors(handL, handR).multiplyScalar(0.5);
  cardGroup.position.copy(cardMid);
  cardGroup.position.z += 0.02;                     // in front of her fingers, not through them
  if (HOSTED.hosted) {                              // face the host's camera from inside the stage it may have turned
    HOST.camera.getWorldQuaternion(cardGroup.quaternion);
    cardGroup.quaternion.premultiply(hostQ.copy(hostStageQ).invert());
  } else cardGroup.quaternion.copy(camera.quaternion);
  cardGroup.rotateZ(Math.atan2(handL.y - handR.y, handL.x - handR.x) * 0.6);   // tilted as her hands are
  cardGroup.translateY(CARD_H / 2 - 0.022);         // her fingers on its bottom edge: the card stands up above them
  cardGroup.scale.setScalar(0.6 + 0.4 * up);
  cardFace.material.opacity = cardLine.material.opacity = up;
  cardGroup.visible = true;
}

// ── her piano, while piano music plays (logic.mjs decides, piano.mjs builds and reaches; ui.set_piano) ──
// The piano is built the first time she plays, measured to her body. `atPiano` is whether she is at it now (told
// to, and standing on the floor); every change of it starts the stage over from where it was, so music stopping
// halfway through her sitting down makes her stand up from there, not jump.
let piano = null, pianoLook = null;                 // { model, layout } once built
const pianoIK = makeIK(THREE), notes = makeNotes(THREE, scene);
let atPiano = false, pianoSince = -99, pianoFrom = null;
const pianoV = { a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), d: new THREE.Vector3(),
                 e: new THREE.Vector3(), f: new THREE.Vector3(), x: new THREE.Vector3(1, 0, 0), q: new THREE.Quaternion() };
const pianoHands = {};                              // each hand's spring: { p (where the wrist is), v }
let lastPress = { L: 0, R: 0 };
function measureForPiano() {
  const at = name => new THREE.Vector3(...(rig.where(name) || [0, 0, 0]));
  const y0 = rig.root.position.y;
  const hip = at('leftUpperLeg'), knee = at('leftLowerLeg'), shoulder = at('leftUpperArm'), elbow = at('leftLowerArm');
  return { hip: hip.y - y0, thigh: hip.distanceTo(knee), shin: knee.y - y0, shoulder: shoulder.y - hip.y,
           upperArm: shoulder.distanceTo(elbow) };
}
function pianoStageNow() {
  const stage = pianoStage(t - pianoSince, atPiano);
  // started over halfway through: each part carries on from where it was
  if (pianoFrom) for (const k of Object.keys(stage)) stage[k] = atPiano ? pianoFrom[k] + (1 - pianoFrom[k]) * stage[k] : pianoFrom[k] * stage[k];
  return stage;
}

function deskStageNow() { return focusStage(t - focusSince, atDesk, focusFrom); }

// Reuse the same small icon meshes as her orbiting props; only one acknowledgement lives at a time.
const successIcons = new Map();
function showAcknowledgement(name) {
  if (!ACKNOWLEDGEMENTS.includes(name)) return;
  if (!successIcons.has(name)) {
    const group = new THREE.Group();
    if (name === 'timerSaved') group.add(makers.clock());
    else if (name === 'noteSaved') {
      const cover = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, 0.018), propMat(0x8871c9));
      const sheet = makers.note();
      sheet.scale.setScalar(0.85); sheet.position.z = 0.018;
      group.add(cover, sheet);
      group.userData.sheet = sheet;
    } else {
      group.add(new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.075, 0.01), propMat(0xf6f3ff)));
    }
    const check = new THREE.Line(new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-0.025, 0, 0.02), new THREE.Vector3(-0.008, -0.018, 0.02), new THREE.Vector3(0.03, 0.026, 0.02),
    ]), new THREE.LineBasicMaterial({ color: 0x83efb4, transparent: true }));
    check.position.set(0.045, -0.04, 0.02);
    group.add(check); group.visible = false; scene.add(group);
    successIcons.set(name, group);
  }
  acknowledgementNow = { name, start: t };
}

function moveAcknowledgement() {
  for (const group of successIcons.values()) group.visible = false;
  if (!acknowledgementNow) return;
  const a = acknowledgement(acknowledgementNow.name, t - acknowledgementNow.start);
  if (!a) { acknowledgementNow = null; return; }
  const group = successIcons.get(acknowledgementNow.name);
  group.visible = true;
  group.position.set(rig.root.position.x - 0.16, stageY + 0.88 + a.lift, 0.18);
  group.scale.setScalar(0.6 + 0.4 * a.shown);
  group.rotation.z = acknowledgementNow.name === 'noteSaved' ? 0.18 * (1 - a.shown) : 0;
  if (group.userData.sheet) group.userData.sheet.position.y = 0.045 * (1 - a.shown);
  group.traverse(obj => { if (obj.material) { obj.material.transparent = true; obj.material.opacity = a.shown; } });
}

// ── her umbrella, when rain is coming (Engines/Companion.py sends it; logic.mjs moves it) ──
let rainComing = false;
let beat = null, beatTold = -1e9, groove = null;      // the music's beat clock (bob to music), and when it was last reported
let umbrellaAt = -Infinity;                         // when she last brought it out (every 20 min at most)
const RIBS = 8, RIB_R = 0.2, APEX_Y = 0.31;      // a parasol for her size, and it stays inside her box
const umbrella = new THREE.Group();
const umbMats = [];
const umbMat = (o) => { const m = new THREE.MeshBasicMaterial({ transparent: true, ...o }); umbMats.push(m); return m; };
const canopyGeo = new THREE.BufferGeometry();
const canopyPos = new Float32Array(RIBS * 6 * 3 * 3);        // per panel: 6 triangles
const canopyCol = new Float32Array(canopyPos.length);
canopyGeo.setAttribute('position', new THREE.BufferAttribute(canopyPos, 3));
canopyGeo.setAttribute('color', new THREE.BufferAttribute(canopyCol, 3));
const PANEL = [new THREE.Color(0xffb3d1), new THREE.Color(0xc9a8ff)];
for (let i = 0; i < RIBS; i++) for (let v = 0; v < 18; v++) PANEL[i % 2].toArray(canopyCol, (i * 18 + v) * 3);
const canopyOut = new THREE.Mesh(canopyGeo, umbMat({ vertexColors: true, side: THREE.FrontSide }));
const canopyIn = new THREE.Mesh(canopyGeo, umbMat({ vertexColors: true, side: THREE.BackSide, color: 0x9d8cb0 }));
const linesGeo = new THREE.BufferGeometry();
const linesPos = new Float32Array(RIBS * 4 * 2 * 3);          // per rib: apex-half, half-tip, tip-scallop, scallop-next tip
linesGeo.setAttribute('position', new THREE.BufferAttribute(linesPos, 3));
const lines = new THREE.LineSegments(linesGeo, new THREE.LineBasicMaterial({ color: 0x3a2a4a, transparent: true }));
umbMats.push(lines.material);
const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.42, 8), umbMat({ color: 0x6b4fa0 }));
shaft.position.y = 0.14;
const tip = new THREE.Mesh(new THREE.ConeGeometry(0.006, 0.03, 8), umbMat({ color: 0xf6f3ff }));
tip.position.y = APEX_Y + 0.025;
const handle = new THREE.Mesh(new THREE.TorusGeometry(0.02, 0.0055, 8, 16, Math.PI), umbMat({ color: 0x6b4fa0 }));
handle.rotation.z = Math.PI;                        // the lower half of a ring: a J under her hand
handle.position.set(0.02, -0.07, 0);
umbrella.add(shaft, tip, handle, canopyOut, canopyIn, lines);
umbrella.visible = false;
scene.add(umbrella);

/** The canopy at `open` (0 closed against the shaft … 1 open, a little more as it snaps): ribs from the apex, a
 *  half-way ring bulging out a touch (a dome, not a cone), and a rim that dips between the rib tips (scallops). */
function shapeCanopy(open) {
  const a = 0.1 + 1.12 * Math.max(0, open);         // each rib's angle from hanging straight down
  const at = (r, ang, phi) => [r * Math.sin(ang) * Math.cos(phi), APEX_Y - r * Math.cos(ang), r * Math.sin(ang) * Math.sin(phi)];
  const apex = [0, APEX_Y, 0];
  let p = 0, l = 0;
  const put = (...vs) => { for (const v of vs) { canopyPos.set(v, p); p += 3; } };
  const line = (u, v) => { linesPos.set(u, l); linesPos.set(v, l + 3); l += 6; };
  for (let i = 0; i < RIBS; i++) {
    const f0 = 2 * Math.PI * i / RIBS, f1 = 2 * Math.PI * (i + 1) / RIBS, fm = (f0 + f1) / 2;
    const h0 = at(RIB_R / 2, a * 1.3, f0), h1 = at(RIB_R / 2, a * 1.3, f1), hm = at(RIB_R / 2 * 0.96, a * 1.27, fm);   // the dome
    const t0 = at(RIB_R, a, f0), t1 = at(RIB_R, a, f1), tm = at(RIB_R * 0.9, a * 0.94, fm);
    put(apex, h1, hm, apex, hm, h0);                // the top of the panel
    put(h0, hm, tm, h0, tm, t0, hm, h1, t1, hm, t1, tm);
    line(apex, h0); line(h0, t0); line(t0, tm); line(tm, t1);
  }
  canopyGeo.attributes.position.needsUpdate = true;
  linesGeo.attributes.position.needsUpdate = true;
  canopyGeo.computeBoundingSphere();
}
shapeCanopy(0);

const UP_Y = new THREE.Vector3(0, 1, 0), umbDir = new THREE.Vector3(), bodyTurn = new THREE.Quaternion(),
  spinQ = new THREE.Quaternion(), umbHand = new THREE.Vector3();
/** The umbrella in her right hand: the grip at her hand, the shaft along `dir` (in her body's frame, so it turns
 *  with her), turned `spin` about itself. */
function placeUmbrella(u) {
  const hand = u && u.shown > 0.01 ? rig.where?.('rightHand') : null;
  if (!hand) { umbrella.visible = false; return; }
  umbHand.fromArray(hand);
  rig.root.getWorldQuaternion(bodyTurn);
  umbDir.fromArray(u.dir).applyQuaternion(bodyTurn).normalize();
  umbrella.position.copy(umbHand);
  umbrella.quaternion.setFromUnitVectors(UP_Y, umbDir).multiply(spinQ.setFromAxisAngle(UP_Y, u.spin));
  umbrella.scale.setScalar(0.7 + 0.3 * u.shown);
  shapeCanopy(u.open);
  for (const m of umbMats) m.opacity = u.shown;
  umbrella.visible = true;
}

const ray = new THREE.Raycaster(), pointer = new THREE.Vector2(), spot = new THREE.Vector3();

function moveProps(dt) {
  const kinds = [...props.keys()];
  let hovered = null;
  pointer.set(told.lookX, told.lookY);
  ray.setFromCamera(pointer, camera);
  kinds.forEach((kind, i) => {
    const prop = props.get(kind);
    prop.shown = ease(prop.shown, prop.wanted ? 1 : 0, dt);
    if (!prop.wanted && prop.shown < 0.02) {
      ring.remove(prop.group);
      props.delete(kind);
      return;
    }
    const [x, y, z] = ringPosition(i, kinds.length, t, ringRadius);
    prop.group.position.set(x, y + 0.012 * Math.sin(t * 1.7 + i), z);
    prop.group.traverse(o => { if (o.material) o.material.opacity = prop.shown; });
    if (kind === 'dots') prop.group.children.forEach(d => { d.position.y = 0.014 * Math.sin(t * 5 - d.userData.phase * 0.9); });
    if (kind === 'clock') prop.group.children[3].rotation.z = -t * 1.2;
    prop.group.getWorldPosition(spot);
    const near = ray.ray.distanceToPoint(spot) < 0.075 && prop.wanted;
    if (near && (!hovered || spot.z > hovered.z)) hovered = { prop, z: spot.z };
    prop.near = near;
  });
  for (const prop of props.values()) {
    prop.scale = ease(prop.scale, hovered?.prop === prop ? 1.4 : 1, dt, 0.15);
    prop.group.scale.setScalar(prop.scale * (0.6 + 0.4 * prop.shown));
  }
  if (hovered && hovered.prop.caption) {
    hovered.prop.group.getWorldPosition(spot).project(camera);
    captionEl.textContent = hovered.prop.caption;         // text only, never markup
    captionEl.style.left = `${(spot.x + 1) / 2 * window.innerWidth}px`;
    captionEl.style.top = `${(1 - spot.y) / 2 * window.innerHeight}px`;
    captionEl.style.display = 'block';
  } else {
    captionEl.style.display = 'none';
  }
}

// ── one frame of her ──
const smooth01 = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);

function move(dt) {
  const asleep = resting(told.state, focusPhase);
  const pianoWanted = told.piano && sleepAllowsActivity(told.state);
  if (asleep && !wasAsleep) {
    restSince = t;
    if (doing && doing.cut == null) doing.cut = t;
    if (visit) visit.cut = t;
    if (hide) hide.early = true;
  }
  if (!asleep && wasAsleep) { waking = true; triggerMicroBlink(microExpr, t, 1, 0.14, 0.1); blinkAt = microExpr.blinkAt; blinkStrength = 1; }
  if (asleep) waking = false;
  wasAsleep = asleep;
  const getUp = wakeAction({ waking, seated: !!sit, perched: !!perched, jumping: !!jumping });
  if (getUp) begin(getUp);
  visitStep();
  if (waking && !sit && !perched && !jumping && !walk && now.ledge < 0.01) waking = false;
  const micOpen = props.get('mic')?.wanted === true;
  const state = avatarState(told.state, micOpen);
  if (state !== activeState) {
    previousState = activeState;
    activeState = state;
    activeSince = t;
    voiceActivity = 0;  // her outgoing voice mustn't become the listener's nod
    if (state === 'speaking') {
      turnNumber++;
      if (previousState === 'thinking') { triggerMicroBlink(microExpr, t, 0.72, 0.04, 0.28); blinkAt = microExpr.blinkAt; blinkStrength = 0.72; }
    }
  }
  const cue = turnCue(previousState, state, t - activeSince);
  if (t - tiredRead > 60) {
    const d = new Date();
    localHour = d.getHours() + d.getMinutes() / 60;
    [tired, tiredRead] = [tiredness(localHour), t];
    hourLight = lightingForHour(localHour);
    if (HOSTED.ownLights) applyLight(blendDesktopLight(hourLight, ambientNow));
  }
  if (HOSTED.ownLights && ambientTarget) {
    if (!ambientNow) {
      ambientNow = { ...ambientTarget };
      applyLight(blendDesktopLight(hourLight, ambientNow));
    } else {
      const k = 1 - Math.exp(-dt / 0.65);
      let movedLight = false;
      for (const ch of ['r', 'g', 'b', 'luma']) {
        const diff = ambientTarget[ch] - ambientNow[ch];
        if (Math.abs(diff) > 0.002) {
          ambientNow[ch] += diff * k;
          movedLight = true;
        }
      }
      if (movedLight) applyLight(blendDesktopLight(hourLight, ambientNow));
    }
  }
  idleClock += dt * (1 - TIRED.idleSlow * tired) * dyn.idleTempo;        // mood & tiredness shape breath/sway tempo
  const pose = poseFor(state), idle = idleMotion(idleClock);
  // after a longer walk, one fuller breath (over as soon as something happens)
  if (settledAt != null && (t - settledAt >= 2.8 || state !== 'idle' || told.engaged || carry || doing || walk || jumping || sit ||
                            perched || hide || visit || atPiano || atDesk)) settledAt = null;
  const settle = settleBreath(settledAt == null ? null : t - settledAt);
  const tap = carry ? {} : tapMotion(t - tappedAt, tapSide);   // you clicked her
  // with nothing going on she now and then does something of her own: while idle, and also while she is listening
  // but nobody is talking (an open microphone can mean a long wait). Never while thinking or speaking.
  // (and not while you're dealing with her: the text box open or a card up)
  // (the piano counts as busy: no walks or fidgets, and a walk under way stops)
  const waiting = !waking && !carry && !told.engaged && focusPhase !== 'work' && !(focus && deskStageNow().show > 0) && !pianoWanted && !(piano && pianoStageNow().show > 0) &&
                  (state === 'idle' || (state === 'listening' && told.mic < 0.012));
  thought = thoughtStep(thought, { state, free: waiting && !doing && !walk && !sit && !perched && !jumping && !hide && !visit }, dt);
  if (thought.fire) begin({ gesture: 'thoughtRelease', side: turnNumber % 2 ? 1 : -1 });
  // piano music: once she stands on the floor she goes to the piano (from a window she hops down first)
  const canWork = focusPhase === 'work' && !told.engaged && state === 'idle' &&
                  !walk && !jumping && !hide && !visit && !sit && !perched && now.ledge < 0.01 && !(piano && pianoStageNow().show > 0.001);
  if (focusPhase === 'work' && perched && !jumping) begin({ hopDown: true });
  if (canWork !== atDesk) {
    if (canWork && !focus) {
      const layout = pianoLayout(measureForPiano());
      focus = { layout, model: buildFocusDesk(THREE, layout) };
      scene.add(focus.model.group);
    }
    focusFrom = focus ? deskStageNow() : null;
    [atDesk, focusSince] = [canWork, t];
  }
  const desk = focus ? deskStageNow() : { show: 0, turn: 0, sit: 0, hands: 0 };
  if (breakStretchAt !== null && t >= breakStretchAt) {
    if (t > breakStretchAt + 8 || focusPhase !== 'break') breakStretchAt = null;
    else if (desk.show < 0.001 && !atPiano && state === 'idle' && !told.engaged && !walk && !jumping && !hide && !visit && !doing) {
      start('shoulderRoll');
      breakStretchAt = null;
    }
  }
  const canPlay = pianoWanted && focusPhase !== 'work' && desk.show < 0.001 && !walk && !jumping && !hide && !visit && !sit && !perched && now.ledge < 0.01;
  if (pianoWanted && perched && !jumping) begin({ hopDown: true });
  if (canPlay !== atPiano) {
    if (canPlay && !piano) {
      const layout = pianoLayout(window.ariaPianoFit = measureForPiano());
      window.ariaPianoLayout = layout;
      piano = { layout, model: buildPiano(THREE, layout, PIANO.keys) };
      scene.add(piano.model.group);
    }
    pianoFrom = piano ? pianoStageNow() : null;
    [atPiano, pianoSince] = [canPlay, t];
  }
  const stage = piano ? pianoStageNow() : { show: 0, turn: 0, sit: 0, hands: 0 };
  const perf = stage.show > 0 ? pianoPerformance(t, beat?.bpm && t - beatTold < 2 ? beatsAt(beat, t) : null) : null;
  if (!waiting) { idleSince = t; idleQuietFor = 0; idleFollowUp = null; }
  else idleQuietFor += dt;
  const settledCalm = Math.min(1, idleQuietFor / 180);

  // a fidget gives way quickly when something happens (and a non-spoken wave interrupted by speech yields smoothly too);
  // intentional sentence-level speech gestures (`doing.spoken`) play out unless locomotion or carrying interrupts them.
  if (doing && !doing.spoken && !waiting && (FIDGETS.includes(doing.name) || (doing.name === 'wave' && state === 'speaking')) && doing.cut == null) doing.cut = t;
  if (doing?.spoken && (walk || jumping || carry || hide || atDesk || atPiano) && doing.cut == null) doing.cut = t;
  if (doing && doing.cut == null && !detailFits(doing.name, { waiting, walk, sit, perched, jumping, hide, visit, carried: !!carry })) doing.cut = t;
  // crossed ankles fade out as soon as she isn't sitting on a window edge any more (hopping down, the seat gone,
  // picked up)
  if (['crossAnkles', 'ankleEase'].includes(doing?.name) && doing.cut == null && !crossFits({ perched, jumping: !!jumping, carried: !!carry })) doing.cut = t;
  // (broken off, it stays where it was then: she lets go of that, not of a gesture still going on)
  let act = doing ? gesture(doing.name, (doing.cut ?? t) - doing.start, doing.side, !!rig.hoodie) : null;
  // broken off, she lets go in order: eyes and head first, hands last (logic.mjs cutShort)
  if (act && doing.cut != null) act = cutShort(act, doing.name, t - doing.cut);
  if (doing && !act) {
    if (waiting && !asleep && doing.primary && doing.cut == null) {
      const fu = planIdleFollowUp(doing.name, { perched: !!perched, tired, settledCalm }, Math.random(), Math.random());
      if (fu) idleFollowUp = { at: t + fu.delay, act: fu.act };
    }
    doing = null;
  }

  // sitting on the floor: she gets up as soon as something happens
  if (sit && !waiting && sit.standAt == null) sit.standAt = t - sit.start;
  const legsOut = !!(rig.dressSit || sit?.dress);          // a full dress: legs out in front, never a kneel (shorts/hoodie: knees up)
  const seat = sit ? sitting(t - sit.start, sit.standAt, null, legsOut) : null;
  if (sit && !seat) {
    window.ariaTravel = [sit.id, 0, false];         // up again: her box is back where it was
    sit = null;
  }
  const settling = seat && seat.w > 0.001 && seat.w < 0.999;
  let base = seat ? sitPose(seat.w, pose, legsOut) : pose;

  idleNow = waiting;
  if (!waiting || doing || walk || settling || jumping || hide || visit || now.bob > 0.2 || (catching && catching.phase !== 'off')) idleAt = Math.max(idleAt, t + 2 + Math.random() * 3);
  else if (asleep && t - restSince > 1) {
    const action = sleepAction({ asleep, busy: !!(carry || told.engaged || !waiting || doing || walk || jumping || hide || visit || settling),
      seated: !!sit, perched: !!perched, canPerch: !!planPerch(seatsPx, 0.5, 60, 0.5),
      sinceRest: t - restSince, sinceDoze: t - dozeAt });
    if (action) begin(action);
  }
  if (activeDesktopAct) {
    const activeSurfNow = perched ? String(perched.on ?? 'window') : 'floor';
    const aborted = asleep || !waiting || !!carry || !!perched || !!jumping || !!hide || !!visit || activeSurfNow !== 'floor';
    const cmd = stepDesktopAction(activeDesktopAct, {
      herX: rig.root.position.x, t, walking: !!walk, doing: !!doing, interrupted: aborted,
    });
    if (cmd.lookAt != null) edgeGlance = { dir: cmd.lookAt >= rig.root.position.x ? 1 : -1, at: t, until: t + 0.6 };
    if (cmd.walkToX != null && !walk && !jumping && !sit && !hide && !perched) walkTo(cmd.walkToX);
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
  } else if (!asleep && waiting && !doing && !walk && !settling && !jumping && !hide && !visit && idleFollowUp && t >= idleFollowUp.at) {
    const queued = idleFollowUp;
    idleFollowUp = null;
    begin(queued.act, { followUp: true });
  } else if (!asleep && t >= idleAt) {
    const activeSurfNow = perched ? String(perched.on ?? 'window') : 'floor';
    const pickedDesktop = waiting && !sit && (desktopElements.windows.length || desktopElements.icons.length)
      ? pickDesktopInteraction({
          windows: desktopElements.windows, icons: desktopElements.icons,
          herX: rig.root.position.x, activeSurface: activeSurfNow,
          lastAt: lastDesktopAt, t, resting: asleep,
          minX: stageX - room.left, maxX: stageX + room.right, recentIds: recentDesktopIds,
        }, Math.random(), Math.random())
      : null;
    if (pickedDesktop) {
      activeDesktopAct = pickedDesktop;
      idleAt = t + 8;
    } else {
      begin(chooseIdle({ recent, idleFor: t - idleSince, seated: !!sit && sit.standAt == null,
                         seatedFor: sit ? t - sit.start : 0, perched: !!perched,
                         perchedFor: perched ? t - perched.since : 0,
                         canPerch: rig.canSit && seatsPx.length > 0,
                         canHide: rig.canSit && hideoutsPx.length > 0 && !hide,
                         canVisit: !!rig.node && !!planWindowVisit(hideoutsPx.map(e => ({ ...e, x: e.x / pxPerUnit })), room),
                         canCard: !!testCard && t - cardAt > 3600 && !!rig.where?.('leftHand'),
                         canUmbrella: rainComing && t - umbrellaAt > 1200 && !!rig.where?.('rightHand'),
                         tired, sinceDoze: t - dozeAt,
                         since: Object.fromEntries(Object.entries(doneAt).map(([k, at]) => [k, t - at])),
                         canCross: crossFits({ perched, jumping: !!jumping, carried: !!carry }) },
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
  if (walk?.trip && !waiting && !walk.cut && !walk.keep) {
    const leg = cutLeg(walk.leg, t - walk.start);
    if (leg !== walk.leg) [walk.leg, walk.peek] = [leg, false];
    walk.cut = true;
    walk.then = null;                               // and doesn't go on to jump up anywhere
  }
  const going = !walk ? null
    : walk.trip ? trip(t - walk.start, walk.leg, walk.side, walk.peek)
    : stroll(t - walk.start, strollReach, walk.side, walk.peek);
  // a walk just ended: after her pose is done, settle her feet with a small step instead of sliding both home
  const stoppedWalking = goingBefore && !going;
  goingBefore = !!going;
  if (stoppedWalking && !settleFeet) settleRequested = true;
  if (settleFeet && (going || jumping || carry || sit || perched || atPiano || atDesk || stage.show > 0.001 || desk.show > 0.001)) settleFeet = null;
  if (walk?.trip) {
    if (going) stageX = walk.base + going.x;
    window.ariaTravel = [walk.id, (stageX - walk.base) * pxPerUnit, !!going];
  }
  if (walk && !going) {
    if (walk.then != null) {
      const liveRise = resolveWalkJump(walk.then, walk.seatId, seatsPx, pxPerUnit, LEDGE_Y - boxBottom());
      if (liveRise != null) leap(liveRise, false, walk.corner, walk);   // arrived under the seat: up she goes
      else perchTarget = null;
    }
    const was = walk;
    walk = null;
    if (settles(was, t - was.start)) settledAt = t;
    if (waiting && !asleep && !was.cut && !was.then && !was.hide && !was.visit) {
      const activeSurf = perched ? String(perched.on ?? 'window') : 'floor';
      const nearProp = !!findNearbyProp(scenePropsList, rig.root.position.x, activeSurf, 0.24, t);
      const fu = planIdleFollowUp('stroll', { perched: !!perched, tired, settledCalm, nearProp }, Math.random(), Math.random());
      if (fu) idleFollowUp = { at: t + fu.delay, act: fu.act };
    }
    // The routine advances after the walk has completely turned back and settled.
    if (hide && was.hide === 'in') [hide.phase, hide.start] = hide.early ? ['peek', t - PEEK.length] : ['peek', t];
    else if (hide && was.hide === 'out') endHide();
  }
  if (visit && visit.cut == null) {
    const next = windowRoutineStep(visit.phase, t - visit.start, {
      walking: !!walk, gesturing: !!doing, seated: !!sit, restFor: visit.restFor, sitDown: visit.sitDown,
    });
    if (next) {
      visit.phase = next.phase; visit.start = t;
      if (next.action === 'walk') {
        const destination = visit.edge + visit.out * 0.23;
        if (Math.abs(destination - stageX) >= 0.025) { walkTo(destination, null); walk.visit = true; }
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
  const air = !jumping ? null : jumping.low ? edgeSit(t - jumping.start, jumping.dy) : jump(t - jumping.start, jumping.dy);
  if (jumping) {
    stageY = air ? jumping.base + air.y : jumping.base + jumping.dy;
    window.ariaTravel = [jumping.id, jumping.dx || 0, !!air, -(stageY - jumping.base) * pxPerUnit];
    if (!air) {
      perched = (jumping.low ? jumping.dy < 0 : jumping.dy > 0) ? { since: t, low: jumping.low, corner: jumping.corner || 0, on: perchTarget } : null;
      perchRestClock = 0;
      if (perched && waiting && !asleep) {
        const fu = planIdleFollowUp('perch', { perched: true, canCross: crossFits({ perched, jumping: false, carried: !!carry }), tired, settledCalm }, Math.random(), Math.random());
        if (fu) idleFollowUp = { at: t + fu.delay, act: fu.act };
      }
      // sitting down onto the taskbar's edge drops her fast: settle springs unseen (without resetting smoothed bones)
      if (perched?.low) (rig.resetSprings ? rig.resetSprings() : rig.reset?.());
      jumping = null;
    }
  }
  now.ledge = air ? air.ledge : ease(now.ledge, perched ? 1 : 0, dt, 0.4);
  if (!perched && now.ledge < 0.01) perchRestClock = 0;
  let perchRestNow = perched ? perchRest(perchRestClock, { corner: perched.corner }) : null;
  if (perched && !jumping && (!doing || perchRestNow.shifting)) {
    perchRestClock += dt;
    perchRestNow = perchRest(perchRestClock, { corner: perched.corner });
  }
  // carried: she swings on the way and her knees give as she is put down (standing free only)
  if (carry) carry.input = carryInput(carry.input, carry.at[0] / pxPerUnit, -carry.at[1] / pxPerUnit, t);
  held = ease(held, carry && !sit ? 1 : 0, dt, carry ? 0.22 : 0.26);
  sway = carrySwing(sway, carry ? carry.input.ax : 0, dt);
  const landing = !carry && !air && !perched && !sit && setDownAt != null ? setDown(t - setDownAt) : 0;
  const crouch = air ? air.crouch : landing;
  const airJump = air?.air || 0;
  const onEdge = now.ledge > 0.001 || crouch > 0.001 || airJump > 0.001;
  const perchLift = onEdge ? (base = perchPose(now.ledge, crouch, base, perchRestNow, airJump)).lift : 0;
  const steps = going && going.amount > 0 ? walkCycle(going.phase) : null;
  const seatStep = seat && seat.stepAmount > 0.001 ? walkCycle(seat.stepPhase) : null;
  rig.root.position.x = stageX + (going && !walk?.trip ? going.x : 0);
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
  const seatYaw = seat ? sit.side * SEAT_YAW * seat.turn : perchSide * PERCH_YAW * now.ledge;
  rig.root.rotation.y = (going ? going.yaw : seatYaw) + PIANO.yaw * Math.max(stage.turn, desk.turn);
  rig.root.position.x += pianoShift(stage) - 0.08 * desk.turn;
  // her body moves back (along the way she faces) as far as her folding legs reach forward, so her feet stay put
  if (seat) {
    rig.root.position.x += seat.back * Math.sin(seatYaw);
    // sitting down she moves back over her planted feet; her box (the camera and the overlay's window together,
    // so nothing moves on the screen) follows most of that, keeping all of her (hair included) in it
    const centre = 0.65 * seat.back * Math.sin(seatYaw);
    camera.position.x = ring.position.x = stageX + centre;
    window.ariaTravel = [sit.id, centre * pxPerUnit, true];
  }
  if (peeking) rig.root.position.x += peeking.shift;
  rig.root.position.z = seat ? seat.back * Math.cos(seatYaw) : 0;
  const facing = going ? Math.max(0.20, 1 - 0.76 * Math.abs(going.yaw)) : 1;    // side-on, keep light ambient gaze awareness without snapping sideways
  now.talk = ease(now.talk, state === 'speaking' ? Math.min(1, told.out * 5) : 0, dt, 0.18);
  const talking = now.talk > 0.01 ? talkMotion(t, now.talk, speech ? 0.3 : 1) : null;   // with her speech timeline the phrases move her arms: only a little twitch on top
  // what she is saying right now, from her voice's timeline of sounds (Engines/LipSync.py): her mouth takes its
  // shapes from it, and her head dips on the stressed syllables instead of nodding on a sine
  const saying = speech && state === 'speaking' ? performance.now() / 1000 - speech.start : null;
  const said = saying != null ? speechShapes(speech.segments, saying) : null;
  const laughing = laughMotion(saying != null && !walk && !jumping && !carry && !hide && !visit &&
    held < 0.01 && stage.show < 0.01 && desk.show < 0.01 ? speech.segments : null, saying);
  const spokenBeat = said ? speechBeat(speech.segments, saying) : 0;
  if (said && talking) talking.head = [0.3 * talking.head[0], talking.head[1], talking.head[2]];
  // music with a clear beat: she bobs along, standing, sitting or perched, but not on the move, mid-gesture,
  // behind a window or while she speaks; no report for 2 s (the music stopped, Aria quit) and it fades out
  const musicLive = !!(beat && beat.bpm > 0 && t - beatTold < 2);
  ambientBeat = ease(ambientBeat, musicLive && !asleep ? Math.min(1, 0.35 + beat.conf) : 0, dt, musicLive ? 0.55 : 0.4);
  const beatPhaseNow = musicLive ? beatsAt(beat, t) : 0;
  const grooving = told.state !== 'sleeping' && musicLive && state !== 'speaking' && !going && !jumping &&
                   !hide && desk.show < 0.001 && stage.show < 0.001 && !(act && !FIDGETS.includes(doing?.name));
  // she gets into it bit by bit (head, then shoulders, then body), and a song she was into stopping gets a "huh?"
  const free = !going && !jumping && !carry && !hide && !visit && !(act && doing?.cut == null) &&
               desk.show < 0.001 && stage.show < 0.001 && (state === 'idle' || state === 'listening');
  groove = grooveStep(groove, grooving, dt, !musicLive, free);
  now.bob = ease(now.bob, grooving ? Math.min(1, 0.4 + beat.conf) * groove.depth : 0, dt, grooving ? 0.6 : 0.3);
  const bobbing = now.bob > 0.01 && beat?.bpm ? bobMotion(beatPhaseNow, now.bob, beat.bpm, groove) : null;
  const huh = afterMusic(groove.after);
  // Standing free on the floor, her feet are what holds her up: her pelvis moves over them (weightOffset) and each
  // leg is solved back to where the foot already is (legs.mjs). So a weight shift, a breath or a small gesture
  // never skates her. Walking, sitting, perching, jumping, being carried or lifted, the piano and the desk have
  // their own fitted feet and release this (the release fades, so nothing pops). The built-in figure has no foot
  // bones, so it keeps its own feet, as before.
  const standing = !tuning && !settleFeet && !!rig.node?.('leftFoot') && !!rig.node?.('rightFoot') && feetOnFloor({
    walking: !!walk, seated: !!sit, perched: !!perched, jumping: !!jumping, carried: !!carry || held > 0.001,
    hiding: !!hide, visiting: !!visit, atPiano: atPiano || stage.show > 0.001, atDesk: atDesk || desk.show > 0.001,
    lifted: (act?.lift || 0) > 0.002 || now.ledge > 0.01, bobbing: !!bobbing,
  });
  footPlant = footPlantStep(footPlant, { standing, dt });
  const plantW = footPlant?.w || 0;
  // Walking & turning on the floor: solve both legs to world-space foot targets (`rig.root.position.x` already includes
  // `going.x` for both strolls and desktop trips) so planted boots stay 0 mm/frame locked without double-counting scroll.
  // Her walk is motion capture (Mixamo's "Female Normal Walk", motions/README.md), the way games do it: the clip
  // moves all of her while she walks straight, and code only layers on top (stride warping + leg IK so the clip's
  // feet land where her real steps go). Turning on the spot stays her coded stepping. window.ariaWalkAs = null
  // shows the coded walk alone, or 'catwalk' the other clip.
  const walkKey = window.ariaWalkAs === undefined ? 'walk' : window.ariaWalkAs;
  const clipLegs = !!(walkKey && rig.clipsReady && !tuning && rig.hasClip?.(walkKey) && going && !going.turnDir &&
                      !jumping && !carry && held < 0.001 && !hide && !visit && !peeking && stage.show < 0.001 &&
                      desk.show < 0.001 && !sit && !perched && rig.node?.('leftFoot') && rig.node?.('rightFoot'));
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
  const canWalkIK = (window.ariaFeetIK ?? WALK_FEET_IK) && !!(going && !tuning && !jumping && !carry && held < 0.001 && !sit && !perched &&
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
  walkStart(walk ? t - walk.start : 9, walk?.side || 1, walkStartNow);
  // a heel lift (gesture 'heelLift'): that ankle rises with the foot turned toes-down, so the toe stays on the floor
  const heel = act?.heel && footPlant?.targets ? act.heel : null;
  const heelW = heel ? Math.max(0, Math.min(1, act.weight || 0)) : 0;
  clipLiftApplied = 0;
  hipsDt = dt;
  if (walkIK) {
    // (under the walk clip, her hips sit where the clip's legs reach her floor: clipLift, measured below)
    clipLiftApplied = clipLift * clipMix;
    hipsTo('walk', walkIK.hipSway * (1 - clipMix) + (walkStartNow.hipShift || 0),
                        walkIK.hipDrop * (1 - clipMix) + clipLiftApplied + (walkStartNow.lift || 0), 0);
  } else if (going && !jumping && !carry && held < 0.001) {
    // With world-planted feet off (WALK_FEET_IK = false), keep lateral pelvic weight sway & start-anticipation shift
    // over the stepping legs (y stays 0 so boots never dip below the floor; steps.lift handles vertical bob).
    const swayX = (steps ? steps.hipOffset[0] * going.amount : 0) + (walkStartNow.hipShift || 0);
    hipsTo('step', swayX, 0, 0);
  } else if (settleFeet) {
    const mover = settleFeet.order[settleFeet.step];
    const u = Math.max(0, Math.min(1, (t - settleFeet.start - settleFeet.step * SETTLE_S) / SETTLE_S));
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

  // where she looks: the mouse; when it has been still a while, wherever her eyes wander; during some fidgets, there
  if (Math.abs(told.lookX - lastLook[0]) + Math.abs(told.lookY - lastLook[1]) > 0.03) {
    lastLook = [told.lookX, told.lookY];
    lookMovedAt = t;
  }
  const drifting = waiting && !walk && t - lookMovedAt > 5 && cue.attention === 0 && !(catching?.look > 0);
  now.wander = ease(now.wander, drifting ? 1 : 0, dt, drifting ? 1.2 : 0.25);
  const away = gazeWander(t, gazeOut);
  let lookX = told.lookX + (away[0] - told.lookX) * now.wander, lookY = told.lookY + (away[1] - told.lookY) * now.wander;
  if (noticing) { lookX += (noticing.x - lookX) * noticing.weight; lookY += (noticing.y - lookY) * noticing.weight; }
  if (visiting) { lookX += (visiting.look[0] - lookX) * visiting.weight; lookY += (visiting.look[1] - lookY) * visiting.weight; }
  if (huh.look) [lookX, lookY] = [lookX + huh.look[0], lookY + huh.look[1]];   // the music stopped: a glance up and aside
  // you're typing to her: she watches the box under her, looks back at you in a pause, glances aside in a long one
  const typing = typingAttention(typedAt == null ? null : t - typedAt, typingOpen && (state === 'idle' || state === 'listening'));
  now.typing = ease(now.typing, typing.lean, dt, typing.lean > now.typing ? 0.35 : 0.6);
  if (typing.down > 0) { lookX += (0 - lookX) * typing.down; lookY += (-0.85 - lookY) * typing.down; }
  if (typing.aside > 0) { lookX += (0.45 * typingSide - lookX) * typing.aside; lookY += (0.2 - lookY) * typing.aside; }
  if (desk.hands > 0.01) { lookX *= 1 - desk.hands; lookY += (-0.7 - lookY) * desk.hands; }
  if (stage.hands > 0.01) {                          // at the piano she looks down at her hands, or over at you
    const g = perf.glance;
    lookX += (0 - lookX) * stage.hands;
    lookY += (-0.8 * (1 - g) - lookY) * stage.hands;
  }
  cursorBreeze = cursorBreezeStep(cursorBreeze, undefined, undefined, false, t, dt);
  seatBalance = (perched && !asleep && !jumping) ? seatBalanceStep(seatBalance, null, t, dt) : seatBalanceStep(null, null, t, dt);
  if (edgeGlance && t >= edgeGlance.until) edgeGlance = null;
  if (edgeGlance && waiting && !walk && !hide && !visit) {
    const age = t - edgeGlance.at, w = smooth01(age / 0.14) * smooth01((edgeGlance.until - t) / 0.40);
    lookX += (0.72 * edgeGlance.dir - lookX) * 0.78 * w;
    lookY += 0.08 * w;
  }
  if (cursorBreeze.weight > 0.01 && !asleep) {
    lookX += cursorBreeze.lookX;
  }
  if (seatBalance.weight > 0.01 && perched && !asleep) {
    lookY += seatBalance.lookY;
  }
  if (act?.look) {
    const w = Math.min(1, act.weights?.head ?? act.weight);     // (her eyes go with her head when that leads)
    lookX += (act.look[0] - lookX) * w;
    lookY += (act.look[1] - lookY) * w;
  }

  // her eyes get there first, in small darts; her head turns after them and more slowly. A big jump of her gaze
  // comes with a blink, as in people (it hides the eyes snapping across)
  if (t < microExpr.blinkAt && lookBlink(now.eyes, [lookX, lookY], t - microExpr.lastBlink)) {
    blinkStrength = blinkStrengthFor(Math.hypot(lookX - now.eyes[0], lookY - now.eyes[1]));
    triggerMicroBlink(microExpr, t, blinkStrength, 0, 0.95);
    blinkAt = microExpr.blinkAt;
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
  // Hold through short gaps between syllables; let the whole gesture settle in silence.
  const voice = state === 'listening' ? told.mic * 10 : state === 'speaking' ? told.out * 5 : 0;
  voiceActivity = ease(voiceActivity, Math.max(0, Math.min(1, voice)), dt, voice > voiceActivity ? 0.18 : 0.8);
  const armsFreeFromGesture = !doing || (doing.spoken && ['nod', 'headShake', 'smile', 'sigh', 'shoulderRoll'].includes(doing.name));
  const bodyFree = !walk && !sit && !perched && !jumping && !hide && !visit && armsFreeFromGesture && !carry && held < 0.01 && stage.show < 0.01 && desk.show < 0.01;
  bodyFreeW = ease(bodyFreeW, bodyFree ? 1 : 0, dt, bodyFree ? 0.30 : 0.20);
  // Perched on a window edge she can still gesture naturally with one speaking hand while the other stays braced
  const canPhrase = bodyFree || (!!perched && !walk && !sit && !jumping && !hide && !visit && armsFreeFromGesture && !carry && held < 0.01 && stage.show < 0.01 && desk.show < 0.01);
  phraseW = ease(phraseW, canPhrase ? 1 : 0, dt, canPhrase ? 0.28 : 0.18);
  // listening, she nods (or tilts her head) when you pause after saying something
  listen = state === 'listening' ? listenStep(listen, told.mic, dt) : listenAway(listen, dt);
  // speaking with her voice's timeline, her arm moves with her phrases (phraseGesture) instead of on a clock
  const timed = !!speech && state === 'speaking';
  const active = bodyFree && !timed ? activeBody(state, t - activeSince, voiceActivity, turnNumber) : {};
  if (phrasing && state !== 'speaking' && phrasing.stopAt === Infinity) phrasing.stopAt = performance.now() / 1000 - phrasing.start;
  const phrase = phraseW > 0.005 && phrasing ? phraseGesture(phrasing.plan, performance.now() / 1000 - phrasing.start, phrasing.stopAt, { perched: !!perched }) : {};
  for (const [bone, v] of Object.entries((bodyFree || perched || seat) ? listenNod(listen) : {}))
    active[bone] = (active[bone] || [0, 0, 0]).map((x, i) => x + (v[i] || 0));
  const turnBones = (bodyFree || perched || seat) ? cue.bones : {};

  // at the piano: only standing on the floor (perched, sitting, walking or behind a window she comes to it later)
  const pianoBody_ = piano && stage.show > 0.001 ? pianoBody(stage, perf) : null;
  const deskBody = desk.show > 0.001 ? focusBody(desk, t) : null;
  const ack = acknowledgementNow ? acknowledgement(acknowledgementNow.name, t - acknowledgementNow.start) : null;

  if (moodCue && t - moodCue.start >= 3.2) moodCue = null;
  const moodAge = moodCue ? t - moodCue.start : 0;
  const mood = moodCue?.name || characterMood(state, doing?.name);
  const strength = moodCue ? smooth01(moodAge / 0.45) * (1 - smooth01((moodAge - 2.1) / 1.1))
    : state === 'thinking' ? 0.55 : Math.max(0, Math.min(0.75, act?.weight || 0));
  if (bodyCue && t - bodyCue.start >= 3.2) bodyCue = null;
  const bodyAge = bodyCue ? t - bodyCue.start : 0;
  const autoBody = state === 'thinking' ? null : bodyMoodFor({ state, gesture: doing?.name || act?.name, mood, tired });
  // A mood from Python (the voice's emotion, or the slow overall base) wins over the automatic guess while it lasts.
  const spokenMood = bodyMoodChoice(bodySayCue, bodyBaseCue, null, t);
  const sentenceMood = spokenMood?.from === 'sentence' ? spokenMood : null;
  const bodyName = sentenceMood?.name || bodyCue?.name || spokenMood?.name || autoBody;
  const bodyStrength = sentenceMood ? sentenceMood.strength
    : bodyCue ? smooth01(bodyAge / 0.45) * (1 - smooth01((bodyAge - 2.1) / 1.1))
    : spokenMood ? spokenMood.strength
    : autoBody ? (state === 'thinking' ? 0.45 : 1) : 0;
  const bodyAllowed = !jumping && !carry && held < 0.01 && !hide && !visit && stage.show < 0.001 && desk.show < 0.001;
  const body = bodyAllowed && bodyName
    ? bodyMood(bodyName, bodyStrength * (doing ? 0.25 : 1), { sitting: !!seat, perched: !!perched, walking: !!walk || !!going, bellSleeves: !!rig.dressSit, dressSit: !!rig.dressSit, legsOut, hoodie: !!rig.hoodie, t }, bodyOut)
    : bodyMood('', 0, {}, bodyOut);
  const accent = characterAccent(mood, strength);
  const explicitBodyName = sentenceMood?.name || bodyCue?.name || spokenMood?.name || null;
  const explicitBodyStrength = sentenceMood ? sentenceMood.strength
    : bodyCue ? smooth01(bodyAge / 0.45) * (1 - smooth01((bodyAge - 2.1) / 1.1))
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
  const language = (bodyFree || perched || seat) ? bodyLanguage({ state, mood, strength, tired, beat: spokenBeat, activity: voiceActivity, t }, languageOut) : languageOut;
  speechOnset(phrasing ? t - phrasing.start : 9, speechStartNow);

  // Under all of it, motion clips (motions.mjs, vrmrig.mjs setMotion), each where it fits:
  // - sitting still on the floor: the sitting clips on her body above the hips (her legs keep the pose fitted to the
  //   floor). Perched on a window edge she keeps her own fitted LEDGE pose, idle motion and leg swing so her hands stay
  //   resting cleanly on her thighs without the clip's torso slouch pushing them into her chest.
  // - walking: Mixamo's female walk under her, run by her own steps (going.phase) so its stride keeps pace with how
  //   fast she moves; her coded walk cycle fades out by the same amount. Standing still: the standing clip (`stand`).
  // Jumping, sitting down or getting up, being carried, peeking, the piano and the desk are poses fitted to where
  // she is: no clip. A clip fades in slowly and gives way fast.
  const ready = rig.clipsReady && !tuning;
  const unheld = !jumping && !carry && held < 0.001 && !hide && !visit && !peeking && stage.show < 0.001 && desk.show < 0.001;
  const seated = unheld && !walk && !perched && !!(seat && seat.w > 0.999 && seat.standAt == null);
  // Standing stays her own coded motion: Quaternius Idle_Loop tucks her hands behind her oversized hoodie.
  const standingClip = false;
  const airJumpW = jumping ? jumpClipWeight(air) : 0;   // (in the air only: the crouch, the tuck and the landing are fitted poses)
  const danceWant = !walk && !going && !perched && !seat && !carry && !hide && !visit && doing?.name === 'dance' ? Math.max(0, Math.min(1, act?.weight || 0)) : 0;
  sitClipW = crossfadeStep(sitCf, ready && seated ? 1 : 0, dt, 0.75, 0.42);
  standClipW = crossfadeStep(standCf, ready && standingClip ? 1 : 0, dt, 0.55, 0.22);
  jumpClipW = crossfadeStep(jumpCf, ready && !carry && airJumpW > 0.01 ? airJumpW : 0, dt, 0.14, 0.22);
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
    ['dance', doing?.name === 'dance' ? t - doing.start : clipClock, danceClipW, 'dance'],
  ]);

  const torsoWalk = going && !going.turnDir ? walkTorsoPolish(going.phase, going.amount, walkClipW) : null;

  const follow = 1 - Math.exp(-dt / (FOLLOW_S * dyn.followScale));
  const dangled = perched ? dangle(t, perched.corner, perchRestNow) : held > 0.001 ? carryPose(held, sway.a * held) : {};
  // Organic breathing and slow asymmetric weight shifts while sitting on the floor or perched on a window edge
  const sitIdleW = perched && !air ? now.ledge : (seat ? seat.w : 0);
  const sitIdle = sitIdleW > 0.01 ? seatedIdle(idleClock, { perched: !!perched, dress: legsOut }) : null;
  const perchTalkCalm = perched ? Math.min(0.60, 0.55 * now.talk) : 0;
  // The sitting clip turns her head and chest aside on its own. On the floor, the moods that place both hands
  // (body.ik) own her upper body instead, so her face stays toward you; explicit moods also soften the clip's turn.
  const moodUpper = !!seat && !!body.ik;
  exactBones.clear();
  for (const name of BONES) {
    const cur = now.bones[name], want = base.bones[name], out = [0, 0, 0, 0];
    // sitting, perching, walking and settle steps follow leg IK/FK tightly (0.02 s) so thigh, knee and foot pitch
    // stay phase-locked together without low-pass smear causing ankle wobble or floor clipping
    const exact = (seat || onEdge || !!walkIK || clipMix > 0.001 || !!settleFeet || (!!going && !walk?.trip && !walkClipW)) && LEGS.has(name);
    if (exact) exactBones.add(name);
    const hipGround = (seat || onEdge) && name === 'hips' ? 0.22 : 1;
    const idleScale = walkingIdleScale(name, going ? going.amount : 0) * hipGround * (1 - 0.8 * standClipW) * (sitIdleW > 0.01 && /^(spine|chest|neck|head|leftShoulder|rightShoulder)$/.test(name) ? (1 - 0.55 * sitIdleW) : 1);
    const talkScale = going && /Arm|Hand/.test(name) ? 0.35 : 1;
    const bodyBoneScale = perched && !air && (name === 'leftShoulder' || name === 'rightShoulder') ? 0.20 : 1;
    for (let i = 0; i < 4; i++) {
      cur[i] = exact ? want[i] : ease(cur[i], want[i], dt, poseTransitionTime(state, previousState, name));
      let bb = (body.bones[name]?.[i] || 0) * bodyBoneScale;
      if (perched && !air && i === 0 && (name === 'spine' || name === 'chest') && bb < 0) bb *= 0.25;
      activeBones[name][i] = ease(activeBones[name][i], (active[name]?.[i] || 0) + (turnBones[name]?.[i] || 0) +
        bb + (phrase.bones?.[name]?.[i] || 0) * phraseW +
        ((bodyFree || perched || seat) ? (language.bones[name]?.[i] || 0) : 0) +
        (bodyFree ? (accent.bones[name]?.[i] || 0) : 0) +
        (walkStartNow.bones[name]?.[i] || 0) + (speechStartNow.bones[name]?.[i] || 0), dt, state === 'listening' ? 0.2 : 0.3);
      out[i] = cur[i] + activeBones[name][i] + (visiting?.bones[name]?.[i] || 0) + (exact && (onEdge || i === 0) ? 0 : (idle[name]?.[i] || 0) * idleScale * (i === 0 && BREATHING.has(name) ? settle.idle : 1)) + (talking?.[name]?.[i] || 0) * talkScale + (POCKET.bones[name]?.[i] || 0) * Math.min(pocketW.left, pocketW.right) +
               (exact ? 0 : bobbing?.[name]?.[i] || 0) + (huh[name]?.[i] || 0) + (settle.bones[name]?.[i] || 0) + (tap.bones?.[name]?.[i] || 0);
      if (sitIdle?.[name]) out[i] += (sitIdle[name][i] || 0) * sitIdleW;
      if (act?.adds?.[name]) {
        const dozeSitDamp = seat && doing?.name === 'doze' && (name === 'spine' || name === 'chest') ? 0.40 : 1;
        out[i] += (act.adds[name][i] || 0) * Math.max(0, act.addWeight ?? act.weight) * dozeSitDamp;
      }
      if (perched && !air) {
        const calm = Math.max(perchTalkCalm, Math.min(1, (act?.calm || 0) * Math.max(0, act?.weight || 0)));
        out[i] += (dangled[name]?.[i] || 0) * now.ledge * (1 - calm);
      }
      else if (!perched) out[i] += dangled[name]?.[i] || 0;          // carried (already weighted by how far she's held)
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
      const armTarget = !visit && !jumping && !carry && !hide && !walk && !doing ? body.arms?.[name] : null;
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
        out[0] += cursorBreeze.headPitch + seatBalance.headPitch;
        out[1] += cursorBreeze.headYaw + seatBalance.headYaw;
        out[2] += cursorBreeze.headTilt;
      }
    } else if (name === 'neck') {
      out[0] += -aimChain.neck[1] * 0.062 * facing + 0.02 * spokenBeat;
      out[1] += aimChain.neck[0] * 0.115 * facing - 0.25 * seatYaw;
      out[2] += aimChain.neck[0] * 0.016 * facing;
      if (going) out[1] += 0.2 * going.ahead - Math.sign(going.yaw) * 0.3 * going.glance;
    } else if (name === 'leftUpperArm' && seatBalance.armOut > 0.001) {
      out[2] += seatBalance.armOut;
      out[0] -= seatBalance.armOut * 0.35;
    } else if (name === 'rightUpperArm' && seatBalance.armOut > 0.001) {
      out[2] -= seatBalance.armOut;
      out[0] -= seatBalance.armOut * 0.35;
    } else if (name === 'leftShoulder' && !asleep) {
      out[2] += cursorBreeze.shoulderHitch;
    } else if (name === 'rightShoulder' && !asleep) {
      out[2] -= cursorBreeze.shoulderHitch;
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
      if (!asleep) out[2] += cursorBreeze.leanZ + seatBalance.leanZ * 0.65;
    } else if (name === 'spine') {
      out[0] += -aimChain.torso[1] * 0.016 * facing + lean[0] * (1 - 0.80 * walkClipW) + (seat ? seat.lean : 0) + (air ? air.lean : 0) + (going ? 0.04 * going.peek : 0) + seatBalance.leanX;
      out[1] += aimChain.torso[0] * 0.030 * facing;
      out[2] += seatBalance.leanZ;
    } else if (name === 'rightFoot' && perched && !air && ambientBeat > 0.12 &&
               !perchRestNow?.value && doing?.name !== 'crossAnkles' && doing?.name !== 'ankleEase') {
      out[0] += 0.045 * ambientBeat * Math.max(0, Math.sin(Math.PI * beatPhaseNow));
    }
    // Her pose, the idle movement, walking and talking are small angles that add up. A gesture is different: it
    // says where a bone should BE, so it is blended in as a rotation (the short way round, by its weight) and not
    // by mixing the angle numbers, which swings a turned arm through places no arm goes.
    for (let i = 0; i < 3; i++) out[i] += laughing.bones[name]?.[i] || 0;
    if (peeking?.bones[name]) for (let i = 0; i < 3; i++) out[i] += peeking.bones[name][i];
    if (heel && name === `${heel.side}Foot`) out[0] += heel.angle * heelW;      // (IK keeps the world angle: toes down)
    if (tuning?.[name]) { rig.setBone(name, withinLimits(name, tuning[name]), null, 0, 1); continue; }
    // peeking, a wave uses her waving right arm only so her balance arm keeps clearing her tilted thigh
    let target = peeking && !(doing?.name === 'wave' ? /^right(Shoulder|UpperArm|LowerArm|Hand)$/.test(name) : /Shoulder|Arm|Hand/.test(name)) ? null : act?.bones[name];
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
  if (tuning?.upperChest) {
    rig.setBone('upperChest', withinLimits('upperChest', tuning.upperChest), null, 0, 1);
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
  let squash = jumping ? jumpSquash(t - jumping.start, jumping.dy) : null;
  if (!squash && doing?.name === 'hop' && doing.cut == null) {
    const ht = t - doing.start;
    const pre = ht < 0.18 ? smooth01(ht / 0.14) * (1 - smooth01((ht - 0.14) / 0.04)) : 0;
    const stretch = ht >= 0.16 && ht < 0.35 ? smooth01((ht - 0.16) / 0.07) * (1 - smooth01((ht - 0.24) / 0.11)) : 0;
    const land = ht >= 0.42 && ht < 0.65 ? smooth01((ht - 0.42) / 0.05) * (1 - smooth01((ht - 0.47) / 0.18)) : 0;
    const upS = 1 - 0.04 * pre + 0.045 * stretch - 0.055 * land;
    const sideS = 1 + 0.022 * pre - 0.022 * stretch + 0.03 * land;
    squash = { side: sideS, up: upS };
  }
  rig.root.scale.set(squash?.side ?? 1, squash?.up ?? 1, squash?.side ?? 1);
  // A mood may place her arms against her own body (crossed over her chest, hands on her knees). Its targets are
  // points in her own frame, solved now that her root is where it belongs; a real gesture wins, and an idle fidget
  // gives way, as the coded arm pose does.
  const moodIk = !tuning && !walk && !going && !jumping && !carry && !hide && !visit && body.armWeight > 0.001 &&
    (!doing || FIDGETS.includes(doing.name)) ? body.ik : null;
  // On the floor with her legs out, the dress sit also needs hands on her thighs; the clothing pose alone would put
  // them in her lap between her knees. The measured base sits under a mood's own IK, which blends over it.
  // knees up (no dress): her hands rest around her shins (rig.kneeHandIK), easing in/out smoothly as she folds
  const wantSeatIK = !tuningIK && seat ? smooth01((seat.w - 0.32) / 0.58) : 0;
  seatHandW = ease(seatHandW, wantSeatIK, dt, 0.28);
  const seatIk = seatHandW > 0.002 && seat ? (legsOut ? rig.dressHandIK?.() : rig.kneeHandIK?.()) ?? null : null;
  // Perched on a window edge: place her hands from her real hip/thigh/knee joints (bracing on the ledge beside
  // her hips, or resting loosely on her thighs while her legs stay calm), starting softly as she settles on landing
  // and yielding smoothly on hop-down, per-side fidgets or speaking hand phrases.
  const landingOnEdge = !!(jumping && !jumping.low && jumping.dy > 0 && (t - jumping.start) >= jumpLength(jumping.dy) - JUMP_LAND);
  const pushingOffEdge = !!(jumping && !jumping.low && jumping.dy < 0 && (t - jumping.start) < JUMP_PREP * 0.55);
  const rawLedgeIK = !tuning && !tuningIK && !walk && !going && (!jumping || landingOnEdge || pushingOffEdge) && !carry && held < 0.01 && !hide && !visit && !seat && (!!perched || landingOnEdge || pushingOffEdge) ? now.ledge : 0;
  const wantLedgeIK = seatBalance.weight > 0.12 ? rawLedgeIK * (1 - 0.55 * seatBalance.weight) : rawLedgeIK;
  const armNeed = perchArmWeights(wantLedgeIK, act, perched && phraseW > 0.05 ? phrase : null);
  for (const side of ['left', 'right']) {
    const w = armNeed[side];
    perchHandW[side] = ease(perchHandW[side], w, dt, w > perchHandW[side] ? 0.36 : 0.14);
  }
  const ledgeIk = !tuningIK && (perchHandW.left > 0.001 || perchHandW.right > 0.001) ? rig.ledgeHandIK?.(perchRestNow, LEDGE_Y) ?? null : null;
  // Shared bone-measured face contact IK ('chin', 'mouth', 'temple'): tracks her real head bone so intentional face
  // touches land ON the surface (0-1.5 cm, zero penetration) even when she tilts, nods, breathes, or sits on a ledge.
  const wantThinkFace = !tuning && !tuningIK && !walk && !going && !jumping && !carry && !hide && !visit && !seat && !perched && !doing && state === 'thinking' ? 1 : 0;
  thinkFaceW = ease(thinkFaceW, wantThinkFace, dt, wantThinkFace > thinkFaceW ? 0.45 : 0.35);
  let faceIk = null, faceIkW = 0;
  if (!tuning && !tuningIK && !walk && !going && !jumping && !carry && !hide && !visit && rig.faceHandIK) {
    if (act?.faceIk && act.faceIk.weight > 0.001) {
      faceIk = rig.faceHandIK(act.faceIk.kind, act.faceIk.side, act.faceIk.sweep || 0);
      faceIkW = Math.min(1, act.faceIk.weight);
    } else if (body.faceIk && !seat && !perched && (!doing || FIDGETS.includes(doing.name))) {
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
  const wantPocket = !tuningIK && standingClip && standClipW > 0.3 && (!faceIk || POCKET.oneHand.has(doing?.name)) ?
    pocketWanted({ standing: true, hoodie: !!rig.hoodie, state, doing: doing?.name, side: doing?.side, moodArms: body.armWeight }) : { left: 0, right: 0 };
  for (const side of ['left', 'right'])
    pocketW[side] = ease(pocketW[side], wantPocket[side], dt, wantPocket[side] > pocketW[side] ? 0.5 : 0.22);
  const pocketAll = Math.max(pocketW.left, pocketW.right);
  const pocketIk = pocketAll > 0.002 ? rig.pocketHandIK?.(window.ariaPocket || POCKET.fit) ?? null : null;
  rig.setGuardFree?.(pocketW);                      // ({ left, right })
  if (tuningIK) {
    rig.root.updateMatrixWorld(true);
    for (const side of ['left', 'right']) {
      const spec = tuningIK[side];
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
  if (footPlant && footPlant.wait <= 0 && !footPlant.targets) {   // settled: this is where her feet are
    rig.root.updateMatrixWorld(true);
    footPlant.targets = {};
    for (const side of ['left', 'right']) {
      // the stance the file was modelled in, not the clip's wide mannequin stance: her feet are put there once and
      // the clip's hips sway over them
      const rest = rig.footRest?.(side);
      const foot = rig.node?.(`${side}Foot`);
      if (rest) footPlant.targets[side] = rig.root.localToWorld(rest.clone());
      else if (foot) footPlant.targets[side] = foot.getWorldPosition(new THREE.Vector3());
    }
    if (!Object.keys(footPlant.targets).length) footPlant = null;
  }
  // The walk has stopped: one foot, then the other, lifts and steps to its resting spot (a real step, not a slide).
  if (settleRequested) {
    settleRequested = false;
    if (!jumping && !carry && held < 0.001 && !atPiano && !atDesk && stage.show < 0.001 && desk.show < 0.001 && rig.node && rig.footRest) {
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
        settleFeet = { start: t, step: 0, order: far };
        footPlant = null;
      } else {
        footPlant = { w: 1, wait: 0, targets: { left: new THREE.Vector3(...settleTo.left), right: new THREE.Vector3(...settleTo.right) } };
      }
    } else {
      lastWalkFoot.left = lastWalkFoot.right = null;
    }
  }
  if (settleFeet) {
    for (const side of ['left', 'right']) {
      const idx = settleFeet.order.indexOf(side);
      let at, pitch = 0;
      if (idx < 0 || idx < settleFeet.step) at = settleTo[side];
      else if (idx > settleFeet.step) at = settleFrom[side];
      else {
        const u = (t - settleFeet.start - settleFeet.step * SETTLE_S) / SETTLE_S;
        if (u >= 1) { settleFeet.step++; at = settleTo[side]; }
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
    if (settleFeet.step >= settleFeet.order.length) {
      footPlant = { w: 1, wait: 0, targets: { left: new THREE.Vector3(...settleTo.left), right: new THREE.Vector3(...settleTo.right) } };
      settleFeet = null;
    }
  }
  const blinkSlow = blinkSlowFactor(tired, state === 'listening') * dyn.blinkSlowScale;    // mood & tiredness shape blink cadence
  // a gesture that decides her eyes (nodding off) has them to itself: no blink of her own until it is over
  const holdOpenUntil = (act?.ownBlinks && doing) ? doing.start + GESTURES[doing.name] + 0.4 : null;
  let jumpPrepW = 0, jumpAirW = airJump, jumpLandW = 0;
  if (jumping && !jumping.low) {
    const jt = t - jumping.start, jLen = jumpLength(jumping.dy);
    jumpPrepW = jt < JUMP_PREP ? crouch : 0;
    jumpLandW = jt >= jLen - JUMP_LAND ? crouch : 0;
  } else if (doing?.name === 'hop' && doing.cut == null) {
    const ht = t - doing.start;
    jumpPrepW = ht < 0.18 ? smooth01(ht / 0.14) : 0;
    jumpAirW = ht >= 0.18 && ht < 0.42 ? Math.sin(Math.PI * (ht - 0.18) / 0.24) : 0;
    jumpLandW = ht >= 0.42 && ht < 0.68 ? Math.sin(Math.PI * (ht - 0.42) / 0.26) : 0;
  }
  const shut = act?.eyes ? Math.max(0, Math.min(1, act.eyes * act.weight)) : 0;       // a yawn shuts her eyes
  // Sleeping settled on the floor or a window edge: eyelids close peacefully instead of staring wide-eyed
  const wantSleepShut = asleep && ((seat && seat.w > 0.6) || perched) ? 1 : 0;
  now.sleepShut = ease(now.sleepShut || 0, wantSleepShut, dt, wantSleepShut ? 0.85 : 0.30);
  const carrySurprise = held > 0.2 ? Math.min(0.45, Math.max(0, Math.abs(sway.a) - 0.10) * 2.2) : 0;
  now.surprised = ease(now.surprised, doing?.name === 'hop' ? 1 : Math.max(0, (act?.face?.surprised || 0) * Math.min(1, act?.weight || 0),
                                                                         catching?.face.surprised || 0, tap.face?.surprised || 0, carrySurprise,
                                                                         asleep ? 0 : (cursorBreeze.surprised || 0), asleep ? 0 : (seatBalance.surprised || 0)), dt, 0.12);
  microCtx.t = t; microCtx.state = state; microCtx.blinkSlow = blinkSlow; microCtx.holdOpenUntil = holdOpenUntil;
  microCtx.asleep = asleep; microCtx.tired = tired;
  microCtx.angry = expressionNow.angry; microCtx.sad = expressionNow.sad; microCtx.surprised = Math.max(now.surprised, expressionNow.surprised);
  microCtx.shock = expressionNow.shock; microCtx.effort = expressionNow.effort;
  microCtx.turnDir = going?.turnDir || 0; microCtx.turnU = going?.turnU || 0; microCtx.headYawV = now.lookV[0];
  microCtx.jumpPrep = jumpPrepW; microCtx.jumpAir = jumpAirW; microCtx.jumpLand = jumpLandW; microCtx.jumpDy = jumping?.dy || 0;
  microCtx.talk = now.talk; microCtx.speechBeat = said ? spokenBeat : 0;
  microExpressionStep(microExpr, microCtx, dt);
  blinkAt = microExpr.blinkAt; lastBlink = microExpr.lastBlink; blinkStrength = microExpr.strength;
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
  now.relaxed = ease(now.relaxed, Math.max(pose.expressions.relaxed || 0, microExpr.baseMood, (act?.face?.relaxed || 0) * expressionWeight,
                                           0.48 * now.sleepShut, perf ? 0.7 * perf.dreamy * stage.hands : 0), dt);
  // Smiles follow recognizable gestures, not the loudness of a potentially serious reply.
  const smile = doing?.name === 'wave' ? 0.5 : Math.max((act?.face?.happy || 0) * expressionWeight, peeking?.face.happy || 0,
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
  eyeX += typingEyeStep(typingKeys, typedAt == null ? null : t - typedAt) * typing.down;
  rig.look(eyeX, eyeY);
  // her hands: what her pose, her seat and a gesture each want of them, laid over hands hanging relaxed. They get
  // there a little after her arms do (her arms follow within a few frames): fingers are the last thing to settle
  if (Object.keys(pose.hands).length) now.poseHands = pose.hands;
  now.posed = ease(now.posed, Object.keys(pose.hands).length ? 1 : 0, dt, 0.4);
  handLayers[0][0] = now.poseHands; handLayers[0][1] = now.posed;
  handLayers[1][0] = legsOut ? SIT_DRESS_HANDS : SIT_HANDS;     handLayers[1][1] = seat ? seat.w : 0;
  handLayers[2][0] = perchHands(perchRestNow, perchHandsNow); handLayers[2][1] = now.ledge * 0.85;
  handMeaning(meaningHand, { state, mood: bodyName || mood, strength, tired, beat: spokenBeat, perched: !!perched, sitting: !!seat });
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
  const doingName = doing?.name || act?.name;
  clearNow.left = clearNow.right = 0;
  if (state === 'thinking') clearNow.right = 1;                         // the chin hand: don't fan across her face
  if (doingName === 'yawn') clearNow.left = clearNow.right = 1;          // hands over her mouth
  for (const side of ['left', 'right']) {
    springStep(dragNow[side], dragVel[side], handDrag(rig.handMotion?.(side) || 0), dt, 2.6, 0.55, dragPair);
    dragNow[side] = dragPair[0]; dragVel[side] = dragPair[1];
  }
  handPose(t, handLayers, { talk: now.talk, swing: steps ? swingNow : null, drag: dragNow, clear: clearNow }, handTarget, curlScratch);
  for (const side of ['left', 'right']) {
    const h = now.hands[side], want = tuning?.hands?.[side] || handTarget[side];
    fingerLife(t, side, fingerLifeNow[side]);
    for (let f = 0; f < 4; f++) {
      h.curl[f] = want.curl[f];
      for (let j = 0; j < 3; j++) {
        const k = f * 3 + j;
        const base = want.joints ? (want.joints[k] ?? want.curl[f]) : want.curl[f] * JOINT_SHAPE[j];
        // near her face/chest the joints settle without overshooting, so they cannot push in
        springStep(h.joints[k], fingerVel[side][k], base + fingerLifeNow[side][k], dt, 2.4 - 0.2 * j, clearNow[side] ? 1 : 0.68, springPair);
        h.joints[k] = springPair[0];
        fingerVel[side][k] = springPair[1];
      }
    }
    h.spread = ease(h.spread, want.spread, dt, 0.25);
    h.thumb = ease(h.thumb, want.thumb, dt, 0.25);
  }
  rig.setFingers?.(now.hands);
  const happyEyes = Math.max(
    laughing.happy * 0.9,
    doing?.name === 'wave' ? 0.50 * (act?.weight || 0) : 0,
    doing?.name === 'swayHum' ? 0.45 * (act?.weight || 0) : 0,
    (act?.face?.happy || 0) * (act?.weight || 0) * 0.65,
    explicitBodyName === 'excited' ? 0.55 * explicitBodyStrength : 0,
    dyn.happyEyesBoost,
  );
  const smirkSide = (tapSide * (turnNumber % 2 ? 1 : -1)) < 0 ? -1 : 1;
  rig.setFaceContext?.(state === 'speaking' ? now.talk : 0, tired, t - tappedAt < 0.22 ? 1 : 0, tapSide,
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
    const at = pointerPx && [stageX + pointerPx.x / pxPerUnit, stageY + boxBottom() + pointerPx.y / pxPerUnit];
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
    const free = !asleep && idleNow && !doing && !walk && !sit && !perched && !jumping && !hide && !visit && !carry && held < 0.01 &&
                 desk.show < 0.001 && stage.show < 0.001 && state === 'idle';
    catching = catchStep(catching, { near, free, moved: t - pointerMovedAt < 0.12 }, dt);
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
  const lerpYaw = (a, b, u) => a + ((((b - a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI) * u;
  if (clipMix <= 0.001) {
    footLock.left = { locked: false }; footLock.right = { locked: false };
    footLockSeeded = false;
    if (!going && !sit && !perched && !jumping && !carry && held < 0.001 && rig.node?.('hips')) {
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
  } else if (footPlant?.targets && footPlant.w > 0.001) {
    if (heel && footPlant.targets[heel.side]) {
      heelAim.left.copy(footPlant.targets.left);
      heelAim.right.copy(footPlant.targets.right);
      heelAim[heel.side].y += heel.plant * heelW;      // the ankle comes up as the heel does
      feetIK.plant(rig, heelAim, footPlant.w, ['left', 'right'], null, { softLimit: true });
    } else if (footPlant.w * (1 - standClipW) > 0.001) {
      // (the standing clip's own legs hold her up: its feet stay put, pinning them to her modelled stance bent her knees)
      feetIK.plant(rig, footPlant.targets, footPlant.w * (1 - standClipW), ['left', 'right'], null, { softLimit: true });
    }
  }
  const draft = breeze(t, breezeNow);
  const carryDrag = held > 0.005 ? sway.a * 1.4 + sway.v * 0.3 : 0;
  let bodyYawDelta = prevBodyYaw == null ? 0 : rig.root.rotation.y - prevBodyYaw;
  while (bodyYawDelta > Math.PI) bodyYawDelta -= 2 * Math.PI;
  while (bodyYawDelta < -Math.PI) bodyYawDelta += 2 * Math.PI;
  prevBodyYaw = rig.root.rotation.y;
  const bodyYawV = Math.max(-4, Math.min(4, bodyYawDelta / Math.max(dt, 1e-3)));
  hairSway(draft, now.lookV[0], hairNow, carryDrag, bodyYawV, liftSpeed);
  if (cursorBreeze.weight > 0.01 && !asleep) hairNow[0] += cursorBreeze.breezeX;
  rig.setBreeze?.(hairNow);
  const tuftBias = tuftMoodBias({
    mood: explicitBodyName || bodyName || mood || ((act?.face?.curious || 0) * (act?.weight || 0) > 0.35 ? 'curious' : ''),
    strength: explicitBodyName ? explicitBodyStrength : bodyName ? bodyStrength : strength,
    tired,
    startled: doing?.name === 'brace' || (t - startledAt < 0.9) || Math.max(act?.face?.shock || 0, act?.face?.effort || 0) * (act?.weight || 0) > 0.35,
    breeze: asleep ? 0 : cursorBreeze.weight,
  });
  rig.setTufts?.(tuftBias, hairNow);
  const hipV = Math.max(-2, Math.min(2, (now.bones.hips[2] - prevHipZ) / Math.max(dt, 1e-3)));
  prevHipZ = now.bones.hips[2];
  clothSway(hipV, going ? going.amount : 0, walk?.side || 0, clothNow, carryDrag);
  clothNow[0] += 0.35 * draft[0];                     // the same draft, much softer on the skirt
  clothNow[1] += 0.35 * draft[1];
  rig.setCloth?.(clothNow);
  playPiano(stage, perf, dt);                       // (before update: a VRM takes its pose from the bones there)
  focus?.model.update(rig, desk, t, stageY, now.hands, localHour);
  // Hands vs her body: if a wrist is inside her head, chest or hip volume and the pose is not an intentional touch,
  // push it just outside with the arm IK. Conservative on purpose: only a clear overlap moves, and thinking/yawn/
  // hair/sleeve touches, visiting, carrying, sitting, the piano and the desk opt out.
  const clearAllowed = !tuning && !sit && !perched && !carry && !jumping && !atPiano && !atDesk && !visiting && !act?.ik &&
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
  rig.smoothBones?.(SMOOTH_BONES, dt, follow, MAX_JOINT_SPEED, exactBones, clipMix > 0.001 || walkIK ? { ...tuning, ...CLIP_LEGS } : tuning);
  edgeDrape = easeToward(edgeDrape, perched && !jumping ? 1 : 0, dt);   // settles as she lands, lifts as she hops down
  const tailDangle = perched && !air ? ((dangled.leftLowerLeg?.[0] || 0) - (dangled.rightLowerLeg?.[0] || 0)) * 0.5 : 0;
  const tailMoodName = explicitBodyName || bodyName || mood || '';
  const tailMoodW = explicitBodyName ? explicitBodyStrength : bodyName ? bodyStrength : strength;
  tailPose(tailState, {
    t,
    state: told.state === 'sleeping' ? 'sleeping' : state,
    mood: tailMoodName,
    moodStrength: tailMoodW,
    asleep: wasAsleep || told.state === 'sleeping',
    dozing: doing?.name === 'doze',
    sitting: seat ? seat.w : 0,
    sitSide: sit?.side ?? 1,
    perched: now.ledge,
    perchSide,
    dangleLeg: tailDangle,
    walking: going ? going.amount : 0,
    walkPhase: going?.phase ?? 0,
    hipYaw: now.bones.hips[1],
    hopAge: doing?.name === 'hop' && doing.cut == null ? t - doing.start : null,
    liftSpeed,
    bob: now.bob,
    ambientBob: ambientBeat,
    beatPhase: beatPhaseNow,
    talk: now.talk,
    spokenBeat,
    held,
    carrySway: sway.a,
    gesture: doing?.name || '',
    gestureW: act?.weight || 0,
    gestureSide: doing?.side ?? 1,
  }, dt, tailOut);
  rig.setTail?.(tailOut);
  rig.update(dt, liftSpeed, Math.max(seat?.w ?? 0, edgeDrape), stageY);
  const vfxSpot = (dx = 0.14, dy = 0.88) => {
    const h = rig.where?.('head');
    return h ? [h[0] + dx, h[1] + 0.08, h[2] + 0.08] : [rig.root.position.x + dx, stageY + Math.max(0, now.lift) + dy, rig.root.position.z + 0.08];
  };
  if (running) {
    if (catching?.phase === 'escape') animeVfx.spawn('curious', vfxSpot(0.14 * (catchSide === 'left' ? 1 : -1), 0.86), { cooldown: 4.0, now: t });
    if (groove.after != null && groove.after >= 0.45 && groove.after < 0.65) animeVfx.spawn('curious', vfxSpot(0.14, 0.88), { cooldown: 4.0, now: t });
    if (laughing.happy > 0.65) animeVfx.spawn('happy', vfxSpot(0.14, 0.88), { cooldown: 2.2, now: t });
    if ((asleep && ((seat && seat.w > 0.85) || perched)) || (doing?.name === 'doze' && t - doing.start > 1.2 && t - doing.start < 2.4)) {
      animeVfx.spawn('sleepy', vfxSpot(0.12, 0.82), { life: 1.9, rise: 0.17, size: 0.068, cooldown: 3.6, now: t });
    }
    if (acknowledgementNow?.name === 'taskDone' && t - acknowledgementNow.start < 0.25) {
      animeVfx.spawn('happy', vfxSpot(-0.14, 0.88), { cooldown: 2.0, now: t });
    }
    if ((doing?.name === 'swayHum' && doing.cut == null) || now.bob > 0.35) {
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
      hidden: !!hide && !!coverRect,
      ledgeY: LEDGE_Y,
    }),
  );
  cozyProps.update(
    dt, t, rig.root.position.x, stageY, rig.root.position.z, sit?.side ?? 1,
    cozyFloorPropState({
      sitW: seat ? seat.w : 0,
      dress: legsOut,
      asleep: wasAsleep || told.state === 'sleeping',
      tired,
      hour: localHour,
      atPiano: atPiano || stage.show > 0.001,
      atDesk: atDesk || desk.show > 0.001,
      perched: !!perched || now.ledge > 0.05,
      carried: !!carry || held > 0.05,
    }),
  );
  // Physical interaction with books/props on her current surface (floor, window edge, or app table)
  const activeSurface = perched ? String(perched.on ?? 'window') : 'floor';
  const herVx = dt > 1e-4 ? (rig.root.position.x - prevPropHerX) / dt : 0;
  prevPropHerX = rig.root.position.x;
  if (pendingPropNudge && t >= pendingPropNudge.at) {
    nudgeSceneProp(scenePropsList, pendingPropNudge.id, pendingPropNudge.dir, 0.44, t);
    pendingPropNudge = null;
  }
  if (waiting && !activeDesktopAct && !doing && !walk && !sit && !jumping && !hide && !visit && scenePropsList.length && t - lastPropPushAt > 14) {
    const nearby = findNearbyProp(scenePropsList, rig.root.position.x, activeSurface, 0.24, t);
    if (nearby) {
      const dir = nearby.x >= rig.root.position.x ? 1 : -1;
      lastPropPushAt = t;
      start('pushBook', dir);
      pendingPropNudge = { id: nearby.id, dir, at: t + 0.55 };
    } else {
      const crooked = findCrookedProp(scenePropsList, rig.root.position.x, activeSurface, 0.34, t);
      if (crooked) {
        const dir = crooked.homeX >= crooked.x ? 1 : -1;
        lastPropPushAt = t;
        start('pushBook', dir);
        pendingPropNudge = { id: crooked.id, dir, at: t + 0.55 };
      }
    }
  }
  const propEv = stepSceneProps(scenePropsList, {
    dt, t, herX: rig.root.position.x, herVx, herSurface: activeSurface, herSpeed: going ? going.speed : 0,
  });
  if (propEv.length) window.ariaPropEvents = [...window.ariaPropEvents.slice(-16), ...propEv];
  scenePropsView.sync(scenePropsList, stageY, LEDGE_Y, activeSurface, t);
  placeCard(doing?.name === 'showCard' && act ? Math.min(act.card ?? 0, act.weight) : 0);   // cut short: it goes down with her hands
  // cut short: it folds as it fades, going down with her arm
  placeUmbrella(doing?.name === 'umbrella' && act ? { ...act.umbrella, shown: Math.min(act.umbrella.shown, act.weight),
                                                        open: act.umbrella.open * act.weight ** 2 } : null);
  moveProps(dt);
  moveAcknowledgement();
}

/** The piano and her hands on it, after the rest of her is posed: the piano grows in where she sits, her arms
 *  reach the keys the performance chooses (IK), the keys under her fingers go down and notes float up. */
function playPiano(stage, perf, dt) {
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
      const mix = (side, hand) => mixHand(now.hands[side], { curl: curl(hand), spread: 0.4, thumb: 0.7 }, stage.hands);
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

/** How far she moves sideways while she plays: the piano reaches out to one side (the way she turns) and her box is
 *  narrow, so the two of them are centred together. */
function pianoShift(stage) { return -Math.sign(PIANO.yaw) * 0.14 * stage.turn; }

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
  timer = setTimeout(() => { timer = 0; if (running) raf = requestAnimationFrame(frame); }, Math.max(0, due - now));
}

function frame() {
  if (!running) return;
  const time = performance.now();
  window.ariaFrames = (window.ariaFrames || 0) + 1;   // (frames drawn: tools/avatar_look.py can measure her frame rate)
  const dt = Math.min(0.1, last ? (time - last) / 1000 : 1 / FPS);
  last = time;
  nextFrame();                                      // (before drawing: an error in this frame doesn't stop her)
  t += dt;
  move(dt);
  drawScene(camera);
  if (!reported && !waitingForModel) {
    reported = true;
    window.ariaStatus = 'ready';
  }
}

/** Walk (across the screen, the overlay's window going along) until her middle is at stage x `x`; `tag` marks
 *  the walk as part of hiding ('in' or 'out'). A walk out is never cut short. */
function walkTo(x, tag) {
  const d = x - stageX;
  if (Math.abs(d) < 0.02) {
    walk = { start: t, side: 1, leg: 0, trip: true, base: stageX, id: ++tripId, cut: true, hide: tag, keep: true };
    return;
  }
  walk = { start: t, side: Math.sign(d), leg: legLength(Math.abs(d)), peek: false, trip: true, base: stageX,
           id: ++tripId, cut: false, hide: tag, keep: tag === 'out' };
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
  coverRect = null;
  applyClip();
}

// What of her box shows (clip.mjs): inside an app only its window (keepRect), never what covers her (coverRect).
let keepRect = null, coverRect = null;
function applyClip() {
  canvas.style.clipPath = clipPath(window.innerWidth, window.innerHeight, keepRect, coverRect);
}

/** Jump `dy` units up onto a window (or down off it, negative). */
/** The companion asked her over to a window (the app you just switched to): off the window she sits on, or up from
 *  the floor, then she walks under it and jumps up onto its top edge. Given up after a while, or when that window
 *  has no edge she can sit on (maximized, covered, too close to the top of the screen). */
function visitStep() {
  if (!wantVisit) return;
  if (t > wantVisit.until || wasAsleep) { wantVisit = null; return; }
  if (jumping || walk || hide || visit || carry || held > 0.01) return;      // let what she's doing finish
  if (perched) {
    if (perched.on === wantVisit.id) wantVisit = null;                       // there already
    else begin({ hopDown: true });
    return;
  }
  if (sit) { if (sit.standAt == null) begin({ stand: true }); return; }
  if (!seatsPx.some(s => s.id === wantVisit.id)) return;                     // (its edge may show up in a moment)
  const id = wantVisit.id;
  wantVisit = null;
  begin({ perch: true, only: id });
}

function leap(dy, low = false, corner = 0, fromWalk = null) {
  if (jumping || Math.abs(dy) < 0.05) return;
  jumping = { start: t, dy, base: stageY, id: fromWalk ? fromWalk.id : ++tripId,
              dx: fromWalk ? (stageX - fromWalk.base) * pxPerUnit : 0, low, corner };
  if (low ? dy < 0 : dy > 0) perchSide = Math.random() < 0.5 ? -1 : 1;
}

/** Where the window's top edge has to be, in units above her feet, for her to sit on it: her box's bottom is
 *  this far below her feet (the camera sees a little below the floor). */
function boxBottom() { return 0.54 - Math.tan(camera.fov * Math.PI / 360) * camera.position.z; }

function start(name, side = 1, primary = false) {
  if (!detailFits(name, { walk, sit, perched, jumping, hide, visit, carried: !!carry })) return;
  if (name === 'hop' && (perched || jumping)) return;   // no hopping on top of a window
  if (name === 'crossAnkles' && !crossFits({ perched, jumping: !!jumping, carried: !!carry })) return;   // only on a window's edge
  if (name === 'hop' && sit) {                      // she can't hop sitting down: she gets up instead
    if (sit.standAt == null) sit.standAt = t - sit.start;
    return;
  }
  if (GESTURES[name]) doing = { name, start: t, side, primary };
}

/** Something of her own (from chooseIdle): { gesture, side } | { stroll: ±1, peek } | { sit } | { stand }. */
function begin(act, { followUp = false } = {}) {
  // In a full dress she never sits on the floor (the skirt can't lie right): she sits on a window's edge instead,
  // legs hanging down, or stays standing when there is no window to sit on.
  if (act.sit && rig.dressSit) act = floorSitInDress(!!planPerch(seatsPx, 0.5, 60, 0.5));
  // At the bottom of the screen her feet are a little above the taskbar, so sitting "on the floor" there floated
  // over whatever app was behind her. She sits down onto the taskbar's top edge instead (legs behind it).
  else if (act.sit && seatsPx.some(s => s.low)) act = { perch: true, only: 'low' };
  let name = act.gesture;
  if (act.gesture) start(act.gesture, act.side, !followUp);
  if (act.gesture === 'showCard') cardAt = t;
  if (act.gesture === 'doze') dozeAt = t;
  if (act.gesture === 'umbrella') umbrellaAt = t;
  else if (act.windowVisit && !sit && !walk && !perched && !jumping && !hide && !visit && rig.node) {
    const plan = planWindowVisit(hideoutsPx.map(e => ({ ...e, x: e.x / pxPerUnit })), room, Math.random(), lastVisitedWindow);
    if (plan) {
      visit = { id: plan.id, out: plan.out, edge: stageX + plan.x, phase: 'notice', start: t, cut: null,
                restFor: 12 + Math.random() * 8, sitDown: rig.canSit && !rig.dressSit && Math.random() < 0.4 };
      lastVisitedWindow = plan.id;
      name = 'windowVisit';
    }
  }
  else if (act.perch && !sit && !walk && !perched && !jumping && !hide && rig.canSit) {
    // the nearest window she can sit on: walk under the spot, then jump up onto it
    // (`only`: the companion asked her onto that window, the one you just switched to)
    if (!HOSTED.hosted && (boxSize || window.innerHeight)) resize();
    const seatOff = LEDGE_Y - boxBottom();
    const pool = act.only === 'low' ? seatsPx.filter(s => s.low) : act.only != null ? seatsPx.filter(s => s.id === act.only) : seatsPx;
    const margin = Math.max(18, Math.min(60, Math.round(0.11 * pxPerUnit)));
    const plan = planPerch(pool, Math.random(), margin, act.corner ? 0 : Math.random(), (seatOff + 0.05) * pxPerUnit);
    perchTarget = plan?.id ?? null;
    if (plan) {
      const rise = -plan.y / pxPerUnit - seatOff;
      if (plan.y > 0) leap(rise, true);              // the bottom panel's edge, just below her feet
      else if (rise <= 0.05) { perchTarget = null; } // too low to jump up onto (would play a hop-down from standing)
      else if (Math.abs(plan.dx) < 20) leap(rise, false, plan.corner || 0);
      else walk = { start: t, side: Math.sign(plan.dx), leg: legLength(Math.abs(plan.dx) / pxPerUnit), peek: false,
                    trip: true, base: stageX, id: ++tripId, cut: false, then: rise, corner: plan.corner || 0,
                    seatId: plan.id ?? null };
      if (plan.y > 0 || rise > 0.05) name = 'perch';
    }
  } else if (act.hide && !sit && !walk && !perched && !jumping && !hide && rig.canSit) {
    const plan = planHide(hideoutsPx.map(e => ({ ...e, x: e.x / pxPerUnit })), Math.random());
    if (plan) {
      hideBehind(plan.id, (plan.dx + plan.out * PEEK.inset) * pxPerUnit, plan.out);
      name = 'hide';
    }
  } else if (act.hopDown && perched && !jumping) {
    if (perched.low) leap(-floorPx / pxPerUnit, true);   // up from the panel's edge (her floor is above her)
    else leap(-Math.max(0.06, floorPx / pxPerUnit));
    name = 'hopDown';
  } else if (act.stroll && !sit && !perched && !jumping && !hide) {
    // across the screen when the overlay has said how much room there is; otherwise a stroll in her box
    const plan = act.inBox ? null : planTrip(room, Math.random(), Math.random());
    if (plan) walk = { start: t, ...plan, trip: true, base: stageX, id: ++tripId, cut: false };
    else if (strollReach > 0.02) walk = { start: t, side: act.stroll, peek: !!act.peek };
    if (walk) name = 'stroll';
  }
  else if (act.sit && !sit && !walk && !hide && !perched && rig.canSit) [sit, name] = [{ start: t, standAt: null, side: act.side || 1, id: ++tripId }, 'sit'];
  else if (act.stand && sit && sit.standAt == null) [sit.standAt, name] = [t - sit.start, 'standUp'];
  if (name) recent = [name, ...recent].slice(0, 3);
  if (name && name in GESTURES || name === 'perch' || name === 'hide' || name === 'windowVisit') doneAt[name] = t;   // (only real moves: a made-up name from act() isn't kept)
  const calmPad = Math.min(3.0, idleQuietFor / 60);
  idleAt = t + (sit ? 9 + Math.random() * 10 : 5 + calmPad + Math.random() * 7);
}

window.aria = {
  /** Pin bones to these angles ({ name: [x, y, z, twist] }) until called again without them: for fitting a pose.
   *  `hands: { left, right }` pins a hand's shape ({ curl: [4], spread, thumb }, logic.mjs HANDS) the same way.
   *  The second argument pins hand targets instead ({ side: { at: [x, y, z], pole: [x, y, z] } }, her own frame). */
  tune(bones, ik = null) { tuning = bones || null; tuningIK = ik || null; },
  drapeInfo() { return rig.drapeInfo?.(); },
  handIK() { return rig.dressHandIK?.(); },
  /** How many pixels of screen there are beside her box, to the left and to the right: room for walking about. */
  setBox(w, h) {
    boxSize = Number.isFinite(+w) && Number.isFinite(+h) && +w > 0 && +h > 0 ? [+w, +h] : null;
    if (!HOSTED.hosted) resize();
  },
  boxHeight() { return HOSTED.hosted ? 400 : boxSize?.[1] || window.innerHeight || 400; },
  setRoom(left, right) { room = { left: Math.max(0, +left || 0) / pxPerUnit, right: Math.max(0, +right || 0) / pxPerUnit }; },
  /** Someone is dragging her window: a trip under way ends where she is. */
  /** Her window is being dragged and is now at screen pixels `x`, `y`; `carried(null)` when she is put down. */
  carried(x, y) {
    if (x == null || !Number.isFinite(+x) || !Number.isFinite(+y)) {
      if (carry && held > 0.3) setDownAt = t;        // (a short nudge is no landing)
      carry = null;
      return;
    }
    if (!carry) {
      carry = { at: [+x, +y], input: null };
      setDownAt = null;                             // picked up again straight away: no landing in the air
      if (walk && !walk.trip) walk = null;          // a stroll in her box ends: her feet are off the floor
    }
    carry.at = [+x, +y];
  },
  stopTrip() {
    if (walk?.trip) window.ariaTravel = [walk.id, (stageX - walk.base) * pxPerUnit, false];
    if (jumping) window.ariaTravel = [jumping.id, 0, false, -(stageY - jumping.base) * pxPerUnit];
    [walk, jumping, perched] = [null, null, null];    // picked up or stepped in/out: she stands where she's put
    perchRestClock = 0;
    if (typeof sit !== 'undefined') sit = null;
    if (typeof wantVisit !== 'undefined') wantVisit = null;
    if (typeof idleFollowUp !== 'undefined') idleFollowUp = null;
    if (typeof footPlant !== 'undefined') footPlant = null;
    if (typeof settleFeet !== 'undefined') settleFeet = null;
    if (typeof now !== 'undefined') now.ledge = 0;
    if (typeof edgeDrape !== 'undefined') edgeDrape = 0;
    if (hide) endHide();
    if (visit) visit.cut = t;
    if (typeof rig !== 'undefined') rig.resetSprings?.();
  },
  /** Where she could sit on top of other windows ([{ x, half, y }] pixels from the middle of the bottom of her
   *  box) and how far below her box the floor is (pixels). */
  setSeats(list, floor) {
    seatsPx = Array.isArray(list) ? list.filter(s => [s?.x, s?.half, s?.y].every(Number.isFinite)) : [];
    floorPx = Number.isFinite(+floor) ? +floor : 0;   // (negative: her floor is above her, sitting on the panel)
    const dir = trackWindowEdges(knownWindowIds, seatsPx, hideoutsPx);
    if (dir && !wasAsleep) edgeGlance = { dir, at: t, until: t + 0.85 };
  },
  /** The side edges of windows she could go behind: [{ id, x (pixels from the middle of her box), out }]. */
  setHideouts(list) {
    hideoutsPx = Array.isArray(list) ? list.filter(e => Number.isFinite(e?.x) && (e.out === 1 || e.out === -1)) : [];
    const dir = trackWindowEdges(knownWindowIds, seatsPx, hideoutsPx);
    if (dir && !wasAsleep) edgeGlance = { dir, at: t, until: t + 0.85 };
    if (visit && visit.cut == null) {
      const edge = hideoutsPx.find(e => e.id === visit.id && e.out === visit.out);
      // A moved, closed or covered window is no longer a reliable hand target.
      if (!edge || Math.abs(stageX + edge.x / pxPerUnit - visit.edge) > 0.12) {
        visit.cut = t;
        if (walk?.visit && !walk.cut) { walk.leg = cutLeg(walk.leg, t - walk.start); walk.cut = true; }
      }
    }
  },
  /** A window was opened or raised over her ({ id, left, right }: its edges in pixels from the middle of her box):
   *  she is behind it, walks to the nearer edge and peeks out. */
  hiddenBy(win) {
    if (!sleepAllowsActivity(told.state) || !win || !idleNow || hide || sit || perched || jumping || walk || visit || !rig.canSit) return;
    const left = Math.abs(win.left) <= Math.abs(win.right);
    hideBehind(win.id, left ? win.left : win.right, left ? -1 : 1);
  },
  /** A window just came up right beside her (-1: on the left of the screen, 1: on the right): she flinches away
   *  from it and looks at it, standing about with nothing else going on. */
  startle(side) {
    const busy = !!(doing || walk || jumping || hide || visit || sit || perched || carry || atDesk || atPiano);
    if (!sleepAllowsActivity(told.state) || !mayStartle({ idle: idleNow, busy, sinceLast: t - startledAt })) return false;
    startledAt = t;
    start('brace', side < 0 ? 1 : -1);              // (on your left is on her right)
    const h = rig.where?.('head');
    animeVfx.spawn('surprise', h ? [h[0] + (side < 0 ? 0.14 : -0.14), h[1] + 0.09, h[2] + 0.08] : [rig.root.position.x, stageY + 0.90, 0.08], { cooldown: 1.5, now: t });
    return true;
  },
  /** The part of her box an app covers ({ left, top, right, bottom } in pixels of her box) is not drawn; null:
   *  all of her is. */
  setCover(rect) {
    const ok = hide && rect && [rect.left, rect.top, rect.right, rect.bottom].every(Number.isFinite);
    coverRect = ok ? { left: +rect.left, top: +rect.top, right: +rect.right, bottom: +rect.bottom } : null;
    applyClip();
  },
  /** Inside an app: only the part of her box within its window shows ({left, top, right, bottom} in her box's
   *  pixels); null: all of her again. */
  setClip(rect) {
    const ok = rect && [rect.left, rect.top, rect.right, rect.bottom].every(Number.isFinite);
    keepRect = ok ? { left: +rect.left, top: +rect.top, right: +rect.right, bottom: +rect.bottom } : null;
    applyClip();
  },
  /** The app she was behind went away (closed, minimized, moved off her): she stops where she is. */
  unhide() {
    if (!hide) return;
    if (walk?.hide) walk.hide = null;               // a walk under way just ends there
    endHide();
  },
  /** The window she sits on went away (closed, covered, made full-size): she hops down. */
  seatJolt(dx, dy, lost) {
    if (!perched || wasAsleep || jumping) return;
    seatBalance = seatBalanceStep(seatBalance, { dx: +dx || 0, dy: +dy || 0, lost: !!lost }, t, 1 / 60);
    if (seatBalance.justTriggered && (lost || Math.hypot(dx || 0, dy || 0) >= 45)) {
      triggerMicroBlink(microExpr, t, 0.72, 0.02, 0.45);
      blinkAt = microExpr.blinkAt; blinkStrength = microExpr.strength;
    }
  },
  dropDown() { if (perched && !jumping) begin({ hopDown: true }); },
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
    if (t - tappedAt < TAP.every) return;
    [tappedAt, tapSide] = [t, Math.random() < 0.5 ? -1 : 1];
    triggerMicroBlink(microExpr, t, 0.95, 0, 0.15);
    blinkAt = microExpr.blinkAt;
    idleFollowUp = null;
    idleQuietFor = 0;
  },
  /** Where the mouse pointer is: pixels from the middle of the bottom of her box (y up), and whether it moved
   *  (the pointer itself, not her box moving under it). */
  setPointer(x, y, moved) {
    pointerPx = Number.isFinite(+x) && Number.isFinite(+y) ? { x: +x, y: +y } : null;
    if (moved) pointerMovedAt = t;
    const h = rig.where?.('head');
    const headX = h ? h[0] - stageX : 0;
    const headY = h ? h[1] - (stageY + boxBottom()) : 0.85;
    cursorBreeze = cursorBreezeStep(cursorBreeze, pointerPx ? pointerPx.x / pxPerUnit : null,
      pointerPx ? pointerPx.y / pxPerUnit : null, !!moved, t, 1 / 60, headX, headY);
    if (cursorBreeze.justTriggered && !wasAsleep) {
      triggerMicroBlink(microExpr, t, 0.72, 0.02, 0.45);
      blinkAt = microExpr.blinkAt; blinkStrength = microExpr.strength;
    }
  },
  /** The text box opened or closed (opening, nothing is typed yet). */
  setTyping(open) {
    if (!!open !== typingOpen) [typingOpen, typedAt, typingKeys] = [!!open, null, 0];
  },
  /** A key typed in the text box (what, she isn't told). */
  typed() {
    if (typedAt == null || t - typedAt > 3) typingSide = Math.random() < 0.5 ? -1 : 1;   // which way she glances, this pause
    typingKeys = typingKeyCount(typingKeys, typedAt == null ? null : t - typedAt);
    typedAt = t;
  },
  /** Piano music is playing (Spotify): she plays along on a keyboard while she stands on the floor. */
  setPiano(on) { told.piano = !!on; },
  setFocus(phase) {
    if (phase === 'break' && focusPhase === 'work') breakStretchAt = t + 1.9;
    focusPhase = ['work', 'break'].includes(phase) ? phase : 'off';
    if (focusPhase !== 'break') breakStretchAt = null;
  },
  setLevel(mic, out) { told.mic = +mic || 0; told.out = +out || 0; },
  /** What she is saying, from Python (Engines/VoiceStyle.py): a body mood for `seconds`, or `base` for the slow
   *  overall mood under it. An empty name clears that layer. */
  setBodyMood(name, strength, seconds, base = false) {
    const mood = BODY_MOODS.includes(String(name)) ? String(name) : "";
    const w = Math.max(0, Math.min(1, +strength || 0));
    const life = Math.max(0, +seconds || 0);
    if (base) {
      if (!mood) bodyBaseCue = null;
      else if (bodyBaseCue?.name === mood) {
        bodyBaseCue.strength = Math.max(bodyBaseCue.strength, w);
        bodyBaseCue.until = Math.max(bodyBaseCue.until, t + life);
      } else bodyBaseCue = { name: mood, strength: w, start: t, until: t + life };
      return;
    }
    bodySayCue = bodyCueStep(bodySayCue, mood ? { name: mood, strength: w, seconds: life } : null, t);
  },
  /** The sounds of the speech that started playing `elapsed` seconds ago ([start, end, shape, open, stress, optional laugh cue],
   *  seconds; Engines/LipSync.py), or null when nothing is being said. */
  setSpeech(segments, elapsed = 0) {
    speech = Array.isArray(segments) && segments.length ? { segments, start: performance.now() / 1000 - (+elapsed || 0) } : null;
    // her arms' gestures, planned once; kept after the speech is over so the last one is let go of properly
    if (speech) phrasing = { plan: phrasePlan(segments), start: speech.start, stopAt: Infinity };
    else {
      if (doing?.spoken && doing.cut == null) doing.cut = t;
      bodySayCue = cutBodyCue(bodySayCue, t);
    }
  },
  lookAt(x, y) { told.lookX = Math.max(-1, Math.min(1, +x || 0)); told.lookY = Math.max(-1, Math.min(1, +y || 0)); },
  setProps,
  /** The next test for her card ({ subject, when }) or null. */
  setTest(test) { testCard = cardText(test); drawCard(); },
  /** Rain is coming: she brings out her umbrella now and then. */
  setRain(on) { rainComing = !!on; },
  setBeat(bpm, nextIn, conf) {
    beatTold = bpm > 0 ? t : -1e9;
    if (bpm > 0) beat = { ...beatClock(beat, +bpm, +nextIn, t), conf: +conf };   // stopped: the old clock fades out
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
                     body: bodyCue && { name: bodyCue.name, age: +(t - bodyCue.start).toFixed(2) },
                     asleep: wasAsleep, waking, seated: !!sit, perched: !!perched, perchedOn: perched?.on ?? null, wantVisit, edgeDrape: +edgeDrape.toFixed(2), t: +t.toFixed(3), doing: doing && { ...doing }, visit: visit && { ...visit },
                     walkClip: +walkClipW.toFixed(2), settle: settleFeet && { step: settleFeet.step, order: settleFeet.order.join('/') },
                     walk: walk && { start: +walk.start.toFixed(2), side: walk.side, trip: !!walk.trip, peek: !!walk.peek },
                     catching: catching && { phase: catching.phase, t: +catching.t.toFixed(2), weight: +catching.weight.toFixed(2) } }; },    // for tools/avatar_look.py
  advance(seconds) {
    for (let left = +seconds || 0; left > 1e-6; left -= 1 / FPS) {
      const dt = Math.min(1 / FPS, left);
      t += dt;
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
    blinkAt = microExpr.blinkAt; blinkStrength = 1;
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
  lights() { return blendDesktopLight(lightingForHour(localHour), ambientNow); },
  setAmbientLight(ambient) {
    if (!ambient || typeof ambient !== 'object' || !Number.isFinite(+ambient.luma)) {
      ambientTarget = ambientNow = null;
      if (HOSTED.ownLights) applyLight(hourLight);
      return;
    }
    ambientTarget = {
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
    scenePropsList = normalizeSceneProps(converted, scenePropsList);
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
    desktopElements = { windows, icons };
  },
  nudgeProp(id, dir = 1) { return nudgeSceneProp(scenePropsList, String(id), dir, 0.45, t); },
  clickScene(ndcX, ndcY) {
    const activeSurface = perched ? String(perched.on ?? 'window') : 'floor';
    const hit = scenePropsView.pick(+ndcX || 0, +ndcY || 0, camera, activeSurface);
    if (!hit) return { hit: null };
    const prop = scenePropsList.find(p => p.id === hit.id);
    const dir = prop && prop.x >= rig.root.position.x ? 1 : -1;
    nudgeSceneProp(scenePropsList, hit.id, dir, 0.28, t);
    edgeGlance = { dir, at: t, until: t + 0.70 };
    return { hit: hit.id, title: hit.title || '' };
  },
  scenePropsDebug() { return scenePropsList.map(p => ({ id: p.id, title: p.title, surface: p.surface, x: +p.x.toFixed(3), vx: +p.vx.toFixed(3), rotZ: +p.rotZ.toFixed(3) })); },
  /** Do one of her own movements now (used when trying them out): a gesture's name ("curious:-1" for its other
   *  side), "stroll", "strollPeek", "sit", "stand", "perch" or "perchCorner" (sitting on a window's top corner). */
  /** The companion: go over to this window (an X window id) and sit on top of it. */
  visitWindow(id) { if (Number.isFinite(+id)) wantVisit = { id: +id, until: t + 25 }; },
  act(name) {
    const [what, side] = String(name).split(':');
    const dir = side ? +side : Math.random() < 0.5 ? -1 : 1;
    if (what === 'stroll' || what === 'strollPeek') begin({ stroll: dir, peek: what === 'strollPeek', inBox: true });
    else if (what === 'trip') begin({ stroll: dir });
    else if (what === 'perchCorner') begin({ perch: true, corner: true });
    else if (what === 'perch' || what === 'hopDown' || what === 'hide' || what === 'windowVisit') begin({ [what]: true });
    else if (what === 'sit') begin({ sit: true, side: dir });
    else if (what === 'sitDress' && !sit && !walk && !hide && !perched && rig.canSit) sit = { start: t, standAt: null, side: dir, id: ++tripId, dress: true };
    else if (what === 'stand') begin({ stand: true });
    else if (what === 'happy') { this.emote('happy'); begin({ gesture: 'smile', side: dir }); }
    else if (what === 'dance') { this.emote('happy'); begin({ gesture: 'dance', side: dir }); }
    else begin({ gesture: what, side: dir });
  },
  // a reaction from the companion (Engines/Companion.py): only one that fits what she's doing right now
  emote(name) {
    if (!CHARACTER_MOODS.includes(name) && !BODY_MOODS.includes(name)) return false;
    if (CHARACTER_MOODS.includes(name)) moodCue = { name, start: t };
    if (BODY_MOODS.includes(name)) bodyCue = { name, start: t };
    return true;
  },
  setSpeechGesture(name) {
    const g = speechGestureFor(String(name || ''), {
      walking: !!walk, jumping: !!jumping, hiding: !!hide,
      seated: !!sit, perched: !!perched,
      atDesk: atDesk || !!(focus && deskStageNow().show > 0.001),
      atPiano: atPiano || !!(piano && pianoStageNow().show > 0.001),
    });
    if (!g) return false;
    doing = { name: g, start: t, side: Math.random() < 0.5 ? -1 : 1, primary: false, spoken: true };
    return true;
  },
  react(name) {
    if (ACKNOWLEDGEMENTS.includes(name)) { showAcknowledgement(name); return; }
    if (atDesk || (focus && deskStageNow().show > 0.001) || atPiano) return;
    const g = reactionFor(String(name), { walking: !!walk, jumping: !!jumping, hiding: !!hide, gesturing: !!doing || !!visit,
                                          seated: !!sit, perched: !!perched });
    if (g) begin({ gesture: g, side: Math.random() < 0.5 ? -1 : 1 });
  },
  pause() { running = false; cancelAnimationFrame(raf); clearTimeout(timer); },
  resume() {
    if (running) return;
    running = true;
    footPlant = null;                                 // feet re-anchor where she is now
    last = 0;                                         // no jump after a pause
    rig.reset?.();                                    // and her hair hangs from where she is now, already settled
    if (HOSTED.ownLoop) raf = requestAnimationFrame(frame);
  },
  /** Hosted: one frame of her, without drawing (the host draws its scene, her in it). */
  step(dt) {
    if (!running) return;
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
      t += d;
      move(d);
    } finally {
      scene.position.copy(keep[0]); scene.quaternion.copy(keep[1]); scene.scale.copy(keep[2]);
      if (parent) parent.add(scene);
      scene.updateMatrixWorld(true);
    }
  },
  /** Hosted: walk to x in her own world (units); false when she's busy (sitting, jumping, hiding, already walking). */
  walkToX(x) {
    if (walk || jumping || sit || hide || perched || !Number.isFinite(+x)) return false;
    walkTo(+x, null);
    return true;
  },
  /** Hosted: where she is in her own world (units) and whether she's walking. */
  herX() { return stageX; },
  walking() { return !!walk; },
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
