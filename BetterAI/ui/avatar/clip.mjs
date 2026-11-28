// What of her box shows: inside an app only the part within its window (`keep`), and never the part another
// window covers (`cover`). Rectangles are { left, top, right, bottom } in her box's pixels; '' = all of her.

const rect = r => `M${r.left} ${r.top} H${r.right} V${r.bottom} H${r.left} Z`;
const meet = (a, b) => {
  const r = { left: Math.max(a.left, b.left), top: Math.max(a.top, b.top),
              right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) };
  return r.left < r.right && r.top < r.bottom ? r : null;
};

export function clipPath(w, h, keep, cover) {
  const box = { left: 0, top: 0, right: w, bottom: h };
  const k = keep && (meet(keep, box) || { left: 0, top: 0, right: 0, bottom: 0 });
  const c = cover && meet(cover, k || box);      // (the cover only cuts what would show: evenodd would flip the rest)
  if (!k && !c) return '';
  if (!c) return `path("${rect(k)}")`;
  return `path(evenodd, "${rect(k || box)} ${rect(c)}")`;
}
