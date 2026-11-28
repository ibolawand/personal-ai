# Aria in MyNotion's Room — Implementation Plan (Part 1 of 3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Aria is drawn inside MyNotion's own three.js room, using the room's camera, lights and shadows. She sits and walks on the desk, the shelf boards, the windowsill and the floor, uses the room's gadgets with her body, and steps in and out of MyNotion from the desktop.

**Architecture:** The overlay's avatar page (`ui/avatar/avatar.js`) gets a *hosted mode*. Given `globalThis.ariaHost`, it puts her into the host's scene under a `stage` group and is stepped by the host. It doesn't create its own renderer, lights or loop. MyNotion runs a copy of the same files (synced by a script, checked by a test), so her motion quality is identical. Aria pushes her body state (state, talking, mood, reactions) to MyNotion over a long-lived `subscribe` connection on `ui/app_bridge.py`, replacing Gemini's 4.5 s `scene` poll. The overlay hands her over: she walks to MyNotion's window and fades out, and the room shows her entering.

**Tech Stack:** Python 3.12 (Aria, pytest), three 0.187 + @pixiv/three-vrm 3.5.5 (both sides), Angular + Electron (MyNotion, vitest / karma specs), node --test for avatar logic.

**Spec:** `docs/superpowers/specs/2026-11-25-aria-inside-apps-design.md` (Part 1 + the fix list). Parts 2 and 3 get their own plans.

## Global Constraints

- Decide in code, not the model: every "where does she go / when does she enter" is a plain tested function.
- Animation the game-dev way: reuse the existing clips, IK and foot locking in `avatar.js`/`vrmrig.mjs`. Never write new sine-tuned motion for the room.
- One source of truth for her body: `BetterAI/ui/avatar/`. MyNotion's copies are generated; never edit them there.
- Same three version both sides (0.187); MyNotion adds `@pixiv/three-vrm` `3.5.5` exactly (matches `ui/avatar/vendor/three-vrm.module.js`).
- Nothing read from the screen or apps is stored or sent anywhere.
- Keep Gemini's gadgets (lamp, radio, piano, pet the cat, fan/stack notes, weather + reminder pins); she now uses them with her body.
- Prompt-cache split, turn lock and `NullUI` interface in `main.py` stay as they are.
- No commits unless Lala asks (`aria-ship` skill); each task ends with a checkpoint, not a commit.
- Update `FEATURES.md` when behaviour changes.

## Review Focus

1. **Aria not running when MyNotion opens, or Aria quits while she's in the room:** the room shows no Aria (no frozen body), retries quietly every 3 s. If MyNotion closes while she's in it, the overlay shows her again on the desktop within 1 s.
2. **MyNotion's frontend reloads, or two windows:** one subscription and one body per window. No doubled events, no second VRM load into the same scene.
3. **Talking to Aria by voice or her own text box while MyNotion is in front:** she stays in the room. Only another *app* becoming active takes her out (Aria's overlay window doesn't count).
4. **Aria asleep / companion / hidden states:** asleep, she sleeps on the room's chair (existing sleep motion), and hidden means not in the room either. A state change never strands her invisible on both sides.
5. **GPU cost:** the room loop runs continuously only while she is in it and the window is visible. When the window is hidden or minimized the loop stops, and the overlay page is paused while she's in the room.

---

### Task 1: Hosted mode for the avatar page

**Files:**
- Create: `ui/avatar/host.mjs`
- Create: `ui/avatar/host.test.mjs`
- Create: `ui/avatar/hosted_demo.html` (a plain room: floor box, desk box, room-like lights, `PCFSoftShadowMap`)
- Modify: `ui/avatar/avatar.js` (renderer/scene/camera/lights setup ~lines 37–66, `frame()` ~2036, `window.aria` ~2182, model + motions URLs line 92 and `vrmrig.mjs:504`)

**Interfaces:**
- Produces: `hostConfig(host) -> { hosted: boolean, ownRenderer: boolean, ownLights: boolean, ownLoop: boolean, pxPerUnit: number, base: string }` in `host.mjs`. With no host it returns all `own*` true, `pxPerUnit` 400 and `base` `'./'`. With a host it returns all `own*` false, `pxPerUnit` `host.pxPerUnit ?? 1000` and `base` `host.base`.
- Produces: `globalThis.ariaHost = { THREE, scene: THREE.Scene, camera: THREE.Camera, stage: THREE.Group, base: string, pxPerUnit?: number }`, which must be set *before* `avatar.js` is imported.
- Produces: `window.aria.step(dt: number)`, which advances her one frame without rendering (hosted only). Plus `window.aria.ready: Promise<void>`, which resolves when the VRM and clips are loaded.
- Everything else on `window.aria` keeps its name and meaning. In hosted mode `setRoom`, `setSeats` and `setHideouts` take pixels at `pxPerUnit`, measured in the stage's local frame.

- [ ] **Step 1: Write the failing test** `host.test.mjs`
```js
test('no host: the overlay page as today', () => {
  assert.deepEqual(hostConfig(undefined), { hosted: false, ownRenderer: true, ownLights: true, ownLoop: true, pxPerUnit: 400, base: './' });
});
test('a host: her rig goes into its stage, nothing of her own', () => {
  const c = hostConfig({ scene: {}, camera: {}, stage: {}, base: 'assets/aria/' });
  assert.equal(c.hosted, true); assert.equal(c.ownRenderer, false); assert.equal(c.ownLights, false);
  assert.equal(c.ownLoop, false); assert.equal(c.pxPerUnit, 1000); assert.equal(c.base, 'assets/aria/');
});
test('a host without a stage is refused', () => {
  assert.throws(() => hostConfig({ scene: {}, camera: {} }), /stage/);
});
```
- [ ] **Step 2:** Run `node --test ui/avatar/host.test.mjs`. Expect FAIL: module not found.
- [ ] **Step 3: Implement `hostConfig`, then use it in `avatar.js`.** When hosted: no `WebGLRenderer`, no canvas or caption DOM (guard the `canvas.style` and `captionEl` uses), no hemi/sun/rim lights, no `groundShadow`, cozy props or focus desk. Her root goes into `host.stage` instead of the page scene, the host camera is used where `camera` is read for projection (`clickScene`, look-at), and there's no `requestAnimationFrame`. The body of `frame()` minus `renderer.render` becomes `stepFrame(dt)`; `frame()` calls it plus render in overlay mode. `window.aria.step` calls it in hosted mode. The model URL and the motions base come from `base` (`vrmrig.mjs` `loadMotions` takes a base argument instead of `import.meta.url`). Her meshes get `castShadow = receiveShadow = true` when hosted.
- [ ] **Step 4:** Run `node --test ui/avatar/*.test.mjs`. Expect all PASS (today's tests unchanged).
- [ ] **Step 5: Check by eye.** Run `.venv/bin/python tools/avatar_look.py /tmp/aria-host 'js|500|idle'` to confirm the overlay looks as before. Then open `hosted_demo.html` (same tool, page argument per its docstring) and confirm she stands on the desk box lit by the demo's lights with a shadow on it, and walks with `aria.act('stroll:1')`. Save screenshots.
- [ ] **Step 6:** Run `.venv/bin/python -m pytest tests/test_avatar.py tests/test_avatar_events.py -q`. Expect PASS. Checkpoint.

### Task 2: Ship her body files to MyNotion

**Files:**
- Create: `tools/sync_mynotion_body.py`
- Create: `tests/test_mynotion_body.py`
- Generated in MyNotion: `note-frontend/src/aria-body/` (`avatar.js` + every `.mjs` it imports transitively, plus `README.md`: "copied from BetterAI/ui/avatar by tools/sync_mynotion_body.py — don't edit") and `note-frontend/src/assets/aria/` (`aria_new.vrm`, `motions/`)
- Modify (MyNotion): `note-frontend/package.json` (`"@pixiv/three-vrm": "3.5.5"`), `note-frontend/src/aria-body/index.d.ts` (shim: `declare module '*/aria-body/avatar.js';`)

**Interfaces:**
- Produces: `body_files(avatar_dir: Path) -> list[str]`, the sorted relative names of `avatar.js` and its transitive local imports (parsed from `import … from './x.mjs'` and `import('./x.mjs')`). It excludes `vendor/`, `three`, `@pixiv/*` and `*.test.mjs`.
- Produces: `sync(avatar_dir: Path, mynotion_frontend: Path) -> list[str]`, which copies the files and assets and returns what changed.

- [ ] **Step 1: Write the failing tests**
```python
def test_body_files_follow_the_imports(tmp_path):
    (tmp_path / "avatar.js").write_text("import { a } from './a.mjs';\nimport('./vrmrig.mjs');\nimport * as THREE from 'three';")
    (tmp_path / "a.mjs").write_text("import { b } from './b.mjs';")
    (tmp_path / "b.mjs").write_text("")
    (tmp_path / "vrmrig.mjs").write_text("import x from '@pixiv/three-vrm';")
    assert body_files(tmp_path) == ["a.mjs", "avatar.js", "b.mjs", "vrmrig.mjs"]

def test_real_avatar_has_no_missing_import():
    names = body_files(AVATAR_DIR)
    assert "avatar.js" in names and "vrmrig.mjs" in names and "host.mjs" in names
    assert all((AVATAR_DIR / n).exists() for n in names)

@pytest.mark.skipif(not MYNOTION_BODY.exists(), reason="MyNotion not checked out next to BetterAI")
def test_mynotion_copies_match():
    for n in body_files(AVATAR_DIR):
        assert (MYNOTION_BODY / n).read_bytes() == (AVATAR_DIR / n).read_bytes(), f"{n}: run tools/sync_mynotion_body.py"
```
- [ ] **Step 2:** Run `.venv/bin/python -m pytest tests/test_mynotion_body.py -v`. Expect FAIL: import error.
- [ ] **Step 3:** Implement `body_files` and `sync` in `tools/sync_mynotion_body.py`, with a CLI: `python tools/sync_mynotion_body.py [../../MyNotion/note-frontend]`. The conftest sandbox only blocks the DBs, so file copying is fine in tests that use `tmp_path`.
- [ ] **Step 4:** Run the sync, then `cd ../../MyNotion/note-frontend && npm install && npx ng build`. Expect the build to succeed with the aria-body imports resolved through npm `three` / `three/addons/*` / `@pixiv/three-vrm`.
- [ ] **Step 5:** Rerun the pytest from step 2. Expect PASS. Checkpoint.

### Task 3: Push subscription on the app bridge

**Files:**
- Modify: `ui/app_bridge.py` (docstring protocol, `_handle`, `_serve`, `start`)
- Modify: `ui/avatar_view.py` (`AvatarLink.__init__`, the whitelisted setters)
- Modify: `main.py` (`_start_app_bridge`, `_queue_scene_event`, `_handle_scene_payload`, `_on_prop_clicked` text at ~1511)
- Test: `tests/test_app_bridge.py`, `tests/test_avatar.py`, `tests/test_conversation.py`

**Interfaces:**
- Protocol, added to the docstring:
  - MyNotion → Aria: `{"id":"s1","type":"subscribe"}`. The connection stays open. Aria replies `{"id":"s1","type":"subscribed","room":{…room snapshot…}}`.
  - MyNotion → Aria, on that connection: `{"type":"room","visible":true|false,"state":{"view":"shelf|other","lampOn":…,"fanned":…,"radio":…}}`.
  - Aria → MyNotion, pushed:
    - `{"type":"avatar","call":"<window.aria method>","args":[…]}`
    - `{"type":"room_action", …the existing event fields…}`
    - `{"type":"room_info","room":{…}}` (when the snapshot changes)
    - `{"type":"enter"}` / `{"type":"leave"}` (from Task 4)
- Produces (app_bridge): `start(..., subscribe=None)` returns the server. `server.broadcast(obj: dict) -> int` sends to every subscriber and returns the count, dropping any that fail to write. `server.subscribers() -> int`. `subscribe(on_room: Callable[[dict], None]) -> dict` is called on subscribe and returns the initial room snapshot.
- Produces (AvatarLink): `AvatarLink(run_js, share: Callable[[str, list], None] | None = None)`. The setters for `setState, setEngaged, setLevel, setSpeech, setBodyMood, setTest, setRain, setBeat, setFocus, setPiano, react, act, emote, wave, hop` also call `share(method, args)`. `setLevel` is shared at most 20 times a second. Seats, cover, room, pointer, carried and desktop elements are never shared (they're screen-space).
- Produces (main): `Aria._room_visible: bool`, `Aria._room_client_state: dict` (set from `room` messages), and `Aria._push(obj) -> bool` (True if any subscriber took it). `_queue_scene_event(ev)` pushes `room_action` when it can and queues only when there are no subscribers, keeping today's launch-MyNotion fallback.

- [ ] **Step 1: Write the failing tests**
  - `test_subscribe_gets_room_and_pushes` (app_bridge): connect, send subscribe, assert `subscribed` with the given room; `server.broadcast({"type":"avatar","call":"setState","args":["thinking"]}) == 1`; the client reads that exact line.
  - `test_room_messages_reach_callback`: send `{"type":"room","visible":true,"state":{"view":"shelf"}}` and assert that `on_room` got that dict.
  - `test_dead_subscriber_is_dropped`: close the client, broadcast, assert it returns 0 and `subscribers() == 0`.
  - `test_avatar_link_shares_body_calls_only` (test_avatar): `share` records `("setState", ["thinking"])` after `set_state("thinking")`, and nothing after `set_seats(...)` / `set_cover(...)`.
  - `test_level_share_is_throttled`: 100 `set_level` calls within 1 s on a fake clock give ≤ 20 shares.
  - `test_room_action_is_pushed_when_subscribed` (test_conversation, `aria` fixture): with a fake server where `broadcast` returns 1, `_do_mynotion_room("lamp_on")` pushes exactly `{"type":"room_action","action":"lamp","on":true}`. The event's old `type` field becomes `action`, so it can't clash with the message `type`. Nothing is queued and MyNotion isn't launched.
  - `test_prop_click_reply_has_no_type_button`: `_on_prop_clicked("note-3","Math")` and the message contains neither `'Type'` nor `"click '"`.
- [ ] **Step 2:** Run `.venv/bin/python -m pytest tests/test_app_bridge.py tests/test_avatar.py tests/test_conversation.py -q`. Expect the new tests to FAIL.
- [ ] **Step 3:** Implement. `_serve` keeps a subscribed connection in a set guarded by a lock. Writes are line-JSON with a 1 s send timeout, and a failed write drops the subscriber. Wire `AvatarLink(share=lambda m, a: aria._push({"type":"avatar","call":m,"args":a}))` where the overlay builds its link (`ui/avatar_view.py` / `ui/overlay.py`; pass it through `OverlayBridge`, since Aria owns the server). Push `room_info` when `_room_snapshot()` differs from the last one sent (checked in the existing 60 s cache path). The `scene` request type stays answered for old MyNotion builds but does nothing new.
- [ ] **Step 4:** Rerun step 2 plus the full `.venv/bin/python -m pytest -q`. Expect PASS. Checkpoint.

### Task 4: Hand-over between the desktop and the room

**Files:**
- Create: `ui/room_handover.py`
- Create: `tests/test_room_handover.py`
- Modify: `ui/overlay.py` (tick: call the decision, act on its transitions; remove the now-dead `_app_scene` / `_on_app_scene` / app-scene branch of `_sync_scene_props`, which also removes Gemini's wrong-surface bug at ~1104)
- Modify: `main.py` (`set_app_scene` in `NullUI` goes; `room` messages update `_room_visible`)

**Interfaces:**
- Produces: `decide(where: str, front_kind: str | None, room_visible: bool, subscribed: bool, state: str, now: float, since: float) -> tuple[str, str | None]`. `where` is one of `desktop | entering | in_room | leaving`. It returns `(new_where, action)`, where `action` is one of `None | "walk_to_window" | "fade_out_enter" | "leave_fade_in"`.
  - `front_kind` comes from `Engines.Companion.app_kind(*Engines.Activity.active_window())`. `"aria"`, meaning Aria's own overlay or text box, keeps the current `where`.
  - Enter when `front_kind == "mynotion" and room_visible and subscribed` and `state` is not `hidden`, held for 1.5 s (`since`).
  - In `entering`, the overlay calls `link.visit_window(mynotion_wid)`. When her trip ends, or after 4 s, it's `fade_out_enter`: `link.fade(False)`, `link.pause()`, `_push({"type":"enter"})`.
  - Leave immediately when `not subscribed`, `not room_visible`, or another app's kind is in front: `leave_fade_in` means `_push({"type":"leave"})`, `link.resume()`, `link.fade(True)`, `link.wave()`, with her box placed at the MyNotion window's bottom edge nearest her old spot.

- [ ] **Step 1: Write the failing tests**, one per rule above. Include `test_own_overlay_in_front_keeps_her_in_room`, `test_subscriber_lost_brings_her_back_now`, `test_short_glance_at_mynotion_does_not_enter` (1.0 s < 1.5 s), and `test_hidden_never_enters`.
- [ ] **Step 2:** Run `.venv/bin/python -m pytest tests/test_room_handover.py -v`. Expect FAIL.
- [ ] **Step 3:** Implement `decide`, then call it from the overlay tick at the existing ~4 Hz window-reading cadence, not every frame. The orb rules (`_shows_avatar`) treat `in_room` like the page not shown, so the orb isn't painted and the overlay draws nothing.
- [ ] **Step 4:** Run the full pytest. Expect PASS. Checkpoint.

### Task 5: MyNotion main process: subscribe, relay, retry

**Files:**
- Modify (MyNotion): `note/src/aria.ts` (new `AriaLink.subscribe`; remove `scene()`, `toScreenScene` and their types), `note/src/preload.ts` (`aria.onPush(cb)`, `aria.room(report)`; drop `scene`), `note/src/aria.test.ts` (replace the "live scene sync" block)

**Interfaces:**
- Produces: `AriaLink.subscribe(onPush: (ev: PushEvent) => void, onUp: (up: boolean) => void): { report(r: RoomReport): void; close(): void }`. It keeps one socket open, retries every `RESUBSCRIBE_MS = 3000` while Aria isn't running, and calls `onUp(false)` as soon as the socket closes.
- Types: `PushEvent = { type: 'avatar'; call: string; args: unknown[] } | { type: 'room_action'; action: string; [k: string]: unknown } | { type: 'room_info'; room: RoomState } | { type: 'enter' } | { type: 'leave' } | { type: 'subscribed'; room?: RoomState }`. `RoomReport = { visible: boolean; state?: SceneClientState }`.
- `setUpAria()` starts one subscription per `BrowserWindow`, forwards events with `webContents.send('aria:push', ev)` and `'aria:up'`, closes it on window `closed`, and on `did-finish-load` reports `visible: false` until the renderer reports. `visible` = the window is shown, not minimized, and the room view is up (the renderer's report). Focus is not required.
- `avatar` events are forwarded only if `call` is in the same whitelist as Task 3 (exported const `BODY_CALLS`).

- [ ] **Step 1: Write the failing vitest tests:** `subscribe() sends {"type":"subscribe"} once and relays pushes`; `report() writes {"type":"room",…} on the same socket`; `drops avatar calls outside BODY_CALLS`; `resubscribes after Aria restarts` (fake timers: the server closes, a new one comes up, a second `subscribe` arrives within 3 s and `onUp` goes false → true).
- [ ] **Step 2:** Run `cd ../../MyNotion/note && npx vitest run src/aria.test.ts`. Expect the new tests to FAIL.
- [ ] **Step 3:** Implement. Delete `aria:scene` and its open-target relay; `open_note` arrives as `room_action` and is relayed with `open-target` the same way.
- [ ] **Step 4:** Run `npx vitest run`. Expect all PASS. Checkpoint.

### Task 6: Her places in the room and the paths between them

**Files:**
- Create (MyNotion): `note-frontend/src/app/aria-room/places.ts`, `places.spec.ts`
- Modify (MyNotion): `bookshelf/shelf-scene.ts` (export a `layout()` with the world-space boxes it already builds: desk top, each shelf board with its books' x-ranges, windowsill, chair seat, floor, lamp, piano bench, record player, cat; remove `surfaces()` and `sceneSurfaces`)

**Interfaces:**
- Consumes: `ShelfScene.layout(): RoomLayout`, where `RoomLayout = { boards: Box[]; desk: Box; sill: Box | null; chair: Box; floor: Box; gadgets: Record<'lamp'|'piano'|'radio'|'cat', Box>; books: Array<{ id: number; board: number; x0: number; x1: number; height: number }> }` and `Box = { min: [number, number, number]; max: [number, number, number] }` in world units.
- Produces:
  - `Place = { id: string; kind: 'desk'|'shelf'|'sill'|'chair'|'floor'|'gadget'; origin: [number,number,number]; along: [number,number,number]; length: number; facing: number; seat: 'stand'|'sit'|'perch'; hideouts: Array<{ x0: number; x1: number; height: number }> }`. `origin` is the left end at surface height and `along` is a unit vector.
  - `placesFrom(layout: RoomLayout, herWidth: number): Place[]`. A shelf board gives one place per free gap between books that is at least `herWidth` wide. Books taller than half her height are hideouts on their neighbouring places.
  - `route(places: Place[], from: string, to: string): Array<{ via: 'walk'|'hop_up'|'hop_down'|'climb'; place: string }>`. The floor connects to everything below 0.9 × her height by `hop_up`; higher boards are reached by `climb` from the desk.
  - `pick(places: Place[], doing: 'idle'|'writing'|'reading'|'asleep'|'gadget:lamp'|'gadget:piano'|'gadget:radio'|'gadget:cat', seed: number): string`. `writing` gives the desk, `reading` the shelf place nearest the open book's slot, `asleep` the chair, `gadget:*` its gadget place, and `idle` a seeded choice between shelf gaps and the sill.

- [ ] **Step 1: Write failing specs** on a fixed fake layout. A 3-book board yields exactly the gaps wider than `herWidth`; a tall book becomes a hideout of both neighbours; `route(floor → top board)` is `[hop_up desk, climb board]`; `route(x → x)` is `[]`; `pick('writing')` is `'desk'`; `pick('idle', seed)` is stable for one seed; an empty bookshelf still gives desk, chair, floor and gadgets.
- [ ] **Step 2:** Run `cd ../../MyNotion/note-frontend && npx ng test --include src/app/aria-room/places.spec.ts --watch=false`. Expect FAIL.
- [ ] **Step 3:** Implement `places.ts` (pure, no THREE import) and `layout()` in shelf-scene.
- [ ] **Step 4:** Rerun the specs. Expect PASS. Checkpoint.

### Task 7: Her body in the room

**Files:**
- Create (MyNotion): `note-frontend/src/app/aria-room/aria-in-room.ts`, `aria-in-room.spec.ts`
- Modify (MyNotion): `bookshelf/shelf-scene.ts` (a `host()` returning `{ THREE, scene, camera }`; a continuous rAF while `hasAria`; a stop when hidden), `bookshelf/bookshelf.ts` (mount/unmount; report `room` visibility), `aria-presence.service.ts` (drop the poll and `publishScene`/`clearScene`/`sendScene`; listen to `aria.onPush`; route `room_action` to the room)
- Remove (MyNotion): Gemini's 2D "Aria stack/pulse" stand-in only where it's replaced by her body (`setAriaState`/`pulseAria` become her mood/act calls)

**Interfaces:**
- Consumes: Task 1 `ariaHost` / `window.aria.step` / `ready`; Task 5 push events; Task 6 `placesFrom` / `route` / `pick`.
- Produces: `class AriaInRoom { constructor(host: { THREE; scene; camera }, places: () => Place[]); enter(fromEdge: 'left'|'right'): Promise<void>; leave(): Promise<void>; apply(ev: PushEvent): void; goTo(placeId: string): Promise<void>; step(dt: number): void; dispose(): void }`.
  - `enter` loads her once per page (a module-level promise, never a second import). She appears at the floor edge nearest where the overlay left her, walks to `pick('idle')`.
  - `goTo` follows `route`. `walk` moves along the stage with `act('stroll:±1')` until she reaches the target x. `hop_up`/`hop_down`/`climb` play `hop` while tweening `stage` from one place's frame to the next over the jump clip's length (`window.aria.clipTiming('jump')`). On arrival it calls `setRoom(0, length*1000)`, `setSeats([], 0)` and `setHideouts(...)` from the place.
  - `apply` handles the event types:
    - `avatar`: calls `window.aria[call](...args)`.
    - `room_action` lamp / piano / radio / cat: first `goTo` the gadget's place, then do the scene effect (`setLamp`, `press` with `setPiano(true)` while keys play, `setPlaying`, `petCat`) together with a fitting `act`.
    - `fan_aria`: walk to the desk and fan.
    - `open_book`: walk to its shelf slot, then call the existing `open(bookId)`.
    - `leave`: calls `leave()`.
  - While a gadget action runs, new `room_action`s queue (max 4, the same singleton types as `main.py`).

- [ ] **Step 1: Write failing specs** with a fake `window.aria` (records calls) and fake places:
  - `apply(avatar setState)` calls `window.aria.setState('thinking')`.
  - A lamp `room_action` produces `goTo('gadget:lamp')` before `setLamp(true)`.
  - Two `enter()` calls import the body once.
  - `leave()` during a `goTo` stops the walk and disposes nothing shared.
  - Arriving at a shelf gap calls `setRoom(0, gap*1000)` and `setHideouts` with the neighbouring tall books.
- [ ] **Step 2:** Run `npx ng test --include src/app/aria-room/aria-in-room.spec.ts --watch=false`. Expect FAIL.
- [ ] **Step 3:** Implement, and wire it into `bookshelf.ts`. `enter` push → `room.enter(side)`; `aria:up` false → `room.leave()` immediately (no walk-out, she reappears on the desktop). The room reports `visible` on view changes and window show/hide.
- [ ] **Step 4:** Run `npx ng test --watch=false` and `npx vitest run` in `note/`. Expect all PASS.
- [ ] **Step 5: Check by eye.** Start Aria (skill `aria-restart`) and MyNotion. Switch to MyNotion: she walks to its window and fades out, then enters the room and goes to a shelf gap. Ask her by voice "turn on the lamp": she walks to it, then it lights, and her hair and dress are lit by the room. Switch to Firefox: she's back on the desktop within a second. Quit Aria while she's in the room: she vanishes cleanly and nothing is frozen. Take a screenshot of each with `tools/shot.py`, look at them, and save them in `shots/`.
- [ ] **Step 6:** Checkpoint.

### Task 8: Docs and the leftovers

**Files:**
- Modify: `FEATURES.md` (Aria in MyNotion's room: what she does, the phrases for gadgets, where it's implemented), `IMPROVEMENTS.md` (Gemini's scene poll replaced, why), `CLAUDE.md` (Architecture: the hosted mode, the subscription, `tools/sync_mynotion_body.py` after any `ui/avatar/` change)
- Modify: `docs/superpowers/specs/2026-11-25-aria-room-integration-design.md`. Add a top line: "Superseded for presence by 2026-11-25-aria-inside-apps-design.md; gadgets kept."

- [ ] **Step 1:** Write the docs.
- [ ] **Step 2:** Run `.venv/bin/python -m pytest -q`, `node --test ui/avatar/*.test.mjs`, MyNotion `npx vitest run` and `npx ng test --watch=false`. Expect all PASS. Report to Lala with the screenshots. No commit unless asked.
