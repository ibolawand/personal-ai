// Atmospheric grounding, time-of-day anime lighting, reaction VFX sprites, and cozy home floor props.
// Pure decision functions live alongside the Three.js builders so Node unit tests can verify every curve.

const clamp01 = x => Math.max(0, Math.min(1, +x || 0));
const smooth = x => { const u = clamp01(x); return u * u * (3 - 2 * u); };
const lerp = (a, b, t) => a + (b - a) * t;

function lerpRgb(c1, c2, t) {
  return [
    Math.round(lerp(c1[0], c2[0], t)),
    Math.round(lerp(c1[1], c2[1], t)),
    Math.round(lerp(c1[2], c2[2], t)),
  ];
}

function rgbInt([r, g, b]) {
  return (r << 16) | (g << 8) | b;
}

function intRgb(hex) {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

// Anchors across the 24-hour day (hours, sorted):
// 00:00 cozy night -> 07:00 crisp morning -> 12:00 bright day -> 18:30 golden hour -> 21:30 night
// Balanced for MToon's indirect + direct diffuse accumulation under ACES Filmic so lit faces stay luminous (~0.88)
// without clipping to flat white, while restrained hemisphere fill lets warm/cool shadeColorFactor bands read crisply.
const LIGHT_STOPS = [
  { h: 0,    sky: [206, 210, 255], ground: [88, 78, 134],   hemi: 0.46, key: [242, 230, 255], keyI: 1.56, rim: [172, 202, 255], rimI: 0.64 },
  { h: 7,    sky: [248, 246, 255], ground: [130, 118, 172], hemi: 0.54, key: [255, 248, 242], keyI: 1.74, rim: [220, 234, 255], rimI: 0.48 },
  { h: 12.5, sky: [255, 255, 255], ground: [136, 124, 176], hemi: 0.56, key: [255, 255, 255], keyI: 1.80, rim: [242, 238, 255], rimI: 0.42 },
  { h: 18.5, sky: [255, 230, 220], ground: [130, 100, 152], hemi: 0.52, key: [255, 224, 196], keyI: 1.70, rim: [255, 206, 190], rimI: 0.56 },
  { h: 21.5, sky: [214, 216, 255], ground: [92, 82, 138],   hemi: 0.48, key: [246, 234, 255], keyI: 1.60, rim: [180, 204, 255], rimI: 0.62 },
  { h: 24,   sky: [206, 210, 255], ground: [88, 78, 134],   hemi: 0.46, key: [242, 230, 255], keyI: 1.56, rim: [172, 202, 255], rimI: 0.64 },
];

/** Time-of-day cel-shading lighting palette for `hour` (0..24), keeping faces bright and readable at every hour
 *  while adding an anime silhouette rim light and subtle evening/night warmth. */
export function lightingForHour(hour = 12) {
  const h = (((Number.isFinite(+hour) ? +hour : 12) % 24) + 24) % 24;
  let a = LIGHT_STOPS[0], b = LIGHT_STOPS[1];
  for (let i = 0; i < LIGHT_STOPS.length - 1; i++) {
    if (h >= LIGHT_STOPS[i].h && h <= LIGHT_STOPS[i + 1].h) {
      a = LIGHT_STOPS[i];
      b = LIGHT_STOPS[i + 1];
      break;
    }
  }
  const u = b.h > a.h ? smooth((h - a.h) / (b.h - a.h)) : 0;
  return {
    hemiSky: rgbInt(lerpRgb(a.sky, b.sky, u)),
    hemiGround: rgbInt(lerpRgb(a.ground, b.ground, u)),
    hemiIntensity: +lerp(a.hemi, b.hemi, u).toFixed(3),
    keyColor: rgbInt(lerpRgb(a.key, b.key, u)),
    keyIntensity: +lerp(a.keyI, b.keyI, u).toFixed(3),
    rimColor: rgbInt(lerpRgb(a.rim, b.rim, u)),
    rimIntensity: +lerp(a.rimI, b.rimI, u).toFixed(3),
  };
}

/** Blend time-of-day cel lighting (`base`) with the desktop patch behind her (`ambient = { r, g, b, luma }` in 0..1).
 *  Keeps anime skin natural while tinting fill/rim to match dark editors vs. bright pages and boosting rim separation
 *  on dark backgrounds so she sits inside the screen instead of looking pasted on. */
export function blendDesktopLight(base, ambient) {
  if (!ambient || !Number.isFinite(+ambient.luma)) return base;
  const r = clamp01(ambient.r), g = clamp01(ambient.g), b = clamp01(ambient.b);
  const luma = clamp01(ambient.luma);
  // Centered brightness offset: -1 on pure dark (0.0), 0 around mid-tone (0.5), +1 on pure white (1.0)
  const bright = (luma - 0.5) * 2;
  // Normalize colour towards a usable bounce/rim tint (dark editors still have a readable cool/warm hue)
  const peak = Math.max(r, g, b, 0.01);
  const lift = Math.min(1 / peak, 2.2);
  const envRgb = [
    Math.round(clamp01(r * lift * 0.72 + 0.28) * 255),
    Math.round(clamp01(g * lift * 0.72 + 0.28) * 255),
    Math.round(clamp01(b * lift * 0.72 + 0.28) * 255),
  ];
  const groundRgb = [
    Math.round(clamp01(r * 0.65 + 0.14) * 255),
    Math.round(clamp01(g * 0.65 + 0.14) * 255),
    Math.round(clamp01(b * 0.65 + 0.14) * 255),
  ];
  const rimRgb = [
    Math.round(clamp01(r * lift * 0.55 + 0.45) * 255),
    Math.round(clamp01(g * lift * 0.55 + 0.45) * 255),
    Math.round(clamp01(b * lift * 0.55 + 0.45) * 255),
  ];
  return {
    hemiSky: rgbInt(lerpRgb(intRgb(base.hemiSky), envRgb, 0.22)),
    hemiGround: rgbInt(lerpRgb(intRgb(base.hemiGround), groundRgb, 0.30)),
    hemiIntensity: +(base.hemiIntensity * (1 + bright * 0.14)).toFixed(3),
    keyColor: rgbInt(lerpRgb(intRgb(base.keyColor), envRgb, 0.08)),
    keyIntensity: +(base.keyIntensity * (1 + (bright < 0 ? bright * 0.14 : bright * 0.05))).toFixed(3),
    rimColor: rgbInt(lerpRgb(intRgb(base.rimColor), rimRgb, 0.45)),
    rimIntensity: +(base.rimIntensity * (1 - bright * 0.28)).toFixed(3),
  };
}

/** Contact shadow state under her feet (or hips when seated/perched).
 *  Fades and shrinks smoothly when airborne, and disappears cleanly when carried or hidden. */
export function shadowState({ lift = 0, sitW = 0, perchW = 0, held = 0, hidden = false, ledgeY = 0.47 } = {}) {
  const carryFade = 1 - smooth(held / 0.25);
  if (hidden || carryFade <= 0.01) {
    return { visible: false, scaleX: 0.01, scaleZ: 0.01, opacity: 0, offsetY: 0 };
  }
  const air = Math.max(0, +lift || 0);
  const airFade = Math.max(0.18, 1 - air * 3.8);
  const airShrink = Math.max(0.45, 1 - air * 2.2);
  const sit = clamp01(sitW);
  const perch = clamp01(perchW);
  const scaleX = (0.26 + 0.09 * sit - 0.02 * perch) * airShrink;
  const scaleZ = (0.21 + 0.08 * sit - 0.04 * perch) * airShrink;
  const opacity = (0.34 - 0.06 * perch) * airFade * carryFade;
  const offsetY = perch > 0.2 ? ledgeY * perch : 0.002;
  return {
    visible: opacity > 0.01,
    scaleX: +scaleX.toFixed(4),
    scaleZ: +scaleZ.toFixed(4),
    opacity: +opacity.toFixed(4),
    offsetY: +offsetY.toFixed(4),
  };
}

/** Cozy home floor props (cushion + warm mug): gently appear beside her when she settles into a casual floor sit
 *  (not in a dress, at the piano/desk, perched, or carried). */
export function cozyFloorPropState({ sitW = 0, dress = false, asleep = false, tired = 0, hour = 12,
                                     atPiano = false, atDesk = false, perched = false, carried = false } = {}) {
  if (dress || atPiano || atDesk || perched || carried) {
    return { target: 0, steam: 0 };
  }
  const settled = smooth((clamp01(sitW) - 0.72) / 0.28);
  const evening = (hour >= 17 || hour < 8) ? 1 : 0.65;
  const target = settled * Math.max(evening, clamp01(tired), asleep ? 1 : 0);
  const steam = asleep ? 0.25 : 0.9 * settled;
  return { target: +target.toFixed(3), steam: +steam.toFixed(3) };
}

/** Ear-tuft / ahoge vertical spring bias in [-0.35, 0.45]: perks up on curiosity/surprise/excitement,
 *  softens down on tiredness/sadness/sleepiness. */
export function tuftMoodBias({ mood = '', strength = 0, tired = 0, startled = false, breeze = 0 } = {}) {
  const s = clamp01(strength);
  let bias = -0.18 * clamp01(tired);
  if (startled) bias = Math.max(bias, 0.42);
  if (breeze > 0.001) bias += 0.24 * clamp01(breeze);
  if (s > 0.01) {
    if (mood === 'curious' || mood === 'surprised' || mood === 'excited') bias += 0.34 * s;
    else if (mood === 'happy' || mood === 'amused') bias += 0.14 * s;
    else if (mood === 'sad' || mood === 'sleepy') bias -= 0.24 * s;
    else if (mood === 'shy') bias -= 0.10 * s;
  }
  return Math.max(-0.35, Math.min(0.45, +bias.toFixed(4)));
}

/** Persistent zero-allocation state for expressive fox-ear tuft / ahoge micro-twitches. */
export function createTuftTwitch(seed = 0.53) {
  return {
    seed: (+seed > 0 && +seed < 1) ? +seed : 0.53,
    stepCount: 1,
    nextIdleAt: 6.8,
    activeAt: -99,
    secondAt: -99,
    amp: 0,
    dir: 1,
    cooldownUntil: -99,
    lift: 0,
    tiltX: 0,
  };
}

function nextTuftRand(state) {
  const n = state.stepCount++;
  const v = Math.sin(n * 127.1 + state.seed * 311.7) * 43758.5453;
  return v - Math.floor(v);
}

/** Advances the fox-ear tuft micro-twitch controller one frame (zero allocations):
 *  - Spontaneous aperiodic single/double flicks every ~8.5–15 s while awake.
 *  - Instant attentive perk when your voice starts, a new window appears, typing begins, or the cursor approaches. */
export function tuftTwitchStep(state, { t = 0, asleep = false, voiceStarted = false, newWindow = false,
                                        typed = false, hoverNotice = false } = {}) {
  if (!state) return { lift: 0, tiltX: 0 };
  if (asleep) {
    state.lift = 0;
    state.tiltX = 0;
    return state;
  }
  const now = +t || 0;
  const reactive = voiceStarted || newWindow || typed || hoverNotice;
  if (reactive && now >= state.cooldownUntil) {
    state.activeAt = now;
    state.amp = (voiceStarted || hoverNotice) ? 0.28 : 0.22;
    state.dir = -state.dir;
    state.secondAt = voiceStarted ? now + 0.14 : -99;
    state.cooldownUntil = now + 1.45;
    state.nextIdleAt = Math.max(state.nextIdleAt, now + 6.2);
  } else if (now >= state.nextIdleAt && now >= state.cooldownUntil) {
    const u1 = nextTuftRand(state), u2 = nextTuftRand(state), u3 = nextTuftRand(state);
    state.activeAt = now;
    state.amp = 0.18 + 0.08 * u1;
    state.dir = u2 < 0.5 ? -1 : 1;
    state.secondAt = u3 > 0.68 ? now + 0.14 : -99;
    state.cooldownUntil = now + 1.2;
    state.nextIdleAt = now + 8.5 + 6.5 * u2;
  }
  const w = Math.max(tuftPulse(now - state.activeAt), 0.78 * tuftPulse(now - state.secondAt)) * state.amp;
  state.lift = w;
  state.tiltX = state.dir * 0.16 * w;
  return state;
}

function tuftPulse(age) {
  if (age <= 0 || age >= 0.26) return 0;
  return smooth(age / 0.075) * smooth((0.26 - age) / 0.185);
}

// ── Three.js scene builders ──

export function buildGroundShadow(THREE) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  g.addColorStop(0.0, 'rgba(22, 16, 36, 0.85)');
  g.addColorStop(0.45, 'rgba(22, 16, 36, 0.42)');
  g.addColorStop(0.8, 'rgba(22, 16, 36, 0.10)');
  g.addColorStop(1.0, 'rgba(22, 16, 36, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.34 });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = -1;
  return mesh;
}

export function updateGroundShadow(shadow, x, stageY, z, st) {
  if (!shadow) return;
  shadow.visible = !!st.visible;
  if (!shadow.visible) return;
  shadow.position.set(x, stageY + st.offsetY, z);
  shadow.scale.set(st.scaleX, st.scaleZ, 1);
  shadow.material.opacity = st.opacity;
}

function makeVfxTexture(THREE, kind) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const g = canvas.getContext('2d');
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineCap = 'round';
  if (kind === 'happy' || kind === 'star') {
    const paintStar = (cx, cy, outer, inner, fill) => {
      g.save();
      g.translate(cx, cy);
      g.beginPath();
      for (let i = 0; i < 8; i++) {
        const r = i % 2 === 0 ? outer : inner;
        const a = (i * Math.PI) / 4;
        g.lineTo(r * Math.cos(a), r * Math.sin(a));
      }
      g.closePath();
      g.lineWidth = 7;
      g.strokeStyle = '#1a1426';
      g.stroke();
      g.fillStyle = fill;
      g.fill();
      g.restore();
    };
    if (kind === 'star') {
      paintStar(38, 44, 28, 9, '#fff09c');
      paintStar(68, 66, 15, 5, '#ffd4f0');
    } else {
      paintStar(48, 48, 34, 11, '#ffe28a');
    }
  } else if (kind === 'sweat') {
    g.save();
    g.beginPath();
    g.moveTo(48, 14);
    g.bezierCurveTo(68, 44, 72, 68, 48, 80);
    g.bezierCurveTo(24, 68, 28, 44, 48, 14);
    g.closePath();
    g.lineWidth = 9;
    g.strokeStyle = '#1a1426';
    g.stroke();
    g.fillStyle = '#7ad4ff';
    g.fill();
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.ellipse(40, 56, 5, 9, -0.3, 0, Math.PI * 2);
    g.fill();
    g.restore();
  } else if (kind === 'anger') {
    g.save();
    g.translate(48, 48);
    g.lineWidth = 10;
    g.strokeStyle = '#1a1426';
    for (const rot of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      g.save();
      g.rotate(rot + 0.2);
      g.beginPath();
      g.moveTo(-10, -26);
      g.quadraticCurveTo(-4, -10, -24, -4);
      g.stroke();
      g.strokeStyle = '#ff6b93';
      g.lineWidth = 5;
      g.stroke();
      g.restore();
      g.strokeStyle = '#1a1426';
      g.lineWidth = 10;
    }
    g.restore();
  } else {
    const glyph = kind === 'surprise' ? '!' : kind === 'curious' ? '?' : kind === 'heart' ? '♥' : kind === 'music' ? '♪' : 'z';
    const fill = kind === 'surprise' ? '#ff9ec7' : kind === 'curious' ? '#8be0ff' : kind === 'heart' ? '#ff8fb8' : kind === 'music' ? '#ffd78a' : '#c6b4ff';
    g.font = '900 58px "Nunito", "Noto Sans", sans-serif';
    g.lineWidth = 10;
    g.strokeStyle = '#1a1426';
    g.strokeText(glyph, 48, 50);
    g.fillStyle = fill;
    g.fillText(glyph, 48, 50);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Crisp anime comic VFX sprite pool (`surprise`, `curious`, `happy`, `star`, `sweat`, `anger`, `music`, `sleepy`, `heart`). */
export function buildAnimeVfx(THREE, scene, count = 8) {
  const kinds = ['surprise', 'curious', 'happy', 'star', 'sweat', 'anger', 'music', 'sleepy', 'heart'];
  const textures = Object.fromEntries(kinds.map(k => [k, makeVfxTexture(THREE, k)]));
  const pool = Array.from({ length: count }, () => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: textures.happy, transparent: true, depthWrite: false }));
    s.visible = false;
    s.renderOrder = 5;
    s.userData = { age: 99, life: 1, kind: 'happy', base: new THREE.Vector3(), driftX: 0, rise: 0.14, size: 0.105, pop: 1 };
    scene.add(s);
    return s;
  });
  const lastSpawn = new Map();
  return {
    spawn(kind, at, { size = 0.105, life = 1.35, driftX = 0.03, rise = 0.14, cooldown = 0.65, now = 0 } = {}) {
      if (!textures[kind] || !at) return false;
      const prev = lastSpawn.get(kind) ?? -Infinity;
      if (now - prev < cooldown) return false;
      const s = pool.find(p => p.userData.age >= p.userData.life) || pool[0];
      lastSpawn.set(kind, now);
      s.material.map = textures[kind];
      s.material.needsUpdate = true;
      s.userData.age = 0;
      s.userData.life = life;
      s.userData.kind = kind;
      s.userData.base.set(at[0], at[1], at[2]);
      s.userData.driftX = driftX;
      s.userData.rise = rise;
      s.userData.size = size;
      s.position.set(at[0], at[1], at[2]);
      s.material.opacity = 0;
      s.scale.setScalar(size * 0.4);
      s.visible = true;
      return true;
    },
    update(dt) {
      for (const s of pool) {
        const u = s.userData;
        if (u.age >= u.life) { s.visible = false; continue; }
        u.age += dt;
        const k = Math.min(1, u.age / u.life);
        const pop = u.age < 0.18 ? 1 + 0.25 * Math.sin(Math.PI * (u.age / 0.18)) : 1;
        const sway = u.kind === 'sleepy' ? 0.018 * Math.sin(u.age * 4.2) : 0;
        s.position.set(
          u.base.x + u.driftX * k + sway,
          u.base.y + u.rise * smooth(k),
          u.base.z,
        );
        const fade = Math.min(1, u.age / 0.12) * (1 - smooth((k - 0.65) / 0.35));
        s.material.opacity = fade;
        s.scale.setScalar(u.size * pop * (0.75 + 0.25 * Math.min(1, u.age / 0.16)));
      }
    },
    clear() {
      for (const s of pool) { s.visible = false; s.userData.age = 99; }
    },
  };
}

/** Cozy toon-shaded zabuton cushion + warm mug that gently appear beside her when she settles on the floor. */
export function buildCozyProps(THREE, scene) {
  const steps = new THREE.DataTexture(new Uint8Array([120, 120, 120, 255, 200, 200, 200, 255, 255, 255, 255, 255]), 3, 1);
  steps.minFilter = steps.magFilter = THREE.NearestFilter;
  steps.needsUpdate = true;
  const lineMat = new THREE.MeshBasicMaterial({ color: 0x1a1426, side: THREE.BackSide, transparent: true });
  const mats = [lineMat];
  const toon = color => {
    const m = new THREE.MeshToonMaterial({ color, gradientMap: steps, transparent: true });
    mats.push(m);
    return m;
  };
  const add = (parent, geo, mat, at = [0, 0, 0], { scale = [1, 1, 1], rot = [0, 0, 0], outline = 0.04 } = {}) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(...at);
    m.scale.set(...scale);
    m.rotation.set(...rot);
    if (outline) {
      const shell = new THREE.Mesh(geo, lineMat);
      shell.scale.setScalar(1 + outline);
      m.add(shell);
    }
    parent.add(m);
    return m;
  };

  const group = new THREE.Group();
  // Soft rounded floor cushion under her
  add(group, new THREE.CylinderGeometry(0.17, 0.185, 0.036, 24), toon(0x52457a), [0, 0.018, 0.02], { scale: [1.05, 1, 0.95], outline: 0.035 });
  add(group, new THREE.TorusGeometry(0.168, 0.008, 8, 28), toon(0xb9a3ff), [0, 0.034, 0.02], { rot: [Math.PI / 2, 0, 0], scale: [1.04, 0.94, 1], outline: 0 });

  // Little mug resting slightly beside her
  const mug = new THREE.Group();
  mug.position.set(0.19, 0, 0.11);
  add(mug, new THREE.CylinderGeometry(0.025, 0.022, 0.052, 16), toon(0xf6f0ff), [0, 0.026, 0], { outline: 0.05 });
  add(mug, new THREE.CylinderGeometry(0.021, 0.021, 0.004, 14), toon(0x8e5c42), [0, 0.048, 0], { outline: 0 });
  add(mug, new THREE.TorusGeometry(0.014, 0.004, 6, 12, Math.PI), toon(0xf6f0ff), [0.024, 0.027, 0], { rot: [0, 0, -Math.PI / 2], outline: 0.06 });
  group.add(mug);

  // Subtle animated steam wisps rising from the mug
  const steamMat = new THREE.MeshBasicMaterial({ color: 0xf4eeff, transparent: true, opacity: 0.35, depthWrite: false });
  const wisps = [0, 1, 2].map(i => {
    const w = new THREE.Mesh(new THREE.SphereGeometry(0.007, 8, 6), steamMat.clone());
    w.userData.phase = i / 3;
    mug.add(w);
    return w;
  });

  group.visible = false;
  scene.add(group);

  let shown = 0;
  return {
    group,
    update(dt, t, x, stageY, z, sitSide, state) {
      const rate = state.target > shown ? 2.2 : 3.2;
      const step = Math.min(1, rate * Math.max(0, dt));
      shown += (state.target - shown) * step;
      group.visible = shown > 0.015;
      if (!group.visible) return;
      group.position.set(x, stageY, z);
      group.scale.setScalar(0.7 + 0.3 * shown);
      mug.position.x = (sitSide >= 0 ? 1 : -1) * 0.21;
      for (const m of mats) m.opacity = shown;
      for (const w of wisps) {
        const u = ((t * 0.42 + w.userData.phase) % 1);
        w.position.set(0.008 * Math.sin(t * 2.1 + w.userData.phase * 6), 0.062 + 0.065 * u, 0);
        w.scale.setScalar(0.6 + 0.9 * u);
        w.material.opacity = shown * state.steam * 0.45 * Math.sin(Math.PI * u);
      }
    },
  };
}

/** MToon shading profiles by VRoid material group: warm rose cel shadows on skin/face so flesh never turns muddy,
 *  cool indigo shadows + anisotropic MatCap sheen on hair and clothes, and silhouette rim separation. */
export const SHADING = {
  face:  { toony: 0.70, shift: -0.46, shade: [0.95, 0.79, 0.84], rim: 0.16, power: 5.2, lift: 0.008, tint: [1.00, 0.94, 0.96] },
  skin:  { toony: 0.88, shift: -0.30, shade: [0.93, 0.77, 0.82], rim: 0.26, power: 4.6, lift: 0.014, tint: [1.00, 0.93, 0.95] },
  hair:  { toony: 0.95, shift: -0.20, shade: [0.70, 0.68, 0.88], rim: 0.48, power: 4.2, lift: 0.022, tint: [0.88, 0.91, 1.00], matcap: [0.15, 0.16, 0.22] },
  cloth: { toony: 0.95, shift: -0.22, shade: [0.68, 0.67, 0.84], rim: 0.36, power: 4.5, lift: 0.018, tint: [0.86, 0.89, 1.00], matcap: [0.045, 0.050, 0.070] },
};

export function shadingKind(name) {
  if (/highlight/i.test(name)) return 'eyeHighlight';
  if (/iris/i.test(name)) return 'eyeIris';
  if (/_EYE\b|eye/i.test(name)) return null;
  if (/mouth|brow|lash|eyeline/i.test(name)) return null;
  if (/_FACE|face/i.test(name)) return 'face';
  if (/_SKIN|skin|body/i.test(name)) return 'skin';
  if (/_HAIR|hair/i.test(name)) return 'hair';
  return 'cloth';
}

/** Procedural 64x64 anisotropic anime halo MatCap (zero external assets): adds a soft cool-violet angel-ring sheen
 *  across dark hair and subtle fabric depth on dark hoodies as her head and shoulders turn. */
export function makeAnimeMatcapData(size = 64) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const ny = (y / (size - 1)) * 2 - 1;                   // +1 top of sphere (DataTexture row 0 = bottom v=0)
    for (let x = 0; x < size; x++) {
      const nx = (x / (size - 1)) * 2 - 1;
      const r2 = nx * nx + ny * ny;
      const nz = r2 < 1 ? Math.sqrt(1 - r2) : 0;
      const band = Math.exp(-(((ny - 0.44) / 0.14) ** 2)) * Math.pow(Math.max(0, nz), 0.65) * (1 - 0.35 * nx * nx);
      const crown = Math.max(0, ny) * 0.28 * nz;
      const v = Math.min(1, band * 0.92 + crown);
      const idx = (y * size + x) * 4;
      data[idx] = Math.round(226 * v);
      data[idx + 1] = Math.round(232 * v);
      data[idx + 2] = Math.round(255 * v);
      data[idx + 3] = 255;
    }
  }
  return data;
}
