# MyNotion Anime-Themed 3D Study Room Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Note: MyNotion lives at `/home/lala/Desktop/school/personal/MyNotion/note-frontend`; do not commit or push changes unless the user asks.

**Goal:** Redesign MyNotion's 3D bookshelf view (`shelf-scene.ts`, `desk-things.ts`, `bookshelf.*`) into a cel-shaded anime study room with ink outlines, a time-of-day window, richer books and paper slips, restyled piano and record player, and interactive study lamp, sleeping cat, and ambient desk props.

**Architecture:** Extract pure theme/layout/preference decisions and shared toon/outline/VFX utilities into `anime-style.ts`, extract the enclosed room, window backdrop, desk mat, and fairy lights into `room-backdrop.ts`, upgrade and add desk props in `desk-things.ts`, assemble and animate everything in `shelf-scene.ts` while keeping `rects()` HTML button overlays in `bookshelf.ts`/`bookshelf.html` intact and stopping `requestAnimationFrame` whenever idle.

**Tech Stack:** Angular 20 (standalone components), TypeScript `~5.9`, Three.js `^0.187.0`, Web Audio API, Karma + Jasmine (`ng test`), Playwright MCP for visual verification.

**Spec:** `/home/lala/Desktop/school/personal/personal-ai/BetterAI/docs/superpowers/specs/2026-11-25-mynotion-anime-3d-shelf-design.md`

## Global Constraints

- Work inside `/home/lala/Desktop/school/personal/MyNotion/note-frontend` (`npx ng test --watch=false --browsers=ChromeHeadless` and `npx ng build`).
- Keep `shelf-model.ts` data rules, flat (non-WebGL) fallback layout, keyboard arrow navigation, drag-and-drop onto books, and Aria stack fanning working unchanged.
- No downloaded `.glb`/`.gltf` assets or runtime network asset fetches: all geometry and 2D textures are procedural in Three.js / Canvas2D.
- Static 3/4 camera angle (no mouse-move camera parallax) so projected `SceneRect` buttons stay locked onto targets.
- Keep interior surfaces dark-cozy to fit MyNotion's `--bg-sunken` (`#171a29`), `--bg` (`#1f2233`), and `--accent` (`#4ade80`) palette.
- `opts.still` (`prefers-reduced-motion: reduce`) disables all animations, particle sprites, and bounces; state changes snap immediately.
- Idle GPU discipline: `shelf-scene.ts` must stop scheduling `requestAnimationFrame` when no hover/fan/open/press/radio/lamp/cat/VFX animation is active.
- Keep `ShelfScene` additions (`toggleLamp?`, `petCat?`) optional on the interface or gracefully guarded in `Bookshelf` so `fakeScene` in `bookshelf.spec.ts` remains backward-compatible.
- No audio added to the sleeping cat prop.

## Review Focus

- **Narrow viewport / full shelf (`width = 6`, `rows >= 3`, many slips):** `windowPlacement` must place the window above the shelf cornice without overlapping books, and `lamp` / `cat` / `mug` / `plant` / `clock` must never overlap slips, Aria's stack, piano, or turntable (covered in Task 1 & Task 4).
- **Corrupt or blocked `localStorage` for `mynotion.shelf.lamp`:** `readLampPref` / `writeLampPref` must never throw and must default to `true` (covered in Task 1).
- **Invalid or boundary hours in `atmosphereForHour(hour)`:** negative hours, `>= 24`, `NaN`, or `Infinity` must wrap/fallback cleanly to `[0, 24)` with finite RGB/number outputs (covered in Task 1).
- **Idle frame-loop stop & full `dispose()` cleanup:** active VFX sprites (music notes, mug steam, cat heart) must expire and stop scheduling frames, and `dispose()` must clear the 60 s clock timer and all GPU resources (covered in Task 1 & Task 4).
- **Backward compatibility with `fakeScene` and `flat` mode:** `Bookshelf` must work when `rects()` omits `lamp`/`cat` or `ShelfScene` omits `toggleLamp`/`petCat`, and flat mode renders neither button (covered in Task 5).

---

### Task 1: Pure Anime Theme, Layout Helpers, Toon Material, Ink Outlines & VFX (`anime-style.ts`)

**Files:**
- Create: `src/app/bookshelf/anime-style.ts`
- Test: `src/app/bookshelf/anime-style.spec.ts`

**Interfaces:**
- Produces (in `src/app/bookshelf/anime-style.ts`):
  - `export interface Atmosphere { skyTop: string; skyHorizon: string; skyGlow: string; sunY: number; isNight: boolean; starAlpha: number; cityGlow: number; keyColor: number; keyIntensity: number; hemiSky: number; hemiGround: number; hemiIntensity: number; shaftColor: number; shaftOpacity: number; }`
  - `export interface WindowBox { x: number; y: number; w: number; h: number; placement: 'side' | 'above'; }`
  - `export function atmosphereForHour(hour?: number): Atmosphere`
  - `export function windowPlacement(shelfW: number, shelfTop: number, shelfFloor: number, visW: number, visH: number): WindowBox`
  - `export function readLampPref(storage?: Pick<Storage, 'getItem'> | null): boolean`
  - `export function writeLampPref(on: boolean, storage?: Pick<Storage, 'setItem'> | null): void`
  - `export function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D, w: number, h: number) => void, repeat?: boolean): THREE.CanvasTexture`
  - `export function toonMaterial(opts: { color?: number | string; map?: THREE.Texture; emissive?: number; emissiveIntensity?: number; transparent?: boolean; opacity?: number }): THREE.MeshToonMaterial`
  - `export function addOutline(target: THREE.Mesh, thickness?: number, color?: number): THREE.Mesh`
  - `export interface VfxBurst { spawn(kind: 'note' | 'heart' | 'steam', pos: THREE.Vector3, count?: number): void; step(dtMs: number): boolean; clear(): void; }`
  - `export function makeVfxBurst(parent: THREE.Group): VfxBurst`

- [ ] **Step 1: Write the failing unit tests in `src/app/bookshelf/anime-style.spec.ts`**

```ts
import { atmosphereForHour, readLampPref, windowPlacement, writeLampPref } from './anime-style';

describe('anime-style pure helpers', () => {
  it('interpolates day, dusk and night atmospheres and handles edge hours safely', () => {
    const day = atmosphereForHour(13);
    const dusk = atmosphereForHour(18.5);
    const night = atmosphereForHour(23);
    expect(day.isNight).toBeFalse();
    expect(day.starAlpha).toBe(0);
    expect(dusk.shaftOpacity).toBeGreaterThan(0);
    expect(night.isNight).toBeTrue();
    expect(night.starAlpha).toBeGreaterThan(0.5);
    expect(night.cityGlow).toBeGreaterThan(day.cityGlow);
    for (const bad of [-3, 24, 29, NaN, Infinity]) {
      const a = atmosphereForHour(bad);
      expect(Number.isFinite(a.keyIntensity)).toBeTrue();
      expect(a.skyTop).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('places window beside shelf on wide viewports and above cornice on narrow ones without overlapping shelf', () => {
    const wide = windowPlacement(8, 5, -2.8, 18, 12);
    expect(wide.placement).toBe('side');
    expect(wide.x - wide.w / 2).toBeGreaterThan(8 / 2 + 0.3);

    const narrow = windowPlacement(6, 5, -2.8, 9.5, 13);
    expect(narrow.placement).toBe('above');
    expect(narrow.y - narrow.h / 2).toBeGreaterThan(5 + 0.15);
  });

  it('defaults lamp preference to true and survives failing storage', () => {
    const store = new Map<string, string>();
    const okStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
    };
    expect(readLampPref(okStorage)).toBeTrue();
    writeLampPref(false, okStorage);
    expect(readLampPref(okStorage)).toBeFalse();

    const broken = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
    };
    expect(readLampPref(broken)).toBeTrue();
    expect(() => writeLampPref(true, broken)).not.toThrow();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd /home/lala/Desktop/school/personal/MyNotion/note-frontend && npx ng test --watch=false --browsers=ChromeHeadless --include="**/anime-style.spec.ts"`
Expected: FAIL with module `./anime-style` not found.

- [ ] **Step 3: Implement `src/app/bookshelf/anime-style.ts`**

Implement:
- `LAMP_KEY = 'mynotion.shelf.lamp'`, `readLampPref`, `writeLampPref`.
- `atmosphereForHour(hour = new Date().getHours() + new Date().getMinutes() / 60)`: 4 keyframe stops (`0` night, `7` morning, `13` day, `18.5` dusk, `22` night, `24` night) with smoothstepped RGB interpolation (`#131126`/`#1b2954`/`#3a2559`/`#131126` skies, warm coral/gold dusk, deep indigo night, finite clamped values).
- `windowPlacement(shelfW, shelfTop, shelfFloor, visW, visH)`: if `visW - shelfW >= 4.2`, returns `{ placement: 'side', x: shelfW / 2 + 2.35, y: Math.max(shelfFloor + 2.1, shelfTop - 1.5), w: 3.1, h: 3.3 }`; otherwise `{ placement: 'above', x: 0, y: shelfTop + 2.05, w: Math.min(3.8, Math.max(2.8, shelfW * 0.52)), h: 2.35 }`.
- Shared 4-band `DataTexture` toon gradient map (`[92, 158, 218, 255]` luminance bytes, `THREE.RedFormat` / `THREE.RGBAFormat` with `NearestFilter`, `generateMipmaps = false` — note: in Three.js `0.187`, `THREE.RedFormat` works with `MeshToonMaterial` `gradientMap`, or `RGBAFormat` `[v, v, v, 255]` works universally in WebGL2). Use `RGBAFormat` `[v, v, v, 255]` so it works identically across every GPU/WebGL driver.
- `toonMaterial(opts)`: creates `THREE.MeshToonMaterial` with the shared `gradientMap`. Note: keep `gradientMap` shared so `clear()` does NOT accidentally dispose the shared gradient texture when disposing per-mesh `map`!
- `addOutline(target, thickness = 0.032, color = 0x141022)`: clones `target.geometry` or reuses `target.geometry` on a child `THREE.Mesh` with `THREE.BackSide` `MeshBasicMaterial({ color, side: THREE.BackSide })`, pushing scale uniformly per axis relative to geometry bounding box (`1 + thickness / Math.max(0.15, sizeAxis)`) so thin objects get even outlines.
- `makeVfxBurst(parent)`: maintains lightweight `THREE.Sprite` particles (`♪`/`♫`, heart, steam puff) built from 3 cached 64×64 CanvasTextures; `spawn(...)` adds up to 3 sprites with upward drift + gentle sway; `step(dtMs)` advances age (`0.7s` note, `1.0s` heart, `2.2s` steam), fades opacity, removes expired sprites, and returns `true` while any sprites remain alive; `clear()` removes and disposes sprites.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd /home/lala/Desktop/school/personal/MyNotion/note-frontend && npx ng test --watch=false --browsers=ChromeHeadless --include="**/anime-style.spec.ts"`
Expected: PASS (3 specs).

---

### Task 2: Enclosed Study Room, Time-of-Day Anime Window, Desk Mat & Fairy Lights (`room-backdrop.ts`)

**Files:**
- Create: `src/app/bookshelf/room-backdrop.ts`
- Test: `src/app/bookshelf/anime-style.spec.ts` (add test for `makeWoodTexture` / backdrop pure sky parameters if needed, or verify cleanly in Task 5 + `ng build`)

**Interfaces:**
- Consumes: `Atmosphere`, `WindowBox`, `addOutline`, `canvasTexture`, `toonMaterial` from `./anime-style`
- Produces (in `src/app/bookshelf/room-backdrop.ts`):
  - `export interface RoomLayout { width: number; deskW: number; top: number; floor: number; deskY: number; depth: number; windowBox: WindowBox; atmo: Atmosphere; }`
  - `export function makeWoodTexture(baseHex: string, grainHex: string): THREE.CanvasTexture`
  - `export function makeClothTexture(hex: string): THREE.CanvasTexture`
  - `export function buildStudyRoom(furniture: THREE.Group, layout: RoomLayout): void`

- [ ] **Step 1: Add pure wood/window sky helper checks to `src/app/bookshelf/anime-style.spec.ts`**

Write a small unit test asserting that `windowPlacement` with `shelfW = 6` and narrow `visW = 9` chooses `'above'` without touching `shelfTop`, and with wide `visW = 20` chooses `'side'` clear of `shelfW / 2 + 0.35` (cover extreme `shelfW = 14` too).

- [ ] **Step 2: Run test to confirm current suite passes before building `room-backdrop.ts`**

Run: `cd /home/lala/Desktop/school/personal/MyNotion/note-frontend && npx ng test --watch=false --browsers=ChromeHeadless --include="**/anime-style.spec.ts"`
Expected: PASS.

- [ ] **Step 3: Implement `src/app/bookshelf/room-backdrop.ts`**

Implement:
- `makeWoodTexture(baseHex, grainHex)`: 256×256 warm wood-grain canvas texture with subtle horizontal plank bands and fine grain lines (no harsh noise).
- `makeClothTexture(hex)`: 128×128 woven book-cloth canvas texture blended over `hex` (`globalAlpha` subtle crosshatch) so books look tactile instead of plastic.
- `buildStudyRoom(furniture, layout)`:
  - **Wall & wainscoting:** full-backdrop upper wall (`#252238`, width `Math.max(48, layout.deskW + 24)`, height `Math.max(32, layout.top - layout.deskY + 20)`) at `z = -layout.depth / 2 - 0.55`, lower walnut wainscoting (`#37282b`) up to `layout.deskY + 2.2`, horizontal dado rail (`#4f3834`), all `receiveShadow = true`.
  - **Bookshelf casing & shelves:** warm walnut wood (`makeWoodTexture('#624136', '#4a2f27')`) with `toonMaterial` + `addOutline` on side pillars, back panel (`#38282b`), and moulded top cornice (`width + 0.75` wide).
  - **Fairy-light string:** thin dark curved wire draped across the front face of the top cornice (`CatmullRomCurve3` + `TubeGeometry` with 3 shallow catenary dips) and 7–9 small warm-amber (`#ffd27a`) and `#4ade80` glowing mini bulb spheres (`emissiveIntensity: 0.9`).
  - **Recessed anime window (`layout.windowBox`):** outer walnut frame + inner sill (`addOutline`), center cross mullions, recessed sky canvas (`CanvasTexture` drawn with `layout.atmo`: multi-stop sky gradient, sun/moon halo + disc, night stars, layered city building silhouettes with lit warm/cyan windows scaled by `atmo.cityGlow`, soft cloud layer), plus a translucent angled **light shaft** (`MeshBasicMaterial`, `color: atmo.shaftColor`, `opacity: atmo.shaftOpacity`, `transparent: true`, `depthWrite: false`) slanting toward the desk.
  - **Wall postcards:** 2 small framed anime sky/botanical postcards (`CanvasTexture`) pinned on the wall on the side opposite the window (`x = -layout.width / 2 - 1.65`, `y = layout.top - 1.3`) when `layout.windowBox.placement === 'side'`.
  - **Warm study desk & stitched mat:** `deskW = layout.deskW` (`width + 2.8`), depth `5.2` with bevelled front edge (`addOutline`), plus a flat `#1c2336` **desk mat** (`CanvasTexture` with `#4ade80` dashed edge stitching) resting `0.006` above `deskY` covering the slip/front-center area (`width + 0.2` wide).

- [ ] **Step 4: Verify TypeScript compiles cleanly**

Run: `cd /home/lala/Desktop/school/personal/MyNotion/note-frontend && npx ng build --configuration development`
Expected: Build succeeds with 0 TypeScript errors.

---

### Task 3: Restyled Anime Piano, Record Player & New Desk Props (`desk-things.ts`)

**Files:**
- Modify: `src/app/bookshelf/desk-things.ts`
- Create: `src/app/bookshelf/desk-things.spec.ts`

**Interfaces:**
- Consumes: `addOutline`, `canvasTexture`, `toonMaterial` from `./anime-style`; `makeWoodTexture` from `./room-backdrop`
- Produces (in `src/app/bookshelf/desk-things.ts`):
  - Existing exports preserved: `ARM_PLAY`, `ARM_REST`, `PIANO_W`, `PLAYER_W`, `makePiano`, `makePlayer`
  - New exports:
    - `export const LAMP_W = 0.75, CAT_W = 0.85;`
    - `export function formatClockTime(date?: Date): string`
    - `export function makeLamp(on: boolean): { group: THREE.Group; head: THREE.Group; shadeMat: THREE.MeshToonMaterial; bulbMat: THREE.MeshBasicMaterial; light: THREE.PointLight }`
    - `export function makeCat(): { group: THREE.Group; head: THREE.Group; tail: THREE.Group }`
    - `export function makePlant(): THREE.Group`
    - `export function makeMug(): { group: THREE.Group; rimPos: THREE.Vector3 }`
    - `export function makeClock(now?: Date): { group: THREE.Group; refresh(now?: Date): void; dispose(): void }`

- [ ] **Step 1: Write failing unit tests in `src/app/bookshelf/desk-things.spec.ts`**

```ts
import { formatClockTime } from './desk-things';
import { ARM_PLAY, ARM_REST, PIANO_W, PLAYER_W } from './desk-things';

describe('desk-things helpers', () => {
  it('formats digital desk clock as zero-padded HH:MM', () => {
    expect(formatClockTime(new Date(2026, 10, 25, 8, 5))).toBe('08:05');
    expect(formatClockTime(new Date(2026, 10, 25, 21, 42))).toBe('21:42');
  });

  it('keeps piano, player and arm constants stable', () => {
    expect(PIANO_W).toBeGreaterThan(3);
    expect(PLAYER_W).toBeGreaterThan(1);
    expect(ARM_PLAY).not.toBe(ARM_REST);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd /home/lala/Desktop/school/personal/MyNotion/note-frontend && npx ng test --watch=false --browsers=ChromeHeadless --include="**/desk-things.spec.ts"`
Expected: FAIL with `formatClockTime` not exported.

- [ ] **Step 3: Restyle `makePiano` / `makePlayer` and implement `makeLamp`, `makeCat`, `makePlant`, `makeMug`, `makeClock` in `src/app/bookshelf/desk-things.ts`**

- Restyle `makePiano()`: warm walnut wood casing (`makeWoodTexture`), cream cheeks, upright music rest holding a mini sheet-music `CanvasTexture`, `#4ade80` accent trim, `toonMaterial` keys (no outlines on individual narrow keys so key gaps stay clean; `addOutline` on main stand/body).
- Restyle `makePlayer()`: warm walnut & deep-indigo `toonMaterial` plinth with `addOutline`, metallic platter & counterweight tonearm, `#4ade80` power indicator dot, keeping `recordPicture()` vinyl disc on top.
- `makeLamp(on)`: circular weighted dark-brass base, two angled articulated arm segments (`CylinderGeometry`), deep-green conical shade (`ConeGeometry` open-ended/hollowed or dark rim + glowing warm bulb sphere inside), `PointLight(0xffcf87, on ? 4.2 : 0, 12, 1.4)` aimed at the desk.
- `makeCat()`: curled indigo-black body (`SphereGeometry` squashed ellipsoid), head with two pointed ear cones (`ConeGeometry`), tiny cream inner ears, closed happy sleepy eye arcs drawn on a subtle face texture (or thin dark curved bars), and a curved `TubeGeometry` tail (`tail` group pivots cleanly for pet animation) + `addOutline`.
- `makePlant()`: terracotta cel-shaded pot with rim + dark soil + 5 curved arched monstera/leaf blades (`toonMaterial` in two greens) + `addOutline`.
- `makeMug()`: cream ceramic cylinder body + curved torus handle + dark coffee disc inside + tiny green leaf decal, returning `rimPos` in local coordinates for steam puffs.
- `makeClock(now)`: angled mini desk clock housing with dark bezel and `CanvasTexture` screen displaying `formatClockTime(now)` in glowing `#4ade80` monospace digits; `refresh(now)` redraws only when the `HH:MM` string changes and sets `tex.needsUpdate = true`.

- [ ] **Step 4: Run test and build to verify**

Run: `cd /home/lala/Desktop/school/personal/MyNotion/note-frontend && npx ng test --watch=false --browsers=ChromeHeadless --include="**/desk-things.spec.ts" && npx ng build --configuration development`
Expected: PASS and 0 build errors.

---

### Task 4: Wire Anime Study Room, Book Details, Lamp/Cat Interactions & Idle-Safe VFX into `shelf-scene.ts`

**Files:**
- Modify: `src/app/bookshelf/shelf-scene.ts`

**Interfaces:**
- Consumes: `anime-style.ts` (`atmosphereForHour`, `windowPlacement`, `readLampPref`, `writeLampPref`, `canvasTexture`, `toonMaterial`, `addOutline`, `makeVfxBurst`), `room-backdrop.ts` (`buildStudyRoom`, `makeClothTexture`), `desk-things.ts` (`makePiano`, `makePlayer`, `makeLamp`, `makeCat`, `makePlant`, `makeMug`, `makeClock`, `LAMP_W`, `CAT_W`, `PIANO_W`, `PLAYER_W`)
- Produces (on `ShelfScene` in `src/app/bookshelf/shelf-scene.ts`):
  - Keeps all existing methods (`update`, `resize`, `rects`, `highlight`, `fan`, `open`, `press`, `setPlaying`, `dispose`)
  - Adds `toggleLamp?(): boolean;` and `petCat?(): void;` to `ShelfScene` interface and returns concrete implementations from `startShelfScene`.
  - Emits `{ key: 'lamp', ... }` and `{ key: 'cat', ... }` in `rects()`.

- [ ] **Step 1: Update `ShelfScene` interface & upgrade `makeBook` and `makeSlip` in `src/app/bookshelf/shelf-scene.ts`**

- `makeBook(book)`:
  - Apply `makeClothTexture(book.colour)` + `toonMaterial` on spine, back, and front cover + `addOutline` on spine, back, and front cover.
  - Add two subtle raised horizontal spine bands near top/bottom, recessed cream page-block (`pages`) with faint page lines, a thin hanging **ribbon bookmark** (`BoxGeometry`) peeking `0.12` below the bottom edge, and a small pastel/mint **sticky tab** sticking `0.09` out the top when `book.count >= 5`.
  - Keep `cover` hinged at `t / 2 - COVER / 2` and `pose(item, p)` working identically.
- `makeSlip(note, aria)`:
  - Ruled cream paper texture with faint horizontal lines and a **washi-tape strip** at the top (amber `#d9a95b` for regular slips, `#4ade80` with tiny star badge for Aria's notes), `toonMaterial` + thin `addOutline`.

- [ ] **Step 2: Update `build()`, lighting, camera, bookends, prop placement & VFX loop in `src/app/bookshelf/shelf-scene.ts`**

- In `build()`:
  - Compute `atmo = atmosphereForHour()`, `deskW = width + 2.8`, `visW = visH * aspect`, and `windowBox = windowPlacement(width, top, floor, visW, visH)`.
  - Call `buildStudyRoom(furniture, { width, deskW, top, floor, deskY, depth: DEPTH, windowBox, atmo })`.
  - Add L-shaped **bookends** at the left and right ends of each populated row of books (`things`).
  - Place `piano` (`x = -deskW / 2 + 0.48 + PIANO_W / 2, z = 3.45`) and `player` (`x = deskW / 2 - 0.48 - PLAYER_W / 2, z = 3.45`).
  - Place `lamp` on the **left outer desk wing** (`x = -width / 2 - 0.78, y = deskY, z = 0.25`) and `cat` on the **right outer desk wing** (`x = width / 2 + 0.78, y = deskY, z = 0.45`).
  - Place `mug` in the **front-center desk gap** (`x = (-deskW / 2 + 0.48 + PIANO_W + deskW / 2 - 0.48 - PLAYER_W) / 2, y = deskY, z = 2.95`).
  - Place `plant` on the **left top shelf cornice** (`x = -width / 2 + 0.55, y = top + 0.16, z = 0.1`) and `clock` on the **right top shelf cornice** (`x = width / 2 - 0.55, y = top + 0.16, z = 0.15`).
  - Update camera to static 3/4 study angle: `camera.position.set(-width * 0.11, cy + 2.35, z)` looking at `(0, cy + 0.15, 0)`.
  - Configure `sun` directional shadow light from `atmo` on the window side (`windowBox.placement === 'side' ? width * 0.55 : -width * 0.3`), plus `hemi` from `atmo` and subtle `#4ade80` accent rim.
  - Project `lamp` and `cat` into `decoRects` alongside `key:*` and `radio`.
  - Initialize `vfx = makeVfxBurst(things)`; if `!opts.still`, spawn 2 gentle mug steam puffs on build.
  - Set up a 60 s `clockTimer` (cleared on rebuild/dispose) that calls `clock.refresh(new Date())` and `render()` once per minute without starting the 60 fps loop.
- Implement `toggleLamp()` (flips `lampOn`, calls `writeLampPref`, updates light/emissive, starts a 0.35 s lamp nod bounce + mug steam puff, renders/schedules) and `petCat()` (starts a 1.0 s ear/tail wiggle + spawns `'heart'` VFX if `!opts.still`, schedules).
- In `press(key)`: spawn a `'note'` VFX sprite above `keys[key]` if `!opts.still`.
- In `tick(now)`: while `playing && !opts.still`, spawn a `'note'` VFX sprite above the turntable every `1.4s`; step lamp nod, cat pet wiggle, and `vfx.step(dt)`; set `busy = true` while any of those are active so `tick()` stops automatically when everything settles.
- In `dispose()`: clear `clockTimer`, `vfx.clear()`, `clock?.dispose()`, and dispose geometries/materials/textures.

- [ ] **Step 3: Verify TypeScript & bundle build**

Run: `cd /home/lala/Desktop/school/personal/MyNotion/note-frontend && npx ng build --configuration development`
Expected: Build succeeds cleanly with 0 errors.

---

### Task 5: Wire Interactive Lamp & Cat Overlays in `Bookshelf` Component & Tests (`bookshelf.*`)

**Files:**
- Modify: `src/app/bookshelf/bookshelf.ts`
- Modify: `src/app/bookshelf/bookshelf.html`
- Modify: `src/app/bookshelf/bookshelf.spec.ts`

**Interfaces:**
- Consumes: `rects()` (`'lamp'`, `'cat'`), `toggleLamp?()`, `petCat?()` from `./shelf-scene`
- Produces:
  - `get hasLamp(): boolean` and `get hasCat(): boolean`
  - `lampOn = true;`
  - `toggleLamp(): void` and `petCat(): void`

- [ ] **Step 1: Write failing tests in `src/app/bookshelf/bookshelf.spec.ts`**

Add to `fakeScene` optional stubs (`toggleLamp`, `petCat`) or a separate `animeFakeScene` in a new `describe('anime desk props', ...)` block so existing tests also verify backward compatibility with scenes that lack `lamp`/`cat`:
- Test 1: renders `.desk-lamp` and `.desk-cat` buttons when `rects()` includes `'lamp'` and `'cat'`; clicking `.desk-lamp` calls `toggleLamp()` and updates `aria-pressed`; clicking `.desk-cat` calls `petCat()`.
- Test 2: flat mode (`make(null, sample())`) renders neither `.desk-lamp` nor `.desk-cat`.
- Test 3: `fakeScene` without `'lamp'`/`'cat'` rects still works with zero errors.

- [ ] **Step 2: Run `bookshelf.spec.ts` to verify the new tests fail**

Run: `cd /home/lala/Desktop/school/personal/MyNotion/note-frontend && npx ng test --watch=false --browsers=ChromeHeadless --include="**/bookshelf.spec.ts"`
Expected: FAIL because `hasLamp`, `hasCat`, `.desk-lamp`, `.desk-cat` do not exist yet.

- [ ] **Step 3: Implement `hasLamp`, `hasCat`, `toggleLamp()`, `petCat()` in `bookshelf.ts` and buttons in `bookshelf.html`**

- In `bookshelf.ts`:
  - `lampOn = readLampPref();` (or initialized from `scene.toggleLamp` state; keep `readLampPref()` imported from `./anime-style` so initial `aria-pressed` matches `localStorage`!).
  - `get hasLamp(): boolean { return !this.flat && this.rects.has('lamp'); }`
  - `get hasCat(): boolean { return !this.flat && this.rects.has('cat'); }`
  - `toggleLamp() { const next = this.scene?.toggleLamp?.(); if (typeof next === 'boolean') this.lampOn = next; }`
  - `petCat() { this.scene?.petCat?.(); }`
- In `bookshelf.html`:
  - After `@if (hasPlayer) { ... }`:
    - `@if (hasLamp) { <button type="button" class="pick desk-lamp" [style]="place('lamp')" [attr.aria-pressed]="lampOn" [attr.aria-label]="lampOn ? 'Turn off desk lamp' : 'Turn on desk lamp'" [title]="lampOn ? 'Turn off desk lamp' : 'Turn on desk lamp'" (click)="toggleLamp()"></button> }`
    - `@if (hasCat) { <button type="button" class="pick desk-cat" [style]="place('cat')" aria-label="Pet sleeping cat" title="Pet the cat" (click)="petCat()"></button> }`

- [ ] **Step 4: Run full `note-frontend` test suite and production build**

Run: `cd /home/lala/Desktop/school/personal/MyNotion/note-frontend && npx ng test --watch=false --browsers=ChromeHeadless && npx ng build`
Expected: All Karma/Jasmine specs PASS and production `ng build` succeeds cleanly.

---

### Task 6: Visual Verification in Live Browser

**Files:**
- Verify only (no planned code edits unless visual check reveals an issue)

- [ ] **Step 1: Start `ng serve` (or inspect running MyNotion frontend) and open in Playwright**

Run `browser_navigate` to the bookshelf route, wait for WebGL canvas render, capture `browser_take_screenshot` on both wide viewport (`1280×800`) and narrow viewport (`860×720`, simulating Aria panel open), and check `browser_console_messages` for zero WebGL/Angular errors.
- [ ] **Step 2: Verify interactions visually**

Click a book hover, Aria's stack fan, piano key, record player, desk lamp toggle, and sleeping cat; confirm hitboxes align cleanly with drawn 3D meshes and no props overlap slips or books.

---

## Self-Review

1. **Spec coverage:**
   - Cel shading (`MeshToonMaterial` + gradient map) & ink outlines (`addOutline`) → Task 1 & 2 & 3 & 4.
   - Time-of-day anime atmosphere (`atmosphereForHour`) → Task 1 & 2 & 4.
   - Room corner, wainscoting, window + sky + city + light shaft, fairy lights, postcards, desk mat → Task 2.
   - Upgraded books (cloth grain, spine bands, page block, ribbon bookmark, sticky tab, bookends) & slips (ruled lines, washi tape) → Task 4.
   - Restyled piano & turntable + floating `♪` notes → Task 3 & 4.
   - New lamp (toggle + persisted state), sleeping cat (pet animation + heart), potted plant, steaming mug, live minute clock → Task 1 & 3 & 4 & 5.
   - Idle GPU pause, `opts.still`, `fakeScene` compatibility, visual verification → Task 4 & 5 & 6.
2. **Type consistency:** `Atmosphere`, `WindowBox`, `atmosphereForHour`, `windowPlacement`, `readLampPref`, `writeLampPref`, `toonMaterial`, `addOutline`, `makeVfxBurst`, `buildStudyRoom`, `makeLamp`, `makeCat`, `makePlant`, `makeMug`, `makeClock`, `toggleLamp`, `petCat` match identically across every task.
3. **Review Focus coverage:** all 5 failure modes map directly to tests in Tasks 1, 3, and 5.
