# MyNotion Anime-Themed 3D Study Room — Design

Status: design, approach #1 selected (2026-11-25). Target codebase: `../../MyNotion/note-frontend` (Angular 20 + Three.js `0.187.0`).

## Why

MyNotion's home screen is a 3D bookshelf (`shelf-scene.ts`, `desk-things.ts`), but today it looks like plain, flat-shaded blue-grey boxes (`#4a4f6e`, `#363b57`) floating in an empty `#171a29` void. Even the hand-painted picture on the vinyl record (`recordPicture()`) hints at a warmer lofi-anime study vibe that the 3D scene itself doesn't deliver.

The user wants the 3D view redesigned to be **anime-themed**, with richer visual detail and better objects on and around the desk.

## Goals

1. **Unmistakable anime look:** replace flat standard-lit boxes with **cel-shaded (`MeshToonMaterial`) surfaces and crisp dark ink outlines**, warmer study colours, and hand-crafted procedural textures so every book, slip, and prop reads like an anime background painting come to life.
2. **A real study-room corner instead of a void:** enclose the shelf and desk in a cozy room with a **time-of-day anime window** (sky gradient, moon/sun, stars, distant city lights, angled light shaft), wooden trim, fairy lights, and pinned wall postcards.
3. **Richer notebooks & slips:** give books bevelled/ridged spines, visible page blocks, cloth grain, hanging ribbon bookmarks, sticky tabs, and bookends; give loose slips and Aria's stack ruled paper + washi-tape strips.
4. **Upgraded & new interactive desk props:** restyle the playable piano and record player in the same anime style (with floating cel music notes when playing), and add a **clickable study lamp** (toggles warm desk light) and a **pettable sleeping cat** (ear/tail wiggle + floating heart), alongside ambient details (steaming mug, potted plant, live desk clock, stitched desk mat).
5. **Preserve everything that already works:** invisible HTML `<button class="pick">` overlays at `rects()` coordinates, keyboard arrow navigation, drag-and-drop from slips onto books, Aria's stack fanning, book open/close animation, flat-mode fallback, `prefers-reduced-motion: reduce`, and pause-when-idle GPU discipline.

## Non-goals

- No external `.glb`/`.gltf` 3D model downloads or runtime network asset fetches (everything is procedural Three.js geometry + 2D canvas textures, matching the rest of MyNotion).
- No camera orbit/drag or continuous mouse-move camera parallax (moving the camera shifts projected `rects()` hitboxes under the cursor during small clicks like piano keys and drag-and-drop).
- No changes to the database schema, `shelf-model.ts` data rules, or the flat (non-WebGL) bookshelf layout.
- No continuous 60 fps idle loop: when nothing is animating, the renderer must stop scheduling frames.
- No audio added to the cat prop (keep Web Audio strictly for the piano and `RadioService` so nothing competes with Aria or music).

## Anti-goals (would make it a failure even if it "works")

- Cluttered dark outlines or low-contrast cel shadows that make book spine titles or note slip text harder to read.
- A bright pastel room that clashes harshly with MyNotion's dark `--bg-sunken` (`#171a29`) / `--bg` (`#1f2233`) chrome and `--accent` (`#4ade80`) green theme.
- The bookshelf covering up the window when the user has many notebooks, or desk props overlapping slips/Aria's stack when the window narrows.
- A constantly spinning `requestAnimationFrame` loop burning GPU while the user is just reading or away.

## Constraints from the project

- **Workspace note:** this design lives in `BetterAI/docs/superpowers/specs/` alongside earlier MyNotion specs (`2026-11-09-aria-panel-design.md`), while MyNotion's code lives in `../../MyNotion/note-frontend/`.
- **HTML overlay architecture (`bookshelf.ts`, `bookshelf.html`, `bookshelf.css`):** Three.js only draws (`shelf-scene.ts`); `Bookshelf` places transparent `<button class="pick">` elements over each `SceneRect` returned by `rects()`. New interactive props (`lamp`, `cat`) must follow the exact `radio` pattern (`rects()` entry + `@if (hasLamp)` / `@if (hasCat)` button).
- **Testing (`bookshelf.spec.ts`):** `fakeScene` only returns books, slips, aria, 3 piano keys, and `radio`, and does not implement new methods unless optional. `ShelfScene` additions must keep `fakeScene` and existing unit tests passing without breaking flat mode.
- **Colour & theme (`styles.css`):** dark background `#171a29` / `#1f2233`, green accent `#4ade80` / `#22c55e`, warm book colours stored per folder (`inkFor(colour)` computes dark or white spine text).
- **Motion:** `opts.still` (`prefers-reduced-motion: reduce`) disables all animations, particle spawns, and bounces; state changes snap immediately.

## Approaches considered

1. **Cel-Shaded Anime Study Room (chosen):** `MeshToonMaterial` with stepped gradient maps + subtle inverted-hull dark-ink outlines, inside an enclosed room corner with a time-of-day window, upgraded books/slips, and interactive lamp + cat + ambient props. Gives an unmistakable 2D-anime look, stops the scene from reading as generic Three.js boxes, and pairs naturally with Aria's cel-shaded avatar.
2. **Painted "Lofi / Shinkai" Scene (no outlines):** smooth `MeshStandardMaterial` with painted textures and bloom/light shafts. Rejected because without cel outlines small props and dark book edges blend together and read less clearly as "anime".
3. **Anime Desk + Animated Chibi Companion:** adding a small animated character on the desk. Rejected because Aria's desktop overlay already sits on top of MyNotion; a second full character would compete visually, whereas a quiet curled-up cat fits naturally.

## Design

### 1. Cel Shading, Outlines & Time-of-Day Atmosphere (`anime-style.ts`)

A pure + Three.js helper module (pure decisions exported separately from WebGL builders so Jasmine tests can run without a canvas/WebGL context):

- **Toon material & gradient map (`toonMaterial`):**
  - Shared 3-band or 4-band `THREE.DataTexture` gradient map (`NearestFilter`, `generateMipmaps = false`) for crisp cel shadow steps without banding artifacts on curved surfaces.
  - Supports flat colour or `CanvasTexture` `map`, plus optional `emissive` / `emissiveMap` (lamp bulb, fairy lights, radio LED, desk clock).
- **Ink outlines (`addOutline`):**
  - Inverted-hull helper (`THREE.BackSide` `MeshBasicMaterial` in deep ink plum `#141022`, scaled slightly along vertex/mesh bounds or cloned geometry with a thin `0.025–0.04` world-unit push) for hero meshes: room trim, shelf boards, book covers, desk props, cat, lamp, plant pot, piano body, turntable plinth.
  - Excluded from small piano keys (already separated visually) and thin text faces so spine labels stay razor sharp.
- **Time-of-day atmosphere (`atmosphereForHour(hour)` — pure function):**
  - Four anchors across 24 h (morning `07:00`, day `13:00`, golden dusk `18:30`, night `22:00`), smoothly interpolated:
    - Window sky top/horizon/glow colours, sun/moon visibility and height, star opacity (night/late dusk), city window glow intensity.
    - Directional key light colour/intensity (angled from the window side so shadows sweep naturally across the shelf and desk) and hemisphere fill.
    - Keeps interior walls/wood dark-cozy across all hours so MyNotion's dark UI never jars, shifting primarily the window view and light warmth. *(our call)*

### 2. Study Room Corner, Window & Furniture (`shelf-scene.ts`)

Replace the floating void (`PAL.room` + isolated planks) with a framed study corner:

- **Camera framing:** keep a static camera (rock-solid `rects()` alignment) shifted slightly into a subtle 3/4 study angle (e.g. `x = -width * 0.11`, slight vertical elevation looking gently down across the desk surface) so book spines remain straight-on enough to read easily while revealing the depth of the window recess, desk mat, piano, and turntable. *(our call)*
- **Room walls & trim:** muted dark plum-slate upper wall (`#252238`) with warm dark walnut wainscoting (`#37282b`) and baseboard, plus a subtle shadow-receiving room backdrop wide enough to fill any window aspect ratio.
- **Recessed anime window:**
  - Placed by a pure layout helper (`windowPlacement(width, total, visW, visH)`) so books never block it: when horizontal room beside the shelf allows (`visW - width >= 4.2`), the window sits on the **right wall** beside the upper bookshelf; on narrower viewports (e.g. when Aria's panel is open), it sits **centered above the top shelf cornice** (shifting `top`/framing vertically only if needed so it stays in frame). *(our call)*
  - Wooden window frame, center cross mullions, deep sill, and a layered procedural 2D canvas sky backdrop (dusk/night/day sky gradient, glowing moon or sun halo, subtle stars, distant anime city skyline with warm/cyan lit windows, soft drifting cloud silhouette).
  - Translucent slanted **light shaft** (`MeshBasicMaterial`, low opacity, `depthWrite: false`) falling from the window toward the desk.
- **Bookshelf & desk:**
  - Warm walnut/cedar wood canvas grain (`#5c3d32` / `#472e26` / `#704c3f`) instead of cool grey-blue `#4a4f6e`.
  - Crown/cornice top ledge with a draped **fairy-light string** (curved wire + small warm-amber & `#4ade80` emissive bulbs).
  - Desk surface widened slightly to `deskW = width + 2.8` (giving `1.15` units on each outer wing beyond the shelf walls) featuring a dark navy-slate **stitched desk mat** (`#1c2336` with thin `#4ade80` border stitch) centered under the slips and front-center workspace. *(our call)*
  - **Wall details:** 2–3 small pinned anime postcards / sticky notes on the wall in the open wall space opposite the window.

### 3. Upgraded Books, Slips & Aria's Stack (`shelf-scene.ts`)

Keep `shelf-model.ts` data rules unchanged; upgrade geometry and canvas textures:

- **Books (`makeBook`):**
  - Keep `t = book.spine / 40` and varied `bookHeight(id)`, add subtle **rounded/bevelled spine edge** or raised horizontal **spine bands** top & bottom, and recess the cream **page block** slightly inside the front/back/top overhang so every book reads as a real bound volume from any angle.
  - Procedural **cloth/linen texture** blended with `book.colour`, crisp anime-styled spine layout (thin ornamental rules, bold title, count badge), a **hanging ribbon bookmark** peeking out underneath, and a small pastel/green **sticky tab** protruding from the top edge when `book.count >= 5`. *(our call)*
  - **Bookends** (L-shaped dark metal/wood with small trim) placed at the ends of each populated row.
  - Preserve `pose()` open/close animation and hover pull-out (`item.out`), keeping the hinged cover cleanly lined up.
- **Paper slips & Aria's stack (`makeSlip`):**
  - Soft warm cream paper with faint horizontal notebook lines and a **washi-tape strip** across the top edge (warm amber/kraft tape for loose slips; `#4ade80` mint tape with a tiny star mark for Aria's notes).
  - Keep `fan()` spread, hover lift, and drag-and-drop onto books intact.

### 4. Upgraded & New Desk Things (`desk-things.ts`, `bookshelf.ts`, `bookshelf.html`)

- **Restyled Anime Piano (front-left):**
  - Warm cream-and-walnut cel casing with ink outlines, rounded side cheek blocks, upright **music rest** with an open mini sheet-music card, `#4ade80` status strip, and crisp ivory/ebony keys.
  - **Floating music notes (`♪ ♫`):** pressing any key spawns 1–2 tiny cel sprite notes above that key that float up and fade over ~0.7 s (cleared once done so idle pauses).
- **Restyled Anime Record Player (front-right):**
  - Warm walnut & dark-indigo cel plinth with ink outlines, sculpted tonearm with counterweight and cartridge, `#4ade80` power dot, and the existing hand-drawn lofi `recordPicture()` vinyl disc spinning when `radio.playing` is true.
  - While playing, spawns an occasional gentle floating `♪` sprite every ~1.4 s (skipped when `opts.still` is true).
- **New Interactive Prop — Study Desk Lamp (`key: 'lamp'`, left desk wing):**
  - Articulated brass & deep-green/plum cel lamp with conical shade and glowing bulb underside, anchored on the **left outer desk wing** (`x = -width / 2 - 0.78, z = 0.25`) completely clear of the shelf frame, slips, and piano.
  - Clicking toggles warm desk illumination (`PointLight` + shade emissive) and plays a small spring nod bounce. State persisted in `localStorage` under `mynotion.shelf.lamp` (default `true`). *(our call)*
- **New Interactive Prop — Sleeping Desk Cat (`key: 'cat'`, right desk wing):**
  - Cel-shaded dark-indigo/black curled cat (echoing the cat in `recordPicture()`) with pointed ears, wrapped tail, and closed sleepy eyes, anchored on the **right outer desk wing** (`x = width / 2 + 0.78, z = 0.45`) clear of Aria's stack and the record player at every viewport width. *(our call)*
  - Clicking/petting triggers a ~1 s animation: ear twitch, tail swish, and 1–2 tiny floating `#4ade80` / coral cel hearts, then settles back to sleep so the render loop stops cleanly.
- **Ambient Non-Interactive Props (fixed collision-free zones):**
  - **Potted plant** (terracotta pot + cel-shaded leaves) on the **left end of the top shelf cornice** (`y = top + 0.16`), clear of books and slips at every width. *(our call)*
  - **Mini digital desk clock** showing current `HH:MM` in `#4ade80` segments on the **right end of the top shelf cornice** (`y = top + 0.16`) — refreshed when the scene renders, plus a lightweight 60 s timer only while the shelf component is mounted to update the minute texture and render one frame. *(our call)*
  - **Ceramic mug** (`#d9d2c0` with small green leaf emblem) in the **front-center desk gap** between the piano and record player (`z ≈ 2.95`, which has `>= 2.5` units of clearance even at minimum `width = 6`), emitting brief rising cel-steam puffs on scene build or lamp toggle (fading out after ~2.5 s so idle GPU returns to zero). *(our call)*

### 5. Component Integration, Performance & Tests

- **`ShelfScene` interface (`shelf-scene.ts`):**
  - Keep all existing methods; add optional `toggleLamp?(): boolean` and `petCat?(): void` (or have `startShelfScene` always provide them while `fakeScene` doesn't have to).
  - `rects()` appends `{ key: 'lamp', ... }` and `{ key: 'cat', ... }` alongside `radio` and `key:<n>`.
- **`Bookshelf` component (`bookshelf.ts`, `bookshelf.html`):**
  - `get hasLamp()` and `get hasCat()` check `!this.flat && this.rects.has('lamp')` / `'cat'`, rendering accessible `<button class="pick ...">` buttons (`aria-label`, `title`, keyboard arrow navigation included automatically because they use `.pick:not(.piano-key)`).
- **Idle GPU budget:**
  - `tick()` stops scheduling `requestAnimationFrame` as soon as `moving === false`, `busy === false`, and active one-shot VFX (music notes, steam puffs, cat pet, lamp nod) are empty.
  - `dispose()` cleans up all new geometries, materials, canvas textures, gradient maps, sprites, and timers.
- **Verification:**
  - Unit tests (`anime-style.spec.ts` / `desk-things.spec.ts` + `bookshelf.spec.ts`) covering `atmosphereForHour`, window placement helper, lamp toggle persistence, and cat pet button behavior without WebGL.
  - Build (`ng build`) and live visual check in browser/Electron via Playwright screenshot + console error check.
