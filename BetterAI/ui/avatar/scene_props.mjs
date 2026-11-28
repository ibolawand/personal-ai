// Interactive study props (books, notebooks from MyNotion) on desktop surfaces.
// Pure physics & collision logic lives at the top so Node tests can verify sliding, bumps, and bounds.

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smooth = x => { const u = clamp(x, 0, 1); return u * u * (3 - 2 * u); };

export const BOOK_PALETTE = [0x8b6ce8, 0xe87fa8, 0x5aa9e6, 0x67c7a0, 0xf2b56b];

/** Normalize incoming prop descriptors into simulated prop objects (world/stage-relative units). */
export function normalizeSceneProps(list = [], existing = []) {
  const prevById = new Map((existing || []).map(p => [p.id, p]));
  const out = [];
  for (let i = 0; i < (list || []).length && i < 12; i++) {
    const raw = list[i];
    if (!raw || typeof raw !== 'object') continue;
    const id = String(raw.id ?? `prop-${i}`);
    const prev = prevById.get(id);
    const width = clamp(Number(raw.width) || 0.085, 0.04, 0.22);
    const height = clamp(Number(raw.height) || 0.026, 0.015, 0.12);
    const depth = clamp(Number(raw.depth) || 0.115, 0.04, 0.22);
    const minX = Number.isFinite(+raw.minX) ? +raw.minX : -0.55;
    const maxX = Number.isFinite(+raw.maxX) ? +raw.maxX : 0.55;
    const rawX = Number.isFinite(+raw.x) ? +raw.x : (i - 1) * 0.12;
    const lo = minX + width * 0.5;
    const hi = maxX - width * 0.5;
    const initX = lo <= hi ? clamp(rawX, lo, hi) : rawX;
    // Keep live simulated position/velocity if the prop already exists on the same surface so updates don't snap it back.
    const sameSurface = prev && prev.surface === (raw.surface ?? 'floor');
    out.push({
      id,
      kind: raw.kind === 'note' ? 'note' : 'book',
      title: String(raw.title ?? '').slice(0, 40),
      color: Number.isFinite(+raw.color) ? +raw.color : BOOK_PALETTE[i % BOOK_PALETTE.length],
      surface: raw.surface ?? 'floor',
      x: sameSurface ? prev.x : initX,
      homeX: sameSurface && Number.isFinite(prev.homeX) ? prev.homeX : initX,
      yOffset: Number.isFinite(+raw.yOffset) ? +raw.yOffset : 0,
      z: Number.isFinite(+raw.z) ? +raw.z : 0.09,
      minX,
      maxX,
      width,
      height,
      depth,
      vx: sameSurface ? prev.vx : 0,
      rotZ: sameSurface ? prev.rotZ : 0,
      vRotZ: sameSurface ? prev.vRotZ : 0,
      rotY: Number.isFinite(+raw.rotY) ? +raw.rotY : ((i % 2 ? 1 : -1) * 0.12),
      lastPushedAt: prev?.lastPushedAt ?? -99,
      cooldownUntil: prev?.cooldownUntil ?? -99,
    });
  }
  return out;
}

/** Apply an impulse to prop `id` along its surface (`dir` = ±1, `speed` m/s). */
export function nudgeSceneProp(props, id, dir = 1, speed = 0.42, t = 0) {
  const prop = (props || []).find(p => p.id === id);
  if (!prop) return false;
  const s = dir >= 0 ? 1 : -1;
  prop.vx += s * Math.abs(speed);
  prop.vRotZ += -s * 1.9;
  prop.lastPushedAt = t;
  prop.cooldownUntil = t + 0.45;
  return true;
}

/** Pick a nearby prop on `surface` within `reach` metres of `herX` that isn't on cooldown, or null. */
export function findNearbyProp(props, herX, surface = 'floor', reach = 0.24, t = 0) {
  let best = null, bestD = Infinity;
  for (const p of props || []) {
    if (p.surface !== surface || t < p.cooldownUntil) continue;
    const d = Math.abs(p.x - herX);
    if (d <= reach && d < bestD) { best = p; bestD = d; }
  }
  return best;
}

/** Pick a nearby prop pushed far from its `homeX` that hasn't been touched for `staleS` seconds, so Aria can tidy it back. */
export function findCrookedProp(props, herX, surface = 'floor', reach = 0.34, t = 0, staleS = 16) {
  let best = null, bestD = Infinity;
  for (const p of props || []) {
    if (p.surface !== surface || t < p.cooldownUntil || !Number.isFinite(p.homeX)) continue;
    if (t - p.lastPushedAt < staleS || Math.abs(p.x - p.homeX) < 0.14) continue;
    const d = Math.abs(p.x - herX);
    if (d <= reach && d < bestD) { best = p; bestD = d; }
  }
  return best;
}

/** Step sliding, tipping, Aria-foot/hand collisions, and book-to-book bumps on a surface.
 *  Returns any newly triggered push events [{ id, dx, x }]. */
export function stepSceneProps(props, { dt = 1 / 60, t = 0, herX = 0, herVx = 0, herSurface = 'floor', herSpeed = 0 } = {}) {
  const events = [];
  if (!props?.length || dt <= 0) return events;
  const stepDt = Math.min(0.05, dt);

  // 1. Character walking into props on the same surface
  const moving = Math.abs(herVx) > 0.04 || herSpeed > 0.08;
  if (moving) {
    const pushDir = Math.abs(herVx) > 0.02 ? Math.sign(herVx) : 1;
    for (const p of props) {
      if (p.surface !== herSurface || t < p.cooldownUntil) continue;
      const dist = p.x - herX;
      const hitDist = p.width * 0.5 + 0.065;
      if (Math.abs(dist) < hitDist && (Math.sign(dist) === pushDir || Math.abs(dist) < 0.035)) {
        const kick = Math.max(0.24, Math.min(0.65, Math.abs(herVx) * 1.15 + 0.22));
        p.vx += pushDir * kick;
        p.vRotZ += -pushDir * 2.2;
        p.lastPushedAt = t;
        p.cooldownUntil = t + 0.45;
        events.push({ id: p.id, dx: +(pushDir * kick * 0.1).toFixed(4), x: +p.x.toFixed(4) });
      }
    }
  }

  // 2. Integrate sliding + rotational wobble + surface edge clamping
  const friction = Math.exp(-5.4 * stepDt);
  for (const p of props) {
    p.x += p.vx * stepDt;
    p.vx *= friction;
    if (Math.abs(p.vx) < 0.004) p.vx = 0;

    // Spring-damper upright tilt (`rotZ`) so nudged books wobble softly and settle flat
    const springAcc = -48 * p.rotZ - 8.5 * p.vRotZ;
    p.vRotZ += springAcc * stepDt;
    p.rotZ = clamp(p.rotZ + p.vRotZ * stepDt, -0.35, 0.35);

    const lo = p.minX + p.width * 0.5;
    const hi = p.maxX - p.width * 0.5;
    if (lo <= hi) {
      if (p.x < lo) { p.x = lo; p.vx = Math.abs(p.vx) * 0.25; p.vRotZ += 1.4; }
      else if (p.x > hi) { p.x = hi; p.vx = -Math.abs(p.vx) * 0.25; p.vRotZ -= 1.4; }
    }
  }

  // 3. Book-to-book elastic-damped collisions on the same surface
  for (let i = 0; i < props.length; i++) {
    const a = props[i];
    for (let j = i + 1; j < props.length; j++) {
      const b = props[j];
      if (a.surface !== b.surface) continue;
      const minSep = (a.width + b.width) * 0.5 + 0.008;
      const dx = b.x - a.x;
      if (Math.abs(dx) >= minSep) continue;
      const sign = dx >= 0 ? 1 : -1;
      const overlap = minSep - Math.abs(dx);
      a.x -= sign * overlap * 0.5;
      b.x += sign * overlap * 0.5;
      const relV = a.vx - b.vx;
      if (relV * sign > 0) {
        const impulse = relV * 0.72;
        a.vx -= impulse * 0.6;
        b.vx += impulse * 0.6;
        a.vRotZ += sign * 0.9;
        b.vRotZ -= sign * 0.9;
        events.push({ id: b.id, dx: +(sign * overlap).toFixed(4), x: +b.x.toFixed(4) });
      }
    }
  }
  return events;
}

// ── Three.js toon book renderer ──

export function buildSceneProps(THREE, scene) {
  const steps = new THREE.DataTexture(new Uint8Array([120, 120, 120, 255, 200, 200, 200, 255, 255, 255, 255, 255]), 3, 1);
  steps.minFilter = steps.magFilter = THREE.NearestFilter;
  steps.needsUpdate = true;
  const lineMat = new THREE.MeshBasicMaterial({ color: 0x1a1426, side: THREE.BackSide });
  const pagesMat = new THREE.MeshToonMaterial({ color: 0xfff8ea, gradientMap: steps });
  const meshes = new Map();
  const root = new THREE.Group();
  scene.add(root);

  function makeBookMesh(prop) {
    const g = new THREE.Group();
    const coverMat = new THREE.MeshToonMaterial({ color: prop.color, gradientMap: steps });
    const spineMat = new THREE.MeshToonMaterial({ color: 0x2b2740, gradientMap: steps });
    const w = prop.width, h = prop.height, d = prop.depth;

    const pages = new THREE.Mesh(new THREE.BoxGeometry(w * 0.92, h * 0.74, d * 0.92), pagesMat);
    pages.position.set(w * 0.02, h * 0.5, 0);
    for (const cy of [h * 0.10, h * 0.90]) {
      const cov = new THREE.Mesh(new THREE.BoxGeometry(w, h * 0.18, d), coverMat);
      cov.position.set(0, cy, 0);
      const outline = new THREE.Mesh(cov.geometry, lineMat);
      outline.scale.setScalar(1.06);
      cov.add(outline);
      g.add(cov);
    }
    const spine = new THREE.Mesh(new THREE.BoxGeometry(w * 0.14, h, d), spineMat);
    spine.position.set(-w * 0.44, h * 0.5, 0);
    const spineOutline = new THREE.Mesh(spine.geometry, lineMat);
    spineOutline.scale.setScalar(1.07);
    spine.add(spineOutline);
    g.add(pages, spine);

    if (prop.title) {
      const c = document.createElement('canvas');
      c.width = 256; c.height = 48;
      const ctx = c.getContext('2d');
      ctx.fillStyle = 'rgba(22, 17, 34, 0.88)';
      ctx.beginPath();
      ctx.roundRect(4, 4, 248, 40, 10);
      ctx.fill();
      ctx.strokeStyle = 'rgba(185, 163, 255, 0.5)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#f3eeff';
      ctx.font = 'bold 20px "Noto Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const label = prop.title.length > 18 ? prop.title.slice(0, 17) + '…' : prop.title;
      ctx.fillText(label, 128, 25);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const badge = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
      badge.position.set(0, h + 0.055, 0);
      badge.scale.set(0.18, 0.034, 1);
      badge.material.opacity = 0;
      badge.visible = false;
      g.userData.badge = badge;
      g.add(badge);
    }

    root.add(g);
    g.userData.propId = prop.id;
    g.userData.propTitle = prop.title || '';
    g.userData.propSurface = prop.surface || 'floor';
    return g;
  }

  const raycaster = typeof THREE.Raycaster === 'function' ? new THREE.Raycaster() : null;
  const ndc = typeof THREE.Vector2 === 'function' ? new THREE.Vector2() : null;

  return {
    root,
    pick(ndcX, ndcY, camera, activeSurface) {
      if (!raycaster || !ndc || !camera) return null;
      ndc.set(ndcX, ndcY);
      raycaster.setFromCamera(ndc, camera);
      const visible = root.children.filter(c => c.visible && (!activeSurface || c.userData.propSurface === activeSurface || c.userData.propSurface === 'floor'));
      if (!visible.length) return null;
      const hits = raycaster.intersectObjects(visible, true);
      for (const hit of hits) {
        let obj = hit.object;
        while (obj && obj !== root) {
          if (obj.userData?.propId) return { id: obj.userData.propId, title: obj.userData.propTitle || '' };
          obj = obj.parent;
        }
      }
      return null;
    },
    sync(props, stageY, ledgeY, activeSurface, t) {
      const activeIds = new Set(props.map(p => p.id));
      for (const [id, mesh] of meshes) {
        if (!activeIds.has(id)) {
          root.remove(mesh);
          meshes.delete(id);
        }
      }
      for (const p of props) {
        let mesh = meshes.get(p.id);
        if (!mesh) {
          mesh = makeBookMesh(p);
          meshes.set(p.id, mesh);
        }
        const surfaceY = p.surface === 'floor' ? stageY : (stageY + ledgeY + p.yOffset);
        mesh.position.set(p.x, surfaceY, p.z);
        mesh.rotation.set(0, p.rotY, p.rotZ);
        mesh.visible = p.surface === activeSurface || p.surface === 'floor';
        const badge = mesh.userData.badge;
        if (badge) {
          const age = t - p.lastPushedAt;
          const show = age >= 0 && age < 2.4 ? smooth(age / 0.15) * (1 - smooth((age - 1.7) / 0.7)) : 0;
          badge.visible = show > 0.02;
          badge.material.opacity = show;
        }
      }
    },
  };
}
