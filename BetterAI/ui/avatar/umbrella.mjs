// Her umbrella, when rain is coming (Engines/Companion.py sends it; logic.mjs moves it): a scalloped parasol whose
// canopy opens and folds, held in her right hand.

export function buildUmbrella(THREE, scene) {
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
  function placeUmbrella(u, rig) {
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

  return { place: placeUmbrella };
}
