// Her state shared across her page: the clock, her body (rig), what she is doing (her), and the values every
// stage of a frame reads (now, told, F, …). See avatar.js for how a frame runs.
import { poseFor, createAimChain, nextBlink, handPose, walkStart, speechOnset, JOINT_SHAPE } from './logic.mjs';
import { FACE_MOOD_CHANNELS, moodDynamics, cursorBreezeStep, seatBalanceStep, createMicroExpressions,
         hoverNoticeStep } from './presence.mjs';

// Her clock and her body are read everywhere; only avatar.js moves the clock on and swaps the body.
export function tick(dt) { t += dt; }
export function setRig(r) { rig = r; }

// What she is doing and what the overlay told her, shared by the stages of her frame (frame_*.mjs) and her page
// (avatar.js): everything more than one file changes. Values only one file changes live in that file.
export const her = {
  boxSize: null,                                 // [w, h] CSS px told explicitly by the overlay on resize
  ambientTarget: null,
  ambientNow: null,
  scenePropsList: [],
  desktopElements: { windows: [], icons: [] },
  tuning: null,           // bones pinned to fixed angles while fitting a pose (window.aria.tune)
  tuningIK: null,         // hand targets pinned in her own frame while fitting an arm pose (window.aria.tune)
  focusPhase: 'off',
  breakStretchAt: null,
  running: false,
  doing: null,                                   // { name, start, side, cut } of a gesture under way (a wave, a fidget)
  footPlant: null,                               // { w, targets } while her feet hold her up (legs.mjs)
  settleFeet: null,
  settleRequested: false,   // the settling step(s) after a walk
  walk: null,                                    // { start, side, peek } of a stroll under way; a trip across
                                                 // the screen also has { trip: true, leg, base, id, cut }
  // Sitting on top of a window: the overlay says where she could sit ({ x, half, y } in pixels from the middle of the
  // bottom of her box) and how far below her the floor is; she walks under a seat, jumps up onto it and sits there
  // (perched) until she hops down or the window goes. The overlay keeps her window on the seat while it moves.
  seatsPx: [],
  floorPx: 0,
  jumping: null,                                 // { start, dy (units), base, id } of a jump under way
  perched: null,                                 // { since, on (the window's id) } while she sits on top of a window
  wantVisit: null,                               // { id, until }: the companion asked her over to that window
  edgeDrape: 0,                                  // 0…1: how far her skirt is draped for sitting on a window's edge
  perchRestClock: 0,                             // seconds spent settled on this ledge (drives brace <-> knees rest shifts)
  // carried: her window dragged ({ at: [x, y] screen pixels, input (carryInput) }), how far she is picked up (0…1),
  // her swing (carrySwing) and when she was put down
  carry: null,
  setDownAt: null,
  // Peeking out from behind an app: the overlay says which side edges of windows she could go behind ({ id, x
  // (pixels from the middle of her box), out }); she walks to just behind one, peeks out and walks back out. While
  // she is behind a window, ariaBehind is its id and the overlay sends its rectangle (setCover): that part of her
  // isn't drawn.
  hideoutsPx: [],
  room: null,                                    // { left, right }: how far she may walk each way (units)
  tripId: 0,
  sit: null,                                     // { start, standAt, side } while she sits on the floor (or gets up)
  idleAt: 6 + Math.random() * 6,                 // when she next does something of her own while idle
  idleQuietFor: 0,                               // continuous cozy/settled time beside you (calms idle cadence)
  idleFollowUp: null,                            // { at, act } queued multi-beat follow-up after a primary idle act
  blinkAt: nextBlink(0, Math.random()),
  blinkStrength: 1,
  startledAt: -1e9,
  // the text box: open, and when you last typed in it (null: nothing yet since it opened); how far she leans in
  typingOpen: false,
  typedAt: null,
  typingSide: 1,
  typingKeys: 0,
  tappedAt: -1e9,
  tapSide: 1,                  // when you last clicked her (a little reaction)                               // when she stopped after a longer walk (a settling breath)
  // the mouse pointer beside her ({ x, y } pixels from the middle of the bottom of her box), when it last moved, and
  // her trying to catch it (logic.mjs catchStep) with which hand
  pointerPx: null,
  pointerMovedAt: -1e9,
  moodCue: null,
  bodyCue: null,
  bodySayCue: null,
  bodyBaseCue: null,   // what she is saying (Python) and the slow overall base under it
  cursorBreeze: cursorBreezeStep(null, null, null, false, 0),
  hoverNotice: hoverNoticeStep(null, null, null, 0),
  seatBalance: seatBalanceStep(null, null, 0),
  edgeGlance: null,                              // { dir, at, until } when a new desktop window appears beside her
  pendingWindowPerk: false,
  pendingTypedPerk: false,
  pendingHoverPerk: false,
  voiceActivity: 0,
  speech: null,
  phrasing: null,                                // { plan, start, stopAt }: her arms' gestures for what she says (phrasePlan)                                  // { segments, start (performance.now() s) }: what she says now
  testCard: null,                                // { big, small } while a test is coming up
  // ── her umbrella, when rain is coming (Engines/Companion.py sends it; logic.mjs moves it) ──
  rainComing: false,
  beat: null,
  beatTold: -1e9,      // the music's beat clock (bob to music), and when it was last reported
  // What of her box shows (clip.mjs): inside an app only its window (keepRect), never what covers her (coverRect).
  keepRect: null,
  coverRect: null,
};

let rig = null;                                     // her body (avatar.js gives her one before anything runs)
const told = { state: 'idle', mic: 0, out: 0, lookX: 0, lookY: 0, props: [], piano: false };
let t = 0;
// she starts standing relaxed, not in the T-pose her model is built in (her arms used to drop from straight out)
const now = { bones: poseFor('idle').bones, look: [0, 0], lookV: [0, 0], eyes: [0, 0], mouth: 0, surprised: 0, relaxed: 0, happy: 0,
              lift: 0, talk: 0, wander: 0, ledge: 0, bob: 0, typing: 0,
              hands: handPose(0), posed: 0, poseHands: {}, say: { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 } };
const walkStartNow = walkStart(9), speechStartNow = speechOnset(9);
for (const side of ['left', 'right']) {
  const h = now.hands[side];
  h.joints = new Array(12);
  for (let f = 0; f < 4; f++) for (let j = 0; j < 3; j++) h.joints[f * 3 + j] = h.curl[f] * JOINT_SHAPE[j];
}
const aimChain = createAimChain();
const exactBones = new Set();
const pocketW = { left: 0, right: 0 };              // each hand in her hoodie pocket (eased 0…1)
const microExpr = createMicroExpressions(Math.random());
const blinkPairNow = [0, 0];
const expressionNow = Object.fromEntries(FACE_MOOD_CHANNELS.map(name => [name, 0]));
const dyn = moodDynamics();
const typingMicroNow = { headPitch: 0, headTilt: 0, headYaw: 0, browUp: 0, browTilt: 0, smile: 0, scanX: 0 };
const quietBreathNow = {
  bones: { spine: [0, 0, 0], chest: [0, 0, 0], neck: [0, 0, 0], head: [0, 0, 0], leftShoulder: [0, 0, 0], rightShoulder: [0, 0, 0] },
  relaxed: 0, mouthPress: 0, weight: 0,
};
const listenContourNow = { headPitch: 0, headTilt: 0, browUp: 0, eyeWide: 0, weight: 0 };

// ── one frame of her ──
const smooth01 = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
// The values one stage of move() works out and a later stage of the same frame uses (all set again every frame).
const F = {};

export { F, aimChain, blinkPairNow, dyn, exactBones, expressionNow, listenContourNow, microExpr, now, pocketW,
         quietBreathNow, rig, smooth01, speechStartNow, t, told, typingMicroNow, walkStartNow };
