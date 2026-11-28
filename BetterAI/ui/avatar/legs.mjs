// Her feet stay where they are while her body moves over them — both standing (weight shifts, breathing) and
// walking (planted stance feet, turning steps, and settle steps). Turning her hips and knees by hand carries the
// feet with the pelvis; solving each leg the other way round puts the ankle at its exact world target, keeps a soft
// knee cushion so legs never pop or hyperextend, and sets the foot sole to its exact ground-relative pitch (heel
// strike -> foot flat -> toe off) and planted heading.

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

/** Smooth shortest-arc blend between two yaw angles (radians). */
function lerpAngle(a, b, u) {
  let d = ((b - a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
  return a + d * u;
}

export function makeFeet(THREE) {
  const hip = new THREE.Vector3(), knee = new THREE.Vector3(), ankle = new THREE.Vector3();
  const goal = new THREE.Vector3(), dir = new THREE.Vector3(), pole = new THREE.Vector3();
  const bend = new THREE.Vector3(), reachPoint = new THREE.Vector3(), forward = new THREE.Vector3();
  const sideOut = new THREE.Vector3();
  const from = new THREE.Vector3(), to = new THREE.Vector3();
  const X_AXIS = new THREE.Vector3(1, 0, 0), Y_AXIS = new THREE.Vector3(0, 1, 0);
  const qParent = new THREE.Quaternion(), qWorld = new THREE.Quaternion(), qDelta = new THREE.Quaternion();
  const qWanted = new THREE.Quaternion(), qFoot = new THREE.Quaternion(), qLocal = new THREE.Quaternion();
  const qYaw = new THREE.Quaternion(), qPitch = new THREE.Quaternion(), qRest = new THREE.Quaternion();
  const qWas = { upper: new THREE.Quaternion(), lower: new THREE.Quaternion(), foot: new THREE.Quaternion() };
  const qSolved = { upper: new THREE.Quaternion(), lower: new THREE.Quaternion() };

  /** Turn `node` in the world so the direction `from` points the way `to` does (the way piano.mjs' IK does). */
  function turnTo(node, from, to) {
    if (from.lengthSq() < 1e-10 || to.lengthSq() < 1e-10) return;
    qDelta.setFromUnitVectors(from.normalize(), to.normalize());
    node.getWorldQuaternion(qWorld);
    qWanted.copy(qDelta).multiply(qWorld);
    node.parent.getWorldQuaternion(qParent);
    node.quaternion.copy(qParent.invert().multiply(qWanted));
    node.updateMatrixWorld(true);
  }

  /** Where the knee goes when the hip is at `hip` and the ankle has to reach `goal`: the point on the leg's reach
   *  that is `along` from the hip and `out` to the side the knee bends to. */
  function placeKnee(a, b, length) {
    const along = (a * a - b * b + length * length) / (2 * length);
    const out = Math.sqrt(Math.max(0, a * a - along * along));
    bend.copy(hip).addScaledVector(dir, along).addScaledVector(pole, out);
    reachPoint.copy(hip).addScaledVector(dir, length);
  }

  return {
    /** Keep `side`'s ankle at `targets[side]` (world), `weight` 0…1 (0 leaves the leg as it is). `rig` is either a
     *  VRM or the built-in figure: `node(name)` gives its upper leg, lower leg and foot bones.
     *  Optional `footOrient`: `{ [side]: { yaw, pitch } }` sets each foot's world heading and ground-relative sole
     *  pitch (0 = sole flat, negative = toes up / heel strike, positive = toes down / toe-off).
     *  Optional `opts`: `{ softLimit: true }` cushions the leg softly below full extension so knees never lock or pop;
     *  `{ poles: { left, right } }` (world points) aims each knee at its pole, as game engines' two-bone IK does with
     *  a joint target taken from the animation: under a walk clip the knee then bends the way the clip's knee does. */
    plant(rig, targets, weight, sides = ['left', 'right'], footOrient = null, opts = null) {
      if (weight <= 0.001) return;
      rig.root.updateMatrixWorld(true);
      rig.root.getWorldQuaternion(qWorld);
      const rootFwd = forward.set(0, 0, 1).applyQuaternion(qWorld);
      const rootYaw = Math.atan2(rootFwd.x, rootFwd.z);
      const softLimit = !!opts?.softLimit;
      for (const side of sides) {
        const upper = rig.node?.(`${side}UpperLeg`), lower = rig.node?.(`${side}LowerLeg`), foot = rig.node?.(`${side}Foot`);
        const target = targets?.[side];
        if (!upper || !lower || !foot || !target) continue;
        upper.getWorldPosition(hip);
        lower.getWorldPosition(knee);
        foot.getWorldPosition(ankle);
        goal.copy(target);
        const a = hip.distanceTo(knee), b = knee.distanceTo(ankle);
        if (a < 1e-5 || b < 1e-5) continue;
        const maxL = a + b;
        const rawDist = hip.distanceTo(goal);
        let length;
        if (softLimit) {
          // Soft hyperbolic knee cushion: prevents straight-leg lock/pop (keeps >= ~8° knee bend) smoothly.
          const softStart = 0.985 * maxL, hardMax = 0.9975 * maxL, span = hardMax - softStart;
          const clamped = rawDist > softStart ? softStart + span * Math.tanh((rawDist - softStart) / span) : rawDist;
          length = clamp(clamped, Math.abs(a - b) + 1e-4, hardMax);
        } else {
          // no further than the leg is long (an overshoot would point the shin out of its knee)
          length = clamp(rawDist, Math.abs(a - b) + 1e-4, maxL - 1e-4);
        }
        dir.subVectors(goal, hip).normalize();
        // Knees bend forward (tracking halfway toward a planted foot's heading during turns), a little out to their own side.
        const orient = footOrient?.[side];
        const poleYaw = orient && Number.isFinite(orient.yaw) ? lerpAngle(rootYaw, orient.yaw, 0.45) : rootYaw;
        forward.set(Math.sin(poleYaw), 0, Math.cos(poleYaw));
        sideOut.set(Math.cos(poleYaw), 0, -Math.sin(poleYaw)).multiplyScalar(side === 'left' ? 0.10 : -0.10);
        pole.copy(forward).add(sideOut).normalize();
        const poleAt = opts?.poles?.[side];
        const poleBlend = poleAt ? clamp(opts?.poleBlend ?? 1, 0, 1) : 0;
        if (poleBlend > 0.001) {
          from.subVectors(poleAt, hip);
          if (from.lengthSq() > 1e-8) {
            from.normalize();
            pole.lerp(from, poleBlend);
          }
        }
        pole.addScaledVector(dir, -pole.dot(dir));
        if (pole.lengthSq() < 1e-8) pole.copy(forward);
        pole.normalize();
        placeKnee(a, b, length);

        qWas.upper.copy(upper.quaternion);
        qWas.lower.copy(lower.quaternion);
        qWas.foot.copy(foot.quaternion);
        if (orient && Number.isFinite(orient.yaw) && Number.isFinite(orient.pitch)) {
          const restQ = rig.footRestQ?.(side, qRest);
          qYaw.setFromAxisAngle(Y_AXIS, orient.yaw);
          qPitch.setFromAxisAngle(X_AXIS, orient.pitch);
          qFoot.copy(qYaw).multiply(qPitch);
          if (restQ) qFoot.multiply(restQ);
        } else {
          foot.getWorldQuaternion(qFoot);
        }
        turnTo(upper, from.subVectors(knee, hip), to.subVectors(bend, hip));
        lower.getWorldPosition(knee);
        foot.getWorldPosition(ankle);
        turnTo(lower, from.subVectors(ankle, knee), to.subVectors(reachPoint, knee));
        qSolved.upper.copy(upper.quaternion);
        qSolved.lower.copy(lower.quaternion);
        upper.quaternion.copy(qWas.upper).slerp(qSolved.upper, weight);
        lower.quaternion.copy(qWas.lower).slerp(qSolved.lower, weight);
        // the foot keeps the ground-relative sole angle (or posed world angle) while the shin moves under it
        foot.parent.getWorldQuaternion(qParent);
        qLocal.copy(qParent).invert().multiply(qFoot);
        foot.quaternion.copy(qWas.foot).slerp(qLocal, weight);
        foot.updateMatrixWorld(true);
      }
    },
  };
}
