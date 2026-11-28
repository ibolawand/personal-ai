// Pure plans for Aria's tactile interactions with REAL OS desktop elements:
// open floating application windows (pushing edges, walking/hopping along roofs) and desktop icons (walking up, poking, nudging).

import { GESTURES, DESKTOP_BEATS } from './logic.mjs';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Choose a nearby movable floating window or uncovered desktop icon to interact with, or null.
 *  `windows`: [{ id, title, leftX, rightX, topY, bottomY, movable }] (box-relative metres around stageX=0, or absolute with stageX)
 *  `icons`: [{ id, name, path, kind, x, y }] (stageX metres, y metres above floor) */
export function pickDesktopInteraction({
  windows = [], icons = [], herX = 0, activeSurface = 'floor',
  lastAt = -99, t = 0, resting = false, minX = -0.8, maxX = 0.8,
  recentIds = [],
} = {}, r1 = 0.5, r2 = 0.5) {
  if (resting || activeSurface !== 'floor') return null;
  if (t - lastAt < 18) return null;

  const recent = new Set((recentIds || []).slice(0, 2));
  const candidates = [];

  // `pushWindow` (two-hands-forward strain + sweat drop) is disabled from idle picking
  for (const ic of icons || []) {
    if (!ic || ic.covered) continue;
    if (ic.y < -0.08 || ic.y > 1.05) continue;
    const standSide = herX <= ic.x ? -1 : 1;
    const targetX = clamp(ic.x + standSide * 0.13, minX, maxX);
    if (Math.abs(targetX - herX) > 1.45) continue;
    const iKey = `icon-${ic.id || ic.name}`;
    candidates.push({
      kind: 'pokeIcon',
      targetId: String(ic.id || ic.name),
      label: ic.name || 'icon',
      path: ic.path || '',
      dedupeKey: iKey,
      targetX,
      focusX: ic.x,
      pushDir: standSide === -1 ? 1 : -1,
      weight: recent.has(iKey) ? 0.5 : 1.6,
    });
  }

  if (!candidates.length) return null;
  const total = candidates.reduce((s, c) => s + c.weight, 0);
  let pick = clamp(r1, 0, 0.999999) * total;
  let chosen = candidates[candidates.length - 1];
  for (const c of candidates) {
    pick -= c.weight;
    if (pick <= 0) { chosen = c; break; }
  }
  const dirNudge = r2 < 0.5 ? -1 : 1;
  return createDesktopAction(chosen.kind, {
    targetId: chosen.targetId,
    label: chosen.label,
    path: chosen.path,
    dedupeKey: chosen.dedupeKey,
    targetX: chosen.targetX,
    focusX: chosen.focusX,
    pushDir: chosen.kind === 'pushWindow' ? chosen.pushDir : dirNudge,
    t,
  });
}

export function createDesktopAction(kind, {
  targetId, label = '', path = '', dedupeKey = '', targetX = 0, focusX = 0, pushDir = 1, t = 0,
} = {}) {
  if (kind !== 'pushWindow' && kind !== 'pokeIcon') return null;
  return {
    kind,
    targetId,
    label,
    path,
    dedupeKey: dedupeKey || `${kind}-${targetId}`,
    targetX,
    focusX,
    pushDir: pushDir >= 0 ? 1 : -1,
    phase: 'approach',
    startedAt: t,
    phaseAt: t,
    walkIssued: false,
    fired: false,
  };
}

/** Advance a desktop element interaction one tick.
 *  Returns `{ walkToX, gesture, gestureSide, desktopEvent, lookAt, bodyMood, vfx, done }`. */
export function stepDesktopAction(action, {
  herX = 0, t = 0, walking = false, doing = false, interrupted = false,
} = {}) {
  const out = {
    walkToX: null,
    gesture: null,
    gestureSide: 1,
    desktopEvent: null,
    lookAt: null,
    bodyMood: null,
    vfx: null,
    done: false,
  };
  if (!action) return out;
  if (interrupted) { out.done = true; return out; }

  // timed by the gesture itself (logic.mjs), so the real window moves on the frame her hands shove it
  const spec = action.kind === 'pushWindow'
    ? { gesture: 'pushWindow', duration: GESTURES.pushWindow, fireAt: DESKTOP_BEATS.pushWindow.fire,
        strainAt: DESKTOP_BEATS.pushWindow.strain, dxPx: 32 }
    : { gesture: 'pokeIcon', duration: GESTURES.pokeIcon, fireAt: DESKTOP_BEATS.pokeIcon.fire, dxPx: 22 };

  if (action.phase === 'approach') {
    const dist = action.targetX - herX;
    out.lookAt = action.focusX;
    if (Math.abs(dist) > 0.065 && t - action.phaseAt < 6.0) {
      if (!action.walkIssued && !walking) {
        out.walkToX = action.targetX;
        action.walkIssued = true;
      }
      return out;
    }
    if (walking) return out;
    action.phase = 'act';
    action.phaseAt = t;
    out.gesture = spec.gesture;
    out.gestureSide = action.focusX >= herX ? 1 : -1;
    out.vfx = action.kind === 'pokeIcon' ? 'curious' : null;
    return out;
  }

  if (action.phase === 'act') {
    const elapsed = t - action.phaseAt;
    out.lookAt = action.focusX;
    if (action.kind === 'pushWindow' && !action.sweatDone && elapsed >= spec.strainAt) {
      action.sweatDone = true;
      out.vfx = 'sweat';
    }
    if (!action.fired && elapsed >= spec.fireAt) {
      action.fired = true;
      out.desktopEvent = action.kind === 'pushWindow'
        ? { type: 'nudgeWindow', id: action.targetId, dxPx: action.pushDir * spec.dxPx, dyPx: 0 }
        : { type: 'pokeIcon', id: action.targetId, path: action.path, name: action.label, dxPx: action.pushDir * spec.dxPx, dyPx: 0 };
      out.vfx = action.kind === 'pushWindow' ? 'surprise' : 'curious';
    }
    if (!action.celebrated && elapsed >= spec.duration * 0.76) {
      action.celebrated = true;
      out.vfx = 'star';
      out.bodyMood = 'happy';
    }
    if (doing || elapsed < spec.duration * 0.88) return out;
    out.done = true;
    return out;
  }

  out.done = true;
  return out;
}
