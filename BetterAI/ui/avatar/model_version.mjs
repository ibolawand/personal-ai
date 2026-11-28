// The one thing that differs between the VRM 0.x file and the VRM 1.0 file: a VRM 0.x model is turned round when
// it loads (it faces -Z), so its local X and Z bends are mirrored; a VRM 1.0 model already faces +Z. Her front, side
// and turn angles stay the same because a half turn about Y leaves them alone. Kept pure so both branches are tested.
export function vrmFlip(metaVersion) {
  return metaVersion === '0' ? -1 : 1;
}

export function isVrm1(metaVersion) {
  return metaVersion !== '0';
}
