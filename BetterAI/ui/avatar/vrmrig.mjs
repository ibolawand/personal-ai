// A VRM file (for example an avatar exported from VRoid Studio) behind the same few methods the built-in figure
// has (figure.mjs), so avatar.js doesn't care which one she is. Used only when ARIA_AVATAR names a file.
// Tried on VRoid's "AvatarSample_B" (a VRM 0.x file) on 2026-11-13. If loading throws, avatar.js keeps the built-in figure.
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils, VRMExpression, VRMExpressionMorphTargetBind, VRMSpringBoneCollider, VRMSpringBoneColliderShapeCapsule, VRMSpringBoneColliderShapePlane, VRMSpringBoneColliderShapeSphere } from '@pixiv/three-vrm';
import { followJoint, dressSitFor } from './logic.mjs';
import { blinkExpressions, blinkPair, hasArkitFace, vrmCharacterExpressions, clampPresetBlink } from './presence.mjs';
import { hasVroidFace, vroidFaceExpressions, clampVroidBlink, VROID_MORPH_NAMES } from './face_vroid.mjs';
import { loadMotions, MASKS, walkTime } from './motions.mjs';
import { hairGroup, hairGroupRich, springGroup, springProfile, hairJointStiffness, hairJointDrag, chainHash, HAIR_TIP_GRAVITY, SPRING_COLLIDER_GROW, worldSpaceGroup, springSubsteps, springRateScale, isTeleport, verletVelocityScale } from './hair.mjs';
import { vrmFlip } from './model_version.mjs';
import { drapeWeight, drapeGroup, thighTop, skirtDrive, floorColliderY, FLOOR_MARGIN } from './drape.mjs';
import { pointSegmentDistance, capsuleDepth, armPushAngle } from './guard.mjs';
import { tailJointPhysics } from './tail.mjs';
import { SHADING, shadingKind, makeAnimeMatcapData } from './atmosphere.mjs';

const HEIGHT = 0.95;        // the built-in figure's height: the camera and the ring are set up for it

export async function loadVrm(THREE, url, { motionsBase = null } = {}) {
  const loader = new GLTFLoader();
  loader.register(parser => new VRMLoaderPlugin(parser));
  const gltf = await loader.loadAsync(url);
  const vrm = gltf.userData.vrm;
  if (!vrm) throw new Error('not a VRM file');
  VRMUtils.rotateVRM0(vrm);                         // older VRM files face the other way
  // ...and after being turned round, their bones nod and tilt the other way too (turning left and right is the same)
  const flip = vrmFlip(vrm.meta?.metaVersion);

  polishShading(THREE, vrm.scene);
  const root = new THREE.Group();
  root.add(vrm.scene);
  const box = new THREE.Box3().setFromObject(vrm.scene);
  const scale = HEIGHT / Math.max(0.01, box.max.y - box.min.y);
  vrm.scene.scale.setScalar(scale);
  vrm.scene.position.y = -box.min.y * scale;
  // three-vrm's spring bones work in world units: collider and hair radii, and the pull of stiffness and gravity,
  // are not scaled with the model. Shrunk to fit, every collider was too big for her (1.65x for the first model)
  // and pushed her hair out from her head and back, so it stuck out stiffly instead of hanging and swinging.
  const springs = vrm.springBoneManager;
  if (springs) {
    const shapes = new Set([...(springs.colliders ?? [])].map(c => c.shape).filter(sh => sh && 'radius' in sh));
    for (const shape of shapes) shape.radius *= scale;          // once each, even if colliders share a shape
    for (const j of springs.joints ?? []) {
      j.settings.hitRadius *= scale;
      j.settings.stiffness *= scale;
      j.settings.gravityPower *= scale;
    }
  }

  // Her hair hangs. The file gives the hair stiff chains with almost no gravity, so every strand holds the shape it
  // was modelled in; tipped or turned, hair down to her hips stood out and stayed there. Override the springs by
  // chain (hair.mjs): the long chains get softness, real downward gravity and the most air; the short front bangs
  // stay stiff and light so they never fall over her eyes. A small deterministic difference per chain keeps the
  // strands from swaying in lockstep. Geometry and names choose the group; no fixed joint indexes.
  let floor = null;
  let floorWorldY = null, lastFloorY = 0;
  let tailLedge = null, perchedW = 0;              // perchedW: how far she sits on an edge (no floor under her then)
  let dressSit = false;
  let hoodie = false;
  let draped = [];
  let bodyCapsules = [];
  let guardOn = true;
  const guardFree = { left: 0, right: 0 };          // 0…1 per arm: how much the guard lets that hand into her body (a pocket)
  let dressColliders = [];
  const customColliders = [];                       // every collider we add: updateWorldMatrix() refreshes colliderMatrix
  const springBase = new Map();                     // joint -> { stiffness, gravity, drag } for rate-scaled substepping
  const worldJoints = [];                           // joints simulated in world space (center = null), shifted on teleport
  let prevRootPos = null, prevRootYaw = null;
  const hair = [];                                    // [joint, how far down its strand 0…1, phase, air sway, group]
  const tufts = [];                                   // [joint, down, phase] for top ear tufts / ahoge reactions
  const cloth = [];                                   // [joint, how far down the skirt/coat 0…1, air sway]
  const foxTail = [];                                 // [{ j, basePos, baseQuat, baseScale, parentRestQ, parentRestInvQ }]
  const tailBodyChecks = [];                          // [{ bone, a, b, radius, name }] for tailDebug clearance checks
  if (springs) {
    const jointOf = new Map([...(springs.joints ?? [])].map(j => [j.bone, j]));
    root.updateMatrixWorld(true);
    const headNode = vrm.humanoid?.getNormalizedBoneNode('head');
    const headAt = headNode ? headNode.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3();
    const here = new THREE.Vector3(), next = new THREE.Vector3();
    const chains = new Map();                         // top bone of each chain -> its joints, root first
    const groupOf = new Map();
    const jointGroup = new Map();
    for (const j of jointOf.values()) {
      if (!/hair|skirt|coat|foxtail|hood|bust/i.test(j.bone.name)) continue;
      let top = j.bone;
      while (top.parent && jointOf.has(top.parent)) top = top.parent;
      if (!chains.has(top)) chains.set(top, []);
      chains.get(top).push(j);
    }
    for (const [top, list] of chains) {
      const chain = [];
      for (let bone = top; bone; ) {                  // follow the file's child links: root -> tip
        const j = jointOf.get(bone);
        if (!j) break;
        chain.push(j);
        bone = j.child;
      }
      if (!chain.length) chain.push(...list);
      const rootAt = top.getWorldPosition(new THREE.Vector3());
      let length = 0;
      for (let i = 1; i < chain.length; i++) {
        chain[i - 1].bone.getWorldPosition(here);
        chain[i].bone.getWorldPosition(next);
        length += here.distanceTo(next);
      }
      const isHair = /hair|foxtail|hood|bust/i.test(top.name);
      const rich = isHair && !/foxtail/i.test(top.name) && [...chains.keys()].filter(t => /hair/i.test(t.name)).length > 10;
      const fixed = springGroup(top.name);
      if (fixed === 'hood') hoodie = true;
      const group = fixed || (isHair ? (rich
        ? hairGroupRich({ name: top.name, joints: chain.length, front: rootAt.z > headAt.z + 0.01,
                          back: rootAt.z < headAt.z - 0.02, height: rootAt.y - headAt.y, length })
        : hairGroup({ front: rootAt.z > headAt.z + 0.01, length }))
        : 'coat');
      groupOf.set(top, group);
      const p = springProfile(group, top.name);
      const phase = chainHash(top.name) * Math.PI * 2;
      chain.forEach((j, i) => {
        const down = chain.length > 1 ? i / (chain.length - 1) : 1;
        j.settings.stiffness = hairJointStiffness(group, down, top.name);   // tips softer than roots, by position
        j.settings.gravityPower = Math.min(group === 'braidRope' ? 1.5 : 0.6, p.gravity * (1 + HAIR_TIP_GRAVITY * down));
        j.settings.dragForce = hairJointDrag(group, down, top.name);
        // The last braid joint carries the loose tassel: a little stiffer so it doesn't fan out, but it keeps its
        // weight (rigid and weightless, the whole end of the braid stuck out like a stick).
        if (group === 'braidRope' && i === chain.length - 1) j.settings.stiffness = 0.6;
        j.settings.gravityDir.set(0, -1, 0);
        jointGroup.set(j, group);
        if (worldSpaceGroup(group)) {
          // Clear _center directly (three-vrm's center setter deletes the shared Root inverseCacheProxy used by bangs/hood/bust).
          j._center = null;
          worldJoints.push(j);
        }
        springBase.set(j, { stiffness: j.settings.stiffness, gravity: j.settings.gravityPower, drag: j.settings.dragForce });
        if (group === 'foxTail') foxTail.push({ j });
        else if (group === 'top') tufts.push([j, down, phase + i * 0.4]);
        else if (isHair) hair.push([j, down, phase + i * 0.4, p.sway]);
        else cloth.push([j, down, p.sway]);
      });
    }
    // A linked braid joint may have an extra lobe-top child before the real next joint; three-vrm takes the first
    // child as the spring's tail. Point every spring at the next spring joint (or its own _end leaf), then reset the
    // tails, so the link does not break the physics.
    const jointBones = new Set([...springs.joints].map(j => j.bone));
    for (const j of springs.joints) {
      const next = [...springs.joints].find(k => k.bone.parent === j.bone);
      if (next) j.child = next.bone;
      else {
        const leaves = (j.bone.children ?? []).filter(c => !jointBones.has(c));
        j.child = leaves.find(c => /_end$/.test(c.name)) || leaves[0] || null;
      }
      if (!springBase.has(j)) springBase.set(j, { stiffness: j.settings.stiffness, gravity: j.settings.gravityPower, drag: j.settings.dragForce });
    }
    // The hood, its cords and the bust came with no collider groups at all. Give them the same chest/neck/shoulder
    // and upper-arm colliders the hair already uses, so they cannot pass through the body, chin or arms.
    const bodyGroups = [...springs.joints].find(j => /Hair1_01/i.test(j.bone.name))?.colliderGroups ?? [];
    if (bodyGroups.length) {
      for (const j of springs.joints ?? []) {
        if (/hood|bust/i.test(j.bone.name) && !(j.colliderGroups?.length)) j.colliderGroups = [...bodyGroups];
      }
    }
    // Softer springs swing further: give the face and body colliders a little more room (a small, one-time grow).
    for (const shape of new Set([...(springs.colliders ?? [])].map(c => c.shape).filter(sh => sh && 'radius' in sh)))
      shape.radius *= SPRING_COLLIDER_GROW;
    for (const j of springs.joints ?? []) j.settings.hitRadius *= SPRING_COLLIDER_GROW;
    // Shared helpers to attach custom spheres/capsules to raw humanoid bones (refreshed via customColliders each frame).
    root.updateMatrixWorld(true);
    const rawNode = n => vrm.humanoid?.getRawBoneNode?.(n) ?? vrm.humanoid?.getBoneNode?.(n);
    const worldOf = n => {
      const b = rawNode(n);
      return b ? b.getWorldPosition(new THREE.Vector3()) : null;
    };
    const makeBoneSphere = (boneName, wOff, radius) => {
      const b = rawNode(boneName);
      if (!b) return null;
      const w = b.getWorldPosition(new THREE.Vector3()).add(wOff);
      const local = b.worldToLocal(w.clone());
      const c = new VRMSpringBoneCollider(new VRMSpringBoneColliderShapeSphere({ offset: local, radius }));
      b.add(c);
      customColliders.push(c);
      return { c, bone: b, local };
    };
    const makeBoneCapsule = (boneName, wA, wB, radius) => {
      const b = rawNode(boneName);
      if (!b || !wA || !wB) return null;
      const localA = b.worldToLocal(wA.clone());
      const localB = b.worldToLocal(wB.clone());
      const c = new VRMSpringBoneCollider(new VRMSpringBoneColliderShapeCapsule({ offset: localA, tail: localB, radius }));
      b.add(c);
      customColliders.push(c);
      return { c, bone: b, localA, localB };
    };
    // VRoid's built-in UpperChest/Neck spheres leave gaps around the collar and back of the chest, so long side locks
    // and the hood cut through upperChest when leaning forward or standing up. Seal those with torso capsules, and
    // share the thigh capsules with long hair so seated knees-up hair never passes through her legs.
    const wHips = worldOf('hips'), wChest = worldOf('chest'), wUpper = worldOf('upperChest'), wNeck = worldOf('neck'), wHead = worldOf('head');
    const lSh = worldOf('leftUpperArm'), rSh = worldOf('rightUpperArm');
    const lUp = worldOf('leftUpperLeg'), lLow = worldOf('leftLowerLeg'), lFoot = worldOf('leftFoot');
    const rUp = worldOf('rightUpperLeg'), rLow = worldOf('rightLowerLeg'), rFoot = worldOf('rightFoot');
    const collarBone = wUpper ? 'upperChest' : 'chest';
    const torsoCols = [
      wChest && wNeck && makeBoneCapsule(collarBone,
        wChest.clone().add(new THREE.Vector3(0, 0.01, -0.004)),
        wNeck.clone().add(new THREE.Vector3(0, 0.004, -0.002)), 0.070)?.c,
      wHips && wChest && makeBoneCapsule('spine',
        wHips.clone().add(new THREE.Vector3(0, 0.02, 0)),
        wChest.clone(), 0.074)?.c,
      // Tucked jaw/lower-cheek spheres & clavicle capsules seal the neck-to-shoulder and jawline gaps during diagonal
      // glances without extending past her skin silhouette (so resting side hair hangs straight down untouched).
      wHead && makeBoneSphere('head', new THREE.Vector3( 0.022, 0.010, 0.022), 0.034)?.c,
      wHead && makeBoneSphere('head', new THREE.Vector3(-0.022, 0.010, 0.022), 0.034)?.c,
      wNeck && lSh && makeBoneCapsule(collarBone,
        wNeck.clone().add(new THREE.Vector3(0.008, -0.008, 0)),
        wNeck.clone().lerp(lSh, 0.78).add(new THREE.Vector3(0, -0.010, 0)), 0.035)?.c,
      wNeck && rSh && makeBoneCapsule(collarBone,
        wNeck.clone().add(new THREE.Vector3(-0.008, -0.008, 0)),
        wNeck.clone().lerp(rSh, 0.78).add(new THREE.Vector3(0, -0.010, 0)), 0.035)?.c,
    ].filter(Boolean);
    // The hood lies underneath the back hair: give it a snugger chest capsule so it never clips upperChest AND never
    // gets pushed out backward through the back hair strands.
    const hoodTorsoCols = [
      wChest && wNeck && makeBoneCapsule(wUpper ? 'upperChest' : 'chest',
        wChest.clone().add(new THREE.Vector3(0, 0.01, -0.004)),
        wNeck.clone().add(new THREE.Vector3(0, 0.004, -0.002)), 0.054)?.c,
    ].filter(Boolean);
    const hairThighCols = [
      lUp && lLow && makeBoneCapsule('leftUpperLeg', lUp.clone().add(new THREE.Vector3(0, -0.022, 0.006)), lLow.clone().add(new THREE.Vector3(0, 0.01, 0.004)), 0.070)?.c,
      rUp && rLow && makeBoneCapsule('rightUpperLeg', rUp.clone().add(new THREE.Vector3(0, -0.022, 0.006)), rLow.clone().add(new THREE.Vector3(0, 0.01, 0.004)), 0.070)?.c,
    ].filter(Boolean);
    if (torsoCols.length || hairThighCols.length || hoodTorsoCols.length) {
      const torsoGroup = { colliders: torsoCols };
      const hoodTorsoGroup = { colliders: hoodTorsoCols };
      const torsoAndLegsGroup = { colliders: [...torsoCols, ...hairThighCols] };
      for (const j of springs.joints ?? []) {
        const g = jointGroup.get(j);
        if (g === 'side' || g === 'tail' || g === 'back' || g === 'braid' || g === 'braidRope') {
          j.colliderGroups = [...(j.colliderGroups ?? []), torsoAndLegsGroup];
        } else if (g === 'bangs' || g === 'hoodString') {
          j.colliderGroups = [...(j.colliderGroups ?? []), torsoGroup];
        } else if (g === 'hood' && hoodTorsoCols.length) {
          j.colliderGroups = [...(j.colliderGroups ?? []), hoodTorsoGroup];
        }
      }
    }
    // The fox tail is longer than she is tall in the sit pose: a plane at her floor stops it sinking through it
    // (the plane tracks her standing floor in update(), never snapping). Give the tail joints graded base-to-tip
    // physics (tail.mjs) and their own hips/thigh/shin + window-ledge colliders so it never passes through her legs,
    // bottom, floor, or window edge without touching hair/hood/skirt colliders.
    floor = new VRMSpringBoneCollider(new VRMSpringBoneColliderShapePlane({ normal: new THREE.Vector3(0, 1, 0) }));
    root.add(floor);
    customColliders.push(floor);
    if (foxTail.length) {
      const addSphere = (boneName, wOff, radius, label, bodyRadius = radius) => {
        const res = makeBoneSphere(boneName, wOff, radius);
        if (!res) return null;
        tailBodyChecks.push({ bone: res.bone, a: res.local.clone(), b: res.local.clone(), radius: bodyRadius, name: label });
        return res.c;
      };
      const addCapsule = (boneName, wA, wB, radius, label, bodyRadius = radius) => {
        const res = makeBoneCapsule(boneName, wA, wB, radius);
        if (!res) return null;
        tailBodyChecks.push({ bone: res.bone, a: res.localA.clone(), b: res.localB.clone(), radius: bodyRadius, name: label });
        return res.c;
      };
      // Colliders carry a small 5 mm cushion over the real body radius so three-vrm's post-collision length reprojection
      // never pulls a tail segment inside her hips, thighs, or shins.
      const hipsCol = addSphere('hips', new THREE.Vector3(0, -0.028, 0.024), 0.078, 'hips', 0.072);
      const legCols = [
        lUp && lLow && addCapsule('leftUpperLeg', lUp.clone().add(new THREE.Vector3(0, -0.022, 0.006)), lLow.clone().add(new THREE.Vector3(0, 0.01, 0.004)), 0.070, 'leftThigh', 0.064),
        rUp && rLow && addCapsule('rightUpperLeg', rUp.clone().add(new THREE.Vector3(0, -0.022, 0.006)), rLow.clone().add(new THREE.Vector3(0, 0.01, 0.004)), 0.070, 'rightThigh', 0.064),
        lLow && lFoot && addCapsule('leftLowerLeg', lLow.clone().add(new THREE.Vector3(0, -0.01, 0)), lFoot.clone().add(new THREE.Vector3(0, 0.02, 0)), 0.050, 'leftShin', 0.044),
        rLow && rFoot && addCapsule('rightLowerLeg', rLow.clone().add(new THREE.Vector3(0, -0.01, 0)), rFoot.clone().add(new THREE.Vector3(0, 0.02, 0)), 0.050, 'rightShin', 0.044),
      ].filter(Boolean);
      // Horizontal bar along the top edge of the window she sits on when perched (parked away when standing).
      tailLedge = new VRMSpringBoneCollider(new VRMSpringBoneColliderShapeCapsule({
        offset: new THREE.Vector3(-0.34, 0, 0),
        tail: new THREE.Vector3(0.34, 0, 0),
        radius: 0,
      }));
      tailLedge.position.set(0, -10, 0);
      root.add(tailLedge);
      customColliders.push(tailLedge);
      foxTail.forEach((entry, i) => {
        const { j } = entry;
        const phys = tailJointPhysics(i, foxTail.length, 1, 1);
        j.settings.stiffness = phys.stiffness;
        j.settings.gravityPower = phys.gravity;
        j.settings.dragForce = phys.drag;
        j.settings.hitRadius = phys.hitRadius;
        j.settings.gravityDir.set(0, -1, 0);
        springBase.set(j, { stiffness: phys.stiffness, gravity: phys.gravity, drag: phys.drag });
        const cols = i === 0 ? [floor, ...legCols, tailLedge] : [floor, ...(hipsCol ? [hipsCol] : []), ...legCols, tailLedge];
        j.colliderGroups = [...(j.colliderGroups ?? []), { colliders: cols }];
      });
    }
    // The full skirt had only the file's head/body colliders, so it sank into her thighs. Put colliders down the
    // thighs and round the hips and add those (and the floor) to every skirt/coat joint, so the dress rests on her.
    // Only the full-skirt model: the old short skirt keeps exactly the colliders it had.
    const skirtJoints = [...(springs.joints ?? [])].filter(j => /skirt|coat/i.test(j.bone.name));
    dressSit = dressSitFor(skirtJoints.length);
    if (dressSit) {
      const add = (boneName, y, radius) => {
        const bone = rawNode(boneName);
        if (!bone) return null;
        const c = new VRMSpringBoneCollider(new VRMSpringBoneColliderShapeSphere({ radius }));
        c.position.set(0, y, 0);
        bone.add(c);
        customColliders.push(c);
        return c;
      };
      const legColliders = [add('leftUpperLeg', -0.11, 0.068), add('rightUpperLeg', -0.11, 0.068),
                            add('hips', -0.02, 0.115)].filter(Boolean);
      dressColliders = legColliders.map(c => ({ c, radius: c.shape.radius }));
      for (const j of skirtJoints) j.colliderGroups = [...(j.colliderGroups ?? []), { colliders: [...legColliders, floor] }];
    }
    // Re-sort and initialize AFTER every custom collider & center override is in place so VRMSpringBoneManager
    // tracks all dependencies and initial tail states cleanly.
    springs._isSortedJointsDirty = true;
    springs.setInitState();
    if (foxTail.length) {
      root.updateMatrixWorld(true);
      const rootInvQ = root.getWorldQuaternion(new THREE.Quaternion()).invert();
      for (const entry of foxTail) {
        const { j } = entry;
        entry.basePos = j.bone.position.clone();
        entry.baseQuat = j._initialLocalRotation.clone();
        entry.baseScale = j.bone.scale.clone();
        const pQ = j.bone.parent ? j.bone.parent.getWorldQuaternion(new THREE.Quaternion()).premultiply(rootInvQ) : new THREE.Quaternion();
        entry.parentRestQ = pQ;
        entry.parentRestInvQ = pQ.clone().invert();
      }
    }
    // The chains that get the seated drape: their rest orientation and the rest direction of each child, taken
    // before the first spring step. Only the full-skirt model uses it.
    if (dressSit) {
      draped = [];
      for (const [top, chain] of chains) {
        const group = groupOf.get(top);
        if (group !== 'skirt' && group !== 'coat') continue;
        if (chain.length < 2) continue;
        draped.push({ chain, group, lastName: top.name, restQ: chain.map(j => j.bone.quaternion.clone()) });
      }
    }
  }
  /** A breath of air on her hair, [x, z] (small, logic.mjs breeze): it pulls the way hair hangs a little to the
   *  side, each strand a moment apart, so her hair is never frozen while she stands still. */
  const setBreeze = ([x, z]) => {
    for (const [j, down, phase, sway] of hair) {
      const k = down * sway * (0.75 + 0.25 * Math.sin(phase));
      j.settings.gravityDir.set(x * k, -1, z * k).normalize();
    }
  };
  /** Gentle emotional bias on her top ear tufts / ahoge (`perk` in [-0.35, 0.45]): perks up on curiosity/surprise,
   *  softens down when sleepy or sad. */
  const setTufts = (perk = 0, [bx, bz] = [0, 0]) => {
    const lift = Math.max(-0.5, Math.min(0.65, +perk || 0));
    for (const [j, down, phase] of tufts) {
      const k = down * 0.2 * (0.75 + 0.25 * Math.sin(phase));
      j.settings.gravityDir.set(bx * k, -1 + 1.6 * lift * (0.4 + 0.6 * down), bz * k).normalize();
    }
  };
  /** The skirt/coat's own tiny pull, [x, z] (logic.mjs clothSway plus the air): roots stay, hems sway. */
  const setCloth = ([x, z]) => {
    for (const [j, down, sway] of cloth) j.settings.gravityDir.set(x * down * sway, -1, z * down * sway).normalize();
  };
  setCloth([0, 0]);
  const tailEuler = new THREE.Euler(0, 0, 0, 'XYZ');
  const tailCharQ = new THREE.Quaternion(), tailLocalQ = new THREE.Quaternion();
  /** Procedural fox-tail drive (tail.mjs): offsets each tail joint's rest rotation in hips-aligned space so the
   *  springs carry lift, wag, curl, follow-through, and collisions down the chain, and positions the window-edge
   *  collider when perched. Zero per-frame allocations. */
  let lastTailPose = null;
  const setTail = pose => {
    if (!foxTail.length || !pose) return;
    lastTailPose = pose;
    const n = foxTail.length;
    const ks = pose.stiffnessScale ?? 1, gs = pose.gravityScale ?? 1;
    for (let i = 0; i < n; i++) {
      const entry = foxTail[i], j = entry.j;
      const ang = pose.joints?.[i];
      if (ang) {
        tailEuler.set(ang[0] || 0, ang[1] || 0, ang[2] || 0, 'XYZ');
        tailCharQ.setFromEuler(tailEuler);
        tailLocalQ.copy(entry.parentRestInvQ).multiply(tailCharQ).multiply(entry.parentRestQ);
        j._initialLocalRotation.copy(tailLocalQ).multiply(entry.baseQuat);
        j._initialLocalMatrix.compose(entry.basePos, j._initialLocalRotation, entry.baseScale);
      }
      const phys = tailJointPhysics(i, n, ks, gs);
      j.settings.stiffness = phys.stiffness;
      j.settings.gravityPower = phys.gravity;
      j.settings.dragForce = phys.drag;
      springBase.set(j, { stiffness: phys.stiffness, gravity: phys.gravity, drag: phys.drag });
    }
    if (tailLedge) {
      const lw = pose.ledgeWeight || 0;
      perchedW = lw;
      // (The edge bar is parked: a window on screen is a flat plane behind her, so the tail hangs down over it like
      // her legs. As a bar under her bottom it caught the tail and held it out flat behind her like a stick.)
      if (false) {
        tailLedge.position.set(0, 0.43, -0.025);
        tailLedge.shape.radius = 0.052 * lw;
      } else {
        tailLedge.position.set(0, -10, 0);
        tailLedge.shape.radius = 0;
      }
    }
  };

  /** Sitting (on the floor or a window's edge), the skirt is pulled toward its modelled shape (drape.mjs skirtDrive:
   *  an anim drive with a max angle): the dress is built hanging from her legs (front and back panels from the
   *  thighs, the coat panels from the shins, the sides from the hips), so in its own shape it lies along her thighs.
   *  Left to gravity alone it fell under her thighs; held fully, it had no life. `w` is how far she is seated. */
  function drapeSkirt(w) {
    for (const d of draped)
      for (let i = 0; i < d.chain.length; i++) {
        const q = d.chain[i].bone.quaternion;
        q.slerp(d.restQ[i], skirtDrive(q.angleTo(d.restQ[i]), w));   // physics on top, held near the shape
      }
  }

  // her hands: a model's fingers come dead straight, which is most of what makes arms look stiff. Each finger
  // curls (about z), fans out from the middle of the hand (about y — middle & ring naturally pair closer together),
  // cups subtly inward toward the palm (x roll + curl convergence), and the thumb opposes naturally across the palm.
  const FINGERS = ['Index', 'Middle', 'Ring', 'Little'], JOINTS = [['Proximal', 0.34], ['Intermediate', 0.50], ['Distal', 0.34]];
  const FAN = [1.05, 0.22, -0.22, -1.05].map(f => f * 0.22);    // radians at spread 1; middle & ring pair closer
  const CUP = [-0.03, 0.0, 0.045, 0.095];                      // gentle palmar arch roll (x) on proximal joints
  const CONVERGE = [-0.05, -0.01, 0.025, 0.065];               // fingers converge slightly toward palm center as they curl
  const bone = name => vrm.humanoid?.getNormalizedBoneNode(name);
  const fingerBones = {}, thumbBones = {};            // looked up once: they are set every frame
  for (const side of ['left', 'right']) {
    fingerBones[side] = FINGERS.map(finger => JOINTS.map(([joint]) => bone(`${side}${finger}${joint}`)));
    // (VRM 1 calls the thumb's three bones Metacarpal, Proximal, Distal; VRM 0 Proximal, Intermediate, Distal)
    thumbBones[side] = [bone(`${side}ThumbMetacarpal`) || bone(`${side}ThumbProximal`),
                        bone(`${side}ThumbMetacarpal`) ? bone(`${side}ThumbProximal`) : bone(`${side}ThumbIntermediate`),
                        bone(`${side}ThumbDistal`)];
  }
  /** Shape her hands: { left, right }, each { curl: [index, middle, ring, little] (a share of the relaxed curl: 0
   *  straight, 1 hanging relaxed, about 3 a fist), joints?: [12] (optional proximal/middle/distal shares for each
   *  finger, when the joints should not all follow `curl`), spread (0 fingers together … 1 fanned out), thumb (0
   *  held out … 1 relaxed … 2 folded across the palm) }. See logic.mjs HANDS. */
  const setFingers = hands => {
    for (const [side, sign] of [['left', -1], ['right', 1]]) {
      const h = hands?.[side], spread = h?.spread ?? 0, thumb = h?.thumb ?? 1, jointCurl = h?.joints;
      fingerBones[side].forEach((joints, f) => joints.forEach((b, j) => {
        if (!b) return;
        const c = jointCurl ? (jointCurl[f * 3 + j] ?? h?.curl?.[f] ?? 1) : (h?.curl?.[f] ?? 1);
        const cupX = j === 0 ? CUP[f] * (0.45 + 0.55 * Math.max(0, Math.min(2, c))) : 0;
        const fanY = j === 0 ? sign * (FAN[f] * spread + CONVERGE[f] * Math.max(0, c - 0.3)) : 0;
        b.rotation.set(cupX, fanY, flip * sign * JOINTS[j][1] * c);
      }));
      const [base, mid, tip] = thumbBones[side], fold = Math.max(0, thumb - 1), curl = Math.min(1, Math.max(0, thumb));
      // Natural anime thumb opposition: gentle inward roll, soft proximal bend, delicate distal curve (no stiff stick)
      base?.rotation.set(0.14 * curl + 0.08 * fold, sign * (-0.34 * curl - 0.30 * fold), flip * sign * (0.16 * curl + 0.12 * fold));
      mid?.rotation.set(0.05 * curl, sign * (-0.18 * curl - 0.44 * fold), flip * sign * (0.09 * curl + 0.06 * fold));
      tip?.rotation.set(0, sign * (-0.18 * curl - 0.52 * fold), flip * sign * (0.04 * curl));
    }
  };
  setFingers(null);

  const eyesOn = new THREE.Object3D();
  root.add(eyesOn);
  if (vrm.lookAt) vrm.lookAt.target = eyesOn;
  const express = (name, w) => { try { vrm.expressionManager?.setValue(name, w); } catch { /* this model lacks it */ } };
  const euler = new THREE.Euler(), turn = new THREE.Quaternion(), aim = new THREE.Quaternion(), X = new THREE.Vector3(1, 0, 0);
  const last = new Map();                           // where each joint was last frame, and how fast it turned
  const has = name => !!vrm.expressionManager?.getExpression(name);
  const vowels = ['aa', 'ih', 'ou', 'ee', 'oh'].filter(has);
  // every expression this model has, standard presets or a 52-shape PerfectSync face map (presence.mjs decides)
  const faceAvailable = Object.keys(vrm.expressionManager?.expressionMap ?? {});
  const blinkNames = blinkExpressions(faceAvailable), blinkSides = blinkPair(faceAvailable);
  // VRoid's own Fcl_* morphs: unused by the 14 standard expressions, but they give brows, eyes and mouth detail
  const vroidMeshes = [], vroidMorphs = new Set();
  vrm.scene.traverse(o => {
    if (!o.isMesh || !o.morphTargetDictionary) return;
    const names = Object.keys(o.morphTargetDictionary);
    if (!names.some(n => n.startsWith('Fcl_BRW_'))) return;
    vroidMeshes.push(o);
    for (const n of names) if (n.startsWith('Fcl_')) vroidMorphs.add(n);
  });
  const vroidFace = !!vroidMeshes.length && hasVroidFace(vroidMorphs);
  const vroidOut = {}, vroidExpr = {};
  if (vroidFace) {
    const manager = vrm.expressionManager;
    // The standard expressions' binds already point at the rendered face primitives. Use those, not a scene
    // traversal (a file can carry a hidden copy of the face mesh with the same morph names).
    const exprPrims = [];
    for (const e of manager.expressions) for (const b of e.binds) for (const p of b.primitives || [])
      if (!exprPrims.includes(p)) exprPrims.push(p);
    const prims = exprPrims.length ? exprPrims : vroidMeshes;
    for (const name of VROID_MORPH_NAMES) {
      const binds = [];
      for (const mesh of prims) {
        const index = mesh.morphTargetDictionary?.[name];
        if (index != null) binds.push(new VRMExpressionMorphTargetBind({ primitives: [mesh], index, weight: 1 }));
      }
      if (!binds.length) continue;
      const expression = new VRMExpression(name);
      for (const bind of binds) expression.addBind(bind);
      manager.registerExpression(expression);
      vroidExpr[name] = expression;
    }
  }
  const faceContext = { speaking: 0, tired: 0, wink: 0, winkSide: 1, blink: 0, blinkL: 0, blinkR: 0, blinkSeparate: false, smirkSide: 1, happyEyes: 0 };
  const applyBlink = (left, right, separate) => {
    const l = vroidFace ? clampVroidBlink(left, vroidOut) : clampPresetBlink(left, faceOut);
    const r = vroidFace ? clampVroidBlink(right, vroidOut) : clampPresetBlink(right, faceOut);
    if (separate && blinkSides) {
      express('blink', 0);
      express(blinkSides[0], l);
      express(blinkSides[1], r);
    } else if (blinkSides) {
      express('blink', 0);
      const m = Math.max(l, r);
      for (const name of blinkSides) express(name, m);
    } else {
      const m = Math.max(l, r);
      for (const name of blinkNames) express(name, m);
    }
  };
  // what her face can do, for tools and for checking a newly dropped model
  window.ariaFace = vroidFace ? 'vroid' : hasArkitFace(faceAvailable) ? 'perfectsync' : 'presets';
  const faceValues = {};
  const faceOut = {};                              // reused every frame: the expression mapping writes into it

  // her motion clips (motions.mjs): loaded after she is shown; until then (or if they fail) she moves as before
  const hipsNode = bone('hips'), hipsRest = hipsNode ? hipsNode.position.clone() : null;
  const hipsOffset = new THREE.Vector3();           // the weight shift: her code moves her pelvis over her feet
  const restFeet = {}, restFootQ = {};              // her feet where the file has them, for a natural stance & flat sole
  root.updateMatrixWorld(true);
  const rootInvQ = root.getWorldQuaternion(new THREE.Quaternion()).invert();
  for (const side of ['left', 'right']) {
    const node = vrm.humanoid?.getNormalizedBoneNode(`${side}Foot`);
    if (node) {
      restFeet[side] = root.worldToLocal(node.getWorldPosition(new THREE.Vector3()));
      restFootQ[side] = rootInvQ.clone().multiply(node.getWorldQuaternion(new THREE.Quaternion()));
    }
  }
  let clips = null;
  // this frame's clip pose: per bone its rotation and how much of it shows (boneW), and her hips' offset (hipsW)
  const clipNow = { boneW: {}, bones: {}, hips: new THREE.Vector3(), hipsW: 0 };
  const clipB = { bones: {}, hips: new THREE.Vector3() };
  if (hipsNode) {
    loadMotions(THREE, new URL(motionsBase || './motions/', motionsBase ? document.baseURI : import.meta.url).href,
                { forward: flip < 0 ? -1 : 1, hipsHeight: (hipsNode.getWorldPosition(new THREE.Vector3()).y - vrm.scene.position.y) / scale })
      .then(m => { clips = m; window.ariaClips = m.problems.length ? 'loaded; skipped ' + m.problems.join('; ') : 'loaded'; })
      .catch(e => { window.ariaClips = 'failed: ' + (e?.message || e); });
  }
  const baseQ = new THREE.Quaternion(), layered = new THREE.Quaternion();


  // ── body capsules, measured from the skinned body mesh, and the last-step arm guard ──────────────────────────
  // A hand is flat (about 1.5 cm thick): as a 3.2 cm ball, a palm resting on her thigh counted 6 cm "inside" it and
  // the guard flung that arm out sideways while she sat on a window.
  const HAND_R = 0.016, FOREARM_R = 0.022, GUARD_MARGIN = 0.02;   // a light touch is resting on her, not inside
  // The guard's thigh narrows toward the knee like a real one: kept as thick as the top of the thigh, it pushed
  // hands resting on her knees 2-3 cm up into the air (measured: 0.1 cm with the guard off).
  const THIGH_TAPER = 0.35;
  const CAPSULE_SPECS = [
    ['hips', 'spine'], ['spine', 'chest'], ['chest', 'upperChest'], ['upperChest', 'neck'], ['neck', 'head'],
    ['head', null], ['leftUpperLeg', 'leftLowerLeg'], ['rightUpperLeg', 'rightLowerLeg'],
    ['leftLowerLeg', 'leftFoot'], ['rightLowerLeg', 'rightFoot'],
  ];
  const rawBone = name => vrm.humanoid?.getRawBoneNode?.(name) ?? vrm.humanoid?.getBoneNode?.(name);
  const segDist = (p, a, b) => pointSegmentDistance(p.toArray(), a.toArray(), b.toArray());
  (function measureBody() {
    let mesh = null;
    vrm.scene.traverse(o => {
      if (!o.isSkinnedMesh) return;
      if (!mesh || /body/i.test(o.name)) mesh = o;
    });
    if (!mesh) return;
    mesh.skeleton.update();
    const names = mesh.skeleton.bones.map(b => b.name);
    const byRaw = new Map(CAPSULE_SPECS.map(([n]) => [rawBone(n)?.name, n]).filter(([n]) => n));
    const geometry = mesh.geometry, pos = geometry.attributes.position, si = geometry.attributes.skinIndex, sw = geometry.attributes.skinWeight;
    if (!pos || !si || !sw) return;
    const samples = new Map(CAPSULE_SPECS.map(([n]) => [n, []]));
    const p = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      let best = -1, bw = 0;
      for (let k = 0; k < 4; k++) {
        const w = sw.getComponent(i, k);
        if (w > bw) { bw = w; best = si.getComponent(i, k); }
      }
      const human = byRaw.get(names[best]);
      if (!human || bw < 0.35) continue;
      p.fromBufferAttribute(pos, i);
      mesh.applyBoneTransform(i, p);
      mesh.localToWorld(p);
      const bone = rawBone(human);
      if (!bone) continue;
      bone.getWorldPosition(a);
      const endName = CAPSULE_SPECS.find(([n]) => n === human)?.[1];
      const end = endName ? rawBone(endName) : null;
      if (end) end.getWorldPosition(b); else b.copy(a);
      samples.get(human).push(segDist(p, a, b));
    }
    for (const [name, ds] of samples) {
      if (!ds.length) continue;
      ds.sort((x, y) => x - y);
      // A torso is flat, not round: the 95th percentile is her width at the sides, and a hand resting in front of
      // her belly would count as inside. The middle of the spread is about her front-to-back depth.
      const torso = ['hips', 'spine', 'chest', 'upperChest'].includes(name);
      // (legs: not the widest 5 % either, the thigh-high's top and the shorts' hem stand out from the leg)
      const r = ds[Math.min(ds.length - 1, Math.floor(ds.length * (torso ? 0.55 : 0.75)))];
      const bone = rawBone(name);
      const endName = CAPSULE_SPECS.find(([n]) => n === name)?.[1];
      const end = endName ? rawBone(endName) : null;
      if (bone && r > 0.01) bodyCapsules.push({ name, bone, end, endT: name.endsWith('UpperLeg') ? 0.8 : 1, taper: name.endsWith('UpperLeg') ? THIGH_TAPER : 0,
                                            radius: Math.max(0.030, Math.min(0.17, r + 0.008)), raw: +r.toFixed(4) });
    }
  })();

  const v = (bone, out = new THREE.Vector3()) => bone ? bone.getWorldPosition(out) : null;
  /** The deepest intrusion of one side's hand/forearm into a body capsule, in world units. */
  function armDepth(side, fallback = null) {
    const upper = rawBone(`${side}UpperArm`), lower = rawBone(`${side}LowerArm`), hand = rawBone(`${side}Hand`);
    if (!upper || !lower || !hand) return null;
    const elbow = v(lower), wrist = v(hand);
    const dir = wrist.clone().sub(elbow).normalize();
    const palm = wrist.clone().addScaledVector(dir, 0.032);
    const mid = elbow.clone().lerp(wrist, 0.5);
    const points = [
      { p: palm, r: HAND_R, part: 'hand' },
      { p: mid, r: FOREARM_R, part: 'forearm' },
      { p: elbow, r: FOREARM_R, part: 'forearm' },
    ];
    let worst = { depth: 0, part: '', capsule: null, point: null, center: null };
    const a = new THREE.Vector3(), b = new THREE.Vector3(), closest = new THREE.Vector3();
    for (const c of bodyCapsules) {
      c.bone.getWorldPosition(a);
      if (c.end) c.end.getWorldPosition(b); else b.copy(a);
      b.lerp(a, 1 - (c.endT ?? 1));
      const ab = b.clone().sub(a);
      for (const q of points) {
        const t = ab.lengthSq() < 1e-12 ? 0 : Math.max(0, Math.min(1, q.p.clone().sub(a).dot(ab) / ab.lengthSq()));
        closest.copy(a).addScaledVector(ab, t);
        const d = capsuleDepth(c.radius * (1 - (c.taper || 0) * t), q.r, q.p.distanceTo(closest));   // a thigh narrows to the knee
        if (d > worst.depth) worst = { depth: d, part: q.part, capsule: c, point: q.p.clone(), center: closest.clone() };
      }
    }
    return worst;
  }

  function rotateWorld(bone, axis, angle) {
    if (!bone?.parent || !axis || axis.lengthSq() < 1e-9 || !angle) return;
    const q = new THREE.Quaternion().setFromAxisAngle(axis.clone().normalize(), angle);
    const parentQ = bone.parent.getWorldQuaternion(new THREE.Quaternion());
    const worldQ = bone.getWorldQuaternion(new THREE.Quaternion());
    const local = parentQ.clone().invert().multiply(q.multiply(worldQ));
    bone.quaternion.copy(local);
    bone.updateMatrixWorld(true);
  }

  /** Push a hand/forearm just onto the surface by turning the shoulder out, then the elbow if still inside. */
  const KNEE_ALONG = 0.74, KNEE_DOWN = 0.25;     // knee rest: how far along the thigh, how steeply the fingers point down
  const KNEE_SHARE = 0.65;                       // the leg's radius at the knee, as a share of the thigh capsule's

  function guardArms() {
    if (!bodyCapsules.length) return;
    for (const side of ['left', 'right']) {
      const start = armDepth(side);
      if (!start || start.depth <= GUARD_MARGIN) continue;
      const upper = rawBone(`${side}UpperArm`), lower = rawBone(`${side}LowerArm`);
      if (!upper || !lower) continue;
      const shoulder = v(upper);
      const normal = start.point.clone().sub(start.center);
      if (normal.lengthSq() < 1e-9) continue;
      normal.normalize();
      const armVec = start.point.clone().sub(shoulder);
      let axis = armVec.clone().cross(normal);
      if (axis.lengthSq() < 1e-8) axis = new THREE.Vector3(0, 0, 1);
      const lever = Math.max(0.04, armVec.length());
      const excess = start.depth - GUARD_MARGIN;
      const angle = (1 - guardFree[side]) * armPushAngle(excess, lever, 0.004 * Math.min(1, excess / 0.008));   // smooth ramp at threshold: no step pop
      rotateWorld(upper, axis, angle);
      // If the forearm tip is still in, bend the elbow the same way (it moves the hand, not the chest).
      const after = armDepth(side);
      if (after && after.depth > GUARD_MARGIN) {
        const elbow = v(lower);
        const hand = v(rawBone(`${side}Hand`));
        const n2 = after.point.clone().sub(after.center).normalize();
        let ax2 = hand.clone().sub(elbow).cross(n2);
        if (ax2.lengthSq() > 1e-8) {
          const lever2 = Math.max(0.04, hand.distanceTo(elbow));
          const ex2 = after.depth - GUARD_MARGIN;
          rotateWorld(lower, ax2, (1 - guardFree[side]) * armPushAngle(ex2, lever2, 0.004 * Math.min(1, ex2 / 0.008), 0.8));
        }
      }
    }
  }

  return {
    root,
    canSit: true,                                     // sitting is fitted to a full-size body's legs (logic.mjs LEG)
    dressSit,
    hoodie,                                         // a thick hoodie: hand-to-face moods stay at the collar
    /** Put a bone at `angles`; with `toward` and `weight`, that far along the short way round to `toward`.
     *  `clipScale` fades the motion clip underneath this bone (0: none of it, 1: all of it). */
    setBone(name, angles, toward, weight = 0, follow = 1, dt = 0, base = null, clipScale = 1) {
      const bone = vrm.humanoid?.getNormalizedBoneNode(name);
      if (!bone) return;                              // this model has no such bone: that movement is skipped
      const set = (q, [x, y, z, twist = 0]) => {
        q.setFromEuler(euler.set(flip * x, y, flip * z));
        if (twist) q.multiply(turn.setFromAxisAngle(X, flip * twist));
        return q;
      };
      set(bone.quaternion, angles);
      // the clip underneath: its pose, plus how far her code has moved this bone from her plain pose (`base`: her
      // looks, breath, talking, reactions), so all of that still shows on top of the clip
      const clipW = base ? (clipNow.boneW[name] || 0) * clipScale : 0;
      if (clipW > 0.001) {
        layered.copy(clipNow.bones[name]).multiply(set(baseQ, base).invert()).multiply(bone.quaternion);
        bone.quaternion.slerp(layered, clipW);
      }
      if (name === 'hips' && hipsRest) bone.position.copy(hipsRest).addScaledVector(clipNow.hips, base ? clipNow.hipsW : 0).add(hipsOffset);
      if (toward && weight) bone.quaternion.slerp(set(aim, toward), weight);
      // follow < 0 defers smoothing to smoothBones() after IK so IK handoffs and releases share the exact same
      // continuity filter; callers passing follow >= 0 (e.g. direct unit tests) smooth immediately as before.
      if (follow >= 0) bone.quaternion.fromArray(followJoint(last, name, bone.quaternion.toArray(), dt, follow));
    },
    /** Apply shared joint follow-through and angular-velocity cap across all bones after IK passes. */
    smoothBones(names, dt, follow, maxSpeed = Infinity, exact = null, pinned = null) {
      const exactFollow = dt > 0 ? 1 - Math.exp(-dt / 0.02) : 1;
      for (const name of names) {
        const b = vrm.humanoid?.getNormalizedBoneNode(name);
        if (!b) continue;
        if (pinned?.[name]) {
          last.set(name, { q: b.quaternion.toArray(), v: [0, 0, 0] });
          continue;
        }
        const f = exact?.has(name) ? exactFollow : follow;
        b.quaternion.fromArray(followJoint(last, name, b.quaternion.toArray(), dt, f, maxSpeed));
      }
    },
    setFingers,
    /** How fast this wrist turned last frame, in radians a second (logic.mjs handDrag): the fingers open a little
     *  while the arm is moving and close as it settles. */
    handMotion(side) { const m = last.get(side + 'Hand'); return m?.v ? Math.hypot(m.v[0], m.v[1], m.v[2]) : 0; },
    /** Move her pelvis by [x, y, z] (metres, her own root frame) this frame, over the feet she has planted (legs.mjs). */
    setHipsOffset(x, y, z) { hipsOffset.set(flip * (x || 0) / scale, (y || 0) / scale, flip * (z || 0) / scale); },
    /** Where this file has that foot in her own root frame (the stance she was modelled in), or null. */
    footRest(side, out = new THREE.Vector3()) { return restFeet[side] ? out.copy(restFeet[side]) : null; },
    /** The foot's flat-on-the-floor orientation in her own root frame, or null. */
    footRestQ(side, out = new THREE.Quaternion()) { return restFootQ[side] ? out.copy(restFootQ[side]) : null; },
    setBreeze, setTufts, setCloth, setTail,
    /** Which clips play under her movement this frame: `parts` = [[clip, t, weight, mask], …] (motions.mjs SOURCES,
     *  MASKS; t: seconds into it, or for 'walk' { phase } of her steps). The weights of what moves one bone add up
     *  to at most 1; less leaves that much of her code's own pose. Before the clips have loaded, nothing plays. */
    setMotion(parts) {
      for (const n in clipNow.boneW) clipNow.boneW[n] = 0;
      clipNow.hipsW = 0;
      if (!clips || !parts) return;
      for (const [key, time, weight, maskName] of parts) {
        if (weight <= 0.001 || !clips.has(key)) continue;
        const mask = MASKS[maskName] || MASKS.full;
        clips.sample(key, time?.phase != null ? walkTime(time.phase, clips.timing(key)) : time, clipB);
        for (const n in clipB.bones) {
          const s = weight * (mask[n] || 0), had = clipNow.boneW[n] || 0;
          if (s <= 0.001) continue;
          if (had <= 0.001) (clipNow.bones[n] ||= new THREE.Quaternion()).copy(clipB.bones[n]);
          else clipNow.bones[n].slerp(clipB.bones[n], s / (had + s));
          clipNow.boneW[n] = had + s;
        }
        const s = weight * (mask.hips || 0);
        if (s > 0.001) {
          if (maskName === 'walkBody') { clipB.hips.x *= 0.35; clipB.hips.z *= 0.35; }
          if (clipNow.hipsW <= 0.001) clipNow.hips.copy(clipB.hips);
          else clipNow.hips.lerp(clipB.hips, s / (clipNow.hipsW + s));
          clipNow.hipsW += s;
        }
      }
      for (const n in clipNow.boneW) clipNow.boneW[n] = Math.min(1, clipNow.boneW[n]);
      clipNow.hipsW = Math.min(1, clipNow.hipsW);
    },
    get clipsReady() { return !!clips; },
    hasClip(key) { return !!clips?.has(key); },
    /** A clip's { duration, lead, cycles } once loaded, or null. */
    clipTiming(key) { return clips?.timing(key) || null; },
    /** For IK (piano.mjs): a joint's normalised node (what setBone turns), where a wrist is, and where the middle
     *  of the fingers is (to point the hand). */
    node(name) { return vrm.humanoid?.getNormalizedBoneNode(name) || null; },
    wrist(side, out = new THREE.Vector3()) { return vrm.humanoid.getNormalizedBoneNode(`${side}Hand`).getWorldPosition(out); },
    fingerTip(side, out = new THREE.Vector3()) {
      const n = vrm.humanoid?.getNormalizedBoneNode(`${side}MiddleProximal`);
      return n ? n.getWorldPosition(out) : null;
    },
    setBlink(w) {
      faceContext.blinkL = faceContext.blinkR = Math.max(0, Math.min(1, +w || 0));
      faceContext.blinkSeparate = false;
      applyBlink(faceContext.blinkL, faceContext.blinkR, false);
    },
    /** One eyelid each: falls back to the single blink shape when the model has only that. */
    setBlinkSides(left, right) {
      faceContext.blinkL = Math.max(0, Math.min(1, +left || 0));
      faceContext.blinkR = Math.max(0, Math.min(1, +right || 0));
      faceContext.blinkSeparate = true;
      applyBlink(faceContext.blinkL, faceContext.blinkR, true);
    },
    /** The face as it is now, for tools/avatar_look.py: every expression over 0.02 (VRM presets and Fcl morphs). */
    faceDebug() {
      const out = {};
      for (const e of vrm.expressionManager?.expressions ?? []) if (e.weight > 0.02) out[e.expressionName] = +e.weight.toFixed(2);
      return out;
    },
    setMouth(w) { express('aa', w); },
    /** The vowel shapes this model has; with none of them, "aa" alone opens her mouth. */
    setVisemes(v) {
      if (vowels.length < 2) return express('aa', Math.max(...Object.values(v)));
      for (const name of vowels) express(name, v[name] || 0);
    },
    /** Where a bone really is in the scene, [x, y, z] (her right is -x, up is +y, toward the viewer is +z). */
    /** Seated dress hands: the middle of the top of each thigh, from where the thigh bones really are. */
    dressHandIK() {
      root.updateMatrixWorld(true);
      const local = name => {
        const node = vrm.humanoid?.getNormalizedBoneNode(name);
        return node ? root.worldToLocal(node.getWorldPosition(new THREE.Vector3())) : null;
      };
      const hips = local('hips') || new THREE.Vector3(0, 0.4, 0);
      const out = {};
      for (const side of ['left', 'right']) {
        const thigh = local(`${side}UpperLeg`), knee = local(`${side}LowerLeg`);
        if (!thigh || !knee) continue;
        const sign = side === 'left' ? 1 : -1;
        const along = side === 'left' ? 0.52 : 0.47;      // subtle natural asymmetry across her lap
        const p = thigh.clone().lerp(knee, along);
        p.x += sign * 0.018;
        p.y += 0.120;                                     // hand centre cleanly above the thigh & skirt surface
        p.z += 0.012;
        const pole = new THREE.Vector3(p.x + sign * 0.21, hips.y + 0.05, p.z - 0.11);
        const point = new THREE.Vector3(-sign * 0.18, -0.35, 0.92).normalize();
        out[side] = { at: [p.x, p.y, p.z], pole: [pole.x, pole.y, pole.z], point: [point.x, point.y, point.z] };
      }
      return out;
    },
    /** Seated knees-up (shorts, hoodie): palms rest gently ON top of her knees, elbows relaxed down (never flaring
     *  out sideways), fingers draping over the front curve of each kneecap with subtle left/right asymmetry. */
    kneeHandIK() {
      // Seated knees-up (shorts, hoodie): her arms wrap round her shins and her hands meet in front of them, just
      // below the knees, one over the other: a relaxed knee hug (Lala's favourite; palms on top of the knees made her
      // hunch with bunched elbows). Measured from her hip, knee and foot joints.
      root.updateMatrixWorld(true);
      const local = name => {
        const node = vrm.humanoid?.getNormalizedBoneNode(name);
        return node ? root.worldToLocal(node.getWorldPosition(new THREE.Vector3())) : null;
      };
      const lh = local('leftUpperLeg'), rh = local('rightUpperLeg'), lk = local('leftLowerLeg'), rk = local('rightLowerLeg');
      const lf = local('leftFoot'), rf = local('rightFoot');
      if (!lh || !rh || !lk || !rk || !lf || !rf) return {};
      const hipMid = lh.clone().add(rh).multiplyScalar(0.5), kneeMid = lk.clone().add(rk).multiplyScalar(0.5);
      const footMid = lf.clone().add(rf).multiplyScalar(0.5);
      const lateral = lh.clone().sub(rh).setY(0).normalize();            // toward her left
      const rawFront = kneeMid.clone().sub(hipMid).setY(0);
      const front = rawFront.lengthSq() > 1e-4 ? rawFront.normalize() : new THREE.Vector3(0, 0, 1);     // the way her knees point
      const at = kneeMid.clone().lerp(footMid, 0.22).addScaledVector(front, 0.07);   // in front of her shins
      const out = {};
      for (const [side, sign] of [['left', 1], ['right', -1]]) {
        const p = at.clone().addScaledVector(lateral, sign * 0.03).addScaledVector(new THREE.Vector3(0, 1, 0), sign * 0.012);
        const pole = p.clone().addScaledVector(lateral, sign * 0.30).addScaledVector(front, -0.08).add(new THREE.Vector3(0, 0.04, 0));
        const point = lateral.clone().multiplyScalar(-sign).addScaledVector(new THREE.Vector3(0, -1, 0), 0.35).normalize();
        out[side] = { at: [p.x, p.y, p.z], pole: [pole.x, pole.y, pole.z], point: [point.x, point.y, point.z] };
      }
      return out;
    },
    /** Standing: both hands in her hoodie's front pocket, measured from her real hip joints and spine (so it follows
     *  the standing clip's sway). `fit`: { up, out, side } metres: above her hip joints, in front of them, apart. */
    pocketHandIK(fit) {
      root.updateMatrixWorld(true);
      const local = name => {
        const node = vrm.humanoid?.getNormalizedBoneNode(name);
        return node ? root.worldToLocal(node.getWorldPosition(new THREE.Vector3())) : null;
      };
      const lh = local('leftUpperLeg'), rh = local('rightUpperLeg'), sp = local('spine');
      if (!lh || !rh || !sp) return {};
      const up = sp.clone().sub(lh.clone().add(rh).multiplyScalar(0.5)).normalize();       // up her body
      const lateral = lh.clone().sub(rh).normalize();                                      // toward her left
      const front = lateral.clone().cross(up).normalize();                                 // the way her hips face
      const at = lh.clone().add(rh).multiplyScalar(0.5).addScaledVector(up, fit.up).addScaledVector(front, fit.out);
      const out = {};
      for (const [side, sign] of [['left', 1], ['right', -1]]) {
        const p = at.clone().addScaledVector(lateral, sign * fit.side);
        // elbows out to the side and a little back, as when hands rest in a pocket
        const pole = p.clone().addScaledVector(lateral, sign * 0.30).addScaledVector(front, -0.16).addScaledVector(up, 0.06);
        // her hands go in from the side, fingers toward the middle and a little down
        const point = lateral.clone().multiplyScalar(-sign).addScaledVector(up, -0.45).addScaledVector(front, -0.1).normalize();
        out[side] = { at: [p.x, p.y, p.z], pole: [pole.x, pole.y, pole.z], point: [point.x, point.y, point.z] };
      }
      return out;
    },
    /** Perched on a window edge: hands measured from her real hip, thigh and knee joints. `rest` (number 0…1 or
     *  the staggered object from logic.mjs perchRest) blends smoothly between 0 (bracing palms-down on the ledge
     *  beside her hips, fingers curling over the edge) and 1 (resting loosely on her knees while her legs stay calm),
     *  with a clean lift arc mid-transition. */
    ledgeHandIK(rest = null, ledgeY = null) {
      root.updateMatrixWorld(true);
      const local = name => {
        const node = vrm.humanoid?.getNormalizedBoneNode(name);
        return node ? root.worldToLocal(node.getWorldPosition(new THREE.Vector3())) : null;
      };
      const lh = local('leftUpperLeg'), rh = local('rightUpperLeg');
      const lk = local('leftLowerLeg'), rk = local('rightLowerLeg');
      if (!lh || !rh || !lk || !rk) return {};
      const rLeg = side => bodyCapsules.find(c => c.name === `${side}UpperLeg`)?.raw ?? 0.056;
      const hipMid = lh.clone().add(rh).multiplyScalar(0.5);
      const kneeMid = lk.clone().add(rk).multiplyScalar(0.5);
      const lateral = lh.clone().sub(rh).setY(0).normalize();            // toward her left
      const hipHalf = lh.distanceTo(rh) * 0.5;
      const front = kneeMid.clone().sub(hipMid).setY(0).normalize();     // along her thighs
      const up = new THREE.Vector3(0, 1, 0);
      const out = {};
      for (const [side, sign, thigh, knee] of [['left', 1, lh, lk], ['right', -1, rh, rk]]) {
        const sw = Math.max(0, Math.min(1, typeof rest === 'number' ? rest : (rest?.[side]?.Hand ?? 0)));
        const elbowW = Math.max(0, Math.min(1, typeof rest === 'number' ? rest : (rest?.[side]?.LowerArm ?? sw)));
        const asym = sign > 0 ? 0.014 : -0.006;                          // subtle asymmetry so she never looks mirrored
        // Rest 0 ("brace"): palm surface ON the window/taskbar edge (0.6-1.4 cm above LEDGE_Y), cleanly clear of her
        // outer thigh (<6 mm clip) with relaxed elbows and fingers curling gently over the front edge
        const braceAt = hipMid.clone()
          .addScaledVector(lateral, sign * (hipHalf + 0.080))
          .addScaledVector(front, 0.004 + asym);
        braceAt.y = Number.isFinite(ledgeY) ? ledgeY + (sign > 0 ? 0.014 : 0.016) : hipMid.y - 0.036;
        const bracePole = hipMid.clone()
          .addScaledVector(lateral, sign * (hipHalf + 0.20))
          .addScaledVector(up, 0.07)
          .addScaledVector(front, -0.18);
        const bracePoint = front.clone().multiplyScalar(0.90)
          .addScaledVector(lateral, sign * 0.06)
          .addScaledVector(up, -0.40).normalize();
        // Rest 1 ("knees"): palm surface cleanly ON top of each thigh/knee (0.3-1.0 cm, zero penetration)
        const along = KNEE_ALONG + (sign > 0 ? 0.015 : -0.01);
        // near the knee the leg is far thinner than the thigh capsule's widest radius: using that left the palm
        // hovering ~2 cm over the kneecap (Lala: "is it so hard to make her touch the knees?")
        const surfaceY = rLeg(side) * KNEE_SHARE + 0.012;
        const kneeAt = thigh.clone().lerp(knee, along)
          .addScaledVector(lateral, sign * 0.012)
          .addScaledVector(up, surfaceY);
        const kneePole = hipMid.clone()
          .addScaledVector(lateral, sign * (hipHalf + 0.17))
          .addScaledVector(up, 0.085)
          .addScaledVector(front, -0.08);
        const kneePoint = front.clone().multiplyScalar(0.92)
          .addScaledVector(lateral, -sign * 0.10)
          .addScaledVector(up, -KNEE_DOWN).normalize();            // fingers along the thigh, draping over the kneecap
        // Smooth vertical + outward lift arc midway through a switch so hands glide cleanly over her thighs
        const arc = Math.sin(Math.PI * sw);
        const at = braceAt.lerp(kneeAt, sw).addScaledVector(up, 0.055 * arc).addScaledVector(lateral, sign * 0.038 * arc);
        const pole = bracePole.lerp(kneePole, elbowW);
        const point = bracePoint.lerp(kneePoint, sw).normalize();
        out[side] = { at: [at.x, at.y, at.z], pole: [pole.x, pole.y, pole.z], point: [point.x, point.y, point.z] };
      }
      return out;
    },
    /** Shared bone-measured IK targets for intentional face contacts ('chin', 'mouth', 'temple'): tracks her real
     *  head bone position & orientation in root space so hands land ON the surface (0-1.5 cm, zero penetration)
     *  even while she tilts, turns, or breathes. `sweep` (0..1) sweeps 'temple' from temple to behind the ear. */
    faceHandIK(kind, side = 'right', sweep = 0) {
      root.updateMatrixWorld(true);
      const headNode = vrm.humanoid?.getRawBoneNode?.('head') ?? vrm.humanoid?.getNormalizedBoneNode?.('head');
      const shNode = vrm.humanoid?.getNormalizedBoneNode?.(`${side}UpperArm`);
      if (!headNode || !shNode) return null;
      const rootInv = root.getWorldQuaternion(new THREE.Quaternion()).invert();
      const headPos = root.worldToLocal(headNode.getWorldPosition(new THREE.Vector3()));
      const shPos = root.worldToLocal(shNode.getWorldPosition(new THREE.Vector3()));
      const headQ = rootInv.clone().multiply(headNode.getWorldQuaternion(new THREE.Quaternion()));
      const hFwd = new THREE.Vector3(0, 0, flip < 0 ? -1 : 1).applyQuaternion(headQ).normalize();
      const hUp = new THREE.Vector3(0, 1, 0).applyQuaternion(headQ).normalize();
      const hLat = new THREE.Vector3().crossVectors(hUp, hFwd).normalize();   // her left (+x when facing forward)
      const sign = side === 'left' ? 1 : -1;
      const s = Math.max(0, Math.min(1, sweep || 0));
      let at, pole, point;
      if (kind === 'chin') {
        // Chin surface: wrist sits below & clearly forward of chin so index/thumb rest lightly ON chin (0.3-1.0 cm, <8 mm head clip)
        const chin = headPos.clone().addScaledVector(hFwd, 0.072).addScaledVector(hUp, -0.006);
        at = chin.clone().addScaledVector(hUp, -0.048).addScaledVector(hLat, sign * 0.025).addScaledVector(hFwd, 0.042);
        pole = shPos.clone().addScaledVector(hLat, sign * 0.14).addScaledVector(hUp, -0.24).addScaledVector(hFwd, 0.09);
        point = chin.clone().addScaledVector(hUp, 0.004).sub(at).normalize();
      } else if (kind === 'mouth') {
        // Soft cupped palm hovering just in front of her mouth (0.4-1.2 cm, <8 mm clip, eyes & nose clearly visible)
        const mouth = headPos.clone().addScaledVector(hFwd, 0.085).addScaledVector(hUp, 0.006);
        at = mouth.clone().addScaledVector(hUp, -0.048).addScaledVector(hLat, sign * 0.036).addScaledVector(hFwd, 0.052);
        pole = shPos.clone().addScaledVector(hLat, sign * 0.16).addScaledVector(hUp, -0.22).addScaledVector(hFwd, 0.10);
        point = mouth.clone().addScaledVector(hLat, -sign * 0.012).addScaledVector(hUp, 0.006).sub(at).normalize();
      } else if (kind === 'nose') {
        // Cupped hand hovering cleanly right under her nose for almostSneeze (0.3-1.1 cm, zero head penetration)
        const nose = headPos.clone().addScaledVector(hFwd, 0.092).addScaledVector(hUp, 0.016);
        at = nose.clone().addScaledVector(hUp, -0.048).addScaledVector(hLat, sign * 0.036).addScaledVector(hFwd, 0.056);
        pole = shPos.clone().addScaledVector(hLat, sign * 0.16).addScaledVector(hUp, -0.22).addScaledVector(hFwd, 0.10);
        point = nose.clone().addScaledVector(hLat, -sign * 0.010).addScaledVector(hUp, 0.004).sub(at).normalize();
      } else if (kind === 'temple') {
        // Fingertips graze her temple and sweep smoothly back behind her ear along the hair surface (never a salute)
        const rHead = bodyCapsules.find(c => c.name === 'head')?.raw ?? 0.072;
        const contact = headPos.clone()
          .addScaledVector(hLat, sign * (rHead + 0.011))
          .addScaledVector(hUp, 0.052 - 0.008 * s)
          .addScaledVector(hFwd, 0.035 - 0.010 * s);
        at = contact.clone()
          .addScaledVector(hUp, -0.044)
          .addScaledVector(hLat, sign * 0.021)
          .addScaledVector(hFwd, 0.020 - 0.004 * s);
        pole = shPos.clone().addScaledVector(hLat, sign * 0.25).addScaledVector(hUp, -0.15).addScaledVector(hFwd, 0.09);
        point = contact.clone().addScaledVector(hLat, -sign * 0.004).sub(at).normalize();
      } else {
        return null;
      }
      return { [side]: { at: [at.x, at.y, at.z], pole: [pole.x, pole.y, pole.z], point: [point.x, point.y, point.z] } };
    },
    drapeInfo() {
      root.updateMatrixWorld(true);
      const local = name => {
        const node = vrm.humanoid?.getNormalizedBoneNode(name);
        return node ? root.worldToLocal(node.getWorldPosition(new THREE.Vector3())).toArray().map(v => +v.toFixed(3)) : null;
      };
      const hips = local('hips');
      return { hips, chains: draped.map(d => {
        const R = root.worldToLocal(d.chain[0].bone.getWorldPosition(new THREE.Vector3())).toArray().map(v => +v.toFixed(3));
        const tipNode = d.chain.at(-1).child || d.chain.at(-1).bone;
        const tip = root.worldToLocal(tipNode.getWorldPosition(new THREE.Vector3())).toArray().map(v => +v.toFixed(3));
        return { name: d.chain[0].bone.name, group: drapeGroup({ root: R, hips, name: d.chain[0].bone.name }), root: R, tip };
      }) };
    },
    /** Body capsule radii measured from the skinned mesh (metres), for the clip check. */
    bodyRadii() { return bodyCapsules.map(c => ({ part: c.name, radius: +c.radius.toFixed(4), raw: c.raw, end: c.end?.name || null })); },
    /** The deepest hand/forearm intrusion now, per side and overall (metres + which part). */
    clipStats() {
      const out = { max: 0, part: '', side: '', capsule: '', sides: {} };
      for (const side of ['left', 'right']) {
        const s = armDepth(side);
        out.sides[side] = s ? { depth: +s.depth.toFixed(4), part: s.part, capsule: s.capsule?.name || '' } : null;
        if (s && s.depth > out.max) { out.max = +s.depth.toFixed(4); out.part = s.part; out.side = side; out.capsule = s.capsule?.name || ''; }
      }
      return out;
    },
    guard(on = true) { guardOn = !!on; },
    /** Hands meant to be inside her clothes (her hoodie pocket): 0 the guard pushes them out, 1 it leaves them. */
    setGuardFree(w) { for (const side of ['left', 'right']) guardFree[side] = Math.max(0, Math.min(1, w?.[side] || 0)); },
    /** The fox tail for tools/avatar_look.py: its joints (world), the floor collider's and the edge bar's world y. */
    tailColliders() {
      const v = new THREE.Vector3(), r = x => +x.toFixed(3);
      const joints = [];
      vrm.scene.traverse(o => { if (/foxtail/i.test(o.name) && o.isBone) { o.getWorldPosition(v); joints.push([o.name.replace(/J_Opt_C_FoxTail/, ''), r(v.x), r(v.y), r(v.z)]); } });
      return { joints, floor: floor ? r(floor.getWorldPosition(v).y) : null, ledge: tailLedge ? r(tailLedge.getWorldPosition(v).y) : null,
               ledgeR: tailLedge ? r(tailLedge.shape.radius) : null, perchedW: r(perchedW), hips: this.where('hips'),
               pose: lastTailPose?.joints?.map(a => [...a].map(r)), gravity: [...(vrm.springBoneManager?.joints ?? [])].filter(j => /foxtail/i.test(j.bone.name)).map(j => r(j.settings.gravityPower)) };
    },
    where(name) {
      const node = vrm.humanoid?.getRawBoneNode(name);
      return node ? node.getWorldPosition(new THREE.Vector3()).toArray().map(n => +n.toFixed(3)) : null;
    },
    /** Raw bone local quaternions for all requested bones (for continuity audits; read-only). */
    boneQuats(names) {
      const out = {};
      for (const n of names) {
        const node = vrm.humanoid?.getRawBoneNode(n) ?? vrm.humanoid?.getNormalizedBoneNode(n);
        if (node) out[n] = node.quaternion.toArray();
      }
      return out;
    },
    /** After she was hidden, or first shown: let hair and clothes hang from where she is now. A spring-bone reset
     *  puts hair back in the shape it was modelled in (for her, partly sticking out), and seen live it then drops and
     *  wobbles into place: that was the shiver every time she appeared. So the fall happens here, unseen: a second
     *  of small steps with her body held still. */
    reset() {
      last.clear();                                   // joints go straight to where she is told, no catching up
      this.resetSprings();
    },
    /** Settle hair and tail springs unseen without resetting skeletal joint smoothing (no bone pop on taskbar sit). */
    resetSprings() {
      prevRootPos = null;
      prevRootYaw = null;
      floorWorldY = null;
      const springs = vrm.springBoneManager;
      if (!springs) return;
      vrm.humanoid?.update();
      if (floor) floor.position.y = (lastFloorY + FLOOR_MARGIN - root.position.y) / Math.max(0.5, root.scale.y);
      root.updateMatrixWorld(true);
      for (const c of customColliders) c.updateWorldMatrix(true, false);
      springs.reset();
      for (let i = 0; i < 60; i++) springs.update(1 / 60);
    },
    setExpression(name, w) { faceValues[name] = w; },
    /** The spring joints and their settings, for checking hair/cloth tuning (a dev tool). */
    springs() {
      if (!springs) return null;
      root.updateMatrixWorld(true);
      return [...springs.joints].map(j => ({
        name: j.bone.name, parent: j.bone.parent?.name ?? null, child: j.child?.name ?? null,
        at: j.bone.getWorldPosition(new THREE.Vector3()).toArray().map(n => +n.toFixed(4)),
        stiffness: +j.settings.stiffness.toFixed(4), drag: +j.settings.dragForce.toFixed(3),
        gravity: +j.settings.gravityPower.toFixed(3), dir: j.settings.gravityDir.toArray().map(n => +n.toFixed(3)),
      }));
    },
    /** Fox-tail joint positions & minimum clearance against body/floor colliders (metres), for checking tail physics. */
    tailDebug() {
      if (!foxTail.length) return null;
      root.updateMatrixWorld(true);
      const p = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
      const joints = foxTail.map(({ j }) => {
        const node = j.child || j.bone;
        node.getWorldPosition(p);
        let minClear = (p.y - lastFloorY) - j.settings.hitRadius;
        let nearest = 'floor';
        for (const c of tailBodyChecks) {
          c.bone.localToWorld(a.copy(c.a));
          c.bone.localToWorld(b.copy(c.b));
          const dist = segDist(p, a, b) - c.radius - j.settings.hitRadius;
          if (dist < minClear) { minClear = dist; nearest = c.name; }
        }
        return { name: j.bone.name, at: p.toArray().map(n => +n.toFixed(4)), minClear: +minClear.toFixed(4), nearest };
      });
      return { joints, floorY: +lastFloorY.toFixed(4), worstClear: +Math.min(...joints.map(x => x.minClear)).toFixed(4) };
    },
    /** Speaking/tired/click layer for the VRoid Fcl path (vrmrig reads it every frame). */
    setFaceContext(speaking, tired, wink, winkSide, blink, smirkSide, happyEyes = 0) {
      faceContext.speaking = speaking; faceContext.tired = tired; faceContext.wink = wink;
      faceContext.winkSide = winkSide < 0 ? -1 : 1; faceContext.blink = blink;
      faceContext.smirkSide = smirkSide < 0 ? -1 : 1;
      faceContext.happyEyes = Math.max(0, Math.min(1, +happyEyes || 0));
    },
    look(x, y) { eyesOn.position.set(x * 2.1, HEIGHT * 0.85 + y * 1.4, 2.5); },
    /** `drapeW`: how far she is seated (0…1), on the floor or on a window's edge: the skirt drape.
     *  `floorY`: world Y of her standing floor (stageY in avatar.js), so the floor collider never drifts after jumps. */
    update(dt, liftSpeed = 0, drapeW = 0, floorY = 0) {
      const clampedDt = Math.min(Math.max(0, +dt || 0), 1 / 20);
      lastFloorY = Number.isFinite(+floorY) ? +floorY : 0;
      const dw = dressSit ? drapeWeight(drapeW) : 0;
      for (const { c, radius } of dressColliders) c.shape.radius = radius * (1 - 0.55 * dw);   // seated: keep hip/thigh core so skirt never clips
      if (floor) {
        // Track her real standing floor smoothly (scale-compensated so landing squash never sinks it underground),
        // dropping out of the way while perched and rising gently on hop-down so the tail/skirt never snaps.
        floorWorldY = floorColliderY(floorWorldY, lastFloorY, perchedW, clampedDt);
        floor.position.y = (floorWorldY - root.position.y) / Math.max(0.5, root.scale.y);
      }
      const maxBlink = Math.max(faceContext.blink || 0, faceContext.blinkL || 0, faceContext.blinkR || 0);
      faceContext.blink = maxBlink;
      if (vroidFace) {
        vroidFaceExpressions(faceValues, vroidMorphs, faceContext, vroidOut);
        for (const name in vroidExpr) vroidExpr[name].weight = 0;
        for (const name in vroidOut) if (vroidExpr[name]) vroidExpr[name].weight = vroidOut[name];
      } else {
        vrmCharacterExpressions(faceValues, faceAvailable, faceOut, maxBlink);
        for (const name in faceOut) express(name, faceOut[name]);
      }
      applyBlink(faceContext.blinkL, faceContext.blinkR, faceContext.blinkSeparate);
      vrm.humanoid?.update();
      vrm.lookAt?.update(clampedDt);
      vrm.expressionManager?.update();
      vrm.nodeConstraintManager?.update();
      root.updateMatrixWorld(true);
      for (const c of customColliders) c.updateWorldMatrix(true, false);
      if (springs) {
        const rx = root.position.x, ry = root.position.y, rz = root.position.z, ryaw = root.rotation.y;
        if (prevRootPos) {
          const dx = rx - prevRootPos[0], dy = ry - prevRootPos[1], dz = rz - prevRootPos[2];
          let dyaw = ryaw - prevRootYaw;
          while (dyaw > Math.PI) dyaw -= 2 * Math.PI;
          while (dyaw < -Math.PI) dyaw += 2 * Math.PI;
          if (isTeleport(dx, dy, dz, dyaw)) {
            if (Math.abs(dyaw) > 0.75) {
              springs.reset();
            } else {
              for (const j of worldJoints) {
                j._currentTail.x += dx; j._currentTail.y += dy; j._currentTail.z += dz;
                j._prevTail.x += dx; j._prevTail.y += dy; j._prevTail.z += dz;
              }
            }
          }
        }
        prevRootPos = [rx, ry, rz];
        prevRootYaw = ryaw;
        const { steps, step } = springSubsteps(clampedDt);
        const rescale = steps > 0 && Math.abs(step - 1 / 60) > 1e-4;
        if (rescale) {
          for (const [j, base] of springBase) {
            const { drag, forceScale } = springRateScale(base.drag, step);
            j.settings.dragForce = drag;
            j.settings.stiffness = base.stiffness * forceScale;
            j.settings.gravityPower = base.gravity * forceScale;
          }
        }
        for (let s = 0; s < steps; s++) {
          // Aerodynamic terminal-velocity cap on Verlet velocity prevents high-speed jump/landing whips > 5 cm/frame
          // while leaving all normal walking, turning, talking and idle motion completely untouched.
          for (const j of worldJoints) {
            const vx = j._currentTail.x - j._prevTail.x;
            const vy = j._currentTail.y - j._prevTail.y;
            const vz = j._currentTail.z - j._prevTail.z;
            const k = verletVelocityScale(vx, vy, vz, step);
            if (k < 1) {
              j._prevTail.set(j._currentTail.x - vx * k, j._currentTail.y - vy * k, j._currentTail.z - vz * k);
            }
          }
          springs.update(step);
        }
        if (rescale) {
          for (const [j, base] of springBase) {
            j.settings.dragForce = base.drag;
            j.settings.stiffness = base.stiffness;
            j.settings.gravityPower = base.gravity;
          }
        }
      }
      if (vrm.materials) {
        for (const m of vrm.materials) if (m.update) m.update(clampedDt);
      }
      if (dw > 0.001 && draped.length) drapeSkirt(dw);
      if (guardOn) guardArms();
    },   // steady small substeps: long frames and teleports never make hair, tail or skirt explode
  };
}

export { SHADING, shadingKind, makeAnimeMatcapData };
let sharedMatcap = null;
function getAnimeMatcap(THREE) {
  if (sharedMatcap) return sharedMatcap;
  const size = 64;
  const tex = new THREE.DataTexture(makeAnimeMatcapData(size), size, size);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  sharedMatcap = tex;
  return tex;
}
function polishShading(THREE, scene) {
  const rimColour = new THREE.Color();
  const matcap = getAnimeMatcap(THREE);
  const seen = new Set();
  scene.traverse(obj => {
    for (const m of [obj.material].flat()) {
      if (!m?.isMToonMaterial || seen.has(m)) continue;
      seen.add(m);
      if (m.isOutline) {
        if (m.outlineColorFactor) {
          m.outlineColorFactor.setRGB(
            m.outlineColorFactor.r * 0.72 + 0.045,
            m.outlineColorFactor.g * 0.68 + 0.025,
            m.outlineColorFactor.b * 0.78 + 0.075,
          );
        }
        m.outlineLightingMixFactor = Math.min(m.outlineLightingMixFactor ?? 1, 0.38);
        continue;
      }
      const kind = shadingKind(m.name || '');
      if (kind === 'eyeHighlight') {
        m.emissive?.setRGB(1.0, 0.98, 1.0);
        if (m.map && !m.emissiveMap) m.emissiveMap = m.map;
        m.emissiveIntensity = Math.max(m.emissiveIntensity ?? 0, 0.65);
        m.needsUpdate = true;
        continue;
      }
      if (kind === 'eyeIris') {
        m.emissive?.setRGB(1.0, 0.95, 0.98);
        if (m.map && !m.emissiveMap) m.emissiveMap = m.map;
        m.emissiveIntensity = Math.max(m.emissiveIntensity ?? 0, 0.24);
        m.needsUpdate = true;
        continue;
      }
      const s = kind && SHADING[kind];
      if (!s) continue;
      m.shadingToonyFactor = Math.max(m.shadingToonyFactor, s.toony);
      m.shadingShiftFactor = s.shift;
      if (s.shade && m.shadeColorFactor) {
        m.shadeColorFactor.setRGB(
          m.shadeColorFactor.r * s.shade[0],
          m.shadeColorFactor.g * s.shade[1],
          m.shadeColorFactor.b * s.shade[2],
        );
      }
      rimColour.setRGB(s.tint[0], s.tint[1], s.tint[2]);
      m.parametricRimColorFactor.copy(rimColour).multiplyScalar(s.rim);
      m.parametricRimFresnelPowerFactor = s.power;
      m.parametricRimLiftFactor = s.lift;
      m.rimLightingMixFactor = 1;
      if (s.matcap && !m.matcapTexture && m.matcapFactor) {
        m.matcapTexture = matcap;
        m.matcapFactor.setRGB(s.matcap[0], s.matcap[1], s.matcap[2]);
        m.needsUpdate = true;
      }
    }
  });
}
