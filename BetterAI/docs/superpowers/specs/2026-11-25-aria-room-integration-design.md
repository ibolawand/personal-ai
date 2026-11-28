> Superseded for her presence in the room by `2026-11-25-aria-inside-apps-design.md` (she is drawn inside the room now; the scene poll is gone). The gadgets, pins and room actions from this design stay.

# Aria's Room in MyNotion — Design

Status: design, approach #1 selected (2026-11-25). Spans `BetterAI/` (`ui/app_bridge.py`, `main.py`, `Engines/NotionEngine.py`, `Engines/Tool_Engine.py`, `Engines/Companion.py`, `FEATURES.md`) and `../../MyNotion` (`note/src/aria.ts`, `note-frontend/src/app/`).

## Why

MyNotion's 3D bookshelf already looks like an anime study room, and `AriaPresenceService` already syncs surfaces and states over `app_bridge.py`. Still, the space feels like a generic study desk rather than **Aria's room**, and Aria can only sit on the ledges and write to SQLite — she cannot open a notebook in 3D, use the desk lamp, turntable, piano, or cat, or reflect what she knows (upcoming tests, reminders, rain/weather) inside the room itself.

The user wants the 3D view to feel like **it is Aria's room**, and for **Aria to be able to do everything in there** (open books, interact with everything on the shelf and desk).

## Goals

1. **Make the room unmistakably Aria's:** decorate the 3D scene with Aria's personal belongings (a fox-ear/fox-tail plushie on the shelf, mint-accented headphones by the turntable, her folded green umbrella leaning beside the shelf when rain is likely, and animated rain streaks on the window glass).
2. **Show what Aria knows live in the room:** replace the static wall postcards with **Aria's pinboard**, displaying up to 3 live sticky notes for upcoming WebUntis tests and pending reminders (clickable in MyNotion to open Aria's panel or start a quiz/note), plus an unobtrusive **in-room speech/thought bubble** when she acts or comments.
3. **Let Aria do everything inside her room:** extend `app_bridge.py` `"scene"` responses with queued room actions (`open_book`, `open_note`, `fan_aria`, `lamp`, `radio`, `piano`, `pet_cat`, `say`) and live room state (`weather`, `rain`, `tests`, `reminders`).
4. **Give Aria real tools & natural room life:**
   - Extend `NotionEngine.open_mynotion` so naming a notebook/folder opens that book (`book:<id>`, pulling it off the 3D shelf when MyNotion is on the shelf view).
   - Add a `mynotion_room` tool in `Tool_Engine.py` (under the `notion` group) so Lala can ask Aria to toggle the desk lamp, switch the lofi radio, play a short tune on the piano, pet the cat, or fan her notes.
   - Let `Companion.py` perform occasional silent/gentle room actions while MyNotion is in front (turning on the lamp in the evening, petting the cat, fanning her notes) without playing unexpected audio.
5. **Stay lightweight and reliable:** one VRM character (Aria's desktop overlay), zero external 3D asset downloads, idle GPU stays zero when nothing moves, and MyNotion works cleanly even when Aria isn't running.

## Non-goals

- No second VRM/Three-VRM character inside MyNotion's Electron canvas (Approach 2 rejected: doubles WebGL/VRM memory and creates two Arias on screen).
- No autonomous sound-making actions (piano or radio) triggered unprompted by `Companion.py` — audio actions only happen when Lala asks Aria (`mynotion_room` tool) or clicks them herself.
- No LLM prompt bloat for room decorations: `tests`, `reminders`, and `weather` are read deterministically in Python code (`app_bridge` handler), never passed through the model unless Lala asks.

## Anti-goals

- Overlapping props when the viewport is narrow (`width = 6`, Aria panel open) or when many notebooks fill the shelf.
- Queueing stale room actions for minutes when MyNotion is closed or minimized (expire queued actions after ~30 s and drop duplicates).
- Breaking existing `open_mynotion` callers (`calendar`, `note:<id>`, `home`) or MyNotion's flat-mode fallback.
- Overwriting pre-existing uncommitted work in `BetterAI/` files unrelated to this task.

## Constraints from the project

- **Shared `app_bridge.py` protocol:** newline-delimited JSON over `$XDG_RUNTIME_DIR/aria-<uid>-app.sock`. Requests stay backwards-compatible; `"type": "scene"` already returns `{"id", "type": "scene", "ok": true, "events": [...]}`.
- **Safe execution & tests:** Python tests run via `.venv/bin/python -m pytest` (never touch real `aria_memory.db` or `noted.db`, never need Ollama/mic/network); MyNotion tests run in `note/` (Vitest) and `note-frontend/` (Karma/Jasmine).
- **Existing `HomeApp` deep-linking:** `MyNotion` already handles `--open=...` and IPC `'open-target'` in `home-app.ts` (`calendar`, `inbox`, `note:<id>`). Extending it with `book:<id>` works both for CLI launches (`open_mynotion`) and live `scene` events.
- **Reduced motion (`opts.still`):** rain particles, sparkles, cat/lamp bounces, and bubble animations must be skipped or snap cleanly when reduced motion is enabled.

## Approaches considered

1. **Aria's Personalized Room + Full Room-Action Bridge (chosen):** decorate MyNotion's 3D room with Aria's items + live pinboard/weather, keep Aria's desktop overlay perching on the room ledges, and push room actions + live room state back over the existing `app_bridge` `"scene"` socket.
2. **Embed `aria_new.vrm` inside MyNotion:** heavy duplicate WebGL rig and two Arias visible at once.
3. **Decor-only room:** feels passive; Aria still cannot open books or touch anything in the room.

## Design

### 1. Extended `app_bridge` `"scene"` Protocol & Live Room State (`BetterAI/main.py`, `BetterAI/ui/app_bridge.py`)

When MyNotion polls `"type": "scene"` (every ~4.5 s while focused, and right after chat/study turns or user actions), `BetterAI` replies with:

```json
{
  "id": "...",
  "type": "scene",
  "ok": true,
  "events": [ ... ],
  "room": {
    "weather": "rain",
    "rain": true,
    "tests": [{ "id": "20261128-BIO-0900", "subject": "Biology", "label": "Biology · Thu", "notebook_id": 4 }],
    "reminders": [{ "title": "Lab coat", "when": "15:00" }]
  }
}
```

- **Client state reporting in `"scene"` requests:** MyNotion sends optional `state?: { view: 'shelf' | 'other', lampOn?: boolean, fanned?: boolean, radio?: boolean }` alongside `surfaces` and `props`. On `blur`, `AriaPresenceService` still sends empty `surfaces: [], props: []` so Aria unperches when MyNotion isn't focused, while **continuing to poll `aria:scene`** (while the window isn't minimized/hidden) even when off-shelf or while Lala focuses Aria's overlay to talk/use push-to-talk. *(our call)*
- **Room state (`_room_snapshot()` in `main.py`, cached ~60 s so polling stays free):** reads `self.weather` (`rain_soon()` + current condition keyword: `'clear' | 'clouds' | 'rain'`), `self.test_prep.cards()` (up to 2 upcoming tests), and `self.reminders.list_reminders()` (up to 2 next reminders) safely with fallbacks when any engine is disabled. Also tracks `self._last_scene_at` + latest client `state` from `handle_scene`. *(our call)*
- **Action queue (`_queue_scene_event(ev)` in `main.py`):** stores timestamped actions (`ttl = 45 s`, max 8 queued — enough time for a cold-launched MyNotion window to poll `scene`). Supported action types:
  - `{"type": "open_book", "folder_id": int}`
  - `{"type": "open_note", "note_id": int}` (existing)
  - `{"type": "fan_aria", "open": bool}`
  - `{"type": "lamp", "on": bool}` (or `"toggle"`)
  - `{"type": "radio", "playing": bool}` (or `"toggle"`)
  - `{"type": "piano", "keys": [int, ...]}` (1–8 semitone indices `0..23`)
  - `{"type": "pet_cat"}`
  - `{"type": "say", "text": str}` (shown briefly in the in-room bubble, <= 120 chars)
- **`app_bridge._handle_scene`:** passes `room` through from `scene(payload)` when `scene()` returns either a `list` (backwards-compatible with existing `test_app_bridge.py`) or `{"events": [...], "room": {...}}`. *(our call)*

### 2. Aria Tools & Companion Actions (`BetterAI/Engines/NotionEngine.py`, `Tool_Engine.py`, `Companion.py`)

- **Opening books in `NotionEngine.open_mynotion(what)` + `main.py:_open_in_notion`:**
  - Today `open_mynotion` checks `home`, `calendar`, `daily_note`, and `_find_note(what)`.
  - Add `_find_notebook(what)` + `has_notebook(what)` matching `FOLDERS` where `parentID IS NULL` (fuzzy score `>= 75`, or winning over a note when the query says `book`/`notebook`/`folder`/`buch`/`heft`/`ordner` or exact notebook title scores higher than a partial note match). Wire `has_notebook(what)` into `main.py:_open_in_notion` so `"open Biology"` takes the same zero-LLM fast path as notes. *(our call)*
  - When matched as a notebook: if MyNotion is actively polling `scene` (`_mynotion_scene_active()`, e.g. seen within 10 s), queue `{"type": "open_book", "folder_id": nb["id"]}` via `on_room` and **do not** spawn `MYNOTION_BIN --open=book:<id>` (which would fire Electron `'open-target'` synchronously and unmount `<app-bookshelf>` before the 3D shelf pull-out animation finishes). Only spawn `MYNOTION_BIN --open=book:<id>` when MyNotion isn't connected over `app_bridge`! *(our call)*
- **New `mynotion_room` tool in `Tool_Engine.py` (`notion` group, regex extended for `lamp|radio|music|lofi|piano|cat|pet|fan|stack|study room|book|notebook`):**
  - `_tool("mynotion_room", "Do something inside Aria's 3D study room in MyNotion: toggle the desk lamp, switch the lofi radio on/off, play a short chord/tune on the piano, pet the cat, or fan Aria's notes.", ..., action=("string", "'lamp_on'|'lamp_off'|'radio_on'|'radio_off'|'piano'|'pet_cat'|'fan'|'stack'"), keys=("string", "optional comma-separated piano notes e.g. 'C4,E4,G4'"))`.
  - **Auto-launch when closed:** if MyNotion has not polled `scene` recently (e.g. > 10 s), `mynotion_room` queues the action (`ttl = 45 s`) AND launches `MYNOTION_BIN` (`home` shelf view) via `notion.launch_mynotion()` if available, so MyNotion opens into the 3D room and performs the action once its `scene` poll connects. *(user choice)*
  - Pure helper `parse_piano_notes(spec)` converts note names (`C4..B5`) or numbers (`0..23`) to clamped key indices, defaulting to a warm Cmaj7 arpeggio `[0, 4, 7, 11]` if omitted. *(our call)*
- **Gentle autonomous life in `Companion.py`:**
  - When `kind == "mynotion"` and Aria is active in companion mode (at most once every ~4 minutes, never while busy/on-call/quiet): picks a gentle silent room action based on reported client room state — e.g. petting the cat (`pet_cat`), turning the lamp on **only if `hour >= 17`, `state.lampOn === false`, and she hasn't already turned it on this evening** (so manual lamp toggles aren't overridden), or gently toggling `fan_aria` once/showing a short `say` bubble line. Never plays piano or radio unprompted. *(our call)*

### 3. Making the 3D Room Unmistakably Aria's (`MyNotion/note-frontend/src/app/bookshelf/`)

All new props fit inside collision-free zones established in the study-room layout (`width >= 6`):

- **Aria's Fox Plushie (`makeFoxPlush()` in `desk-things.ts`):**
  - Small cel-shaded lavender-plum & mint-ribbon fox-ear/fox-tail plushie (`~0.6` wide) sitting on the **left end of the top shelf cornice** next to the potted plant (`x = -width / 2 + 1.25, y = top + 0.2`) or tucked beside Aria's charm (`ariaX + SLIP_W/2`? Cornice between plant `x = -width/2 + 0.55` and cat `x = width/2 - 0.85` has `>= 4.6` units even at `width = 6`!). Let's place the **plushie** on the top shelf cornice just right of the plant (`x = -width / 2 + 1.35, y = top + 0.2, z = 0.24`), completely clear of the cat and window! *(our call)*
- **Aria's Mint Headphones (`makeHeadphones()` in `desk-things.ts`):**
  - Resting flat on the **right outer desk wing** (`x = width / 2 + 0.78, y = deskY + 0.02, z = 0.75`) — remember we moved the cat up onto the top shelf cornice earlier, so the entire right outer desk wing (`1.15` wide × `2.2` deep, behind the turntable) is completely open! *(our call)*
- **Aria's Umbrella & Weather Window (`room-backdrop.ts`, `shelf-scene.ts`):**
  - `buildStudyRoom` accepts optional `weather?: 'clear' | 'clouds' | 'rain'` (`rain` defaults `false`):
    - When `weather === 'rain'`: draws subtle slanted rain streaks on the window sky/glass canvas (plus cool overcast-indigo tint) AND stands a folded **mint-green cel umbrella** leaning against the right outer wall/desk corner (`x = width / 2 + 0.35, y = deskY, z = -0.35`, clear of Aria's stack and headphones). *(our call)*
- **Aria's Live Pinboard (`room-backdrop.ts`, `shelf-scene.ts`, `bookshelf.html`):**
  - Replace the two static postcards on the left wall (or flank the `'above'` window on narrow viewports) with a **framed corkboard** holding Aria's fox-and-cat polaroid PLUS up to **3 clickable sticky notes** populated from `room.tests` and `room.reminders` (or fallback cozy sticky notes like `"Ask Aria anything (Ctrl+J)"` when empty/offline).
  - `shelf-scene.ts` projects `{ key: 'pin:0' | 'pin:1' | 'pin:2' }` in `rects()` for live test/reminder pins. Clicking a **test pin** in `Bookshelf` opens Aria's panel (`openAriaPanel`) and **immediately starts the quiz** via `AriaChat.studyTest(card)` (syncing/finding the matching `TestCard` by `id` or subject/date fallback); clicking a **reminder pin** opens Aria's panel with a review/edit draft (`"Show or update my reminder: <title>"`). *(user choice)*
- **In-room Aria Speech Bubble (`bookshelf.html`, `bookshelf.css`):**
  - A compact styled dark/green speech pill anchored above Aria's 3D crystal charm (`place('aria-bubble')` or top-right above her stack) that fades in for ~4.5 s when a `"say"` event arrives, then fades out cleanly.

### 4. Executing Room Actions in MyNotion (`MyNotion/note/src/aria.ts`, `note-frontend/`)

- **`note/src/aria.ts` & `AriaPresenceService`:** `AriaLink.scene` parses both `events` and optional `room` (`RoomState`) from the `"scene"` JSON reply. `aria:scene` returns `{ ok, events, room }` cleanly to `AriaPresenceService`, which emits `room$` (`RoomState`) and `roomAction$` (`RoomAction`), and routes `open_book`:
  - When the user is on the `'shelf'` view, `Bookshelf` handles `open_book` by playing the **3D book pull-out & open animation** (`openBookById(folderId)`) before transitioning into `OpenBook`.
  - When on another view (`Calendar`, `Inbox`, `OpenBook`, or `flat` mode), `AriaPresenceService` falls back via `HomeApp`/registered `openBookHandler` (`modelService.openBook(...)`) so `"Aria, open Biology"` still opens the notebook everywhere; `radio` can stay global (`RadioService`), while shelf-visual-only actions (`piano`, `pet_cat`, `fan_aria`, `lamp`, `say`) only run while `<app-bookshelf>` is mounted.
  - `--open=book:<id>` in `HomeApp.openTarget` handles cold-start CLI launches when MyNotion wasn't running. *(our call)*
- **`Bookshelf` action executor (`bookshelf.ts`):**
  - `openBookById(folderId)` -> finds `book` in `shelf.books`, calls `openBook(book)`.
  - `fanAria(open)` -> sets `fanned = open; scene.fan(open); readRects()`.
  - `setLamp(on)` -> updates `scene.setLamp?.(on)` / `toggleLamp` and `lampOn`.
  - `setRadio(playing)` -> calls `radio.play()` / `radio.stop()` (only on explicit user/tool action!).
  - `playMelody(keys)` -> steps through `keys` every `220 ms` calling `playKey(k)` (cleaned up on `ngOnDestroy`).
  - `petCat()` -> calls `scene.petCat?.()`.
  - `showAriaBubble(text)` -> shows `.aria-room-bubble` for 4.5 s.
  - Updates `scene.setRoomInfo(room)` whenever `room` (`weather`, `tests`, `reminders`) changes!

### 5. Verification & Docs

- **BetterAI:** unit tests in `tests/test_app_bridge.py`, `tests/test_notion.py` (`open_mynotion` matching notebooks), `tests/test_routing.py` / `tests/test_tool_engine` (`mynotion_room` + `parse_piano_notes`), `tests/test_companion.py` (silent room actions); update `BetterAI/FEATURES.md`.
- **MyNotion:** Vitest tests in `note/src/aria.test.ts` (parsing `room` + action events), Karma/Jasmine tests in `bookshelf.spec.ts` & `aria-presence.service.spec.ts` & `home-app.spec.ts` (`book:<id>` target), `build_app.sh`, and Playwright visual inspection of Aria's room (with plushie, headphones, corkboard test/reminder pins, rain window + umbrella, and speech bubble) at wide and narrow viewports.
