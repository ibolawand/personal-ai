# Autonomous improvements

A log of the improvements I made on my own, one at a time: each one built, tested (`pytest` plus a check with the
real model where it matters) and committed separately. The full feature overview is in [FEATURES.md](FEATURES.md).

| # | Improvement | What it does | Tests |
|---|---|---|---|
| 1 | **Weather** | "Do I need a jacket tomorrow?", "weather in Berlin", "I live in Vienna"; one line in the morning briefing. Open-Meteo, no API key. Clothing advice is decided in code, because the model called 3–9 °C "mild, no jacket needed". | `tests/test_weather.py` |
| 2 | **Undo** | "Undo that" takes back Aria's last change to notes, lists, events or reminders, also confirmed deletes. Snapshot before/after each change, so it puts back exactly what changed. | `tests/test_undo.py` |
| 3 | **Calendar clash warnings** | Adding or moving an event that overlaps another one: "Heads up: that overlaps with Meeting at 15:00." | `tests/test_notion.py` |
| 4 | **Calculator, bill splitter, unit converter** | Exact maths instead of guesses. The model first split a bill wrong (tip only, 4.37 each), so bill splitting got its own tool with the formula in code (33.50 each). Safe parser, no `eval`. | `tests/test_calc.py` |
| 5 | **Reminder card** | A reminder or timer going off shows a card with Snooze 5 min / 10 min / Done. | `tests/test_conversation.py` |
| 6 | **Remembering conversations** | "What did we talk about yesterday?", "when did I mention Packet Tracer?" search her message history, now 3000 messages instead of 200. Past days ("monday", "3 days ago") get their own parser, since the calendar's only looks ahead. | `tests/test_recall.py` |
| 7 | **Self-check** | "Are your systems okay?" checks models, MyNotion, Spotify, camera, mic, voice, weather, search and the file index, with fixes; also logged at startup. Prompted by the vision model having been missing unnoticed. | `tests/test_health.py` |
| 8 | **Quick capture (Ctrl+Alt+N)** | Type a line, it's filed on a list, in the calendar, as a reminder or in the Inbox, with a bubble and no conversation. Ideas and links go to the Inbox in code (the model once put an idea on the to-do list); nothing typed is lost. Needs `./install_desktop.sh` once for the shortcut. | `tests/test_conversation.py` |
| 9 | **Birthdays & special days** | Birthdays/anniversaries become yearly all-day events by themselves, get a heads-up at 09:00 the day before, and the briefing counts down to them. Before, they were one-off events and all-day events never got any heads-up. | `tests/test_notion.py` |
| 10 | **Text box history** | ↑ / ↓ in the text box bring back earlier messages, like a terminal. Also the first overlay tests (rendered off-screen): history, quick capture mode, ticking a card checkbox. | `tests/test_overlay.py` |
| 11 | **Weekly recap** | The Sunday review ends with the week's focus time and top tasks before what's coming up. | `tests/test_conversation.py` |
| 12 | **Pronunciation fixes** | Checked Kokoro's phonemes: "C#" lost its "#", "MyNotion" was "mi-NO-tion", "VS Code" was "viz code", "km" was "K M". A pronunciation list fixes these and spells out units, °C, € and "e.g.". | `tests/test_conversation.py` |
| 13 | **Low battery warning** | On battery at 15% and 7%, Aria tells you to plug in, once per level; resets when charging. | `tests/test_battery.py` |
| 14 | **Tool routing + no fake actions** | All 78 tool descriptions used 5,487 of 8,192 context tokens per turn; now each message gets only the relevant groups (1,278 tokens for small talk), with a retry using all tools if she says she can't. Testing it revealed a regression from the personality change: she *said* "I'll turn the volume down" without doing it. Fixed by putting the tool rules first, correcting an example, and retrying commands whose reply claims an action without a tool call. 16/16 everyday commands correct, personality unchanged. | `tests/test_routing.py` |
| 15 | **Real-model checks** | Opt-in `pytest -m model` (ARIA_MODEL_TESTS=1): 15 commands must call the right tool and 3 small-talk lines must sound like a friend. 18/18 in 4 of 5 runs; the claim check now also catches "lowering it now"-style replies. | `tests/test_model.py` |
| 16 | **Checking Wi-Fi without switching it** | "Is Wi-Fi on?" used to call `set_wifi` (which switches it). A read-only `network_status` now answers: network name, Bluetooth and connected devices. Added to the real-model checks: 19/19. | `tests/test_laptop_files_web.py`, `tests/test_model.py` |

## Things I noticed along the way

- **The personality change had quietly broken some commands.** Aria said "I'll turn the volume down" without doing
  it. The new real-model checks (#15) caught it, and #14 fixed it. Run `ARIA_MODEL_TESTS=1 .venv/bin/python -m pytest -m model`
  after changing her instructions.
- **Tool descriptions filled two thirds of the model's context** on every turn. Routing (#14) brings that down to
  1,300–2,300 tokens.
- **Kokoro mispronounced** "C#", "MyNotion" and "VS Code". I could only check this through its phonemes, not by
  listening, so tell me if something still sounds wrong.

## Left for later (they need you)

- **Spotify likes and playlists** ("like this song", "add to my study playlist"): need extra Spotify permissions,
  so you'd have to log in to Spotify again once.
- **Search in MyNotion**: done (Ctrl+P in MyNotion's sidebar).
- **German**: Whisper could understand it, but Kokoro has no German voice, so Aria would answer in English.
- **Pushing to GitHub**: blocked for me. Run `git push origin main` in both repos when you want it online.
- **The new shortcut** (Ctrl+Alt+N): run `./install_desktop.sh` once to register it.
- **Weather**: tell Aria once where you live ("I live in Vienna").

## Numbers

- Tests: 215 fast ones (~14 s) + 19 opt-in real-model checks (~40 s).
- Tool prompt per turn: 5,487 → 1,278 tokens (small talk) / 2,297 (lists).
- Screen look: never worked (model missing) → ~9 s.

## Night run with Codex (2026-11-18)

Built on my own with Codex as the ideas partner and reviewer (Codex ran read-only and never wrote files). Ranked by
what you value: detailed animation, how alive she feels, how human, how useful. Nothing here is committed.

| # | Improvement | What it does | What Codex did | Tests |
|---|---|---|---|---|
| 1 | **Tucking her hair behind her ear** | A new idle gesture (also on a window): head tips first, elbow-led reach, fingertips sweep from temple to behind her ear while her head leans into her hand, a small smile, elbow drops first, fingers relax last. Arm fitted on her model by measuring fingertips against her head. | Picked it as the top idea and set the timing; the review caught a glance that went up instead of down, and that the head's anticipation was hidden behind the arm's blend weight (now gestures can lead with some bones: `weights`). | `logic.test.mjs` (tucking her hair…) |
| 2 | **She has weight when you drag her** | Picked up: legs hang loose, toes down, arms out for balance; dragged sideways her legs trail and her back counter-leans, swinging through on a turn and settling when you stop; put down, her knees give. | Proposed it (second pick) with the timing; the review caught that the swing went the wrong way (feet led the push), that a lost mouse release would leave her carried forever, a crouch in mid-air when grabbed again right after a drop, and a stroll that kept walking while she dangled. All fixed. | `logic.test.mjs` (carried: …), `tests/test_avatar.py` (drag, lost release) |
| 3 | **Tired late at night, and nodding off** | From 22:00 heavier lids, slower blinks, slower idle and breath, more yawns; now and then she nods off and starts awake (chest, neck, head, eyes wide, two blinks, a sheepish smile). | Narrowed my bigger idea to this first version (one rare doze, idle only, long cooldown, recovery from the chest up). The review caught that the doze replaced her sitting pose instead of adding to it (now gestures can add on top: `adds`) and that her usual blinks could hide the wake-up (now the doze owns her blinks). | `logic.test.mjs` (tired…, nodding off…) |
| 4 | **An almost-sneeze** | Rare idle moment: chin up, eyes squint, a cupped hand over her nose, two breaths in, a frozen beat... nothing; relief, the elbow drops first, fingers open last. | Proposed it with the beat-by-beat timing (stillness, second inhale, uncertain hold, relaxed release). The review found that made-up names sent to `act()` would pile up in the cooldown record; fixed. | `logic.test.mjs` (an almost-sneeze…) |
| 5 | **Crossing her ankles on a window** | On an ordinary window edge her swing dies away, one knee lifts to clear, the foot crosses in front of the other ankle, a rest with a toe wiggle, then back to swinging. | Proposed it (fifth pick) with the clearance lift and trailing toes, and scoped it to ordinary edges. The review caught that a crossing kept going through a hop down or a lost seat; now one rule (`crossFits`) both refuses and fades it. | `logic.test.mjs` (crossing her ankles…) |

**Ideas we dropped:** humming/swaying silently (Codex: without sound it's only a sway, which `rock` and the idle
sway already cover); noticing the cursor near her (mostly exists: her eyes and head already follow the mouse);
heel taps on the window (a variation of the leg swing, needs contact fitting); a startle when a window opens next to
her (good, but the overlay doesn't yet tell her about new windows nearby; a later idea).

## Second run with Codex (2026-11-18, afternoon)

Same setup as the night run: Codex proposed and reviewed read-only, Claude built. This time Codex steered away from
more one-off fidgets toward her reacting to what really happens. Nothing here is committed.

| # | Improvement | What it does | What Codex did | Tests |
|---|---|---|---|---|
| 1 | **Breaking off a fidget in order** | Interrupted mid-fidget, she no longer fades everything at once: eyes to you at once, head and neck, then chest; arms from the shoulder out, fingers last; a hand at her face comes away first; a doze wakes from the chest up. She lets go of the pose she was in (the gesture's clock stops at the cut). | Top pick, with the timing. Seen by eye: with the elbow opening well before the arm dropped she held a straight arm out sideways, so the two now overlap. | `logic.test.mjs` (broken off…, woken from a doze…) |
| 2 | **A window beside her makes her flinch** | An app window opened or moved right beside her while she stands still: eyes there with a blink, near shoulder up, chest back and away, forearm up, then she looks it over and relaxes with a small smile. At most every 20 s; her own walking doesn't count. | Revived its dropped idea with a tight scope. The review caught that her body leaned *toward* the window (sign of the tilt) and that a window moved across her to the other side was missed. | `logic.test.mjs` (a window come up beside her…), `tests/test_desktop_windows.py` |
| 3 | **Watching you type** | With the text box open each key brings her eyes, then her head, down to the box and she leans in; 1.5 s after your last key she looks back at you; in a long pause one glance aside. She's told only that a key was typed. | Proposed it with the timing and the "empty box isn't typing" rule. | `logic.test.mjs` (typing to her…) |
| 4 | **Listening nods at your pauses** | Instead of a nod on a 7.7 s clock: one small dip (or, every other time, a tilt) when you pause after saying something, at most every 7 s. | Proposed it. The review caught that each new turn forgot the last nod, so quick back-and-forth got a nod every turn and never the tilt. | `presence.test.mjs` (listening…, between turns…) |
| 5 | **Getting into music and noticing it stop** | Head joins after a second of beat, shoulders (leading her head by 80 ms) and body after; fuller and lighter over a 12 s phrase; a song she was into stopping gets a puzzled "huh?" tilt. | Proposed it. The review caught that the "huh?" also played when the music came back during a walk, or on top of walking, carrying or a duet. | `logic.test.mjs` (getting into music…) |

**Left open:** the built-in figure has no shoulder bones, so the shoulder parts of #2, #4 and #5 only show on the VRM
(Codex's review point; she normally runs as the VRM). Seen by eye: #1, #2 and #3. Not seen: #4 needs a real
microphone, and in the film for #5 she went for an idle walk mid-song. Tell me how they feel.

## Third run with Codex (2026-11-18, evening)

Same setup: Codex proposed and reviewed read-only, Claude built. Nothing here is committed.

| # | Improvement | What it does | What Codex did | Tests |
|---|---|---|---|---|
| 1 | **Gestures for a whole thought** | Speaking, her arm makes one point per phrase around a stressed vowel (upper arm first, elbow after, a beat on the vowel, held to the phrase end, wrist let go last), replacing an arm offer on a 6.8 s clock. Decided from her voice's timeline, never from meaning. | Top pick, with the timing. The review caught that the last gesture vanished when the timeline ended, that a new gesture could pop up during the last one's release, and that it kept going while she was carried. | `logic.test.mjs` (speaking…, one hand lets go…) |
| 2 | **Trying to catch the mouse pointer** | The pointer still beside her within reach: eyes on it, an IK reach that stops just short with her index finger out and a small smile; if it moves away her hand follows a split second, a moment's surprise, and she lets go. Once per visit, every 90 s at most. | Proposed it. The review caught that measuring her arm overwrote where her hand had gone, so the hand dropped instead of letting go over a second. | `logic.test.mjs` (the pointer…), `tests/test_avatar.py` |
| 3 | **Brushing a speck off her sleeve** | Rare (8 min), standing: looks at a forearm, lifts it, the other hand brushes along the sleeve twice (long, lift, short) by IK on her own arm, arms down in order, head last. | Proposed it with beat-by-beat timing. | `logic.test.mjs` (brushing…) |
| 4 | **A breath after a longer walk** | After a walk of 4 s or more she finished: one fuller breath (chest, spine, head), a slow breath out, her own breathing quiet meanwhile. | Proposed it (small). The review caught that it went on under a gesture, the piano or being carried. | `logic.test.mjs` (after a longer walk…) |
| 5 | **When you click her** | A blink, a little give backward with her head trailing, forward a touch, a head tilt (0.8 s); a drag doesn't count, repeated clicks don't make her bounce. | Proposed it (small) with the event rules (click only, never replayed). | `logic.test.mjs` (clicked…), `tests/test_avatar.py`, `tests/test_overlay.py` |

**Seen by eye:** #1 (small, readable), #2 (reach, finger, smile) and #3 (reads as brushing). **Not seen:** #4 is too subtle
for stills, and #5 and the pointer escape only by numbers. Tell me how they feel.


## Fourth run, built by Codex (2026-11-18, night)

Three additions, chosen and implemented autonomously under the owner's authorization. Nothing committed.
Existing neck easing and quiet glances were also checked so these do not repeat them.

| # | Improvement | What it does | Tests |
|---|---|---|---|
| 1 | **Spreading her fingers** | Looks down, lifts one hand in stages, turns the wrist, fans index through little finger with the thumb last, holds, curls back and lowers the arm with the wrist trailing. Standing only, after 25 s quiet, at most every 4 min. | `logic.test.mjs`: part order, finger order, hold and return, picker thresholds/history/cooldown, mirrored motion, continuity at 30/60/144 Hz, interruption and posture gates. |
| 2 | **Easing an ankle on a window** | Quiets the swing, lifts one shin, makes two ankle circles (second smaller), relaxes the foot before lowering the shin, returns to swinging. Ordinary edges only, after 25 s seated, at most every 3 min. Hips and thighs stay seated. | `logic.test.mjs`: clearance before rotation, two circles, smaller second circle, foot before shin release, seat/corner/panel gates, cooldown, continuity and cancellation. |
| 3 | **Letting a long thought go** | After at least 6 s thinking and the end of her answer: gentle eye closure, chin dip, softened shoulders, head following through past level, eyes open and a small smile, wrists last. Only at an idle ending; busy endings are discarded, new input clears the pending reaction, long answers expire it, 60 s cooldown across turns. | `logic.test.mjs`: duration threshold, speech deferral, expiry, busy discard, no replay, reset and cooldown across turns at three frame rates, movement order, continuity and cancellation. |

**Implementation:** `logic.mjs`: `GESTURES`, `FIDGETS`, `IDLE`, `PERCHED_FIDGETS`, `chooseIdle`,
`gesture`, new `detailFits` and `thoughtStep`. `avatar.js`: `move` feeds the thought tracker and eligibility gate,
`start` checks physical eligibility; ordinary `cutShort` handles release. No Python changes. Eight new Node tests,
including a real built-in figure smoke test through both sides of all three gestures: missing shoulders, fingers
and feet never throw or produce invalid transforms. The ankle test applies the actual seated base pose.

**Validation:** `node --test ui/avatar/logic.test.mjs ui/avatar/presence.test.mjs ui/avatar/claudelogic.test.mjs`
passes. `avatar.js` also passes the module syntax check. The required `.venv/bin/python -m pytest -q` was attempted:
collection stopped with 19 X11 connection errors (`Operation not permitted`). A second run with
`PYSTRAY_BACKEND=dummy QT_QPA_PLATFORM=offscreen` reached the end, but the app-bridge tests failed because the
sandbox denies binding Unix sockets. This is not a passing full Python suite; it needs a rerun outside this sandbox.

**Not checked by eye:** I cannot watch her move here. The VRM's palm orientation and finger silhouette, the ankle
circles' clearance from the ledge/skirt, and the subtle thought release's pacing need visual review. The built-in
figure has neither individual fingers nor foot bones: only the supporting arm/wrist or shin movement is visible.
No VRM mesh/contact fitting was performed. Use these commands from the project folder (add `--figure` for the
built-in figure; use `:-1` instead of `:1` for the other side):

```bash
.venv/bin/python tools/avatar_look.py fourth-fingers 'window.aria.setState("idle");window.aria.act("fingerFan:1")|3500|' '|3800|fingers*32'
.venv/bin/python tools/avatar_look.py fourth-ankle --seat 1050,380,420,620 'window.aria.setState("idle");window.aria.act("perch")|3500|' 'window.aria.act("ankleEase:1")|7500|' '|7800|ankle*34'
.venv/bin/python tools/avatar_look.py fourth-thought 'window.aria.setState("thinking")|3500|' 'window.aria.setState("speaking")|10500|' 'window.aria.setState("idle")|12500|' '|12500|release*20'
```

For the ankle preview, choose seat coordinates within your display and let her finish reaching the edge before
starting the gesture. To preview just the thought motion without its trigger, use
`window.aria.setState("idle");window.aria.act("thoughtRelease:1")` at 3500 ms. Check interruptions during the hold
as well as natural endings; numbers establish continuity, not how comfortable a movement looks.

## Refinement pass (2026-11-18, late)

- Fixed entry sequencing separately from `armRelease`: upper arm leads elbow by 0.12 s in tuckHair, brace, almostSneeze, checkWrist and the sleeve pose; brushing and pointer IK use forward `armEntry` weights, while fingerFan and phraseGesture retain their existing delayed elbows. Lowered brushSleeve's receiving upper arm to [-0.35, -0.35, -1.25] rad and elbow to 1.35 rad, with `above` at 0.025–0.05 m; mirrored entry/exit geometry tests keep the target below chest height.
- Moved fingerFan away from the face: upper arm [-0.9, -0.35, -0.85] rad, elbow 1.8 rad, inward wrist -0.4 rad; preserved eyes/head/arm/wrist/sequential-finger timing. A representative 30/25 cm articulated arm places the wrist 32 cm forward of the shoulder and 11 cm above it; angle and mirrored geometry regressions pass with all three requested Node suites (owner-VRM visual confirmation still needed).

- Added `armRelease`: upper arm down first, elbow held until at least 60% lowered, wrist and fingers last. Used by hair tuck, brace, almost-sneeze, wrist check, sleeve brush (both arms, including IK), finger fan, phrase gestures and interruption. Face-level interruptions clear forward 0.1 rad before dropping.
- Brought the hair tuck forward with soft sweeping fingers; brace now folds protectively across her chest (1.9 rad elbow); sneeze lifts the chin 0.18 then 0.25 rad with both shoulders and keeps the sleeve below her eyes. Sleeve brushing folds the receiving arm across her stomach (1.75 rad elbow); finger fanning sits forward with the palm inward.
- Made clicks visible: 0.07 rad chest recoil, 0.06 head trail, 0.05 shoulder hitch, surprise then smile and a curious lean/tilt. Thought release now drops shoulders 0.06, settles chest 0.04 and tilts the head 0.05 rad, with a longer smile.
- Speaking brings the upper arm forward 0.35 rad with 0.9 extra elbow bend, sequentially opening fingers, a turning palm and a 0.2 rad vowel beat. The renderer applies returned `bones`, `hands` and tap `face` values.
- Pointer catching reaches farther forward with a lower elbow and passes a normalized wrist-to-pointer direction to IK. Typing eyes move right 0.015 per key (maximum 0.25), resetting after 0.6 s without a key.
- Updated timing/API assertions and added regressions for release order, mirrored face clearance, pose bounds, breath peaks, expressions, finger sequencing, typing reset, pointer direction and IK bend retention. The three requested Node suites pass. Visual filming was attempted on the owner's VRM but unavailable: desktop Qt cannot connect to display :0; offscreen Qt/WebEngine fails OpenGL/context and sandbox startup. These revised poses still need visual review on that model.

## Refinement pass 2 (2026-11-19, Codex, completed after resuming)

Codex filmed about 20 behaviours on the VRM (sheets in the session scratchpad, `codexrefine/`) and judged them itself.
Left unchanged because they read well: crossing ankles, ankle circles on a window, being carried, tuckHair,
almostSneeze, doze, brushSleeve, thoughtRelease. Changed: **fingerFan** (measured: wrist lower and further out, about
y 0.64 / x 0.11 instead of 0.705 / 0.056, most of the palm's roll from the forearm, so the spread fingers read beside
her chest and the hand closes before the arm lowers) and **brace** (the hand fitted below her mouth, elbow 1.7 instead
of 1.9). Tests pinning both were added.

**Completed on resuming:** filmed and inspected all four remaining behaviours on the owner VRM, then repeated
with fixed animation intervals (`aria.pause` / `aria.advance`, page snapshots) to avoid repeated desktop captures.
No further movement changes were justified:
- **Music:** twelve beat reports one second apart at 120 BPM, engaged throughout. The head joins first, shoulders
  and body follow without a pop; the small sway supports the nod. After reports expire the bob fades and the
  brief upward/sideways puzzled tilt reads clearly, then settles. Kept `grooveStep`, `bobMotion`, `afterMusic`.
- **Listening:** two-second bouts at mic level 0.05, then 0.005, eight seconds apart. The first pause gets a small
  dip with a trailing neck/shoulders; the next gets a restrained tilt. Kept `listenStep` / `listenNod`. The preview
  must also supply the mic prop: `setState("listening")` alone correctly stays idle when the mic is closed.
- **Typing:** filmed repeated keys and the pause, including a face close-up. The small eye steps and return to
  the start read as a saccade; the gaze/head return and later aside are comfortable. Kept `typingEyeStep`,
  `typingKeyCount`, `typingAttention`.
- **After a walk:** filmed `act("trip")` with room for a 4.145 s route, then the full 2.8 s recovery. The chest opens,
  chin follows and arms soften before she returns to ordinary breathing; mild rather than panting. Kept
  `settles` / `settleBreath`. Do not set engagement for this preview: it cancels the breath.

**Evidence refreshed on 2026-11-20:** re-filmed and inspected all four behaviours because the earlier scratchpad
was unavailable. Final frames and contact sheets are in `/home/lala/.cache/aria-codex/films/{music,listen,typing,trip}-confirm/`.
`film_remaining.py` in that folder's parent reproduces them from the project directory; `README.txt` describes
the inputs. These previews pause the page and advance one animation clock explicitly, disabling the filming
helper's additional locked-screen catch-up only in the preview subprocess. The preliminary folders without
`-confirm` are not timing evidence. Listening uses `setProps([{kind:"mic"}])`; the trip temporarily fixes its
random route choice to 0.99, producing a 4.145 s walk followed by the full recovery.

No further movement changes were justified, so no new motion rules or tests were added. Existing regressions
cover music sequencing and interruption, listening thresholds/cooldown, typing steps/reset, and breath order,
bounds and eligibility. `FEATURES.md` still describes these retained behaviours accurately. Both required
commands passed again: `.venv/bin/python -m pytest -q` and `node --test ui/avatar/*.test.mjs` (159 Node tests).
Visual checks used scripted inputs, not a live microphone or music source.
Aria was restarted and verified afterwards: PID 245509, started 2026-11-20 03:18:47 local time;
the fresh log confirms Kokoro ready, 106 tools and MyNotion's app bridge, with no startup traceback.

## Round 8 refinement pass (2026-11-22)

Audited and hardened existing non-avatar features across reminders, MyNotion, memory sync, Spotify, Arduino LEDs,
Home Assistant, laptop/files/web, mail, WebUntis, Telegram, weather, calculator, focus, study/quiz/dictation,
emotion, TTS/STT, camera awareness, BigModel/duet and tool routing (all pinned in `tests/test_round8_fixes.py`).

Key fixes:
- **Arduino LED deadlock:** switched `ArduinoLEDController._lock` to `RLock` (serial write errors used to deadlock in `_mark_disconnected`), clamped RGB and validated effect names.
- **Reminders & Undo:** one-off weekday reminders (`day="monday"`) no longer turn into weekly repeats; zero/negative/non-numeric durations and snoozing a `focusbreak` are refused; `cancel_reminder`, `snooze_reminder` and `mail_todo` now record Undo snapshots.
- **MyNotion & Recall:** `restore_note` uses `past_day` (so past weekdays and `"3 days ago"` find older backups instead of clamping to today); leap-day `"29 feb"` works in `parse_day`/`past_day`; multi-weekday all-day events omit the 15-min reminder and keep clash warnings; `move_event` requires a new date or time; `MemoryNote.forget`/`clean_up` sync user edits first.
- **Weather & Calc:** `"day after tomorrow"` is checked before `"tomorrow"`, null precipitation and missing country are handled, and `set_home_city` clears the rain cache; `Calc` only turns `x` between numbers into `*`, handles `OverflowError`/empty input, rejects `bool`, and accepts comma decimals in `split_bill`.
- **Tool routing & phone mode:** `ToolEngine.schemas` respects `phone()` mode and unplugged Arduino so fallback retries never leak desktop/LED tools; German music words (`musik`, `klavier*`, `lied*`) route the music group; `ASKS_FACT_RE` matches maths expressions (so `"what's 17% of 2340"` is no longer blocked as small talk); unknown phone charging state omits `"and not charging"`.
- **Mail, Untis, Telegram, Spotify, Laptop/Files/Web:** string booleans (`"false"`) work in `read_mail`/`mark_mail_read`; empty recipient/search/gist and LLM `"Error: ..."` drafts are rejected; `Untis` and `HomeAssistantController` read env vars at init (and `main.py` loads `Engines/.env` before imports); `Untis.upcoming_tests` excludes past exams; `Telegram` checks `ok: false` and HTTP errors; `Spotify` wraps all controls in `@friendly_errors`, filters `None` playlist/track entries, clamps volume, and handles ads (`item=None`); `LaptopEngine` validates volume numbers, handles `None` volume, unescapes colons in SSIDs, and tolerates already-closed windows.
- **Camera, Voice, Emotion, Study, Duet:** `learn_my_face` respects camera-off/school hours; `_on_unknown_user` clears `_gone_since`; `CameraSense.camera_note` omits `"just came back"` if out of view again; `AriaVision` picks the largest face consistently; `EmotionEngine` uses whole-word matching (no false hits on `"whatever"` or `"shut down"`); `voice_engine._say_date` validates month/day; `STTEngine.has_voice` guards empty audio; `Quiz` tolerates non-dict items and fixes `"1 word."`; `Dictation` refuses to save empty filler-only transcripts; `DuetCoordinator` remembers lines when Claude stops on round 2+; `BeatReader._close` reaps `parec` and `Aria.shutdown` stops `beat`.

## Round 9 daily-use reliability & speed pass (2026-11-22)

Targeted the eight daily-use issues measured from Aria's local diagnostics over 14 days (pinned in `tests/test_round9_fixes.py`):

- **Voice reply speed (target < 2.5 s typical):**
  - Adaptive end-of-speech waiting (`adaptive_silence_s` in `speech_to_text.py`): crisp 0.5–2.5 s utterances end after `0.75 s` of silence instead of a fixed `1.2 s` (-0.45 s), while brief starts (`<0.5 s` -> `0.95 s`), mid-sentence pauses, long utterances and dictation (`2.2 s`) keep full breathing room; actual waited silence is logged in `Diagnostics.timing`.
  - Early first-clause streaming (`SentenceStreamer` in `main.py` emits a safe ≥22-char / ≥4-word opening clause on `,`/`;`/`—`/`:` while the LLM is still streaming, without breaking `CHAT_SENTENCES`, offers, repeats or retries; single-sentence replies also flush before bubble output) plus `FIRST_CHUNK_MIN = 36` in `Engines/voice_engine.py`, `torch.inference_mode()`, tuned Kokoro CPU threads (`6` on 12+-thread CPUs: ~20% faster in local benchmark, `0.37 s` for a 24-char clause vs `0.83–1.64 s` for full sentences), cached Butterworth polish filters, and skipping redundant `detect_language` when addressed by name. `Diagnostics.timing` / `report` now also record `tts_first` ("first voice").
- **False wake-ups:** raised `hey Aria` default verified threshold (`0.5 -> 0.65`) and `HEARD_NOTHING_WAKE` (`0.6 -> 0.78`), added a cheap pre-Whisper CPU gate (`passes_pre_gate` + `peak_window_rms` in `wakeworddetector.py`) requiring either a strong peak (`>= 0.85`) or `>= 2` elevated 80 ms frames plus real speech energy (`>= 0.006`), added a `1.5 s` post-reject cooldown, and required `>= 3` voiced Silero VAD frames (~96 ms) in `STTEngine.has_voice`.
- **GPU memory & STT recovery:** switched Whisper CUDA default from `int8_float16` to lighter `int8` (`STT_COMPUTE_TYPE`, with automatic fallback) and lowered `beam_size` to `2` (`1` for wake checks). On CUDA OOM, STT clears cache and uses CPU for a `60 s` cooldown before retrying GPU; on a lost GPU, STT moves to CPU and automatically reloads onto GPU after `300 s` once `>= 1200 MB` free VRAM is available.
- **Test prep `JSONDecodeError`:** added a thread lock (`RLock`) to `Engines/Untis.py`, cleared stale redirect cookies (`_reset_session`) before every login/retry, set `Accept: application/json`, retried `_rpc` once on non-JSON HTML responses, validated JSON object shapes, made `TestPrep.set_notebook` and `Quiz` state writes atomic (`os.replace`), and guarded non-dict `quiz.json` payloads.
- **Wasted all-tools retries & routing:** added `looks_like_missing_tool` / `is_banter_or_nature` in `main.py` so banter, idioms ("I can't blame you"), second-person "you can't", and questions about Aria's feelings/nature ("how can I make you hate me") never trigger a 110-tool retry; expanded `ToolEngine.GROUPS` regexes (English & German) for real misses (`brightness`, `copy`, `grams`, `cm`, `put on`, `bring up`, `ram`, `connected`, `self check`, `text me`, etc.).
- **Hearing:** weighted multi-segment Whisper confidence by word count (geometric mean) instead of taking `min(probs)` so one trailing word doesn't trigger "did you say…?", tuned `LOW_CONFIDENCE` (`0.45 -> 0.40`), `OTHER_LANGUAGE_P` (`0.80 -> 0.85`), `QUIET_RATIO` (`0.40 -> 0.35`), and fixed `Aria._not_for_me` so an inactive/paused or never-seen camera never reports `nobody at the desk`.
- **Slow tools:** `LaptopEngine.open_app` reads `_windows()` once instead of twice, caches Mint menu `.desktop` entries for `300 s`, and accepts comma-separated multi-app calls (`open_app` prompt updated to batch apps in one turn); `ScreenEngine` shrinks screenshots to `1024 px` (`768 px` for the wide overview when paired with a `1024 px` close-up), caches `_model_available`, and `vision_chat` caps output at `num_predict=160`; voice turns speak a short acknowledgement (`slow_tool_ack`) before `write_note`, `organize_note`, `edit_note` and `look_at_screen` start.
- **Spotify `play_genre` connection reset:** `Controller/Spotify_controll.py` `@friendly_errors` retries once on transient connection resets, timeouts and 5xx errors before returning a friendly spoken message.
- **Verification:** full fast pytest suite (with 43 new tests in `tests/test_round9_fixes.py`) and 257/257 avatar Node tests pass; real-model checks (`pytest -m model`): 57/59 passed (all new routing phrases and `"how can I make you hate me"` passed; 2 pre-existing/non-deterministic failures: `_steered` summary recording `organize_note` in `used`, and a stray unmatched `*` in `“oki :(*”`).

## Aria in MyNotion's room (2026-11-25)

Gemini's integration drew nothing in the room: MyNotion polled Aria every 4.5 s with flat screen lines ("the shelf
top is at y=260") and the desktop overlay stood on them, with its own camera and light, no depth, no shadow, gone
when MyNotion lost focus. Replaced (plan: `docs/superpowers/plans/2026-11-25-aria-in-mynotion-room.md`):
- MyNotion draws her body itself, from the same code as the overlay (hosted mode, `ui/avatar/host.mjs`); her pose
  code runs in the stage's own unscaled frame each step (it broke on a scaled stage: arms in a T-pose).
- A kept-open push connection replaces the poll; room actions arrive at once.
- `ui/room_handover.py` decides when she steps in and out; the overlay's app-surface seats (`_app_scene`) are gone.
- Open: she hops between levels (no climbing clip yet); with a book open she's on the desktop, not beside it;
  books don't react to her yet; other apps (Part 2) and light matching (Part 3) have their own plans to come.

## Aria inside other apps (2026-11-25)

Part 2 (plan: `docs/superpowers/plans/2026-11-25-aria-inside-other-apps.md`): she goes into the app in front, small,
on its own content (accessibility tree, kinds and rects only). Open:
- she pops in and out (no climbing-in animation yet);
- a scroll of more than 150 px between two scans looks like her ledge vanished (she hops);
- Chrome/Electron apps need a restart once to report their layout;
- light matching (Part 3) is still to come.
