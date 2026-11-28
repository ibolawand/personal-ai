// Alpha-safe selective HDR bloom + ACES Filmic composite for Aria's transparent desktop overlay.
// Renders into a 4x MSAA HalfFloat (RGBA16F) target so thin MToon outlines stay razor-sharp, extracts only HDR
// peaks (> threshold: eye catchlights, grazing rim peaks, star/music VFX) via a soft-knee Dual-Kawase pyramid,
// and writes strictly valid premultiplied RGBA (0 <= rgb <= a <= 1, exact 0 on empty pixels) so X11 compositors
// never show dark boxes on white windows or bright fringes on dark ones.

export const POSTFX = {
  exposure: 1.04,
  threshold: 1.02,
  knee: 0.24,
  strength: 0.24,
  samples: 4,
};

const clamp01 = x => Math.max(0, Math.min(1, +x || 0));

/** Whether selective post-processing should run: only on Aria's own WebGL2 desktop renderer when not on battery. */
export function shouldUseBloom({ ownRenderer = true, onBattery = false, enabled = true, webgl2 = true, width = 300, height = 400 } = {}) {
  return !!(ownRenderer && enabled && !onBattery && webgl2 && width > 0 && height > 0);
}

/** Soft-knee HDR bright-pass extraction matching the fragment shader (operates on premultiplied linear RGB). */
export function extractBrightPixel([r = 0, g = 0, b = 0, a = 0], threshold = POSTFX.threshold, knee = POSTFX.knee) {
  if (!(a > 0)) return [0, 0, 0];
  const peak = Math.max(r, g, b);
  if (peak <= 1e-6) return [0, 0, 0];
  const soft = peak - threshold + knee;
  const softTerm = soft > 0 ? (Math.min(soft, 2 * knee) ** 2) / Math.max(1e-5, 4 * knee + 1e-5) : 0;
  const contrib = Math.max(peak - threshold, softTerm) / peak;
  return [r * contrib, g * contrib, b * contrib];
}

/** ACES Filmic (Stephen Hill RRT+ODT fit, matching Three.js ACESFilmicToneMapping) on a single linear RGB triplet. */
export function acesFilmicRgb([r = 0, g = 0, b = 0], exposure = POSTFX.exposure) {
  const e = (+exposure || 1) / 0.6;
  let x = Math.max(0, r * e), y = Math.max(0, g * e), z = Math.max(0, b * e);
  // sRGB => XYZ => D65_2_D60 => AP1 => RRT_SAT
  let a0 = 0.59719 * x + 0.35458 * y + 0.04823 * z;
  let a1 = 0.07600 * x + 0.90834 * y + 0.01566 * z;
  let a2 = 0.02840 * x + 0.13383 * y + 0.83777 * z;
  const rrt = v => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081);
  a0 = rrt(a0); a1 = rrt(a1); a2 = rrt(a2);
  // ODT_SAT => XYZ => D60_2_D65 => sRGB
  const ox =  1.60475 * a0 - 0.53108 * a1 - 0.07367 * a2;
  const oy = -0.10208 * a0 + 1.10813 * a1 - 0.00605 * a2;
  const oz = -0.00327 * a0 - 0.07276 * a1 + 1.07602 * a2;
  return [clamp01(ox), clamp01(oy), clamp01(oz)];
}

function linearToSrgbChannel(c) {
  const v = clamp01(c);
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

/** Alpha-safe premultiplied composite matching the final GLSL shader:
 *  - Empty background with no bloom -> exact [0, 0, 0, 0]
 *  - Output always satisfies 0 <= r,g,b <= a <= 1 (valid premultiplied ARGB for X11/Chromium compositors)
 *  - Minimal alpha footprint outside the silhouette (`a = max(sa, max(rgb))`) so white windows behind her never grey out. */
export function compositePremultiplied([sr = 0, sg = 0, sb = 0, sa = 0], [br = 0, bg = 0, bb = 0],
                                       { exposure = POSTFX.exposure, strength = POSTFX.strength } = {}) {
  const a = clamp01(sa);
  const straight = a > 1e-4 ? [sr / a, sg / a, sb / a] : [0, 0, 0];
  const mappedScene = acesFilmicRgb(straight, exposure).map(linearToSrgbChannel);
  const bloomScaled = [Math.max(0, br * strength), Math.max(0, bg * strength), Math.max(0, bb * strength)];
  const mappedBloom = acesFilmicRgb(bloomScaled, exposure).map(linearToSrgbChannel);
  const damp = 1 - 0.25 * a;
  const rawR = mappedScene[0] * a + mappedBloom[0] * damp;
  const rawG = mappedScene[1] * a + mappedBloom[1] * damp;
  const rawB = mappedScene[2] * a + mappedBloom[2] * damp;
  const outA = clamp01(Math.max(a, rawR, rawG, rawB));
  return [
    Math.min(outA, clamp01(rawR)),
    Math.min(outA, clamp01(rawG)),
    Math.min(outA, clamp01(rawB)),
    outA,
  ];
}

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const BRIGHT_DOWNSAMPLE_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tInput;
uniform vec2 uTexel;
uniform float uThreshold;
uniform float uKnee;
varying vec2 vUv;

vec3 extractBright(vec4 c) {
  if (c.a <= 0.0001) return vec3(0.0);
  float peak = max(c.r, max(c.g, c.b));
  if (peak <= 0.00001) return vec3(0.0);
  float soft = clamp(peak - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  float softTerm = (soft * soft) / (4.0 * uKnee + 0.0001);
  float contrib = max(peak - uThreshold, softTerm) / peak;
  return c.rgb * contrib;
}

void main() {
  vec2 d = uTexel * 1.0;
  vec3 sum = extractBright(texture2D(tInput, vUv)) * 0.5;
  sum += extractBright(texture2D(tInput, vUv + vec2(-d.x, -d.y))) * 0.125;
  sum += extractBright(texture2D(tInput, vUv + vec2( d.x, -d.y))) * 0.125;
  sum += extractBright(texture2D(tInput, vUv + vec2(-d.x,  d.y))) * 0.125;
  sum += extractBright(texture2D(tInput, vUv + vec2( d.x,  d.y))) * 0.125;
  gl_FragColor = vec4(sum, 1.0);
}
`;

const KAWASE_DOWN_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tInput;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  vec2 d = uTexel * 1.25;
  vec3 sum = texture2D(tInput, vUv).rgb * 0.5;
  sum += texture2D(tInput, vUv + vec2(-d.x, -d.y)).rgb * 0.125;
  sum += texture2D(tInput, vUv + vec2( d.x, -d.y)).rgb * 0.125;
  sum += texture2D(tInput, vUv + vec2(-d.x,  d.y)).rgb * 0.125;
  sum += texture2D(tInput, vUv + vec2( d.x,  d.y)).rgb * 0.125;
  gl_FragColor = vec4(sum, 1.0);
}
`;

const KAWASE_UP_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tInput;
uniform sampler2D tHigh;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  vec2 d = uTexel * 1.35;
  vec3 sum = vec3(0.0);
  sum += texture2D(tInput, vUv + vec2(-d.x * 2.0, 0.0)).rgb;
  sum += texture2D(tInput, vUv + vec2(-d.x,  d.y)).rgb * 2.0;
  sum += texture2D(tInput, vUv + vec2( 0.0,  d.y * 2.0)).rgb;
  sum += texture2D(tInput, vUv + vec2( d.x,  d.y)).rgb * 2.0;
  sum += texture2D(tInput, vUv + vec2( d.x * 2.0, 0.0)).rgb;
  sum += texture2D(tInput, vUv + vec2( d.x, -d.y)).rgb * 2.0;
  sum += texture2D(tInput, vUv + vec2( 0.0, -d.y * 2.0)).rgb;
  sum += texture2D(tInput, vUv + vec2(-d.x, -d.y)).rgb * 2.0;
  vec3 blurred = sum / 12.0;
  vec3 hi = texture2D(tHigh, vUv).rgb;
  gl_FragColor = vec4(0.65 * blurred + 0.35 * hi, 1.0);
}
`;

const COMPOSITE_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform float uExposure;
uniform float uStrength;
varying vec2 vUv;

vec3 acesFilmic(vec3 col) {
  col = max(vec3(0.0), col * (uExposure / 0.6));
  const mat3 inMat = mat3(
    0.59719, 0.07600, 0.02840,
    0.35458, 0.90834, 0.13383,
    0.04823, 0.01566, 0.83777
  );
  const mat3 outMat = mat3(
     1.60475, -0.10208, -0.00327,
    -0.53108,  1.10813, -0.07276,
    -0.07367, -0.00605,  1.07602
  );
  vec3 v = inMat * col;
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return clamp(outMat * (a / b), 0.0, 1.0);
}

vec3 toSrgb(vec3 c) {
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), c));
}

void main() {
  vec4 sc = texture2D(tScene, vUv);
  float sa = clamp(sc.a, 0.0, 1.0);
  vec3 straight = sa > 0.0001 ? sc.rgb / sa : vec3(0.0);
  vec3 sceneSrgb = toSrgb(acesFilmic(straight));
  vec3 bloomRaw = max(vec3(0.0), texture2D(tBloom, vUv).rgb * uStrength);
  vec3 bloomSrgb = toSrgb(acesFilmic(bloomRaw));
  vec3 rawRgb = sceneSrgb * sa + bloomSrgb * (1.0 - 0.25 * sa);
  float outA = clamp(max(sa, max(rawRgb.r, max(rawRgb.g, rawRgb.b))), 0.0, 1.0);
  gl_FragColor = vec4(min(rawRgb, vec3(outA)), outA);
}
`;

export function buildPostProcessor(THREE, renderer, { ownRenderer = true } = {}) {
  const webgl2 = !!renderer?.capabilities?.isWebGL2;
  const gl = renderer?.getContext?.();
  const canHalfFloat = !!(webgl2 && gl && (gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')));

  let enabled = true, onBattery = false;
  let cssW = 300, cssH = 400;
  let allocatedW = 0, allocatedH = 0;
  let rtScene = null, rtDown1 = null, rtDown2 = null, rtUp1 = null;

  if (ownRenderer && renderer.toneMapping !== undefined) {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = POSTFX.exposure;
  }

  // Single fullscreen triangle avoids diagonal quad seam and extra vertices
  const quadGeo = new THREE.BufferGeometry();
  quadGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  quadGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const mkMat = (fragmentShader, uniforms) => new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    toneMapped: false,
  });

  const brightMat = mkMat(BRIGHT_DOWNSAMPLE_FRAG, {
    tInput: { value: null },
    uTexel: { value: new THREE.Vector2(1 / 300, 1 / 400) },
    uThreshold: { value: POSTFX.threshold },
    uKnee: { value: POSTFX.knee },
  });
  const downMat = mkMat(KAWASE_DOWN_FRAG, {
    tInput: { value: null },
    uTexel: { value: new THREE.Vector2(1 / 150, 1 / 200) },
  });
  const upMat = mkMat(KAWASE_UP_FRAG, {
    tInput: { value: null },
    tHigh: { value: null },
    uTexel: { value: new THREE.Vector2(1 / 75, 1 / 100) },
  });
  const compMat = mkMat(COMPOSITE_FRAG, {
    tScene: { value: null },
    tBloom: { value: null },
    uExposure: { value: POSTFX.exposure },
    uStrength: { value: POSTFX.strength },
  });

  const quadMesh = new THREE.Mesh(quadGeo, brightMat);
  quadMesh.frustumCulled = false;
  const quadScene = new THREE.Scene();
  quadScene.add(quadMesh);

  function ensureTargets() {
    const pr = renderer.getPixelRatio ? renderer.getPixelRatio() : 1;
    const pw = Math.max(4, Math.round(cssW * pr));
    const ph = Math.max(4, Math.round(cssH * pr));
    if (rtScene && allocatedW === pw && allocatedH === ph) return;
    allocatedW = pw;
    allocatedH = ph;
    const type = canHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;
    const maxSamples = renderer.capabilities?.maxSamples ?? 0;
    const samples = webgl2 ? Math.min(POSTFX.samples, maxSamples) : 0;
    const baseOpts = {
      type,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      colorSpace: THREE.LinearSRGBColorSpace,
      depthBuffer: false,
      stencilBuffer: false,
    };
    rtScene?.dispose(); rtDown1?.dispose(); rtDown2?.dispose(); rtUp1?.dispose();
    rtScene = new THREE.WebGLRenderTarget(pw, ph, { ...baseOpts, depthBuffer: true, samples });
    const w2 = Math.max(2, pw >> 1), h2 = Math.max(2, ph >> 1);
    const w4 = Math.max(2, pw >> 2), h4 = Math.max(2, ph >> 2);
    rtDown1 = new THREE.WebGLRenderTarget(w2, h2, baseOpts);
    rtDown2 = new THREE.WebGLRenderTarget(w4, h4, baseOpts);
    rtUp1 = new THREE.WebGLRenderTarget(w2, h2, baseOpts);
    brightMat.uniforms.uTexel.value.set(1 / pw, 1 / ph);
    downMat.uniforms.uTexel.value.set(1 / w2, 1 / h2);
    upMat.uniforms.uTexel.value.set(1 / w4, 1 / h4);
  }

  return {
    setSize(w, h) {
      cssW = Math.max(1, +w || 300);
      cssH = Math.max(1, +h || 400);
    },
    setBattery(discharging) { onBattery = !!discharging; },
    setEnabled(on) { enabled = !!on; },
    isActive() {
      return shouldUseBloom({ ownRenderer, onBattery, enabled, webgl2, width: cssW, height: cssH });
    },
    render(scene, camera) {
      if (!ownRenderer) return;
      if (!this.isActive()) {
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = POSTFX.exposure;
        renderer.setRenderTarget(null);
        renderer.render(scene, camera);
        return;
      }
      ensureTargets();
      // 1. Render linear HDR scene into 4x MSAA HalfFloat target (Three.js resolves MSAA into rtScene.texture)
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.setRenderTarget(rtScene);
      renderer.clear(true, true, false);
      renderer.render(scene, camera);

      // 2. Soft-knee HDR bright-pass + 1/2 downsample
      quadMesh.material = brightMat;
      brightMat.uniforms.tInput.value = rtScene.texture;
      renderer.setRenderTarget(rtDown1);
      renderer.render(quadScene, quadCam);

      // 3. 1/4 Kawase downsample blur
      quadMesh.material = downMat;
      downMat.uniforms.tInput.value = rtDown1.texture;
      renderer.setRenderTarget(rtDown2);
      renderer.render(quadScene, quadCam);

      // 4. 1/2 Kawase tent upsample + multi-scale combine
      quadMesh.material = upMat;
      upMat.uniforms.tInput.value = rtDown2.texture;
      upMat.uniforms.tHigh.value = rtDown1.texture;
      renderer.setRenderTarget(rtUp1);
      renderer.render(quadScene, quadCam);

      // 5. Alpha-safe premultiplied ACES Filmic composite to transparent canvas
      quadMesh.material = compMat;
      compMat.uniforms.tScene.value = rtScene.texture;
      compMat.uniforms.tBloom.value = rtUp1.texture;
      renderer.setRenderTarget(null);
      renderer.clear(true, true, false);
      renderer.render(quadScene, quadCam);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
    },
  };
}
