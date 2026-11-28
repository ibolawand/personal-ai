// The arm/body-clip guard's geometry, kept pure so the capsule maths can be tested without a page.
/** Distance from point p to the segment a–b (all arrays [x,y,z]). */
export function pointSegmentDistance(p, a, b) {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
  const t = l2 < 1e-12 ? 0 : Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / l2));
  const q = [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** How deep a sphere of `partRadius` at distance `distance` is inside a capsule of `bodyRadius`. */
export function capsuleDepth(bodyRadius, partRadius, distance) {
  return Math.max(0, bodyRadius + partRadius - distance);
}

/** The shoulder angle needed to move a point `lever` from the shoulder out of a body by `depth`; a little extra
 *  margin, capped so a bad frame cannot wind the arm round. */
export function armPushAngle(depth, lever, margin = 0.004, cap = 0.7) {
  if (!(depth > 0) || !(lever > 0)) return 0;
  return Math.min(cap, (depth + margin) / lever * 1.35);
}
