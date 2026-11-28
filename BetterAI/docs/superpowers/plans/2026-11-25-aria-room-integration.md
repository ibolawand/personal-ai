# Aria's Room Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make MyNotion's 3D study room feel like Aria's own personalized room where she can open notebooks in 3D, use the lamp/radio/piano/cat/notes, and display live tests, reminders, weather, and short speech bubbles.

**Architecture:** Extend `app_bridge.py`'s existing `"scene"` poll (every ~4.5 s and while visible even if unfocused) so `BetterAI/main.py` returns queued room actions (`45 s` TTL) and cached `room` state (`weather`, `rain`, `tests`, `reminders`) while MyNotion reports client room state (`view`, `lampOn`, `fanned`, `radio`). Wire `NotionEngine.open_mynotion` (notebook matching), a new `mynotion_room` tool in `Tool_Engine.py` (with auto-launch when closed), gentle silent actions in `Companion.py`, and full 3D props + pinboard + action execution in `MyNotion`.

**Tech Stack:** Python 3 / pytest (`BetterAI`), Electron + TypeScript + Vitest (`MyNotion/note`), Angular + Three.js + Karma/Jasmine (`MyNotion/note-frontend`).

---

### Task 1: Extended `"scene"` Bridge, Room Snapshot, and Action Queue (`BetterAI`)

**Files:**
- Modify: `BetterAI/ui/app_bridge.py`
- Modify: `BetterAI/main.py`
- Test: `BetterAI/tests/test_app_bridge.py`

- [ ] **Step 1: Write failing tests in `BetterAI/tests/test_app_bridge.py`**
  - Add tests verifying:
    - `scene` callback returning `{"events": [{"type": "lamp", "on": True}], "room": {"weather": "rain", "rain": True, "tests": [], "reminders": []}}` is emitted verbatim alongside `events` in the `"scene"` reply.
    - Existing `list` / `None` `scene` callbacks remain backwards-compatible.
    - Queued room events expire after `45 s` and deduplicate matching singleton action types.
- [ ] **Step 2: Run targeted pytest to verify failure**
  - Run `.venv/bin/python -m pytest tests/test_app_bridge.py -q` (BypassSandbox: true).
- [ ] **Step 3: Update `BetterAI/ui/app_bridge.py` and `BetterAI/main.py`**
  - In `ui/app_bridge.py`: `_handle_scene` accepts `res = scene(payload)` as either a `dict` (`{"events": ..., "room": ...}`) or a `list` (`[]` default) and adds `"room": res["room"]` to the `"scene"` reply when `isinstance(res, dict)` and `"room" in res`.
  - In `main.py`: add `_queue_scene_event(ev)` (`ttl = 45.0`, max 8 queued, dedupe by `ev["type"]` for `open_book`/`fan_aria`/`lamp`/`radio`), `_room_snapshot()` (`60 s` cache reading `self.weather`, `self.test_prep`, `self.reminders` safely), `_mynotion_scene_active(max_age=10.0)`, and update `handle_scene(payload)` to record `self._last_scene_at`, `self._room_client_state = payload.get("state")`, drain unexpired queued events, and return `{"events": ev, "room": self._room_snapshot()}`.
- [ ] **Step 4: Run `tests/test_app_bridge.py` and confirm pass**

---

### Task 2: Notebook Opening, `mynotion_room` Tool, and `Companion` Silent Room Life (`BetterAI`)

**Files:**
- Modify: `BetterAI/Engines/NotionEngine.py`
- Modify: `BetterAI/Engines/Tool_Engine.py`
- Modify: `BetterAI/Engines/Companion.py`
- Modify: `BetterAI/main.py`
- Modify: `BetterAI/FEATURES.md`
- Test: `BetterAI/tests/test_notion.py`, `BetterAI/tests/test_companion.py`, `BetterAI/tests/test_routing.py`

- [ ] **Step 1: Write failing tests**
  - `tests/test_notion.py`: `_find_notebook`, `has_notebook`, `open_mynotion("Biology")` queueing `open_book` via `on_room` without spawning `MYNOTION_BIN` when connected, falling back to `MYNOTION_BIN --open=book:<id>` when disconnected; notebook vs note precedence (`"Biology notebook"` vs `"Biology Lecture 1"` note).
  - `tests/test_routing.py`: `parse_piano_notes` (`"C4, E4, G4"` -> `[0, 4, 7]`, clamping, default arpeggio) and `"notion"` group routing `"turn on the desk lamp"` / `"play a song on the piano"` -> `mynotion_room`.
  - `tests/test_companion.py`: silent room actions when `kind == "mynotion"` (cooldown respected, never triggers `piano`/`radio`, only toggles `lamp` once in the evening when client `state["lampOn"]` is `False`).
- [ ] **Step 2: Run targeted pytest tests to confirm failure**
- [ ] **Step 3: Implement backend changes & update `FEATURES.md`**
  - `NotionEngine.py`: `_find_notebook`, `has_notebook`, `launch_mynotion`, notebook precedence in `open_mynotion(what, on_room=None)`.
  - `Tool_Engine.py`: `parse_piano_notes`, `mynotion_room` tool (`action`, optional `keys`), extend `"notion"` group regex.
  - `main.py`: `_open_in_notion` checks `has_notebook`, passes `on_room=self._queue_mynotion_open_book`, and exposes `_do_mynotion_room(action, keys)` that queues the action (`45 s` TTL) and calls `self.notion.launch_mynotion()` if `not self._mynotion_scene_active()`.
  - `Companion.py`: add optional `on_room` hook and `state["lampOn"]` check for gentle silent room actions (`pet_cat`, one-shot evening `lamp`, `fan_aria`, `say`) every >= 240 s while `kind == "mynotion"`.
  - `FEATURES.md`: document `mynotion_room`, notebook `open_mynotion`, live pinboard/weather/actions in `scene`, and gentle Companion room life.
- [ ] **Step 4: Run `tests/test_notion.py tests/test_companion.py tests/test_routing.py tests/test_app_bridge.py` and confirm pass**

---

### Task 3: Electron `aria:scene` + `book:<id>` Deep Link + Continuous `AriaPresenceService` (`MyNotion`)

**Files:**
- Modify: `MyNotion/note/src/aria.ts`
- Modify: `MyNotion/note/src/aria.test.ts`
- Modify: `MyNotion/note-frontend/src/services/NoteService.ts`
- Modify: `MyNotion/note-frontend/src/app/aria-presence.service.ts`
- Modify: `MyNotion/note-frontend/src/app/aria-presence.service.spec.ts`
- Modify: `MyNotion/note-frontend/src/app/home-app/home-app.ts`
- Modify: `MyNotion/note-frontend/src/app/home-app/home-app.spec.ts`

- [ ] **Step 1: Write failing tests**
  - `note/src/aria.test.ts`: `AriaLink.scene` parses `events` + `room`, `aria:scene` returns `{ ok, events, room }` while keeping `open_note` handling backwards-compatible.
  - `aria-presence.service.spec.ts`: continues polling `aria:scene` while blurred (sending empty `surfaces`/`props` to unperch + keeping `room$` and `roomAction$` live), pauses only when `visibilityState === 'hidden'`, routes `open_book` and `radio` even off-shelf.
  - `home-app.spec.ts`: `openTarget('book:3')` opens notebook 3 cleanly.
- [ ] **Step 2: Run Vitest (`note/`) & Karma (`note-frontend/`) tests to verify failure**
- [ ] **Step 3: Implement IPC & Angular bridge changes**
  - Update `note/src/aria.ts` + renderer Electron types (`NoteService.ts`) for `RoomState`, `RoomAction`, `SceneStatePayload`.
  - Update `aria-presence.service.ts` with `room$`, `roomAction$`, `setClientState()`, `registerOpenBookHandler()`, and `visibilitychange` + continuous scene poll.
  - Update `home-app.ts` to handle `book:<id>` in `openTarget` and register shelf-aware `openBook` fallback.
- [ ] **Step 4: Re-run `note/` Vitest and targeted Karma specs**

---

### Task 4: Personalize the 3D Room (`MyNotion/note-frontend/src/app/bookshelf/`)

**Files:**
- Modify: `MyNotion/note-frontend/src/app/bookshelf/desk-things.ts`
- Modify: `MyNotion/note-frontend/src/app/bookshelf/desk-things.spec.ts`
- Modify: `MyNotion/note-frontend/src/app/bookshelf/room-backdrop.ts`

- [ ] **Step 1: Write failing unit tests in `desk-things.spec.ts`**
  - Verify `makeFoxPlush()`, `makeHeadphones()`, and `makeUmbrella()` build valid `THREE.Group` meshes cleanly, plus sticky-note / weather texture formatting helpers (`formatPinLines`, `weatherKind`).
- [ ] **Step 2: Implement props, rain window, umbrella, and live corkboard pinboard**
  - `desk-things.ts`: add `makeFoxPlush()` (lavender-plum fox plushie with mint neck ribbon on cornice), `makeHeadphones()` (cream/mint over-ear headphones beside radio), `makeUmbrella()` (mint folded umbrella beside right shelf corner).
  - `room-backdrop.ts`: extend `RoomLayout` with `weather` & `pins`; update `makeSkyWindowTexture` to support `'clouds'` / `'rain'` sky & window rain streaks; add rain-drop overlay toggle (`setWeather(weather)`) + umbrella toggle; replace static left-wall postcards with framed corkboard containing Aria's fox+cat polaroid and 3 updatable pin planes (`pin:0..2`, `setPins(pins)`) returning clickable meshes + live canvas texture updaters.
- [ ] **Step 3: Run `desk-things.spec.ts` and confirm pass**

---

### Task 5: Wire 3D Pinboard, In-Room Speech Bubble, Room Actions & Full Verification

**Files:**
- Modify: `MyNotion/note-frontend/src/app/bookshelf/shelf-scene.ts`
- Modify: `MyNotion/note-frontend/src/app/bookshelf/bookshelf.ts`
- Modify: `MyNotion/note-frontend/src/app/bookshelf/bookshelf.html`
- Modify: `MyNotion/note-frontend/src/app/bookshelf/bookshelf.css`
- Modify: `MyNotion/note-frontend/src/app/bookshelf/bookshelf.spec.ts`

- [ ] **Step 1: Write failing tests in `bookshelf.spec.ts`**
  - Verify `roomAction$` executes `open_book`, `lamp`, `radio`, `piano`, `pet_cat`, `fan_aria`, `say` (auto-clearing bubble on timeout/destroy), clicking a test pin opens Aria's panel and immediately calls `AriaChat.studyTest(card)`, and clicking a reminder pin opens Aria's panel with a review draft.
- [ ] **Step 2: Implement `shelf-scene.ts` and `bookshelf.*` changes**
  - `shelf-scene.ts`: place fox plushie, headphones, umbrella, animated rain streaks (`!opts.still`), corkboard pins in `rects()` (`pin:0`..`pin:2`), `setLamp(on)`, and `setRoomInfo(room)` (live pin textures + weather/umbrella update without tearing down the shelf!).
  - `bookshelf.ts/.html/.css`: subscribe to `room$` and `roomAction$`, run actions (cleaning timers on `ngOnDestroy`), report `setClientState`, render accessible `<button class="pick room-pin">` pins and timed `.aria-room-bubble` pill.
- [ ] **Step 3: Run all test suites (`pytest`, `node --test`, `npm test`, `ng test`), Playwright visual screenshot check, and `build_app.sh`**
