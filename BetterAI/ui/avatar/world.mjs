// Her world on the page: the canvas, the renderer, the scene, the camera and the lights, the things drawn
// round her (shadow, effects, props), and the size of her box. Loaded first; avatar.js and the stages use it.
import * as THREE from 'three';
import { createPianoPlayer } from './piano_play.mjs';
import { buildOrbit } from './orbit.mjs';
import { buildCard } from './card.mjs';
import { buildUmbrella } from './umbrella.mjs';
import { buildGroundShadow, buildAnimeVfx, buildCozyProps } from './atmosphere.mjs';
import { buildPostProcessor } from './postfx.mjs';
import { buildSceneProps } from './scene_props.mjs';
import { hostConfig } from './host.mjs';
import { clipPath } from './clip.mjs';
import { her } from './her.mjs';

const RING_Y = 0.52;
let ringRadius = 0.4;                               // set from what the camera can see (a tall box is narrow)
let strollReach = 0.2;                              // how far to each side she has room to walk
// Hosted (host.mjs): inside another app's scene (MyNotion's room), which renders, lights and steps her.
const HOST = globalThis.ariaHost || null, HOSTED = hostConfig(HOST);
let pxPerUnit = HOSTED.pxPerUnit;                   // screen pixels per unit of her world, where she stands
const canvas = HOSTED.hosted ? document.createElement('canvas') : document.getElementById('stage');
const captionEl = HOSTED.hosted ? document.createElement('div') : document.getElementById('caption');

let renderer, postfx = null;
if (HOSTED.ownRenderer) {
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, premultipliedAlpha: true });
  } catch (e) {
    window.ariaStatus = 'failed: no WebGL';
    throw e;
  }
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  postfx = buildPostProcessor(THREE, renderer, { ownRenderer: true });
} else {
  renderer = { render() {}, setSize() {}, setPixelRatio() {}, setClearColor() {} };   // the host draws her
}

// Her own world. Hosted, it is the host's stage group: everything she adds goes where the host put the stage.
const scene = HOSTED.hosted ? HOST.stage : new THREE.Scene();
const camera = new THREE.PerspectiveCamera(22, 0.75, 0.1, 20);
camera.position.set(0, 0.54, 3.15);
camera.lookAt(0, 0.54, 0);
// Cel-shaded characters want one clear light from the front and above (it draws the shade line under the chin
// and on the far cheek), restrained fill so warm/cool shadeColorFactor bands read crisply, and a soft back-rim light
// so MToon's silhouette rim highlights separate her cleanly from any desktop behind her.
const hemi = new THREE.HemisphereLight(0xffffff, 0x887cb0, 0.56);
if (HOSTED.ownLights) scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 1.80);
sun.position.set(1.15, 1.75, 2.35);
if (HOSTED.ownLights) scene.add(sun);
const rimLight = new THREE.DirectionalLight(0xf2eeff, 0.42);
rimLight.position.set(-1.35, 1.65, -2.1);
if (HOSTED.ownLights) scene.add(rimLight);
const applyLight = lit => {
  hemi.color.setHex(lit.hemiSky);
  hemi.groundColor.setHex(lit.hemiGround);
  hemi.intensity = lit.hemiIntensity;
  sun.color.setHex(lit.keyColor);
  sun.intensity = lit.keyIntensity;
  rimLight.color.setHex(lit.rimColor);
  rimLight.intensity = lit.rimIntensity;
};
const groundShadow = buildGroundShadow(THREE);
if (HOSTED.ownLights) scene.add(groundShadow);      // hosted: the room's own shadows
const animeVfx = buildAnimeVfx(THREE, scene);
const cozyProps = buildCozyProps(THREE, scene);
const scenePropsView = buildSceneProps(THREE, scene);
window.ariaPropEvents = [];
window.ariaDesktopEvent = null;

function resize() {
  const w = HOSTED.hosted ? 300 : her.boxSize?.[0] || window.innerWidth || 300;
  const h = HOSTED.hosted ? 400 : her.boxSize?.[1] || window.innerHeight || 400;
  renderer.setSize(w, h, false);
  postfx?.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  const halfWidth = Math.tan(camera.fov * Math.PI / 360) * camera.position.z * camera.aspect;
  ringRadius = Math.max(0.2, Math.min(0.4, halfWidth - 0.075));
  strollReach = Math.max(0, Math.min(0.3, halfWidth - 0.21));    // room for her hair swinging out at the edge
  pxPerUnit = HOSTED.hosted ? HOSTED.pxPerUnit : h / (2 * Math.tan(camera.fov * Math.PI / 360) * camera.position.z);
}
window.addEventListener('resize', resize);
resize();

const hostQ = new THREE.Quaternion(), hostStageQ = new THREE.Quaternion();   // hosted: the stage's real turn
const orbit = buildOrbit(THREE, scene, { camera, captionEl, ringY: RING_Y });
const ring = orbit.ring, props = orbit.props;
const testCardView = buildCard(THREE, scene, q => {
  if (HOSTED.hosted) {                              // face the host's camera from inside the stage it may have turned
    HOST.camera.getWorldQuaternion(q);
    q.premultiply(hostQ.copy(hostStageQ).invert());
  } else q.copy(camera.quaternion);
});
const umbrellaView = buildUmbrella(THREE, scene);
const pianoPlayer = createPianoPlayer(THREE, scene);
function applyClip() {
  canvas.style.clipPath = clipPath(window.innerWidth, window.innerHeight, her.keepRect, her.coverRect);
}

/** Where the window's top edge has to be, in units above her feet, for her to sit on it: her box's bottom is
 *  this far below her feet (the camera sees a little below the floor). */
function boxBottom() { return 0.54 - Math.tan(camera.fov * Math.PI / 360) * camera.position.z; }

export { HOST, HOSTED, RING_Y, animeVfx, applyClip, applyLight, boxBottom, camera, canvas, captionEl, cozyProps,
         groundShadow, hostStageQ, orbit, pianoPlayer, postfx, props, pxPerUnit, renderer, resize, ring, ringRadius,
         scene, scenePropsView, strollReach, testCardView, umbrellaView };
