// Hosted mode: the avatar page can run inside another app's three.js scene (MyNotion's room) instead of its own
// transparent overlay canvas. The host sets `globalThis.ariaHost = { THREE, scene, camera, stage, base, pxPerUnit? }`
// before importing avatar.js; her rig then goes into `stage` (a Group the host places on a surface), she is lit by
// the host's lights, and the host steps her (`window.aria.step(dt)`) from its own loop.

/** What the page does itself, given the host (or none: the overlay page as it always was). */
export function hostConfig(host) {
  if (!host) return { hosted: false, ownRenderer: true, ownLights: true, ownLoop: true, pxPerUnit: 400, base: './' };
  if (!host.stage) throw new Error('ariaHost needs a stage (a THREE.Group to put her in)');
  const base = String(host.base || './');
  return {
    hosted: true, ownRenderer: false, ownLights: false, ownLoop: false,
    pxPerUnit: +host.pxPerUnit > 0 ? +host.pxPerUnit : 1000,
    base: base.endsWith('/') ? base : base + '/',
  };
}
