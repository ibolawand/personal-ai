# Aria Inside Other Apps — Implementation Plan (Part 2 of 3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When an app other than MyNotion has been in front for a while, Aria goes into it. She shrinks to a few lines of text tall, sits on its headings, toolbars and pictures, ducks behind images, rides along when the content scrolls, and is cut off at the window's edges. In an app that reports no layout she keeps today's window-top seats.

**Architecture:** A small helper (`tools/app_layout.py`) runs under the system Python, which has `gi`/AT-SPI (the venv doesn't). It reads the front window's accessibility tree on request and prints element kinds and rectangles as JSON lines; text never leaves it. `ui/app_layout.py` runs the helper from the overlay. Pure functions decide everything:
- `ui/app_ledges.py` turns elements into ledges, hideouts and her scale.
- `ui/app_inside.py` decides when she goes in or comes out.

The overlay feeds ledges to her page as seats (the existing perch logic). It also shrinks her box and clips her to the window through a new page call, `setClip`.

**Tech Stack:** Python 3.12 + PySide6 (overlay), system Python 3.12 + gi Atspi 2.0 (helper), three.js page (`ui/avatar/`), pytest, node --test.

**Spec:** `docs/superpowers/specs/2026-11-25-aria-inside-apps-design.md` (Part 2).

## Global Constraints

- Decide in code, not the model; every rule is a plain tested function.
- Nothing read from apps is stored or sent: the helper outputs kinds and rects only, never names or text.
- No noticeable lag in the app in front. The helper has a budget per scan (≤ 2000 nodes, ≤ 0.25 s, depth ≤ 60), the overlay never waits on it on the GUI thread, and scans are ≤ 2/s (≤ 0.5/s while nothing moves).
- X11 only, like the overlay.
- Fallback: no usable layout → today's behaviour, unchanged.
- MyNotion is Part 1's room (`ui/room_handover.py`); `app_inside` never takes MyNotion.
- She's never inside while hidden, asleep (`sleeping`), or in MyNotion's room.
- No commits unless Lala asks.
- `FEATURES.md` updated.

## Review Focus

1. **The app scrolls or relayouts under her.** Her ledge moves with the content: she rides it (no jitter, no pop). When it leaves the window she hops to another ledge or comes out. She never stands on air.
2. **The window moves, resizes, minimizes, closes, or another window goes over it.** She comes out (or rides a small move), and her clip never stays on after she's out.
3. **The helper is slow, hangs or crashes (huge Chrome page, app frozen).** The overlay keeps running. A scan that times out counts as "no layout", and a crashed helper is started again at most once a minute.
4. **Her own overlay windows are in front, or the text box is open.** She stays where she is: talking to her doesn't take her out.
5. **Size round-trip.** Going in shrinks her and coming out restores your chosen size exactly; the settings slider still works while she's out.

---

### Task 1: The layout reader (helper + client)

**Files:**
- Create: `tools/app_layout.py` (helper; system Python; also importable without gi for its pure part)
- Create: `ui/app_layout.py` (client the overlay uses)
- Test: `tests/test_app_layout.py`

**Interfaces:**
- Produces:
  - Helper pure part: `collect(root, rect, budget) -> list[dict]`. It walks a duck-typed node tree (`role()`, `showing()`, `extents()` → `(x, y, w, h)`, `children()`) and returns `[{"kind": k, "x", "y", "w", "h"}]` for showing nodes whose rect overlaps `rect = (x, y, w, h)`.
    - Kinds: `heading`, `image`, `paragraph`, `toolbar`, `tab`, `button`, `text`, `table`, `cell`. Roles map in `ROLE_KIND`: `"heading"`, `"image"`, `"paragraph"`, `"tool bar"`, `"page tab"`, `"push button"`, `"toggle button"`, `"text"`, `"table"`, `"table cell"`, `"section"` (as `paragraph`).
    - Budget: `budget = {"nodes": 2000, "seconds": 0.25, "depth": 60}`. It stops when any limit is hit and includes `{"cut": true}` as the last item when it was cut.
  - Helper CLI: reads lines `{"pid": int, "rect": [x, y, w, h]}` on stdin and writes one line `{"ok": true, "elements": [...]}` or `{"ok": false}` per request.
  - Client: `class AppLayout: request(pid: int, rect: tuple) -> None` (non-blocking; replaces a pending request); `latest() -> (pid, rect, elements, at) | None`; `close()`. It runs the helper with `/usr/bin/python3 -I tools/app_layout.py` on a worker thread. A reply older than 2 s counts as stale. On a crash it restarts at most once per 60 s; without `/usr/bin/python3` or gi, `latest()` stays None.

- [ ] **Step 1: Write failing tests**
  - `test_collect_keeps_showing_kinds_inside_the_window`: a fake tree with a heading inside, an image outside the rect, and a hidden paragraph yields exactly the heading.
  - `test_collect_never_carries_text`: the output keys are exactly `{"kind", "x", "y", "w", "h"}`.
  - `test_collect_stops_at_its_budget`: 5000 nodes with `nodes=100` gives ≤ 100 elements plus `{"cut": true}`.
  - `test_client_returns_the_helpers_answer`: the client runs a fake helper script (passed by `helper=`) that echoes a fixed answer; `latest()` holds it within 2 s.
  - `test_client_survives_a_helper_that_dies`: the fake helper exits at once; `latest()` is None and no exception escapes.
  - `test_client_without_gi_is_quiet`: given `python="/nonexistent"`, `latest()` is None.
- [ ] **Step 2:** Run `.venv/bin/python -m pytest tests/test_app_layout.py -q`. Expect FAIL (import).
- [ ] **Step 3:** Implement. The helper's AT-SPI glue:
  - It finds the app with `Atspi.get_desktop(0)` children by `get_process_id() == pid`.
  - It wraps nodes for `collect`. Extents use `Atspi.CoordType.SCREEN` and are skipped when negative.
- [ ] **Step 4:** Rerun. Expect PASS. Then try it live on Xed: `/usr/bin/python3 tools/app_layout.py` with Xed's pid and rect should print a toolbar and text. Checkpoint.

### Task 2: Ledges, hideouts and her size inside an app

**Files:**
- Create: `ui/app_ledges.py`
- Test: `tests/test_app_ledges.py`

**Interfaces:**
- Consumes: Task 1 elements.
- Produces: `inside_plan(elements, window: tuple, box_h: int) -> {"scale": float, "ledges": [{"x0", "x1", "y", "kind"}], "hideouts": [{"x0", "x1", "top", "bottom"}]} | None`. `window` is `(left, top, right, bottom)` in screen px, and `box_h` is her box height at scale 1.
  - `scale`: her standing height becomes `LINES_TALL = 4` times the median text-like element height (`paragraph`/`text`/`cell`/`button`), clamped to `[0.22, 0.6]`, from `box_h`.
  - Ledges are the tops of `heading`, `image`, `toolbar`, `tab`, `table` and `paragraph` elements that are at least `MIN_LEDGE = 1.2 ×` her width at that scale (her width = `box_h × 0.75 × scale × 0.45`) and lie fully inside the window, with ≥ her height of room above them inside the window. Overlapping same-height ledges are merged.
  - Hideouts are images taller than half her height.
  - Returns None when there are fewer than `MIN_LEDGES = 2` ledges, or when the elements were cut and fewer than 2 remain.

- [ ] **Step 1: Write failing tests:**
  - `test_her_size_follows_the_text`: paragraphs 20 px tall with box_h 400 give a scale with standing height ≈ 80 px.
  - `test_scale_is_clamped`
  - `test_a_heading_wide_enough_is_a_ledge`
  - `test_a_ledge_with_no_room_above_inside_the_window_is_not`
  - `test_ledges_outside_the_window_are_dropped`
  - `test_same_height_neighbours_merge`
  - `test_tall_images_are_hideouts`
  - `test_too_few_ledges_is_no_plan`
- [ ] **Step 2:** Run, expect FAIL. **Step 3:** Implement. **Step 4:** Run, expect PASS. Checkpoint.

### Task 3: When she goes in and comes out

**Files:**
- Create: `ui/app_inside.py`
- Test: `tests/test_app_inside.py`

**Interfaces:**
- Produces: `decide_inside(where: str, front, wid, plan_ok: bool, state: str, now: float, since: float, moved: float) -> (where, action)`.
  - `where` is `out | going | in`.
  - `front` is a kind from `ui.room_handover.front_kind`.
  - `wid` is the front window id (or None).
  - `moved` is how far the window moved since the last check, in px.
  - Actions: `walk_to_window`, `step_in`, `step_out`, `cancel`, `None`.
- Rules:
  - She goes from `out` to `going` (`walk_to_window`) when `front` is not None/"aria"/"mynotion"/"call", `plan_ok`, `state in ("idle", "companion")`, and `now - since ≥ GO_IN_AFTER_S = 20`.
  - `going` becomes `in` (`step_in`) on arrival or after 5 s.
  - From `in` she comes out (`step_out`) when:
    - the front app changes to another real app (her own windows don't count),
    - `plan_ok` goes false for `LOST_FOR_S = 3` (the caller passes `since` of the loss),
    - the window moved more than `MOVE_OUT_PX = 400` at once,
    - or `state` becomes `listening`/`speaking`/`thinking`: talking, she comes out to you.
  - `hidden`/`sleeping` always means `out`.

- [ ] **Step 1: Write failing tests,** one per rule, plus `test_a_call_app_is_never_entered`, `test_mynotion_is_left_to_the_room` and `test_talking_brings_her_out`.
- [ ] **Step 2–4:** Fail, implement, pass. Checkpoint.

### Task 4: The page can be clipped to a window

**Files:**
- Create: `ui/avatar/clip.mjs`, `ui/avatar/clip.test.mjs`
- Modify: `ui/avatar/avatar.js` (new `window.aria.setClip(rect)`; combine it with `setCover`), `ui/avatar_view.py` (`AvatarLink.set_clip(rect)`), then run `tools/sync_mynotion_body.py`.

**Interfaces:**
- Produces: `clipPath(w, h, keep, cover) -> string`. `keep` is `{left, top, right, bottom}` or null and is what stays visible (inside the app's window, in her box's px); `cover` is the existing covered rect or null. It returns `''` when both are null.
  - `keep` only: `path("M l t H r V b H l Z")`.
  - Both: `path(evenodd, ...)` of keep minus cover.
- `setClip(rect|null)` stores keep and re-applies; `setCover` uses the same function (today's behaviour when keep is null).

- [ ] **Step 1: Failing node tests:** `clipPath` with nothing is `''`; keep only is one rectangle; cover only equals today's evenodd string; with both, the cover is cut out of the keep.
- [ ] **Step 2–4:** Fail, implement, pass. Run `node --test ui/avatar/*.test.mjs`, then `.venv/bin/python tools/sync_mynotion_body.py`, and `pytest tests/test_mynotion_body.py` passes. Checkpoint.

### Task 5: The overlay takes her in

**Files:**
- Modify: `ui/overlay.py` (new `_inside_step(now)` beside `_room_step`; seats while inside come from the plan; size and clip; ride ledges), `ui/avatar_view.py` (allow a box scale below 0.8 for inside only: `scaled_box(..., floor=0.22)`)
- Test: `tests/test_overlay.py`

**Interfaces:**
- Consumes: `AppLayout` (Task 1), `inside_plan` (Task 2), `decide_inside` (Task 3), `link.set_clip` (Task 4).
- Overlay state: `_inside_where`, `_inside_since`, `_inside_wid`, `_inside_plan`, `_inside_lost_at`, `_inside_size_before`.
- Behaviour:
  - **Each 0.5 s:** request a scan of the front window (pid from `active_window_info`, rect from `desktop_windows.window_rect`) unless `front` is aria/mynotion/None.
  - **`walk_to_window`:** `link.visit(wid)` (she sits on its top edge first).
  - **`step_in`:**
    - Remember the size, then `set_avatar_size(plan.scale / BASE)` with the inside floor. Her box keeps its bottom-centre where she sits.
    - `link.set_clip(window rect in box px)`.
    - Seats become the plan's ledges (`{x, half, y, id: -2000 - i}`) and hideouts the plan's images, replacing window seats while inside.
    - She hops onto the nearest ledge (`link.drop_down()` then the seats lead her: her own perch logic picks a ledge).
  - **While `in`:**
    - Every scan updates the ledges.
    - The ledge she's on is found again by kind and nearest y within 60 px. If it moved, her box moves by the same delta (riding). If it's gone, `seat_jolt` and she hops (existing `_seat_gone`).
    - The clip follows the window rect.
  - **`step_out`:** `set_clip(None)`, restore the size, give back window seats, `link.drop_down()`.

- [ ] **Step 1: Failing overlay tests** (`_inside_overlay` helper like `_room_overlay`, fake `AppLayout` with a fixed plan):
  - `test_after_twenty_seconds_in_an_app_she_walks_over_and_steps_in` asserts the visit, then step_in calls `set_clip` with the window rect in box px and her size shrinks.
  - `test_inside_her_seats_are_the_apps_ledges`
  - `test_scrolling_moves_her_with_her_ledge`: the ledge y −120 → her box y −120.
  - `test_her_ledge_scrolled_away_makes_her_hop`
  - `test_stepping_out_restores_size_and_clip`
  - `test_talking_brings_her_out_to_you`
  - `test_the_slider_still_works_after_she_comes_out`
- [ ] **Step 2–4:** Fail, implement, pass, then the full `pytest`. Checkpoint.

### Task 6: Live check, docs

- [ ] **Step 1:** Restart Aria (skill `aria-restart`). Open Xed with a long file, and Nemo. Wait 20 s with each in front. Screenshot with `tools/shot.py`: she's small, inside, on a toolbar or text line, and cut off at the window edge. Scroll Xed and screenshot again: she rides or hops. Switch apps: she comes out at full size.
- [ ] **Step 2:** Chrome/VS Code: ask Lala to restart them (accessibility is read at start). Check one page with headings and pictures. If they still report nothing, ask Lala before adding `--force-renderer-accessibility` to their launchers.
- [ ] **Step 3:** `FEATURES.md` (her going into apps, which apps work, the fallback), `IMPROVEMENTS.md`, `CLAUDE.md` (the helper runs on system Python). Full `pytest` and `node --test ui/avatar/*.test.mjs` pass.
