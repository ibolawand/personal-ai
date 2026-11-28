"""
Aria's 3D avatar, seen from the overlay's side.

The avatar itself is a web page (ui/avatar/: three.js drawing her built-in figure, or a VRM file such as a VRoid
Studio avatar when ARIA_AVATAR names one). This module
holds what can be decided without that page: whether the avatar can work at all, which small objects orbit her,
and the link the overlay talks through. The orb stays whenever any of it is missing.

    path = avatar_path()                    # ARIA_AVATAR in Engines/.env: a .vrm, "0" = off, unset = built-in figure
    ok, why = available(path)               # why names the missing piece, for the self-check
    view = make_view(overlay, path)         # the only part that needs QtWebEngine
    view.link.set_state("thinking")         # kept until the page is ready, dropped for good if it failed
"""
import datetime as dt
import importlib.util
import json
import math
import os
import time

AVATAR_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "avatar")
PAGE_FILES = ("avatar.html", "avatar.js", "logic.mjs", "figure.mjs", "vrmrig.mjs", "piano.mjs", "presence.mjs", "focusdesk.mjs", "atmosphere.mjs", "postfx.mjs", "scene_props.mjs", "desktop_elements.mjs", "orbit.mjs", "card.mjs", "umbrella.mjs", "piano_play.mjs",
              "world.mjs", "her.mjs", "frame_behaviour.mjs", "frame_attention.mjs", "frame_feet.mjs", "frame_pose.mjs",
              "frame_face.mjs", "frame_hands.mjs", "frame_finish.mjs")
VENDOR_FILES = ("three.module.js", "three.core.js", "three-vrm.module.js", "addons/loaders/GLTFLoader.js",
                "addons/utils/BufferGeometryUtils.js", "addons/utils/SkeletonUtils.js")     # see vendor/VERSIONS.md
BOX_FIGURE = (300, 400)     # the built-in figure is short and wide
BOX_MODEL = (250, 520)      # a loaded character is tall and slim: a box round her (wide enough for a wave)
BOX_MODEL_NEW = (372, 440)  # the fox-tail model: wider than BOX_MODEL so the tail is not cut when she turns side-on


def box_for(path):
    """The box for this model: the fox-tail model needs a little more width; the old model keeps its box."""
    name = os.path.basename(str(path or "")).lower()
    return BOX_MODEL_NEW if "aria_new" in name else BOX_MODEL


def scaled_box(size=1.0, base=BOX_MODEL, screen=None, floor=0.8):
    """Her box at `size` (1.0 = the base box), clamped to floor…2.5 (0.8 for the setting; lower only while she's
    inside an app) and, when a screen size (w, h) is given, shrunk evenly until the whole box fits on it. The box
    keeps its aspect ratio, so the camera framing does not change."""
    try:
        factor = float(size)
    except (TypeError, ValueError):
        factor = 1.0
    factor = max(floor, min(2.5, factor))
    if screen:
        factor = min(factor, screen[0] / base[0], screen[1] / base[1])
    return max(1, round(base[0] * factor)), max(1, round(base[1] * factor))
CAPTION_MAX = 40
LOAD_TIMEOUT_S = 20
TIMER_KINDS = ("timer", "focus", "focusbreak")


UNLOCK_FLAG = "--disable-frame-rate-limit"


def unlock_frame_rate(env=os.environ):
    """Chromium inside QtWebEngine paces her page at 60 frames a second whatever the screen does (measured: 60 on a
    144 Hz screen). Without that pacing it draws as fast as it can (measured: ~880 fps), so her page caps itself at
    the screen's own rate instead (screen_hz). Must run before the QApplication is made."""
    flags = env.get("QTWEBENGINE_CHROMIUM_FLAGS", "")
    if UNLOCK_FLAG not in flags.split():
        env["QTWEBENGINE_CHROMIUM_FLAGS"] = (flags + " " + UNLOCK_FLAG).strip()


def screen_hz(rate):
    """How many frames a second her page draws: the screen's refresh rate (Qt's QScreen.refreshRate), 60 when it
    doesn't say, never below 60 (Lala: always at least 60) nor above 360."""
    try:
        rate = float(rate)
    except (TypeError, ValueError):
        return 60
    return max(60, min(360, round(rate))) if rate > 0 else 60


def power_caps(status, screen_rate=144):
    """(frames a second, pixel-ratio cap) for a battery status: while discharging she draws at 60 and a 1.5x
    pixel ratio, otherwise at the screen's own rate and full resolution. 60 is the floor (Lala: always at least 60)."""
    if str(status or "").strip().lower() == "discharging":
        return 60, 1.5
    return screen_hz(screen_rate), 2.0


def avatar_path(env=os.environ):
    """The avatar's .vrm file; "" for her built-in figure (nothing set, and no model dropped in); None when she is
    switched off. ARIA_AVATAR wins; otherwise ui/avatar/aria_new.vrm is preferred and ui/avatar/aria.vrm is the
    fallback, so switching models needs no edit to Engines/.env and the old model is never lost."""
    value = (env.get("ARIA_AVATAR") or "").strip()
    if value == "0":
        return None
    if value:
        return os.path.expanduser(value)
    preferred = os.path.join(AVATAR_DIR, "aria_new.vrm")
    if os.path.isfile(preferred):
        return preferred
    dropped = os.path.join(AVATAR_DIR, "aria.vrm")
    return dropped if os.path.isfile(dropped) else ""


def available(path, vendor_dir=None, has_webengine=None):
    """(can the avatar be loaded, why or why not). Imports nothing heavy."""
    if path is None:
        return False, "switched off (ARIA_AVATAR=0)"
    if path and not os.path.isfile(path):
        return False, f"no avatar file at {path}"
    vendor_dir = vendor_dir or os.path.join(AVATAR_DIR, "vendor")
    if not all(os.path.isfile(os.path.join(vendor_dir, name)) for name in VENDOR_FILES):
        return False, "the 3D libraries aren't installed (ui/avatar/vendor)"
    if has_webengine is None:
        try:
            has_webengine = importlib.util.find_spec("PySide6.QtWebEngineWidgets") is not None
        except (ImportError, ValueError):
            has_webengine = False
    if not has_webengine:
        return False, "QtWebEngine isn't installed"
    return True, "ready to load" if path else "ready to load (built-in figure)"


def _due(item):
    due = item.get("due") if isinstance(item, dict) else None
    return due if isinstance(due, (int, float)) and not isinstance(due, bool) else None


def props_for(state, mic_open, timers, now):
    """The small objects orbiting her, each with the caption shown under the mouse. Decided here, not by the page."""
    props = []
    if state == "listening" and mic_open:
        props.append({"kind": "mic", "caption": "listening"})
    if state == "thinking":
        props.append({"kind": "dots", "caption": "thinking"})
    coming = sorted((item for item in timers or () if _due(item) is not None and _due(item) > now), key=_due)
    running = next((item for item in coming if item.get("kind") in TIMER_KINDS), None)
    if running:
        left = math.ceil(_due(running) - now)
        props.append({"kind": "clock", "caption": f"{left // 60}:{left % 60:02d} left"})
    today = dt.datetime.fromtimestamp(now).date()
    waiting = next((item for item in coming if item.get("kind") == "reminder"
                    and dt.datetime.fromtimestamp(_due(item)).date() == today), None)
    if waiting:
        text = " ".join(str(waiting.get("text") or "").split()) or "reminder"
        if len(text) > CAPTION_MAX:
            text = text[:CAPTION_MAX - 1] + "…"
        props.append({"kind": "note", "caption": text})
    return props


def _num(value):
    n = round(float(value), 3)
    return int(n) if n == int(n) else n


class AvatarLink:
    """Everything the overlay says to the avatar's page, as JavaScript calls on window.aria.

    Until the page reports ready, calls are kept (the latest of each kind) and then replayed; once it has failed,
    they are dropped. A value that hasn't changed isn't sent again."""
    SHARED_REPLAY = ("state", "test", "rain", "body")   # (not her piano scene or focus desk: the room has its own)
    REPLAY = ("state", "box", "props", "sceneProps", "desktopElements", "level", "look", "room", "seats", "hideouts", "cover", "clip", "engaged", "test", "rain", "piano", "focus", "conversation", "body",
              "ambientLight", "fade", "run", "hz", "pixel")

    SHARE_LEVEL_EVERY = 0.05    # MyNotion's room gets her talk level at most 20 times a second

    def __init__(self, run_js, share=None, clock=time.monotonic):
        self._run_js = run_js
        self.ready = False
        self.failed = None
        self._waiting = {}      # kind -> the call to make once the page is ready
        self._last = {}         # kind -> the value last sent or queued, for the kinds that skip repeats
        # share(method, args): her body's calls also go to MyNotion's room (it draws her while she's in there).
        # Only what isn't about this screen: never seats, cover, room, pointer, look, carrying, fading or pausing.
        self._share = share
        self._clock = clock
        self._shared = {}       # kind -> (method, args) last shared, replayed to a room that subscribes later
        self._level_at = None

    def _send(self, kind, call, value=None, repeat=True, share=None):
        if self.failed:
            return
        if not repeat:
            if self._last.get(kind, self) == value:
                return
            self._last[kind] = value
        if share is not None:
            if kind:
                self._shared[kind] = share
            if self._share is not None:
                try:
                    self._share(*share)
                except Exception as e:
                    print(f"[Avatar] couldn't share {share[0]} with the room: {type(e).__name__}: {e}")
        if self.ready:
            self._run_js(call)
        elif kind:
            self._waiting[kind] = call

    def shared_state(self):
        """The kept calls a room that has just subscribed needs, oldest kind first: [(method, args)]."""
        return [self._shared[k] for k in self.SHARED_REPLAY if k in self._shared]

    def set_state(self, state):
        self._send("state", f"window.aria.setState({json.dumps(str(state))})", state, repeat=False,
                   share=("setState", [str(state)]))

    def set_level(self, mic, out):
        now = self._clock()
        share = None
        if self._level_at is None or now - self._level_at >= self.SHARE_LEVEL_EVERY - 1e-9:
            self._level_at = now
            share = ("setLevel", [_num(mic), _num(out)])
        self._send("level", f"window.aria.setLevel({json.dumps(_num(mic))},{json.dumps(_num(out))})", share=share)

    def set_speech(self, segments, elapsed=0.0):
        """Her mouth's timeline for the speech playing now ([start, end, shape, open], seconds; Engines/LipSync.py),
        which started `elapsed` seconds ago; None: nothing is being said."""
        text = json.dumps(segments if segments else None)
        self._send(None, f"window.aria.setSpeech({text},{json.dumps(_num(elapsed))})",
                   share=("setSpeech", [segments if segments else None, _num(elapsed)]))

    def look_at(self, x, y):
        self._send("look", f"window.aria.lookAt({json.dumps(_num(x))},{json.dumps(_num(y))})")

    def set_props(self, props):
        text = json.dumps(list(props), ensure_ascii=False)
        self._send("props", f"window.aria.setProps({text})", text, repeat=False)

    def set_scene_props(self, props):
        """Interactive props on her surface (books/notes she can walk into and push around)."""
        text = json.dumps(list(props or ()), ensure_ascii=False)
        self._send("sceneProps", f"window.aria.setSceneProps({text})", text, repeat=False)

    def set_desktop_elements(self, data):
        """Real OS desktop elements (floating windows and Desktop icons) visible around her."""
        text = json.dumps(data if isinstance(data, dict) else {"windows": [], "icons": []}, ensure_ascii=False)
        self._send("desktopElements", f"window.aria.setDesktopElements({text})", text, repeat=False)

    def set_test(self, card):
        """The next test for her card ({"subject", "when"}), or None: kept and replayed, repeats skipped."""
        text = json.dumps({"subject": str(card.get("subject", "")), "when": str(card.get("when", ""))}
                          if card else None, ensure_ascii=False)
        self._send("test", f"window.aria.setTest({text})", text, repeat=False, share=("setTest", [json.loads(text)]))

    def set_beat(self, bpm, next_in, confidence):
        """The music's beat (bob to music): `bpm` 0 = no beat. Live only, never kept for a reload (a stale beat would
        set her nodding to music that stopped)."""
        self._send(None, f"window.aria.setBeat({json.dumps(_num(bpm))},{json.dumps(_num(next_in))},"
                         f"{json.dumps(_num(confidence))})", share=("setBeat", [_num(bpm), _num(next_in), _num(confidence)]))

    def set_body_mood(self, name, strength, seconds, base=False):
        """A body mood for what she is saying (Engines/VoiceStyle.py): name ("" clears it), strength, seconds, and
        `base` for the slow overall mood under the sentence moods. The latest one is replayed when the page loads."""
        call = (f"window.aria.setBodyMood({json.dumps(str(name or ''))},{json.dumps(_num(strength))},"
                f"{json.dumps(_num(seconds))},{json.dumps(bool(base))})")
        share = ("setBodyMood", [str(name or ""), _num(strength), _num(seconds), bool(base)])
        if base:
            self._send("body", call, share=share)     # kept for a reload, and sent again each turn to refresh it
        else:
            self._send(None, call, share=share)

    def set_rain(self, on):
        """Rain is coming (her umbrella): kept and replayed, repeats skipped."""
        self._send("rain", f"window.aria.setRain({json.dumps(bool(on))})", bool(on), repeat=False,
                   share=("setRain", [bool(on)]))

    def set_piano(self, on):
        """Piano music is playing (Engines/Piano.py): she plays along on a keyboard. Kept and replayed."""
        self._send("piano", f"window.aria.setPiano({json.dumps(bool(on))})", bool(on), repeat=False)

    def set_focus(self, phase):
        phase = phase if phase in ("work", "break") else "off"
        self._send("focus", f"window.aria.setFocus({json.dumps(phase)})", phase, repeat=False)

    def fade(self, visible):
        self._send("fade", f"window.aria.fade({json.dumps(bool(visible))})", bool(visible), repeat=False)

    def set_hz(self, hz):
        """How many frames a second her page draws (60 is the floor); lowered on battery."""
        hz = max(60, min(360, int(hz or 60)))
        self._send("hz", f"window.aria.setHz({hz})", hz, repeat=False)

    def set_pixel_ratio(self, cap):
        """The most device pixels per CSS pixel (2 full, 1.5 on battery)."""
        cap = round(max(0.5, min(2.0, float(cap or 1))), 2)
        self._send("pixel", f"window.aria.setPixelRatio({cap})", cap, repeat=False)

    def set_ambient_light(self, light):
        """Desktop ambient tint/luminance sampled behind her box (`{r, g, b, luma}` in 0..1, or None). Overlay only."""
        if not isinstance(light, dict) or "luma" not in light:
            self._send("ambientLight", "window.aria.setAmbientLight(null)", None, repeat=False)
            return
        clean = {k: round(max(0.0, min(1.0, float(light.get(k, 0.0)))), 2) for k in ("r", "g", "b", "luma")}
        self._send("ambientLight", f"window.aria.setAmbientLight({json.dumps(clean)})", clean, repeat=False)

    def set_box(self, w, h):
        """Her box's CSS pixel size in the overlay, so pxPerUnit and seatHeight match immediately on resize."""
        box = (max(1, int(w)), max(1, int(h)))
        self._send("box", f"window.aria.setBox({box[0]},{box[1]})", box, repeat=False)

    def set_room(self, left, right):
        """How many pixels of screen there are beside her box on each side: how far she may walk about."""
        room = (int(left), int(right))
        self._send("room", f"window.aria.setRoom({room[0]},{room[1]})", room, repeat=False)

    def set_seats(self, seats, floor):
        """Where she could sit on other windows ([{x, half, y, corners}] pixels from the middle of the bottom of her
        box; corners: which ends, -1 and/or 1, are the window's own top corners) and how far below her box the floor is."""
        text = json.dumps([{k: [int(c) for c in v] if isinstance(v, list) else int(v) for k, v in s.items()} for s in seats])
        self._send("seats", f"window.aria.setSeats({text},{int(floor)})", (text, int(floor)), repeat=False)

    def set_hideouts(self, edges):
        """Side edges of windows she could go behind: [{id, x (pixels from the middle of her box), out}]."""
        text = json.dumps([{"id": int(e["id"]), "x": int(e["x"]), "out": int(e["out"])} for e in edges])
        self._send("hideouts", f"window.aria.setHideouts({text})", text, repeat=False)

    def hidden_by(self, wid, left, right):
        """A window was opened or raised over her: its edges in pixels from the middle of her box."""
        self._send(None, "window.aria.hiddenBy(" + json.dumps({"id": int(wid), "left": int(left), "right": int(right)}) + ")")

    def tapped(self):
        """You clicked her (a click, not a drag). Not kept for later: one that comes before her page is ready is gone."""
        self._send(None, "window.aria.tapped()")

    def set_pointer(self, x, y, moved):
        """Where the mouse pointer is: pixels from the middle of the bottom of her box (y up); `moved`: it moved since
        the last time (the pointer itself, not her box under it)."""
        value = (int(x), int(y), bool(moved))
        self._send("pointer", f"window.aria.setPointer({value[0]},{value[1]},{json.dumps(value[2])})", value, repeat=False)

    def set_typing(self, open_):
        """The text box is open (True) or closed."""
        self._send("typing", f"window.aria.setTyping({json.dumps(bool(open_))})", bool(open_), repeat=False)

    def typed(self):
        """A key was typed in the text box (only that: never what)."""
        self._send(None, "window.aria.typed()")

    def startle(self, side):
        """A window just came up right beside her: -1 on her left, 1 on her right (screen sides)."""
        self._send(None, f"window.aria.startle({-1 if side < 0 else 1})")

    def set_cover(self, rect):
        """The part of her box an app covers (dict of left/top/right/bottom in her box's pixels), or None."""
        text = json.dumps({k: int(rect[k]) for k in ("left", "top", "right", "bottom")}) if rect else "null"
        self._send("cover", f"window.aria.setCover({text})", text, repeat=False)

    def set_clip(self, rect):
        """Inside an app: only this part of her box shows (its window; dict of left/top/right/bottom in her box's
        pixels), or None for all of her. Kept and replayed, repeats skipped."""
        text = json.dumps({k: int(rect[k]) for k in ("left", "top", "right", "bottom")}) if rect else "null"
        self._send("clip", f"window.aria.setClip({text})", text, repeat=False)

    def set_engaged(self, on):
        """You're dealing with her (the text box open, a card up): she stays where she is."""
        self._send("engaged", f"window.aria.setEngaged({json.dumps(bool(on))})", bool(on), repeat=False)

    def unhide(self):
        self._send(None, "window.aria.unhide()")    # the app she was behind went away: she stops peeking

    def seat_jolt(self, dx, dy, lost=False):
        """A perched window just moved/resized or started vanishing under her: trigger a brief balance wobble."""
        self._send(None, f"window.aria.seatJolt({int(dx)},{int(dy)},{json.dumps(bool(lost))})")

    def drop_down(self):
        self._send(None, "window.aria.dropDown()")   # the window she sits on went away

    def carried(self, x, y):
        """Her window is being dragged and is now at screen pixels x, y (None, None: put down). She swings as she's
        carried and her knees give when she's set down (logic.mjs carrySwing/setDown)."""
        call = "window.aria.carried(null)" if x is None else f"window.aria.carried({int(x)},{int(y)})"
        self._send(None, call)

    def stop_trip(self):
        self._send(None, "window.aria.stopTrip()")   # her window is being dragged: she stops where she is

    def hop(self):
        self._send(None, "window.aria.hop()", share=("hop", []))   # a moment, not a state: never replayed

    def set_speech_gesture(self, name):
        """A sentence-level gesture synced with her spoken audio (plays during speech without being cut as an idle fidget)."""
        if not name:
            return
        self._send(None, f"window.aria.setSpeechGesture({json.dumps(str(name))})",
                   share=("setSpeechGesture", [str(name)]))

    def act(self, name):
        # a companion reaction: the page plays it only if it fits what she's doing (reactionFor); a moment, never replayed
        self._send(None, f"window.aria.react({json.dumps(str(name))})", share=("react", [str(name)]))

    def do(self, name):
        # one of her own movements now, whatever she's doing (window.aria.act; a dev check over ui/instance.py)
        self._send(None, f"window.aria.act({json.dumps(str(name))})")

    def visit(self, window_id):
        # the companion: go over to this window and sit on top of it (only if it has an edge she can sit on)
        self._send(None, f"window.aria.visitWindow({int(window_id)})")

    def wave(self):
        self._send(None, "window.aria.wave()", share=("wave", []))   # her hello when she appears

    def pause(self):
        self._send("run", "window.aria.pause()", "pause", repeat=False)

    def resume(self):
        self._send("run", "window.aria.resume()", "resume", repeat=False)

    def mark_ready(self):
        if self.failed or self.ready:
            return
        self.ready = True
        waiting, self._waiting = self._waiting, {}
        for kind in self.REPLAY:
            if kind in waiting:
                self._run_js(waiting[kind])

    def mark_failed(self, why):
        self.failed = str(why) or "the avatar didn't load"
        self.ready = False
        self._waiting = {}


class Travel:
    """Her window following her across the screen: walking, and jumping up onto a window or down from one. While
    she moves, the page reports [trip id, pixels across, still moving, pixels down] (window.ariaTravel; the last
    one only for jumps); the window moves that far from where it was when the trip began, and stays where the trip
    ends."""

    def __init__(self):
        self.id = None
        self.base = (0, 0)
        self.done = True

    def follow(self, report, at):
        """(x, y) for the window for this report, with the window now at `at` (x, y); None to leave it."""
        if not isinstance(report, (list, tuple)) or len(report) not in (3, 4):
            return None
        trip, px, walking = report[:3]
        py = report[3] if len(report) == 4 else 0
        if not all(isinstance(v, (int, float)) for v in (px, py)):
            return None
        if trip != self.id:
            if not walking:             # a trip that ended before we saw it (or one we let go of)
                return None
            self.id, self.base, self.done = trip, (at[0] - px, at[1] - py), False
        if self.done:
            return None
        if not walking:
            self.done = True
        return round(self.base[0] + px), round(self.base[1] + py)

    def drop(self):
        """Stop following (her window is being dragged); a trip that carries on is not followed either."""
        self.done = True


def make_view(parent, path):
    """The web view that shows the avatar, loading at once (hidden and paused until the overlay says otherwise).
    The only function here that needs QtWebEngine; everything it could decide is decided elsewhere."""
    from PySide6.QtCore import Qt, QTimer, QUrl, QUrlQuery
    from PySide6.QtGui import QGuiApplication
    from PySide6.QtGui import QColor
    from PySide6.QtWebEngineCore import QWebEngineSettings
    from PySide6.QtWebEngineWidgets import QWebEngineView

    class AvatarView(QWebEngineView):
        def __init__(self):
            super().__init__(parent)
            self.setAttribute(Qt.WA_TranslucentBackground)
            self.setAttribute(Qt.WA_TransparentForMouseEvents)      # the overlay handles clicks, drags and hover
            self.setStyleSheet("background: transparent")
            self.page().setBackgroundColor(QColor(0, 0, 0, 0))
            settings = self.settings()
            settings.setAttribute(QWebEngineSettings.LocalContentCanAccessFileUrls, True)
            settings.setAttribute(QWebEngineSettings.LocalContentCanAccessRemoteUrls, False)
            self.base_box = box_for(path) if path else BOX_FIGURE
            self.box = self.base_box
            self.link = AvatarLink(self.page().runJavaScript)
            self.link.pause()
            self.renderProcessTerminated.connect(lambda *_: self.link.mark_failed("the 3D view stopped"))
            self._asked = 0
            self._poll = QTimer(self)
            self._poll.timeout.connect(self._ask)
            url = QUrl.fromLocalFile(os.path.join(AVATAR_DIR, "avatar.html"))
            query = QUrlQuery()
            if path:
                query.addQueryItem("model", QUrl.fromLocalFile(path).toString())
            # she draws at the screen's own rate (unlock_frame_rate takes Chromium's 60 fps pacing off)
            screen = (parent.screen() if parent is not None else None) or QGuiApplication.primaryScreen()
            self.hz = screen_hz(screen.refreshRate() if screen else None)
            query.addQueryItem("hz", str(self.hz))
            url.setQuery(query)
            self.hide()
            self.load(url)
            self._poll.start(250)

        def set_power(self, status):
            """While on battery, cap her at 60 fps and 1.5x pixels; plugged in, back to the screen's own rate."""
            hz, ratio = power_caps(status, self.hz)
            self.link.set_hz(hz)
            self.link.set_pixel_ratio(ratio)

        def ask_travel(self, answer):
            """answer(travel, behind) once the page says where her walk has got to (window.ariaTravel) and which
            window she is behind, if any (window.ariaBehind). (It comes over as JSON text: PySide6 hands JavaScript
            arrays back as empty strings.)"""
            def parse(text):
                try:
                    got = json.loads(text) if text else {}
                except ValueError:
                    got = {}
                answer(got.get("travel"), got.get("behind"))
            self.page().runJavaScript(
                "JSON.stringify({travel: window.ariaTravel || null, behind: window.ariaBehind ?? null})", parse)

        def ask_seat_height(self, answer):
            """answer(seat, headroom) in pixels: how far above the bottom of her box a window's top edge is when
            she sits on it, and how far above that edge her head reaches."""
            def parse(text):
                try:
                    vals = json.loads(text)
                    seat, head = vals[0], vals[1]
                    box_h = vals[2] if len(vals) > 2 else 0
                except (ValueError, TypeError, IndexError):
                    return
                if box_h and abs(float(box_h) - self.box[1]) > 2:
                    return
                answer(float(seat), float(head))
            self.page().runJavaScript(
                "window.aria && window.aria.seatHeight ? JSON.stringify([window.aria.seatHeight(),"
                " window.aria.seatHeadroom(), window.aria.boxHeight ? window.aria.boxHeight() : 0]) : ''", parse)

        def ask_prop_click(self, ndc_x, ndc_y, answer):
            """Ask whether screen click `(ndc_x, ndc_y)` hit an interactive 3D prop; returns `{hit, title}`."""
            def parse(text):
                try:
                    got = json.loads(text) if text else {}
                except ValueError:
                    got = {}
                answer(got if isinstance(got, dict) else {})
            self.page().runJavaScript(
                f"window.aria && window.aria.clickScene ? JSON.stringify(window.aria.clickScene({float(ndc_x):.4f},{float(ndc_y):.4f})) : ''",
                parse)

        def ask_desktop_event(self, answer):
            """Poll and drain any real OS desktop action (`nudgeWindow` / `pokeIcon`) triggered by Aria's physical touch."""
            def parse(text):
                if not text:
                    return
                try:
                    got = json.loads(text)
                except ValueError:
                    return
                if isinstance(got, dict):
                    answer(got)
            self.page().runJavaScript(
                "(() => { const e = window.ariaDesktopEvent; if (!e) return ''; window.ariaDesktopEvent = null; return JSON.stringify(e); })()",
                parse)

        def _ask(self):
            self._asked += 1
            if self.link.ready or self.link.failed:
                self._poll.stop()
            elif self._asked * 0.25 > LOAD_TIMEOUT_S:
                self._poll.stop()
                self.link.mark_failed("the avatar took too long to load")
            else:
                self.page().runJavaScript("window.ariaStatus || ''", self._status)

        def _status(self, status):
            if status == "ready":
                self.link.mark_ready()
            elif isinstance(status, str) and status.startswith("failed"):
                self.link.mark_failed(status.partition(":")[2].strip() or "the avatar didn't load")

    return AvatarView()
