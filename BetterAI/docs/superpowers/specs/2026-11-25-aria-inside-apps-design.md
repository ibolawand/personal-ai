# Aria Inside the Apps — Design

Status: design, waiting for Lala's OK (2026-11-25). Replaces the overlay-on-flat-lines part of
`2026-11-25-aria-room-integration-design.md` (Gemini's). Spans `BetterAI/` and `../../MyNotion`.

## Why

Lala doesn't like the quality of Gemini's MyNotion integration: Aria doesn't feel like she is *in* the room. She is
the desktop overlay standing on a few flat lines MyNotion reports ("the shelf top is at y=260"), with her own camera
and light, no depth, no shadow, refreshed every 4.5 s and gone when MyNotion loses focus. Lala wants more than
MyNotion: Aria should feel like she is inside **whatever app is being used**, as if she went into it.

Success: Lala looks at her and thinks "she's in there", not "a sticker on top of the window". This fits the
project's values: detailed animation > aliveness > human > useful.

## Goals

1. **MyNotion: she is really in the 3D room.** Drawn by MyNotion's own three.js scene: same camera, light, toon
   shading, shadows; she sits on the desk, the shelf boards, between books, half hidden behind things, and walks
   between them with real paths.
2. **Every other app: she goes in and lives on the content.** She steps into the window, becomes small, and moves on
   what the app shows: sits on a heading, leans on an image, ducks behind a picture, walks along a tab bar or toolbar.
   She stays clipped to the window, peeking past its frame.
3. **She matches the light** of what's behind her (dark editor → dim and cool, bright page → lit) and casts a soft
   contact shadow onto the surface she's on.
4. **She keeps up.** Scroll the page and she rides with the heading she sits on (or hops off when it leaves the
   view); move or close the window and she reacts at once, not seconds later.

## Non-goals

- Drawing inside other apps' windows (impossible; everything outside MyNotion is the overlay).
- Wayland (the overlay and window reading are X11 only, as today).
- Making apps without accessibility info work as well: they fall back to today's window-top seats.
- New room gadgets. Gemini's lamp / radio / piano / cat / pinboard actions are kept or dropped per Lala (open
  question below), not extended.

## Anti-goals (a failure even if it works)

- Her feet floating above or sinking into text, or her popping between surfaces: worse than today's simple seats.
- Visible jitter when a page re-lays out, or a flash when she goes in or out of a window.
- Noticeable CPU/GPU cost or input lag in the app she's in (accessibility walks can be slow; screen sampling too).
- Anything read from the screen or apps being stored or sent. It's used for that frame only, like the camera.

## Constraints from the project

- Decide in code, not the model. Every "where can she sit / when does she go in" is a plain, tested function.
- Animation the game-dev way: mocap clips + IK / foot locking / warping onto the surface, not sine tuning.
- The avatar page is `ui/avatar/` (three.js + three-vrm, `vrmrig.mjs`, `motions.mjs`, clips in `motions/`, model
  `aria_new.vrm`); MyNotion already ships three 0.187 and toon materials in `bookshelf/`.
- AT-SPI works on this machine from system Python (`/usr/bin/python3`, gi available, 34 apps on the bus); the venv
  has no `gi` (no system site packages). `org.gnome.desktop.interface toolkit-accessibility` is currently `false`.
- Socket protocol `ui/app_bridge.py`, one JSON object per line.

## Approaches considered

1. **Overlay everywhere, including MyNotion (Gemini's way, polished).** Cheapest; can never match MyNotion's camera,
   light or depth, can't put her between books. Rejected: it's exactly what Lala doesn't like.
2. **In-scene for MyNotion + overlay that goes into every other app.** MyNotion draws her itself; Aria's brain drives
   her over the socket. Other apps get the overlay, made convincing with app layout, clipping, light and shadow.
   **Picked** — the only way MyNotion truly feels like a room, and the most that's possible elsewhere.
3. For other apps, two ways to "be inside": **(a) small, walking on the content** vs **(b) normal size behind the
   window like a glass box.** **Picked (a)** (Claude's suggestion, Lala agreed): it's what "she's inside it" feels
   like; it depends on how well each app reports its layout (browsers and GTK good, some apps poor → fallback).

## Design

### Part 1 — MyNotion: Aria in the 3D room

- **Her body in MyNotion's scene.** MyNotion loads the same VRM and clips and uses the same rig code as the overlay
  (`vrmrig.mjs`, `motions.mjs`, and what they need). These files are shared, not forked: one copy in `ui/avatar/`,
  brought into MyNotion's assets by a script/build step, so a fix to her body lands in both. She is lit by the room's
  lights, uses its toon look and outline, casts and receives shadows.
- **The room tells her where she can be.** `shelf-scene.ts` authors her places: desk top, each shelf board (free
  stretches between books), the chair, the windowsill, the floor; each with a sit/stand pose, height, facing and
  what can hide her. A walk graph links them (floor paths, a hop up onto the desk, a climb to a shelf). Places come
  from the real geometry so they follow when books are added or moved.
- **Behaviour in the room** (decided in code, MyNotion side): she picks a place near what you're doing (near the open
  book, by the desk when you write, a shelf when idle), walks there with the walk clip and foot locking, sits with
  the sitting clips warped to the surface height. Books and notes react to her (a book tilts when she leans on it).
- **Aria still decides what she says and feels.** Her state (awake / thinking / talking / mood / lip sync / looking
  at you) comes from Aria over the socket as a **push subscription** (MyNotion opens one long-lived connection,
  `{"type":"subscribe"}`; Aria sends events when they happen). This replaces the 4.5 s poll for everything.
- **Hand-over with the overlay.** When MyNotion's room is in front and visible, the overlay walks her to the
  MyNotion window and she "steps in": the overlay hides her, the room shows her entering. When you leave MyNotion
  (other app in front, minimized, closed) she steps back out onto the desktop. Not tied to keyboard focus: talking to
  Aria by voice while looking at MyNotion keeps her in the room.

### Part 2 — Every other app: going inside

- **Reading the app's layout.** A small helper process run with `/usr/bin/python3` (`tools/` or `ui/`, AT-SPI via
  gi), started by the overlay, reads the front window's accessible tree and prints JSON lines: element kind
  (heading, paragraph, image, toolbar, tab, button, text line), screen rect, visible or not. Bounded: depth and count
  caps, time budget per walk, re-read on focus change, scroll and layout events (AT-SPI events), not on a fast poll.
  No text content leaves the helper except a kind and a rect.
- **Deciding where she can be (pure function, tested).** From the elements: ledges (tops of headings, image tops,
  paragraph blocks, toolbar/tab bar tops) long enough for her, hideouts (images she can duck behind), and her scale
  inside this app (from the text line height, so she's "a few lines tall"). Same idea as `desktop_windows.seats()`.
- **Going in / out.** Rules in code: she goes in when an app has been in front a while and has usable ledges; she
  walks to the window edge, steps in, shrinks smoothly to the app scale. Inside she's clipped to the window's content
  rect (extend today's `setCover` to a clip rect) and peeks out past the frame at times. She comes out when the window
  moves a lot, closes, goes behind another, or nothing usable is left in view.
- **Riding the content.** Scroll / layout events move her ledge; she stays on it (feet locked to it) while it's in
  view and hops to another or out when it leaves.
- **Fallback.** No accessibility info → today's behaviour (window tops, peeking).

### Part 3 — Light and contact shadow (overlay)

- Sample a small, downscaled patch of the screen behind her box a few times a second (X11), average colour and
  brightness, smooth over time, and feed the page: ambient/hemisphere tint, rim light colour, overall exposure.
  Never stored.
- A soft contact shadow under her feet on the surface she stands/sits on, drawn by the avatar page into her box.
- MyNotion doesn't need this: its own lights do it.

### Fix list from Gemini's version (kept regardless)

- Props put on whatever surface she sits on instead of their own (`ui/overlay.py:1104`).
- "click 'Type'" in her reply to a book click (`main.py:1511`).
- Scene cleared on focus loss; 4.5 s lag (replaced by the subscription).

## Order

1. Part 1 (MyNotion in-room) — the app Lala complained about; proves her body works outside the overlay page.
2. Part 2 (going into other apps), browsers and GTK apps first.
3. Part 3 (light and shadow).

Each part is checked by eye with screenshots (`tools/shot.py`, `tools/avatar_look.py`); tests cover the decisions
(places, walk graph, ledges, go-in rules, scale), not the picture.

## Decided by Lala (2026-11-25)

- Design approved.
- **Accessibility gets turned on** for Part 2: `toolkit-accessibility` → true, and Chromium/Electron apps
  (VS Code, Discord, Chrome) forced on. Firefox follows the setting.
- **Gemini's room gadgets stay** (lamp, radio, piano, pet the cat, fan the notes, weather + reminder pins). In Part 1
  she uses them with her own body in the room (walks to the lamp, sits at the piano) instead of them just switching.

## Left to the builder

- Exactly which `ui/avatar/` modules MyNotion needs and how they're shared (script vs build step).
- Place authoring details in `shelf-scene.ts`, walk graph shape, timings, caps and thresholds.
- The subscription's event list (derived from what the overlay page already receives: state, mood, talk level,
  look, body).
