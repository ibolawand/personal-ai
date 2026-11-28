---
name: aria-animation-detail
description: Use whenever you refine how Aria's avatar moves or poses (ui/avatar/), so the result holds up as detailed, hand-crafted character animation. Holds the craft standard (principles, contact, weight, hands, feet, timing), the measurements every change must pass, how to film her the way Lala sees her, and the self-critique loop. Read it together with aria-avatar-animation and aria-film.
---

# Detailed animation for Aria: the standard and how to prove you met it

Lala judges her by eye on the real desktop. Her priorities, in order: **detailed animation > feeling alive > feeling
human > useful**. She notices hands that float, feet that skate, limbs that snap, and anything robotic or mirrored.
A change is done only when it passes the numbers below **and** looks right in your own contact sheets **and** works
in the situation Lala actually sees (her window moving across the desktop, perched on a real app).

## 1. The craft standard

**Contact (the thing Lala notices most).** Whatever is "resting on" something must touch it:
- A hand on a knee, thigh, ledge or face: the palm surface 0-1.5 cm from that surface, never inside it, never
  hovering. Measure it (section 3). "Near the knee" is wrong; "on the knee" is right.
- Aim hand IK at the real surface, not at a joint: surface = joint + limb radius (bodyRadii()) + hand thickness
  (~2 cm). For a ledge use its real height (LEDGE_Y in her frame), not the hip joint.
- Fingers follow the surface: draped over a kneecap, curled over an edge, relaxed on a thigh. Never splayed flat or
  stiff like a mannequin. Each finger slightly different (the pinky curls more than the index).
- A planted foot does not move (< 1 mm/frame). Feet never cross or clip each other.

**Weight and balance.** Her hips sit over the foot that carries her. Sitting: her weight is on her bottom, the
spine curves, shoulders relax down. Standing still she shifts weight every few seconds. Nothing floats.

**The twelve principles, as they apply to her** (subtle, she is a calm girl, not a cartoon):
- Anticipation before every real move (a small dip before a jump, a weight shift before the first step, a breath
  before she speaks).
- Follow-through and overlapping action: the hand arrives after the forearm, the forearm after the upper arm; hair,
  tail and hood lag and settle. Order: shoulder -> upper arm -> elbow -> wrist -> fingers.
- Slow in / slow out on every pose change (smooth curves, never linear).
- Arcs: hands and head travel on curves, never straight lines between poses.
- Timing: a gesture is 0.6-1.5 s, a pose change 0.4-1.2 s, a settle 1-2 s. Fast flicks only for surprise.
- Secondary action: breathing, blinks, small finger moves, a foot tap. Present, never distracting.
- Asymmetry: left and right never mirror exactly (different curl, timing offset 0.1-0.3 s, slightly different
  heights). Perfect symmetry reads as a robot.
- Appeal: a slim young woman, light and a bit shy. Soft wrists, relaxed shoulders, head slightly tilted.

**Hard rules from Lala (never break):** the knees-up floor sit is a relaxed knee hug (arms round her shins, hands
meeting in front of them, `kneeHandIK`): Lala likes it, don't move those hands onto the knees or away from the
shins; she never kneels; no arms over her head; no head hanging down for long; no
hand or arm through her body, legs or hoodie; never edit .vrm/.vroid files (license); don't commit.

## 2. Where the shared machinery is (fix there, not per pose)
- Pose decisions: `logic.mjs` (pure, tested), `presence.mjs` (moods, body language).
- Hand placement by IK, measured from her bones: `vrmrig.mjs` `kneeHandIK`, `ledgeHandIK`, `dressHandIK`, applied in
  `avatar.js` (`seatIk`, `ledgeIk`, `moodIk` loop) before `rig.smoothBones` (followJoint + 4.2 rad/s cap).
- The arm guard (`guardArms`) only pushes the excess out of the body; it is not a way to place hands. If a resting
  hand won't touch however you aim it, test with `window.aria.guard(false)`: its body capsules are approximations
  (the thigh used to be as thick at the knee as at the hip and held hands 2-3 cm over her knees; now `THIGH_TAPER`).
- Secondary motion: `tail.mjs`, `hair.mjs`, `drape.mjs`, spring settings in `vrmrig.mjs`.
- Walk: the walk clip steps the legs (`motions.mjs`). World-planted feet (`walkFeetStep`, `WALK_FEET_IK` in
  avatar.js) are OFF: on the desktop the window carries her, so her in-page speed is ~0 and planted feet froze her
  legs. Anything that uses root velocity must also get the window's own movement.

## 3. Measure every change (numbers before opinions)
Tools: `tools/avatar_look.py` (real time, its window moves for act("trip"); ARIA_LOOK_SNAPSHOT=1), the 60 fps
harnesses in `~/.cache/aria/agy_round*/` (deterministic `advance(1/60)`; keep the 30 s timeout on every page wait).
Page API: `where(...bones)`, `debug()`, `bodyRadii()`, `clipStats()`, `boneQuats()`, `springs()`, `tailDebug()`,
`closeUp(x, y, h, yaw)`.

Pass marks:
| Check | Pass |
|---|---|
| Resting hand to its surface (palm/MiddleProximal to surface) | 0-1.5 cm gap, no penetration |
| Hand/forearm inside body (`clipStats().max`) | < 1 cm |
| Bone step per frame at 60 fps (normalize quaternions first) | < 0.08 rad |
| Planted foot slide | < 1 mm/frame |
| Hair/tail/cloth joint step | < 5 cm/frame, no penetration, rest jitter < 1 mm/frame |
| Left vs right timing in a symmetric pose | 0.1-0.3 s offset |

## 4. Film her the way Lala sees her
- Every case from three angles: front, 3/4 (yaw ~0.6), side (yaw ~1.2); tail and back from behind (yaw ~3.1).
- Close-ups of hands (closeUp on the hands) and feet for anything about contact. A full-body sheet hides floating
  hands.
- Real time **and** deterministic: real time in avatar_look shows snapping and gliding that a frame-stepped sheet
  hides. For walking, always film act("trip") (the window moves), not only stroll.
- Long enough: sitting and idle cases at least 30-60 s (rest cycles switch every 15-20 s).

## 5. The refinement loop (do it at least twice per case)
1. Film BEFORE, measure, write each problem with numbers.
2. Fix in the shared code.
3. Film AFTER from all angles, measure.
4. Critique your own sheets as a strict animation director: go through section 1 point by point and write down
   every flaw you still see (contact, weight, arcs, timing, symmetry, appeal). Be harsh: "looks fine" is not a
   critique.
5. Fix the worst flaw and go back to 3. Stop only when the critique finds nothing worse than minor.
Then: `node --test ui/avatar/*.test.mjs` and `.venv/bin/python -m pytest -q` pass, tests for new decisions,
FEATURES.md updated, a README.txt with BEFORE/AFTER numbers and sheets, and a short honest report of what is still
off.
