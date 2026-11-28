// The test card she holds up now and then (Engines/Companion.py sends the next test): a paper card bowed toward
// her, drawn on a canvas and carried between her hands every frame.

/** `faceCamera(q)` sets the quaternion `q` to the turn that faces whoever looks at her. */
export function buildCard(THREE, scene, faceCamera) {
  const CARD_W = 0.2, CARD_H = 0.13;           // her hands hold its bottom edge, a little in from the corners
  const cardCanvas = document.createElement('canvas');
  cardCanvas.width = 512; cardCanvas.height = 360;
  const cardTexture = new THREE.CanvasTexture(cardCanvas);
  cardTexture.colorSpace = THREE.SRGBColorSpace;
  cardTexture.anisotropy = 4;
  function cardShape(w, h, r) {
    const s = new THREE.Shape();
    s.moveTo(-w / 2 + r, -h / 2);
    s.lineTo(w / 2 - r, -h / 2); s.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
    s.lineTo(w / 2, h / 2 - r); s.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
    s.lineTo(-w / 2 + r, h / 2); s.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
    s.lineTo(-w / 2, -h / 2 + r); s.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
    return s;
  }
  function bentCard(w, h, r) {
    // a paper card bowed a little toward her (the middle further back than the edges she holds)
    const g = new THREE.ShapeGeometry(cardShape(w, h, r), 10);
    const pos = g.attributes.position, uv = g.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i);
      pos.setZ(i, -0.012 * Math.cos(Math.PI * x / w));
      uv.setXY(i, x / w + 0.5, y / h + 0.5);
    }
    g.computeVertexNormals();
    return g;
  }
  const cardGroup = new THREE.Group();
  const cardFace = new THREE.Mesh(bentCard(CARD_W, CARD_H, 0.014),
    new THREE.MeshBasicMaterial({ map: cardTexture, transparent: true, side: THREE.DoubleSide }));
  // her outline: the same card a little bigger, dark, drawn behind (like the line round her body)
  const cardLine = new THREE.Mesh(bentCard(CARD_W + 0.008, CARD_H + 0.008, 0.017),
    new THREE.MeshBasicMaterial({ color: 0x3a2a4a, transparent: true, side: THREE.DoubleSide }));
  cardLine.position.z = -0.002;
  cardGroup.add(cardLine, cardFace);
  cardGroup.visible = false;
  scene.add(cardGroup);

  /** Sets the font for `text` (as big as fits, down to a size that can still be read from her box) and returns the
   *  text, cut short with "…" when even that size doesn't fit. */
  function fitText(ctx, text, weight, size, maxW, least = 50) {
    const font = px => { ctx.font = `${weight} ${px}px "Nunito", "Segoe UI", "Noto Sans", sans-serif`; };
    for (; size > least; size -= 4) {
      font(size);
      if (ctx.measureText(text).width <= maxW) return text;
    }
    font(least);
    let cut = text;
    while (cut.length > 1 && ctx.measureText(cut + '…').width > maxW) cut = cut.slice(0, -1);
    return cut === text ? text : cut.trimEnd() + '…';
  }
  function drawCard(testCard) {
    const c = cardCanvas.getContext('2d'), W = cardCanvas.width, H = cardCanvas.height;
    c.clearRect(0, 0, W, H);
    c.fillStyle = '#fff6e8';                          // paper
    c.fillRect(0, 0, W, H);
    c.fillStyle = 'rgba(185, 163, 255, 0.35)';        // a pale stripe across the top, like an index card
    c.fillRect(0, 34, W, 10);
    if (!testCard) return;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = '#5b3fa0';                          // above her fingers (they hold the bottom edge)
    c.fillText(fitText(c, testCard.big, 800, 100, W - 70, 62), W / 2, H * 0.35);   // text only, never markup
    if (testCard.small) {
      c.fillStyle = '#2b2740';
      c.fillText(fitText(c, testCard.small, 700, 58, W - 140, 44), W / 2, H * 0.58);
    }
    // a little star doodle in the corner
    c.save();
    c.translate(W - 58, 78);
    c.rotate(0.2);
    c.fillStyle = '#ffb3d1';
    c.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? 11 : 26, a = -Math.PI / 2 + i * Math.PI / 5;
      c.lineTo(r * Math.cos(a), r * Math.sin(a));
    }
    c.closePath();
    c.fill();
    c.restore();
    cardTexture.needsUpdate = true;
  }
  drawCard(null);

  const handL = new THREE.Vector3(), handR = new THREE.Vector3(), cardMid = new THREE.Vector3();
  /** The card goes where her hands are, every frame: it stays in her grip whatever her arms do. */
  function placeCard(up, rig) {
    const both = up > 0.01 ? rig.where?.('leftHand') && rig.where?.('rightHand') : null;
    if (!both) { cardGroup.visible = false; return; }
    handL.fromArray(rig.where('leftHand'));
    handR.fromArray(rig.where('rightHand'));
    cardMid.addVectors(handL, handR).multiplyScalar(0.5);
    cardGroup.position.copy(cardMid);
    cardGroup.position.z += 0.02;                     // in front of her fingers, not through them
    faceCamera(cardGroup.quaternion);
    cardGroup.rotateZ(Math.atan2(handL.y - handR.y, handL.x - handR.x) * 0.6);   // tilted as her hands are
    cardGroup.translateY(CARD_H / 2 - 0.022);         // her fingers on its bottom edge: the card stands up above them
    cardGroup.scale.setScalar(0.6 + 0.4 * up);
    cardFace.material.opacity = cardLine.material.opacity = up;
    cardGroup.visible = true;
  }

  return { draw: drawCard, place: placeCard };
}
