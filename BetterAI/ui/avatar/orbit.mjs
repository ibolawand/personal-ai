// The things in orbit round her (a clock, a note, the mic, thinking dots: what the overlay says is going on), the
// caption of the one under the mouse, and the little "done" icons that float up beside her (presence.mjs
// acknowledgement). avatar.js builds this once and moves it every frame.
import { ease, ringPosition } from './logic.mjs';
import { ACKNOWLEDGEMENTS, acknowledgement } from './presence.mjs';

/** `captionEl` shows the hovered prop's caption; `ringY` is the ring's height above her feet. */
export function buildOrbit(THREE, scene, { camera, captionEl, ringY }) {
  const propMat = color => new THREE.MeshBasicMaterial({ color, transparent: true });
  const makers = {
    clock() {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.012, 28), propMat(0xf6f3ff)).rotateX(Math.PI / 2));
      g.add(new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.008, 8, 28), propMat(0xb9a3ff)));
      const hour = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.028, 0.004), propMat(0x2b2740));
      hour.position.set(0, 0.012, 0.009);
      const minute = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.036, 0.004), propMat(0x2b2740));
      minute.position.set(0.013, 0.008, 0.009);
      minute.rotation.z = -1.0;
      g.add(hour, minute);
      return g;
    },
    note() {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.085, 0.008), propMat(0xffd866)));
      for (const y of [0.018, 0, -0.018]) {
        const line = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.006, 0.002), propMat(0x9a7412));
        line.position.set(-0.004, y, 0.006);
        g.add(line);
      }
      g.rotation.z = 0.12;
      return g;
    },
    mic() {
      const g = new THREE.Group();
      const head = new THREE.Mesh(new THREE.CapsuleGeometry(0.024, 0.035, 6, 14), propMat(0x45bdf5));
      head.position.y = 0.022;
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.04, 8), propMat(0xf6f3ff));
      stem.position.y = -0.04;
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.006, 16), propMat(0xf6f3ff));
      foot.position.y = -0.06;
      g.add(head, stem, foot, new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.004, 6, 20, Math.PI), propMat(0xf6f3ff)).rotateZ(Math.PI));
      return g;
    },
    dots() {
      const g = new THREE.Group();
      [-0.045, 0, 0.045].forEach((x, i) => {
        const dot = new THREE.Mesh(new THREE.SphereGeometry(0.017, 14, 10), propMat(0xb9a3ff));
        dot.position.x = x;
        dot.userData.phase = i;
        g.add(dot);
      });
      return g;
    },
  };
  const ring = new THREE.Group();
  ring.position.y = ringY;
  scene.add(ring);
  const props = new Map();                            // kind -> { group, caption, shown (0…1), wanted, scale }

  function setProps(list) {
    const wanted = new Map((Array.isArray(list) ? list : []).filter(p => makers[p?.kind]).map(p => [p.kind, String(p.caption ?? '')]));
    for (const [kind, caption] of wanted) {
      if (!props.has(kind)) {
        const g = makers[kind]();
        ring.add(g);
        props.set(kind, { group: g, shown: 0, scale: 1 });
      }
      Object.assign(props.get(kind), { caption, wanted: true });
    }
    for (const [kind, prop] of props) if (!wanted.has(kind)) prop.wanted = false;
  }

  let ackNow = null;                                  // { name, start } of the one showing
  // Reuse the same small icon meshes as her orbiting props; only one acknowledgement lives at a time.
  const successIcons = new Map();
  function showAcknowledgement(name, t) {
    if (!ACKNOWLEDGEMENTS.includes(name)) return;
    if (!successIcons.has(name)) {
      const group = new THREE.Group();
      if (name === 'timerSaved') group.add(makers.clock());
      else if (name === 'noteSaved') {
        const cover = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, 0.018), propMat(0x8871c9));
        const sheet = makers.note();
        sheet.scale.setScalar(0.85); sheet.position.z = 0.018;
        group.add(cover, sheet);
        group.userData.sheet = sheet;
      } else {
        group.add(new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.075, 0.01), propMat(0xf6f3ff)));
      }
      const check = new THREE.Line(new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-0.025, 0, 0.02), new THREE.Vector3(-0.008, -0.018, 0.02), new THREE.Vector3(0.03, 0.026, 0.02),
      ]), new THREE.LineBasicMaterial({ color: 0x83efb4, transparent: true }));
      check.position.set(0.045, -0.04, 0.02);
      group.add(check); group.visible = false; scene.add(group);
      successIcons.set(name, group);
    }
    ackNow = { name, start: t };
  }

  function moveAcknowledgement(t, x, y) {
    for (const group of successIcons.values()) group.visible = false;
    if (!ackNow) return;
    const a = acknowledgement(ackNow.name, t - ackNow.start);
    if (!a) { ackNow = null; return; }
    const group = successIcons.get(ackNow.name);
    group.visible = true;
    group.position.set(x - 0.16, y + 0.88 + a.lift, 0.18);
    group.scale.setScalar(0.6 + 0.4 * a.shown);
    group.rotation.z = ackNow.name === 'noteSaved' ? 0.18 * (1 - a.shown) : 0;
    if (group.userData.sheet) group.userData.sheet.position.y = 0.045 * (1 - a.shown);
    group.traverse(obj => { if (obj.material) { obj.material.transparent = true; obj.material.opacity = a.shown; } });
  }

  const ray = new THREE.Raycaster(), pointer = new THREE.Vector2(), spot = new THREE.Vector3();

  function moveProps(dt, t, lookX, lookY, ringRadius) {
    const kinds = [...props.keys()];
    let hovered = null;
    pointer.set(lookX, lookY);
    ray.setFromCamera(pointer, camera);
    kinds.forEach((kind, i) => {
      const prop = props.get(kind);
      prop.shown = ease(prop.shown, prop.wanted ? 1 : 0, dt);
      if (!prop.wanted && prop.shown < 0.02) {
        ring.remove(prop.group);
        props.delete(kind);
        return;
      }
      const [x, y, z] = ringPosition(i, kinds.length, t, ringRadius);
      prop.group.position.set(x, y + 0.012 * Math.sin(t * 1.7 + i), z);
      prop.group.traverse(o => { if (o.material) o.material.opacity = prop.shown; });
      if (kind === 'dots') prop.group.children.forEach(d => { d.position.y = 0.014 * Math.sin(t * 5 - d.userData.phase * 0.9); });
      if (kind === 'clock') prop.group.children[3].rotation.z = -t * 1.2;
      prop.group.getWorldPosition(spot);
      const near = ray.ray.distanceToPoint(spot) < 0.075 && prop.wanted;
      if (near && (!hovered || spot.z > hovered.z)) hovered = { prop, z: spot.z };
      prop.near = near;
    });
    for (const prop of props.values()) {
      prop.scale = ease(prop.scale, hovered?.prop === prop ? 1.4 : 1, dt, 0.15);
      prop.group.scale.setScalar(prop.scale * (0.6 + 0.4 * prop.shown));
    }
    if (hovered && hovered.prop.caption) {
      hovered.prop.group.getWorldPosition(spot).project(camera);
      captionEl.textContent = hovered.prop.caption;         // text only, never markup
      captionEl.style.left = `${(spot.x + 1) / 2 * window.innerWidth}px`;
      captionEl.style.top = `${(1 - spot.y) / 2 * window.innerHeight}px`;
      captionEl.style.display = 'block';
    } else {
      captionEl.style.display = 'none';
    }
  }

  return { ring, props, setProps, moveProps, showAcknowledgement, moveAcknowledgement,
           /** { name, start } of the acknowledgement showing now, or null. */
           get ack() { return ackNow; } };
}
