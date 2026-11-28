"""
Aria overlay — a frameless, transparent, always-on-top orb with speech bubbles.

    python main.py            # keyboard input via the overlay (click the orb)
    python main.py --voice    # wake word + speech

Orb:   left-click → type a message · drag → move · right-click → menu
       hover → her status (and recent messages while the text box is open) · Esc → hide the text box
Cards: lists, the calendar and yes/no questions appear as a small card above the orb —
       tick items, click an event to open the calendar, or answer with the buttons.

Qt owns the main thread; Aria runs in a worker thread and talks to the UI
through OverlayBridge (signals for state/messages, plain floats for audio levels).
"""

import os
import math
import signal
import sys
import threading
import time
import traceback

import random

import numpy as np
from PySide6.QtCore import (QEvent, QObject, QPoint, QPointF, QRect, QRectF, QSettings, QSize, Qt, QThread, QTimer,
                            Signal)
from PySide6.QtGui import (QAction, QColor, QCursor, QFont, QFontMetrics, QGuiApplication, QPainter, QPainterPath,
                           QPen, QRadialGradient, QRegion)
from PySide6.QtWidgets import (QApplication, QCheckBox, QFrame, QHBoxLayout, QLabel, QLineEdit, QMenu,
                               QPushButton, QScrollArea, QVBoxLayout, QWidget)

# ── Look ──────────────────────────────────────────────────────────────────────

WIN_W, WIN_H = 420, 600
OLD_WIN_H = 440                # saved positions from before cards existed used this height
ORB_R = 28                     # base orb radius
ORB_BOX = 160                  # square around the orb that holds its glow + particles
MARGIN = 14
AVATAR_W, AVATAR_H = 300, 400  # her box while she's awake unless her view asks for another (ui/avatar_view.py BOX_*);
                               # the orb's box shares its bottom-right corner
FADE_MS = 250                  # orb and avatar cross-fade
WALK_OUT_PX = 150              # how far past an app's edge she walks out after peeking (0.35 of her units)
PANEL = 0                      # "the window she sits on" when it's the top of the bottom panel
SEAT_LOST_S = 1.0              # her seat must look gone this long before she hops down
SEAT_BAN_S = 300                # a window she failed to land on is no seat for this long (no jump-and-drop loop)
INPUT_IDLE_S = 15               # an empty text box nobody uses closes after this long
LOOK_REACH = 200               # pixels from her middle at which she looks as far aside as she can
FACE_SEEN_S = 1.5             # the camera's last sight of your face counts this long
FACE_GAIN_X, FACE_GAIN_Y = 1.4, 0.9   # how far she turns for your face off-centre in the camera picture


def face_look(face, talking, now):
    """Where she looks without a glance: in a conversation, toward your face if the camera saw it just now (you sit
    left of the camera = right in its unmirrored picture = she looks to the left); otherwise straight ahead (idle,
    her eyes then wander on their own). `face` = (cx, cy, seen_at) or None."""
    if not talking or not face or now - face[2] > FACE_SEEN_S:
        return 0.0, 0.0
    x = max(-1.0, min(1.0, (0.5 - face[0]) * FACE_GAIN_X))
    y = max(-1.0, min(1.0, (0.5 - face[1]) * FACE_GAIN_Y))
    return round(x, 3), round(y, 3)
BUBBLE_MAX_W = 300
BUBBLE_PAD_X, BUBBLE_PAD_Y = 13, 9
MAX_CHARS = 280
HOVER_HISTORY = 4

STATE_COLORS = {
    "booting":   (140, 140, 165),
    "sleeping":  (140, 85, 225),
    "listening": (105, 195, 255),
    "companion": (105, 195, 255),   # Aria asleep, but her avatar keeps you company (Engines/Companion.py)
    "thinking":  (185, 120, 255),
    "speaking":  (235, 125, 255),
    "error":     (255, 95, 95),
}
FLASH_COLORS = {"unknown": (255, 180, 70), "alert": (255, 110, 160)}
RING_COLORS = {"focus": (255, 165, 60), "focusbreak": (110, 220, 150), "timer": (235, 230, 255)}
STATE_LABELS = {
    "booting": "starting up…", "sleeping": "asleep", "companion": "here with you", "listening": "listening",
    "thinking": "thinking…", "speaking": "speaking", "error": "something broke — see terminal",
}

BUBBLE_BG = QColor(18, 14, 28, 225)
BUBBLE_TEXT = QColor(240, 236, 250)
USER_TEXT = QColor(200, 185, 235)

INPUT_STYLE = """
QLineEdit {
    background: rgba(18, 14, 28, 235);
    color: #f0ecfa;
    border: 1px solid rgba(185, 120, 255, 140);
    border-radius: 19px;
    padding: 0 16px;
    selection-background-color: rgba(185, 120, 255, 160);
}
"""
CARD_W = 300
CARD_MAX_H = 260
CARD_STAY = {"list": 45, "agenda": 45, "confirm": 90, "reminder": 180, "dictation": 3600}   # seconds without hovering before a card fades
CARD_STYLE = """
QFrame#card { background: rgba(18, 14, 28, 238); border: 1px solid rgba(185, 120, 255, 130); border-radius: 14px; }
QLabel { color: #f0ecfa; background: transparent; }
QLabel#title { font-weight: bold; }
QLabel#day { color: #b99cf0; font-size: 8pt; font-weight: bold; padding-top: 4px; }
QLabel#muted { color: #9a90b0; }
QCheckBox { color: #f0ecfa; spacing: 8px; background: transparent; padding: 2px 0; }
QCheckBox:checked { color: #8f86a6; }
QCheckBox::indicator { width: 15px; height: 15px; border-radius: 4px; border: 1px solid #8a6cc8; background: #221a33; }
QCheckBox::indicator:checked { background: #b978ff; border-color: #b978ff; image: none; }
QPushButton { color: #f0ecfa; background: #2a2140; border: 1px solid #4a3a6c; border-radius: 9px; padding: 4px 12px; }
QPushButton:hover { background: #3a2d58; }
QPushButton#yes { background: #6d3fc0; border-color: #8a5be0; }
QPushButton#yes:hover { background: #7f4fd6; }
QPushButton#link { background: transparent; border: none; color: #c9a8ff; padding: 2px 4px; }
QPushButton#link:hover { color: #ffffff; }
QPushButton#event { background: transparent; border: none; border-radius: 6px; text-align: left; padding: 3px 4px; }
QPushButton#event:hover { background: #2a2140; }
QScrollArea, QScrollArea > QWidget > QWidget { background: transparent; border: none; }
QScrollBar:vertical { width: 6px; background: transparent; }
QScrollBar::handle:vertical { background: #4a3a6c; border-radius: 3px; }
QScrollBar::add-line:vertical, QScrollBar::sub-line:vertical { height: 0; }
"""
MENU_STYLE = """
QMenu { background: #17121f; color: #eee8f8; border: 1px solid #3a2d52; border-radius: 8px; padding: 4px; }
QMenu::item { padding: 6px 18px; border-radius: 5px; }
QMenu::item:selected { background: #3a2d52; }
QMenu::separator { height: 1px; background: #3a2d52; margin: 4px 8px; }
"""


def _lerp(a, b, t):
    return a + (b - a) * t


def _clamp01(x):
    return max(0.0, min(1.0, x))


# ── Bridge: the only thing Aria knows about ──────────────────────────────────

class OverlayBridge(QObject):
    stateChanged = Signal(str)
    messageAdded = Signal(str, str)
    _clipRequest = Signal(str, str)
    remoteCommand = Signal(str)   # from ui/instance.py: toggle / show / quit
    cardRequested = Signal(object)  # a card dict, or {"type": "clear", "kind": ...}
    micOpenChanged = Signal(bool)   # she started or stopped transcribing what is said
    actRequested = Signal(str)      # companion: a gesture for her avatar
    visitRequested = Signal(int)    # companion: go and sit on this window (an X window id)
    glanceRequested = Signal(int, int, float)   # companion: look at this screen point for a few seconds
    faceSeen = Signal(float, float)              # camera: where your face is in its picture (0..1 each)
    testChanged = Signal(object)    # the next test for her card ({"subject", "when"}) or None
    rainChanged = Signal(bool)      # rain is coming: she brings out her umbrella now and then
    beatChanged = Signal(float, float, float)   # the music's beat (bpm, seconds to the next beat, confidence)
    pianoChanged = Signal(bool)     # piano music plays: she plays along on a keyboard (Engines/Piano.py)
    bodyMoodChanged = Signal(str, float, float, bool)   # what she is saying: body mood, strength, seconds, base
    speechGestureRequested = Signal(str)                # sentence-level gesture synced to spoken audio piece
    avatarSizeChanged = Signal(float)   # the settings slider: 1.0 = today's box, 0.8…2.5
    scenePropsChanged = Signal(list)    # interactive props (books/notes) on her current surface
    desktopEventReceived = Signal(dict) # physical nudge/poke triggered against an OS desktop element
    desktopControllerChanged = Signal(object)
    propClicked = Signal(str, str)      # clicked 3D scene prop: (prop_id, title)

    def __init__(self):
        super().__init__()
        self.aria = None
        self.state = "booting"
        self.mic = 0.0      # latest mic volume (mean abs, ~0..0.1)
        self.out = 0.0      # latest playback RMS (~0..0.3)
        self.speaking = (0.0, None)     # (time.monotonic() it started, her mouth's timeline) of what plays now
        self.timers = []    # pending reminders: [{"text", "kind", "due", "created"}]
        self.avatar_status = ""     # why the avatar can or can't show, for the self-check
        self.mic_open = False   # the microphone is really open (awake but only typing is "listening" too)
        self.typed_at = 0.0     # time.monotonic() of the last key typed in the text box: she doesn't doze off then
        self._clip_lock = threading.Lock()
        self._clip_done = threading.Event()
        self._clip_result = None
        self._clipRequest.connect(self._clip_slot, Qt.QueuedConnection)
        self._panel = threading.local()     # set while this thread runs a turn for MyNotion's panel

    def panel_turn(self):
        """While a MyNotion panel turn runs in this thread, its cards don't pop up a hidden orb (she was started from
        MyNotion without it). A card shown anyway on a visible orb, and cards from other threads (reminders), as usual."""
        import contextlib
        local = self._panel

        @contextlib.contextmanager
        def turn():
            local.depth = getattr(local, "depth", 0) + 1
            try:
                yield
            finally:
                local.depth -= 1
        return turn()

    # Called by Aria (from any thread). Qt queues signals onto the UI thread.
    def set_state(self, state):
        if state not in FLASH_COLORS:
            self.state = state
        self.stateChanged.emit(state)

    def set_mic_open(self, is_open):
        is_open = bool(is_open)
        if is_open != self.mic_open:
            self.mic_open = is_open
            self.micOpenChanged.emit(is_open)

    def set_timers(self, items):
        self.timers = list(items)

    # Clipboard — Qt only allows it on the GUI thread, so worker threads hop over and wait
    def get_text(self):
        return self._clip("get")

    def get_selection(self):
        return self._clip("get_sel")

    def set_text(self, text):
        self._clip("set", text)

    def _clip(self, op, text=""):
        if QThread.currentThread() == self.thread():
            return self._do_clip(op, text)
        with self._clip_lock:
            self._clip_done.clear()
            self._clipRequest.emit(op, text)
            if not self._clip_done.wait(3):
                raise TimeoutError("clipboard didn't respond")
            return self._clip_result

    def _clip_slot(self, op, text):
        try:
            self._clip_result = self._do_clip(op, text)
        except Exception as e:
            self._clip_result = None
            print(f"[Overlay] clipboard: {e}")
        finally:
            self._clip_done.set()

    @staticmethod
    def _do_clip(op, text):
        cb = QGuiApplication.clipboard()
        if op == "get":
            return cb.text()
        if op == "get_sel":
            from PySide6.QtGui import QClipboard
            return cb.text(QClipboard.Selection) if cb.supportsSelection() else ""
        cb.setText(text)

    def message(self, role, text):
        self.messageAdded.emit(role, text)

    # Cards: {"type": "list", "note_id", "title", "items": [{"text", "checked"}]}
    #        {"type": "agenda", "title", "days": [{"label", "events": [{"time", "title", "repeat"}]}]}
    #        {"type": "confirm", "text"}
    def show_card(self, card):
        if getattr(self._panel, "depth", 0):
            card = {**card, "quiet": True}
        self.cardRequested.emit(card)

    def clear_card(self, kind=None):
        self.cardRequested.emit({"type": "clear", "kind": kind})

    def avatar_act(self, name):
        self.actRequested.emit(str(name))

    def avatar_visit(self, window_id):
        self.visitRequested.emit(int(window_id))

    def set_test(self, card):
        self.testChanged.emit(dict(card) if card else None)

    def set_rain(self, on):
        self.rainChanged.emit(bool(on))

    def set_beat(self, bpm, next_in, confidence):
        self.beatChanged.emit(float(bpm), float(next_in), float(confidence))

    def set_body_mood(self, name, strength, seconds, base=False):
        """A body mood from the words (Engines/VoiceStyle.py): name (or "" to clear), strength, how long it lasts,
        and whether it is the slow overall base under the sentence moods."""
        self.bodyMoodChanged.emit(str(name or ""), max(0.0, min(1.0, float(strength or 0))),
                                  max(0.0, float(seconds or 0)), bool(base))

    def speech_gesture(self, name):
        """A sentence-level body gesture synced to the start of a spoken audio piece."""
        if name:
            self.speechGestureRequested.emit(str(name))

    def glance(self, x, y, seconds):
        self.glanceRequested.emit(int(x), int(y), float(seconds))

    def set_face(self, cx, cy):
        """The camera sees your face at (cx, cy), shares of its picture (only after school, Camera setting on)."""
        self.faceSeen.emit(float(cx), float(cy))

    def set_avatar_size(self, size):
        """The settings slider: the overlay scales her box and everything that sits on it."""
        self.avatarSizeChanged.emit(max(0.8, min(2.5, float(size or 1.0))))

    def set_piano(self, on):
        self.pianoChanged.emit(bool(on))

    def set_scene_props(self, props):
        """Interactive props (books/notes) for her avatar to walk beside and push around."""
        self.scenePropsChanged.emit(list(props or ()))

    def set_desktop_controller(self, ctrl):
        """Attach DesktopController so the overlay shares live desktop elements and executes window/icon nudges."""
        self.desktopControllerChanged.emit(ctrl)

    avatar_link = None          # the overlay's AvatarLink once her page exists (main.py replays its state to MyNotion)
    _avatar_share = None
    room_status = staticmethod(lambda: (False, False))   # -> (MyNotion's room shown, a MyNotion window subscribed)
    room_push = staticmethod(lambda obj: None)            # sends {"type": "enter" | "leave"} to MyNotion's room

    def set_room_link(self, status, push):
        """main.py: how the overlay learns whether MyNotion's room is up, and how it tells the room she comes in."""
        self.room_status, self.room_push = status, push

    def set_avatar_share(self, fn):
        """fn(method, args): her body's calls, also for MyNotion's room (it draws her while she's in there)."""
        self._avatar_share = fn

    def share_avatar(self, method, args):
        fn = self._avatar_share
        if fn is not None:
            fn(method, args)


    def mic_level(self, volume):
        self.mic = volume

    # VoiceEngine's avatar hooks
    def feed_audio(self, chunk):
        self.out = float(np.sqrt(np.mean(np.square(chunk)))) if len(chunk) else 0.0
        if self.state != "speaking":
            self.set_state("speaking")

    def speech(self, segments):
        """A piece of her speech starts playing now: her mouth's timeline for it (Engines/LipSync.py)."""
        self.speaking = (time.monotonic(), segments)

    def stop_talking(self):
        self.out = 0.0
        self.speaking = (time.monotonic(), None)


# ── Cards ─────────────────────────────────────────────────────────────────────

class Card(QFrame):
    """A small interactive panel above the orb. on_action(kind, payload) goes back to the overlay:
    ("toggle", (note_id, text, checked)) · ("open", what) · ("answer", "yes"|"no") · ("close", None)"""

    def __init__(self, parent, card, on_action):
        super().__init__(parent)
        self.setObjectName("card")
        self.setAttribute(Qt.WA_StyledBackground, True)
        self.setStyleSheet(CARD_STYLE)
        self.setFixedWidth(CARD_W)
        self.kind = card["type"]
        self.on_action = on_action
        self.font_ = QFont("Noto Sans", 10)
        self.setFont(self.font_)

        box = QVBoxLayout(self)
        box.setContentsMargins(14, 10, 10, 12)
        box.setSpacing(4)

        head = QHBoxLayout()
        title = QLabel({"confirm": "Confirm", "reminder": card.get("title", "Reminder")}.get(
            self.kind, card.get("title", "")))
        title.setObjectName("title")
        head.addWidget(title, 1)
        if self.kind == "list":
            head.addWidget(self._link("Open", lambda: on_action("open", card["title"])))
        elif self.kind == "agenda":
            head.addWidget(self._link("Open calendar", lambda: on_action("open", "calendar")))
        head.addWidget(self._link("✕", lambda: on_action("close", None)))
        box.addLayout(head)

        body = QWidget()
        rows = QVBoxLayout(body)
        rows.setContentsMargins(0, 0, 0, 0)
        rows.setSpacing(1)
        getattr(self, f"_build_{self.kind}")(rows, card)
        rows.addStretch(1)

        body.adjustSize()
        room = CARD_MAX_H - 50
        if body.sizeHint().height() > room:
            scroll = QScrollArea()
            scroll.setWidget(body)
            scroll.setWidgetResizable(True)
            scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarAlwaysOff)
            scroll.setFixedHeight(room)
            box.addWidget(scroll)
        else:
            box.addWidget(body)
        self.adjustSize()

    @staticmethod
    def _link(text, fn):
        b = QPushButton(text)
        b.setObjectName("link")
        b.setCursor(Qt.PointingHandCursor)
        b.clicked.connect(fn)
        return b

    @staticmethod
    def _muted(text):
        l = QLabel(text)
        l.setObjectName("muted")
        return l

    def _build_list(self, rows, card):
        items = card.get("items") or []
        if not items:
            rows.addWidget(self._muted("Empty."))
        for it in items:
            if it.get("checked") is None:
                l = QLabel("•  " + it["text"])
                l.setWordWrap(True)
                rows.addWidget(l)
                continue
            cb = QCheckBox(it["text"])
            cb.setChecked(bool(it["checked"]))
            cb.setCursor(Qt.PointingHandCursor)
            self._strike(cb)

            def toggled(state, cb=cb, text=it["text"]):
                self._strike(cb)
                self.on_action("toggle", (card["note_id"], text, cb.isChecked()))
            cb.toggled.connect(toggled)
            rows.addWidget(cb)
        left = sum(1 for it in items if it.get("checked") is False)
        if any(it.get("checked") is not None for it in items):
            self.left_label = self._muted(f"{left} left" if left else "All done ✓")
            rows.addWidget(self.left_label)

    def _build_diagnostics(self, rows, card):
        label = QLabel(card.get("text", ""))
        label.setTextFormat(Qt.PlainText)
        label.setWordWrap(True)
        label.setTextInteractionFlags(Qt.TextSelectableByMouse)
        rows.addWidget(label)

    def _strike(self, cb):
        f = cb.font()
        f.setStrikeOut(cb.isChecked())
        cb.setFont(f)
        label = getattr(self, "left_label", None)
        if label is not None:
            left = sum(1 for w in self.findChildren(QCheckBox) if not w.isChecked())
            label.setText(f"{left} left" if left else "All done ✓")

    def _build_agenda(self, rows, card):
        days = card.get("days") or []
        if not days:
            rows.addWidget(self._muted("Nothing planned."))
        for d in days:
            day = QLabel(d["label"].upper())
            day.setObjectName("day")
            rows.addWidget(day)
            for e in d["events"]:
                text = f"{e['time']:>7}   {e['title']}" + ("  ↻" if e.get("repeat") else "")
                b = QPushButton(text)
                b.setObjectName("event")
                b.setCursor(Qt.PointingHandCursor)
                b.setToolTip("Open the calendar in MyNotion")
                b.clicked.connect(lambda: self.on_action("open", "calendar"))
                rows.addWidget(b)

    def _build_reminder(self, rows, card):
        q = QLabel(card["text"])
        q.setWordWrap(True)
        rows.addWidget(q)
        buttons = QHBoxLayout()
        buttons.setContentsMargins(0, 8, 0, 0)
        for label, payload in (("Snooze 5 min", 5), ("10 min", 10), ("Done", None)):
            b = QPushButton(label)
            b.setCursor(Qt.PointingHandCursor)
            if payload is None:
                b.setObjectName("yes")
                b.clicked.connect(lambda: self.on_action("close", None))
            else:
                b.clicked.connect(lambda _=False, m=payload: self.on_action("snooze", m))
            buttons.addWidget(b)
        rows.addLayout(buttons)

    def _build_dictation(self, rows, card):
        text = QLabel(card.get("text") or "Listening… start talking.")
        text.setWordWrap(True)
        if not card.get("text"):
            text.setObjectName("muted")
        rows.addWidget(text)
        rows.addWidget(self._muted(f"{card.get('words', 0)} words · say “stop” to save, “scratch that” to undo"))
        buttons = QHBoxLayout()
        buttons.setContentsMargins(0, 8, 0, 0)
        buttons.addStretch(1)
        for label, say in (("Cancel", "cancel dictation"), ("Save", "stop dictating")):
            b = QPushButton(label)
            b.setCursor(Qt.PointingHandCursor)
            if say == "stop dictating":
                b.setObjectName("yes")
            b.clicked.connect(lambda _=False, t=say: self.on_action("answer", t))
            buttons.addWidget(b)
        rows.addLayout(buttons)

    def _build_confirm(self, rows, card):
        q = QLabel(card["text"][:1].upper() + card["text"][1:] + "?")
        q.setWordWrap(True)
        rows.addWidget(q)
        buttons = QHBoxLayout()
        buttons.setContentsMargins(0, 8, 0, 0)
        buttons.addStretch(1)
        for label, answer in (("No", "no"), ("Yes", "yes")):
            b = QPushButton(label)
            b.setCursor(Qt.PointingHandCursor)
            if answer == "yes":
                b.setObjectName("yes")
            b.clicked.connect(lambda _=False, a=answer: self.on_action("answer", a))
            buttons.addWidget(b)
        rows.addLayout(buttons)


# ── Overlay window ────────────────────────────────────────────────────────────

class Overlay(QWidget):
    def __init__(self, bridge: OverlayBridge, make_avatar=None):
        """make_avatar(parent) -> the avatar's view (ui/avatar_view.make_view), or None for the orb alone."""
        super().__init__(None, Qt.FramelessWindowHint | Qt.WindowStaysOnTopHint | Qt.Tool)
        self.bridge = bridge
        self.setAttribute(Qt.WA_TranslucentBackground)
        self.setMouseTracking(True)
        self.avatar = None
        if make_avatar:
            try:
                self.avatar = make_avatar(self)
                link = getattr(self.avatar, "link", None)
                if link is not None:
                    link._share = bridge.share_avatar
                    bridge.avatar_link = link
            except Exception as e:      # she never stops the overlay: the orb is always there
                print(f"[Avatar] couldn't be created: {type(e).__name__}")
                bridge.avatar_status = f"couldn't be created ({type(e).__name__})"
        # her box: the view says how big it wants to be (a loaded model is taller than the built-in figure)
        self.avatar_w, self.avatar_h = getattr(self.avatar, "box", None) or (AVATAR_W, AVATAR_H)
        self._avatar_base = getattr(self.avatar, "base_box", (self.avatar_w, self.avatar_h))
        self._avatar_scale = self.avatar_h / self._avatar_base[1]
        self._avatar_size = 1.0
        # with an avatar the window is taller, so cards keep their room above her
        self.win_w, self.win_h = WIN_W, WIN_H + (self.avatar_h - ORB_BOX if self.avatar else 0)
        self.full_h = self.win_h        # the wide layout's height
        self._avatar_on = False         # she is showing (the orb isn't painted)
        self._input_shaped = False      # clicks are limited by the X11 input shape, not by a mask
        self._full_mask_size = None
        self._avatar_failed = False
        self._fed = {"level": 0.0, "look": 0.0, "props": 0.0, "room": 0.0}
        from ui.avatar_view import Travel
        self._travel = Travel()         # her window following her walks across the screen
        self._seat_h = None             # how far above the bottom of her box a window's top is when she sits on it
        self._headroom = 0              # and how far above that her head reaches
        self._perch = None              # (window id, its left, its top) while she sits on top of another window
        self._room_where = "desktop"    # desktop | entering | in_room (MyNotion's room draws her: ui/room_handover.py)
        self._room_since = 0.0
        self._room_check_at = -1.0
        self._room_wid = None           # MyNotion's window, the last time it was in front
        self._room_front = None         # the kind of app in front at the last check
        # inside another app (ui/app_inside.py decides; ui/app_ledges.py says where she can be there)
        self._inside_where = "out"      # out | going | in
        self._inside_since = 0.0
        self._inside_check_at = -1.0
        self._inside_wid = None         # the window she's going to or in
        self._inside_pid = None
        self._inside_front = None       # the window in front at the last check (her time there starts with it)
        self._inside_rect = None        # its frame (left, top, right, bottom) at the last check
        self._inside_plan = None
        self._inside_elements = None    # the last scan's elements (the next scan's scroll is read against them)
        self._inside_ledges = []        # the plan's ledges with ids (≤ -2000) kept across scans (app_ledges.match_ledges)
        self._inside_lost_at = None
        self._inside_return = None      # (size, box position, floor) to go back to when she comes out
        self._inside_anim = None        # visible parabolic jump arc when stepping into/out of an app
        self._app_layout = None         # ui/app_layout.AppLayout, started on first use
        self._light_sampler = None      # ui/desktop_light.LightSampler, started on first use
        self._aloft = False             # she jumped up onto a window and hasn't come down yet
        self._seat_lost = None          # (when, why): her seat looked gone; she hops down only if it stays gone
        self._dropping = False          # told to hop down, and she hasn't landed yet
        self._behind = None             # the window she is behind (the page says), its part of her isn't drawn
        self._cover = None              # that window's rectangle in this window's coordinates, or None
        self._over = "unknown"          # the window over her middle last time we looked (a new one: she hides)
        self._beside, self._beside_at = None, None
        self._seat_bans = {}            # window id -> until when it is no seat for her (she missed it: _seat_gone)   # the windows right beside her, and where her box was then
        self._scene_props = []          # auto-generated study props from Companion/AppContext
        self._desktop_ctrl = None       # DesktopController for real OS windows & ~/Desktop icons
        self._hide_avatar = QTimer(self)
        self._hide_avatar.setSingleShot(True)
        self._hide_avatar.timeout.connect(lambda: self.avatar and not self._avatar_on and self.avatar.hide())
        # Where her box is: inside the window (bx, by), and on the screen (_box_screen, what everything follows).
        # While she shows with nothing else up, the window is exactly her box, so it reaches the screen's edges when
        # she does (the window manager keeps a window on the screen: extra room beside her stopped her short);
        # bubbles, a card, the caption or the text box make it wide again, placed so that it fits on the screen.
        self._bx, self._by = self.win_w - self.avatar_w, self.win_h - self.avatar_h
        self._box_screen = QPoint(0, 0)
        self._wide = True
        self._placing = False
        self._work_area = None
        self._input_used = 0.0          # when the text box was last opened or typed in
        self.setFixedSize(self.win_w, self.win_h)
        self.setWindowTitle("Aria")

        self.font_ = QFont("Noto Sans", 10)
        self.font_small = QFont("Noto Sans", 9)

        self.state = bridge.state
        self.color = list(STATE_COLORS[self.state])
        self.level = 0.0
        self.flash = 0.0
        self.flash_color = FLASH_COLORS["unknown"]
        self.t = 0.0
        self._last_tick = time.monotonic()
        self._power_at = 0.0          # when the battery was last read (her frame rate and pixel ratio follow it)
        self.spin = 0.0            # plasma swirl phase (speeds up when busy/loud)
        self.particles = []        # sparks: {"x","y","vx","vy","age","life","size","hue","kind"}
        self.waves = []            # shockwave rings: {"age","life","strength"}
        self._spawn_acc = 0.0
        self._last_wave = 0.0
        self._prev_flash = 0.0

        self.bubbles = []          # [{"role", "text", "expire"}]
        self.card = None           # the Card widget currently shown (one at a time)
        self.card_expire = 0.0
        self.hover = False
        self._drag_from = None
        self._dragged = False
        self._mask_key = None

        self.input = QLineEdit(self)
        self.input.setFont(self.font_)
        self.input.setStyleSheet(INPUT_STYLE)
        self.input.setPlaceholderText("Message Aria…")
        self.input.setGeometry(self._input_rect())
        self.input.returnPressed.connect(self._submit)
        self.input.textEdited.connect(self._typed)
        self.capture_mode = False      # quick capture (Ctrl+Alt+N): the text is filed, not chatted about
        self.history = []              # what was typed, for ↑ / ↓ in the text box
        self._hist_pos = 0
        self._draft = ""
        self.input.installEventFilter(self)
        self.input.hide()

        bridge.stateChanged.connect(self._on_state)
        bridge.messageAdded.connect(self._on_message)
        bridge.remoteCommand.connect(self._on_remote)
        bridge.cardRequested.connect(self._on_card)
        bridge.actRequested.connect(self._on_act)
        bridge.visitRequested.connect(self._on_visit)
        bridge.glanceRequested.connect(self._on_glance)
        bridge.testChanged.connect(lambda card: self.avatar and self.avatar.link.set_test(card))
        bridge.rainChanged.connect(lambda on: self.avatar and self.avatar.link.set_rain(on))
        bridge.beatChanged.connect(lambda *b: self.avatar and self.avatar.link.set_beat(*b))
        bridge.bodyMoodChanged.connect(lambda *b: self.avatar and self.avatar.link.set_body_mood(*b))
        bridge.speechGestureRequested.connect(lambda g: self.avatar and self.avatar.link.set_speech_gesture(g))
        bridge.pianoChanged.connect(lambda on: self.avatar and self.avatar.link.set_piano(on))
        bridge.avatarSizeChanged.connect(self.set_avatar_size)
        bridge.scenePropsChanged.connect(self._on_scene_props)
        bridge.desktopControllerChanged.connect(lambda c: setattr(self, "_desktop_ctrl", c))
        self._glance = None             # (global QPoint, until monotonic time): where she looks instead of the mouse
        self._face = None               # (cx, cy, monotonic time): where the camera last saw your face
        bridge.faceSeen.connect(lambda cx, cy: setattr(self, "_face", (cx, cy, time.monotonic())))

        self._restore_position()
        self._floor_y = self._box_screen.y()    # where her box is when she stands (she jumps back down to it)

        self.timer = QTimer(self)
        self.timer.timeout.connect(self._tick)
        self.timer.start(16)

    # ── Geometry ──

    def _orb_corner(self) -> QPoint:
        """The orb and her box share their bottom-right corner. Her box may reach below the window (she fell asleep
        sitting on the bottom panel): the orb stays inside it, or the orb and the text box are drawn where nothing
        shows and she can't be opened."""
        corner = self._avatar_rect().bottomRight() + QPoint(1, 1)
        return QPoint(max(ORB_BOX, min(corner.x(), self.win_w)), max(ORB_BOX, min(corner.y(), self.win_h)))

    def _orb_center(self) -> QPointF:
        corner = self._orb_corner()
        return QPointF(corner.x() - ORB_BOX / 2, corner.y() - ORB_BOX / 2)

    def _orb_rect(self) -> QRect:
        corner = self._orb_corner()
        return QRect(corner.x() - ORB_BOX, corner.y() - ORB_BOX, ORB_BOX, ORB_BOX)

    def _avatar_rect(self) -> QRect:
        return QRect(self._bx, self._by, self.avatar_w, self.avatar_h)

    def set_avatar_size(self, size):
        """Scale her box (and everything measured in it) from the one setting, keeping its bottom-right corner and
        shrinking it evenly if the screen cannot hold it (a 2.5× box is taller than a 768 px screen)."""
        if not self.avatar:
            return
        self._avatar_size = max(0.8, min(2.5, float(size or 1.0)))
        if self._inside_where == "in":
            return                      # she's small inside an app: the new size applies when she comes out
        self._resize_box(self._avatar_size)

    def _resize_box(self, size, floor=0.8):
        from ui.avatar_view import scaled_box
        screen = self._screen_area()
        w, h = scaled_box(size, self._avatar_base, (screen.width(), screen.height()), floor=floor)
        if (w, h) == (self.avatar_w, self.avatar_h):
            return
        corner = self._box_screen + QPoint(self.avatar_w, self.avatar_h)
        old_h = self.avatar_h
        self.avatar_w, self.avatar_h = w, h
        self._avatar_scale = h / self._avatar_base[1]
        self.avatar.box = (w, h)
        if hasattr(self.avatar.link, "set_box"):
            self.avatar.link.set_box(w, h)
        self.full_h = WIN_H + (h - ORB_BOX)
        if self._seat_h is not None and old_h > 0:
            ratio = h / old_h
            self._seat_h *= ratio
            self._headroom *= ratio
        else:
            self._seat_h, self._headroom = None, 0
        self._perch, self._aloft, self._dropping, self._behind = None, False, False, None
        self.avatar.link.stop_trip()
        self._place(corner - QPoint(w, h))
        self._floor_y = self._box_screen.y()
        self._fed["room"] = self._fed["seats"] = self._fed["seat_h"] = 0.0

    def _wants_wide(self) -> bool:
        """Is anything up besides her (the orb, the text box, a bubble, a card)? The mouse over her isn't, by
        itself: the caption fits inside her box, and resizing the window every time the mouse crossed her made
        her jump for a frame. (With earlier messages to show, hovering brings those bubbles up, which does.)"""
        return bool(not self._avatar_on or self.input.isVisible() or self.card or self._visible_bubbles())

    def _place(self, box=None):
        """Put her box at `box` (its top-left on the screen; default: where it is) and fit the window round it:
        just her box, or the wide layout placed so it stays on the screen (her box keeps its place either way)."""
        if box is not None:
            self._box_screen = QPoint(box)
            if self._inside_where == "in" and self._inside_rect:
                self._inside_clip(self._inside_rect)     # (the clip is in her box's pixels)
        screen = self._screen_area()
        b = QRect(self._box_screen, QSize(self.avatar_w, self.avatar_h))
        wide = self._wants_wide()
        # Her box may stick out above the screen (up on a window high on the screen: only empty space above her
        # head is there) or below it (sitting on the bottom panel: her legs hang down behind it); the window never
        # does, or the window manager pushes it back, and her with it.
        if wide:
            w, h = WIN_W, self.full_h
            left = max(screen.left(), min(b.right() + 1 - w, screen.right() + 1 - w))
            top = max(screen.top(), min(b.bottom() + 1 - h, screen.bottom() + 1 - h))
            left = min(left, b.left())
            top = min(screen.bottom(), min(top, max(b.top(), screen.top())))
            w = max(1, max(w, b.right() + 1 - left))
            h = max(1, min(b.bottom(), screen.bottom()) + 1 - top)
        else:
            left = b.left()
            top = min(screen.bottom(), max(b.top(), screen.top()))
            w = max(1, self.avatar_w)
            h = max(1, min(b.bottom(), screen.bottom()) + 1 - top)
        bx, by = b.left() - left, b.top() - top
        changed = (bx, by, w, h, wide) != (self._bx, self._by, self.win_w, self.win_h, self._wide)
        self._bx, self._by, self.win_w, self.win_h, self._wide = bx, by, w, h, wide
        self._placing = True
        try:
            if changed:
                # New size and new place in ONE request to the window manager. Resizing and then moving left a
                # frame in between where the window had grown but not moved yet, with her drawn a few hundred
                # pixels off: the flash when bubbles or the text box came up.
                growing = w >= self.width() and h >= self.height()
                self.setMinimumSize(min(w, self.width()), min(h, self.height()))
                self.setMaximumSize(max(w, self.width()), max(h, self.height()))
                if self.avatar and not growing:
                    self.avatar.setGeometry(self._avatar_rect())
                self.setGeometry(left, top, w, h)
                self.setFixedSize(w, h)
                if self.avatar and growing:
                    self.avatar.setGeometry(self._avatar_rect())
                self.input.setGeometry(self._input_rect())
                if self.card:
                    self.card.move(self._card_pos())
                self._mask_key = None
            if self.pos() != QPoint(left, top):
                self.move(left, top)
        finally:
            self._placing = False
        if changed:
            self._update_mask()
            self.update()

    def _check_work_area(self):
        """A changed screen or panel invalidates her old floor, seat and cropped window."""
        screen = self._screen_area()
        previous, self._work_area = self._work_area, QRect(screen)
        if previous is None or previous == screen:
            return
        self._travel.drop()
        if self.avatar:
            self.avatar.link.stop_trip()
            self._behind = None
            self._set_cover(self.avatar.link, None)
        self._perch, self._aloft, self._dropping, self._seat_lost = None, False, False, None
        before = QPoint(self._bx, self._by)
        self._place(QPoint(max(screen.left(), min(self._box_screen.x(), screen.right() + 1 - self.avatar_w)),
                           max(screen.top(), min(self._box_screen.y(), screen.bottom() + 1 - self.avatar_h))))
        if self._drag_from is not None:
            self._drag_from += QPoint(self._bx, self._by) - before
        self._floor_y = self._box_screen.y()
        self._fed["room"] = self._fed["seats"] = 0.0

    def moveEvent(self, e):
        super().moveEvent(e)
        if not self._placing:               # dragged, or moved by the window manager: her box went with it
            self._box_screen = self.pos() + QPoint(self._bx, self._by)

    def _anchor_rect(self) -> QRect:
        """What bubbles, cards, the caption and the text box are laid out against: her while she shows, else the orb."""
        return self._avatar_rect() if self._avatar_on else self._orb_rect()

    def _stack_origin(self):
        """(right edge, bottom edge) that cards and bubbles stack up from."""
        if self._avatar_on:                 # (above her box, or over her head when her box sticks out above the screen)
            return self.win_w - 8, max(self._avatar_rect().top() + 6, 120)
        o = self._orb_rect()
        return o.right() + 1 - (ORB_BOX - 2 * ORB_R) / 2 + 4, o.top() + 6

    def _input_rect(self) -> QRect:
        w, h = 260, 38
        if self._avatar_on:             # a bar across the bottom of her box, under her middle as far as it fits
            r = self._avatar_rect()
            x = max(4, min(r.center().x() - w // 2, self.win_w - w - 4))
            # (sitting on the bottom panel, the bottom of her box is below the window: the bar stays inside it,
            # just above the panel, or there would be nowhere to type)
            return QRect(x, min(r.bottom() + 1 - 14 - h, self.win_h - 4 - h), w, h)
        c = self._orb_center()
        return QRect(int(c.x() - ORB_R - 18 - w), int(c.y() - h / 2), w, h)

    def _in_orb(self, pos) -> bool:
        """On the orb, or on her while she shows (an ellipse in the upper 80% of her box, not the box's corners)."""
        if self._avatar_on:
            from ui.xshape import HER_WIDTH
            r = self._avatar_rect()
            rx, ry = r.width() * HER_WIDTH / 2, r.height() * 0.4
            return ((pos.x() - (r.left() + r.width() / 2)) / rx) ** 2 + ((pos.y() - (r.top() + ry)) / ry) ** 2 <= 1
        c = self._orb_center()
        return math.hypot(pos.x() - c.x(), pos.y() - c.y()) <= ORB_R + 14

    # ── The avatar (ui/avatar_view.py). The orb is painted whenever she isn't showing. ──

    def _shows_avatar(self) -> bool:
        a = self.avatar
        return bool(a and a.link.ready and not a.link.failed and self.isVisible()
                    and self.state not in ("booting", "error") and self._room_where != "in_room")

    ROOM_CHECK_S = 0.25

    def _room_step(self, now):
        """Into MyNotion's room and back out (ui/room_handover.decide), a few times a second."""
        if now - self._room_check_at < self.ROOM_CHECK_S:
            return
        self._room_check_at = now
        from ui.desktop_windows import active_window_info
        from ui.room_handover import decide, front_kind
        info = active_window_info()
        front = front_kind(info, os.getpid())
        if self._room_where == "desktop" and front != self._room_front:
            self._room_since = now                   # MyNotion's time in front starts when it comes to the front
        self._room_front = front
        if front == "mynotion":
            self._room_wid = info[0]
        try:
            visible, subscribed = self.bridge.room_status()
        except Exception:
            visible, subscribed = False, False
        state = self.state if self.isVisible() else "hidden"
        arrived = bool(self._perch and self._perch[0] == self._room_wid)
        where, action = decide(self._room_where, front, visible, subscribed, state, now, self._room_since, arrived)
        if where != self._room_where:
            self._room_where, self._room_since = where, now
        link = getattr(self.avatar, "link", None)
        if action == "walk_to_window" and link is not None and self._room_wid:
            link.visit(self._room_wid)
        elif action == "cancel" and link is not None:
            link.stop_trip()
        elif action == "fade_out_enter":
            if link is not None and hasattr(link, "hop"):
                link.hop()
            ev = {"type": "enter"}
            if self._room_wid:
                from ui.desktop_windows import window_rect
                win = window_rect(self._room_wid)
                if win is not None:
                    mid = self._box_screen.x() + self.avatar_w / 2
                    ev["side"] = "left" if mid < (win.left + win.right) / 2 else "right"
            self.bridge.room_push(ev)
        elif action == "leave_fade_in":
            self.bridge.room_push({"type": "leave"})
            if hasattr(self.avatar, "setGeometry"):
                self._sync_avatar()
            if link is not None and hasattr(link, "hop"):
                link.hop()
        if action in ("fade_out_enter", "leave_fade_in"):
            self.update()

    INSIDE_CHECK_S = 0.5
    PLAN_FRESH_S = 2.5          # a scan older than this is no layout

    def _inside_step(self, now):
        """Into the app in front and back out (ui/app_inside.decide_inside), twice a second."""
        if now - self._inside_check_at < self.INSIDE_CHECK_S or self._room_where != "desktop":
            return
        self._inside_check_at = now
        from ui import desktop_windows as dw
        from ui.app_inside import NEVER, decide_inside
        from ui.app_ledges import inside_plan, match_ledges
        from ui.room_handover import front_kind
        info = dw.active_window_info()
        front = front_kind(info, os.getpid())
        wid = info[0] if info else None
        from ui.app_inside import GO_IN_AFTER_S, GO_IN_STATES
        state = self.state if self.isVisible() else "hidden"
        if self._inside_where == "out":
            if wid != self._inside_front or state not in GO_IN_STATES:
                self._inside_since = now            # this app's time in front (her free time) starts now
            self._inside_front = wid
            target = wid if front not in NEVER else None
            if target:
                self._inside_wid, self._inside_pid = target, info[3]
        target = self._inside_wid if (self._inside_where != "out" or front not in NEVER) else None
        win = dw.window_rect(target) if target else None
        rect = (win.left, win.top, win.right, win.bottom) if win else None
        plan = None
        # (the tree is only read when it can matter: a couple of seconds before she might go in, or while she's
        # going or in; an app answering accessibility calls all day costs it)
        looking = self._inside_where != "out" or now - self._inside_since >= GO_IN_AFTER_S - self.SCAN_AHEAD_S
        if rect and self._inside_pid and looking:
            if self._app_layout is None:
                from ui.app_layout import AppLayout
                self._app_layout = AppLayout()
            self._app_layout.request(self._inside_pid, (rect[0], rect[1], rect[2] - rect[0], rect[3] - rect[1]))
            got = self._app_layout.latest()
            if got and got[0] == self._inside_pid and time.monotonic() - got[3] <= self.PLAN_FRESH_S:
                sx, sy = rect[0] - got[1][0], rect[1] - got[1][1]     # the window moved since that scan
                elements = [{**e, "x": e["x"] + sx, "y": e["y"] + sy} for e in got[2]] if (sx or sy) else got[2]
                from ui.app_ledges import scroll_shift
                dy = scroll_shift(self._inside_elements, elements) if self._inside_elements else None
                keep_y = (self._perch[2] + (dy or 0)) if (self._inside_where == "in" and self._perch) else None
                plan = inside_plan(elements, rect, self._avatar_base[1], keep_y=keep_y)
                if plan is not None:
                    plan["dy"] = dy
                    self._inside_elements = elements
        moved = 0.0
        if rect and self._inside_rect:
            moved = sum(abs(a - b) for a, b in zip(rect, self._inside_rect))   # moved, or resized
        if plan is None:
            self._inside_lost_at = self._inside_lost_at if self._inside_lost_at is not None else now
        else:
            self._inside_lost_at = None
        arrived = bool(self._perch and self._perch[0] == self._inside_wid)
        where, action = decide_inside(self._inside_where, front, wid, plan is not None, state, now,
                                      self._inside_since, moved, arrived, self._inside_lost_at, self._inside_wid)
        if where != self._inside_where:
            print(f"[Inside] {self._inside_where} -> {where} ({action}; {front}, window {self._inside_wid}, "
                  f"plan {'yes' if plan else 'no'}, {state})")
            self._inside_where, self._inside_since = where, now
        elif where == "out" and now - getattr(self, "_inside_said", 0.0) >= 10 and front not in NEVER:
            self._inside_said = now
            print(f"[Inside] waiting: {front}, {now - self._inside_since:.0f} s in front, "
                  f"plan {'yes' if plan else 'no'}, {state}, looking {looking}")
        link = getattr(self.avatar, "link", None)
        if action == "walk_to_window" and link is not None:
            link.visit(self._inside_wid)
        elif action == "cancel" and link is not None:
            link.stop_trip()
        elif action == "step_in":
            self._inside_plan = plan
            self._inside_ledges = match_ledges([], plan["ledges"])
            self._inside_rect = rect
            self._step_in(rect, plan)
        elif action == "step_out":
            self._step_out()
        if self._inside_where == "in" and plan is not None:
            self._inside_rect = rect
            self._inside_plan = plan
            next_ledges = match_ledges(self._inside_ledges, plan["ledges"], dy=plan.get("dy"))
            if not self._travel.done and self._inside_ledges:
                shift = plan.get("dy") or 0
                have = {l["id"] for l in next_ledges}
                for old in self._inside_ledges:
                    ny = old["y"] + shift
                    if old["id"] not in have and rect[1] < ny < rect[3]:
                        next_ledges.append({**old, "y": ny})
            self._inside_ledges = next_ledges
            if not self._inside_anim:
                self._inside_floor(rect)
            else:
                self._floor_y = rect[3] - self.avatar_h - 4
                tx = max(rect[0], min(rect[2] - self.avatar_w, self._inside_anim["to"].x()))
                self._inside_anim["to"] = QPoint(tx, self._floor_y)
                self._inside_anim["rect"] = rect
            self._inside_clip(rect)
        self._inside_rect = rect if self._inside_where != "out" else None
        if self._inside_where == "out":
            self._inside_plan, self._inside_ledges, self._inside_elements = None, [], None

    SCAN_AHEAD_S = 2.0          # start reading an app's layout this long before she might go in
    JUMP_IN_FOR_S = 15.0        # after going in she's asked to jump onto a ledge for this long

    def _inside_floor(self, rect):
        """Inside: her floor is the window's bottom, and her box stays within its sides (it moved or was resized).
        Never yank her box while a walk or perch jump is in flight."""
        self._floor_y = rect[3] - self.avatar_h - 4
        if not self._travel.done:
            return
        x = max(rect[0], min(rect[2] - self.avatar_w, self._box_screen.x()))
        y = self._box_screen.y() if (self._perch or self._aloft) else self._floor_y
        if (x, y) != (self._box_screen.x(), self._box_screen.y()):
            self._place(QPoint(x, y))

    def _inside_clip(self, rect):
        link = getattr(self.avatar, "link", None)
        if link is not None and rect:
            box = self._box_screen
            link.set_clip({"left": rect[0] - box.x(), "top": rect[1] - box.y(),
                           "right": rect[2] - box.x(), "bottom": rect[3] - box.y()})

    def _step_in(self, rect, plan):
        """She jumps in: small, leaping from the window's top edge down to the window's floor inside."""
        self._inside_return = (QPoint(self._box_screen), self._floor_y, self._perch if self._aloft else None)
        pre_top = self._box_screen.y()
        self._resize_box(plan["scale"], floor=0.2)
        self._perch, self._aloft, self._dropping, self._behind = None, False, False, None
        link = getattr(self.avatar, "link", None)
        if link is not None:
            link.stop_trip()                        # always clear perched/walk/visit even if size was unchanged
            if hasattr(link, "hop"):
                link.hop()
            if hasattr(link, "set_desktop_elements"):
                link.set_desktop_elements({"windows": [], "icons": []})   # (the desktop's icons aren't in here)
        half = self.avatar_w // 2
        cx = max(rect[0] + half, min(rect[2] - half, self._box_screen.x() + half))
        end_y = rect[3] - self.avatar_h - 4
        start_y = max(rect[1], min(end_y, pre_top))
        self._place(QPoint(cx - half, start_y))
        self._floor_y = end_y
        self._fed["seats"] = 0.0
        self._inside_jump = time.monotonic() + self.JUMP_IN_FOR_S   # she jumps up onto a ledge (asked till she does)
        self._inside_stood = False
        self._inside_anim = {
            "kind": "in",
            "from": QPoint(cx - half, start_y),
            "to": QPoint(cx - half, end_y),
            "t0": time.monotonic(),
            "dur": 0.50,
            "arc": min(48.0, 26.0 + max(0, end_y - start_y) * 0.08),
            "rect": rect,
        }
        self._inside_clip(rect)

    def _step_inside_anim(self, now):
        anim = getattr(self, "_inside_anim", None)
        if not anim:
            return
        p = min(1.0, max(0.0, (now - anim["t0"]) / anim["dur"]))
        e = p * (2.0 - p)
        fx, fy = anim["from"].x(), anim["from"].y()
        tx, ty = anim["to"].x(), anim["to"].y()
        x = int(round(fx + (tx - fx) * e))
        y = int(round(fy + (ty - fy) * e - anim["arc"] * math.sin(math.pi * p)))
        rect = anim.get("rect") or self._inside_rect
        if rect and anim["kind"] == "in":
            y = min(rect[3] - self.avatar_h, y)
        self._place(QPoint(x, y))
        if p >= 1.0:
            self._inside_anim = None
            self._fed["seats"] = 0.0
            self._place(anim["to"])
            link = getattr(self.avatar, "link", None)
            if link is not None and anim["kind"] == "in":
                if hasattr(link, "act"):
                    link.act("happy")
                elif hasattr(link, "do"):
                    link.do("happy")

    def _step_out(self):
        """Back out at the size you chose: on the window she sat on before, if it's still there as it was; else on
        her floor, where she was. Never on air."""
        self._inside_anim = None
        link = getattr(self.avatar, "link", None)
        if link is not None:
            link.set_clip(None)
            link.stop_trip()
            if hasattr(link, "hop"):
                link.hop()
        at, floor, perch = self._inside_return or (QPoint(self._box_screen), self._floor_y, None)
        self._inside_return = None
        self._inside_rect = None
        self._resize_box(self._avatar_size)
        from ui.desktop_windows import window_rect
        win = window_rect(perch[0]) if perch else None
        if perch and win and (win.left, win.top) == (perch[1], perch[2]):
            self._place(at)
            self._floor_y = floor
            self._perch, self._aloft = perch, True
        else:
            self._place(QPoint(at.x(), floor))
            self._floor_y = floor
            self._perch, self._aloft = None, False
        self._fed["seats"] = 0.0

    def _inside_seats(self, link, box, free, standing):
        """Inside an app: her seats are its ledges, her hideouts its pictures (_watch_seats does the rest)."""
        from ui.desktop_windows import usable_seats
        now = time.monotonic()
        cx = box.center().x()
        link.set_hideouts([])           # (ducking behind its pictures needs its own cover handling: not yet)
        out = []
        on_floor = (not self._aloft and not self._perch and self._behind is None
                    and not self._dropping and not self._inside_anim and self._box_screen.y() == self._floor_y)
        min_rise = (self._seat_h + max(12, round(self.avatar_h * 0.05))) if self._seat_h else 0
        if on_floor:
            for s in usable_seats(free, self._seat_bans, now):
                if s.right - s.left >= self.avatar_w * 0.5 and (not min_rise or box.bottom() - s.top > min_rise):
                    out.append({"x": (s.left + s.right) // 2 - cx, "half": (s.right - s.left) // 2,
                                "y": s.top - box.bottom(), "corners": [], "id": s.id})
        link.set_seats(out, self._floor_y - self._box_screen.y())
        jump = getattr(self, "_inside_jump", None)
        if jump and (self._aloft or self._perch or self._dropping or now > jump):
            self._inside_jump = None    # she's up (or it didn't work out: her own idle takes over)
        elif jump and out and standing and self._travel.done and hasattr(link, "do"):
            if not getattr(self, "_inside_stood", False):
                self._inside_stood = True
                link.do("stand")
            link.do("perch")

    def _sync_avatar(self):
        """Bring her in or send her away to match the state. Called on every state change, when the overlay is
        shown or hidden, and each tick (her page becomes ready, or fails, on its own time)."""
        a = self.avatar
        if not a:
            return
        if a.link.failed and not self._avatar_failed:
            self._avatar_failed = True
            self.bridge.avatar_status = a.link.failed
            try:
                from Engines import Diagnostics
                Diagnostics.problem("avatar", a.link.failed)
            except Exception as e:
                print(f"[Avatar] {a.link.failed} ({type(e).__name__} while logging it)")
        show = self._shows_avatar()
        if show == self._avatar_on:
            return
        self._avatar_on = show
        self._mask_key = None
        self.input.setGeometry(self._input_rect())
        if self.card:
            self.card.move(self._card_pos())
        if show:
            self._hide_avatar.stop()
            a.setGeometry(self._avatar_rect())
            a.show()
            a.link.resume()
            a.link.fade(True)
            from Engines.AvatarEvents import focus_scene
            if self.state not in ("sleeping", "companion") and focus_scene(self.bridge.timers, time.time()) == "off":
                a.link.wave()
            self._fed = {"level": 0.0, "look": 0.0, "props": 0.0, "room": 0.0}
        else:
            a.link.fade(False)
            a.link.pause()              # nothing is drawn while she's away; the fade is the page's own transition
            if self._avatar_failed:
                a.hide()
            else:
                self._hide_avatar.start(FADE_MS)
        self.update()

    def _feed_body(self, link, now):
        """Her state, talk level and speech: wherever her body is (the overlay, or MyNotion's room, which the link
        shares them with while the overlay doesn't show her)."""
        from Engines.AvatarEvents import focus_scene
        link.set_focus(focus_scene(self.bridge.timers, time.time()))
        link.set_state(self.state)
        if now - self._fed.get("level", 0.0) >= 1 / 20:
            self._fed["level"] = now
            link.set_level(self.bridge.mic, self.bridge.out)
        # her mouth's timeline, once per piece of speech, with how long ago it started (it plays on the page's clock)
        speaking = self.bridge.speaking
        if speaking is not self._fed.get("speech"):
            self._fed["speech"] = speaking
            link.set_speech(speaking[1], time.monotonic() - speaking[0])

    def _feed_avatar(self, now):
        """What she needs to know while she shows, no more often than it can matter."""
        link = self.avatar.link
        self._feed_body(link, now)
        # the text box open or a card up: you're dealing with her, so she stays where she is
        link.set_engaged(bool(self.input.isVisible() or self.card))
        # typing to her: she watches the box while you type (told only that a key was typed, never what)
        link.set_typing(self.input.isVisible())
        if self.bridge.typed_at != self._fed.get("typed", 0.0):
            self._fed["typed"] = self.bridge.typed_at
            if self.input.isVisible():
                link.typed()
        if now - self._fed["look"] >= 1 / 15:
            self._fed["look"] = now
            glance = self._glance if self._glance and time.monotonic() < self._glance[1] else None
            r = self._avatar_rect()
            # She doesn't follow the mouse (Lala: it felt like being tracked). Without a glance she is told "straight
            # ahead": while she talks, listens or the text box/card is open she looks at you; idle, the target stays
            # still, so after a few seconds her eyes wander round on their own (avatar.js gazeWander).
            if glance:
                p = self.mapFromGlobal(glance[0])
                link.look_at(max(-1.0, min(1.0, (p.x() - r.center().x()) / LOOK_REACH)),
                             max(-1.0, min(1.0, (r.center().y() - p.y()) / LOOK_REACH)))
            else:
                link.look_at(*face_look(self._face, self._talking(), time.monotonic()))
            # where the pointer itself is, beside her (she may reach for it), and whether it moved: the pointer, not
            # her box moving under it
            cursor = QCursor.pos()
            moved = cursor != self._fed.get("cursor")
            self._fed["cursor"] = cursor
            here = self.mapFromGlobal(cursor)
            link.set_pointer(here.x() - r.center().x(), r.bottom() - here.y(), moved)
        if now - self._fed.get("room", 0.0) >= 0.5:
            self._fed["room"] = now
            link.set_room(*self._room())
        # Her seat height is asked again every few seconds: asked once at start, the page could answer before it
        # was sized to her box (13 px instead of ~200), and every landing on a window then looked like a miss
        # ("no window under her after landing") and she hopped straight back down.
        if (self._seat_h is None or now - self._fed.get("seat_h", 0.0) >= 5) and hasattr(self.avatar, "ask_seat_height"):
            self._fed["seat_h"] = now
            self.avatar.ask_seat_height(self._got_seat_height)
        if now - self._fed.get("seats", 0.0) >= (0.25 if self._perch else 0.6) and self._seat_h:
            self._fed["seats"] = now
            self._watch_seats(link)
        if self._drag_from is None and hasattr(self.avatar, "ask_travel"):
            self.avatar.ask_travel(self._on_travel)
        if self._behind is not None and now - self._fed.get("cover", 0.0) >= 1 / 15 and self._seat_h is not None:
            self._fed["cover"] = now
            self._follow_cover(link)
        if now - self._fed["props"] >= 1.0:
            self._fed["props"] = now
            from ui.avatar_view import props_for
            link.set_props(props_for(self.state, self.bridge.mic_open, self.bridge.timers, time.time()))
        if now - self._fed.get("desktop_ev", 0.0) >= 0.4 and hasattr(self.avatar, "ask_desktop_event"):
            self._fed["desktop_ev"] = now
            self.avatar.ask_desktop_event(self._on_desktop_event)
        if now - self._fed.get("light", 0.0) >= 1.5 and QGuiApplication.platformName() == "xcb":
            self._fed["light"] = now
            if self._light_sampler is None:
                from ui.desktop_light import LightSampler
                self._light_sampler = LightSampler()
            sc = self._screen_area()
            box = (self._box_screen.x(), self._box_screen.y(),
                   self._box_screen.x() + self.avatar_w, self._box_screen.y() + self.avatar_h)
            container = self._inside_rect if self._inside_where == "in" else None
            self._light_sampler.request(box, (sc.left(), sc.top(), sc.right(), sc.bottom()), container=container)
            amb = self._light_sampler.latest()
            if amb is not None and hasattr(link, "set_ambient_light"):
                link.set_ambient_light(amb)

    def _sync_power(self):
        """While on battery, cap her at 60 fps and a 1.5x pixel ratio; plugged in, back to the screen's own rate."""
        status = ""
        try:
            from Engines.Battery import read_battery
            got = read_battery()
            status = got[1] if got else ""
        except Exception:
            pass
        if not hasattr(self.avatar, "set_power"):
            return
        try:
            self.avatar.set_power(status)
        except Exception as e:
            print(f"[Avatar] power settings: {e}")

    def _room(self):
        """Pixels of screen beside her box, (left, right): how far she may walk about on this screen (inside an
        app: within its window)."""
        box = self._avatar_rect().translated(self.pos())
        if self._inside_where == "in" and self._inside_rect:
            r = self._inside_rect
            return max(0, box.left() - r[0]), max(0, r[2] - box.right())
        screen = (self.screen() or QApplication.primaryScreen()).availableGeometry()
        return max(0, box.left() - screen.left()), max(0, screen.right() - box.right())

    def _screen_area(self):
        return (self.screen() or QApplication.primaryScreen()).availableGeometry()

    def _got_seat_height(self, px, headroom=None):
        """How far above the bottom of her box a window's top is when she sits on it, and how far her head reaches
        above it (the rest of her box above that is empty: it may stick out above the screen)."""
        self._seat_h = px
        self._headroom = headroom if headroom is not None else self.avatar_h - px

    def _seats_here(self):
        """The open windows and the seats on them (ui/desktop_windows.py), for her box on this screen. Inside an app:
        its ledges instead (they ride along with the content like a window she sits on)."""
        from ui.desktop_windows import Seat, Win, open_windows, seats
        screen = self._screen_area()
        if self._inside_where == "in":
            ledges = self._inside_ledges
            return ([Win(l["id"], l["x0"], l["y"], l["x1"], l["y"] + 1) for l in ledges],
                    [Seat(l["id"], l["x0"], l["x1"], l["y"]) for l in ledges], screen)
        windows = open_windows(own=int(self.winId()))
        room = (screen.left(), screen.top(), screen.right(), screen.bottom())
        return windows, seats(windows, room, above=int(self._headroom) + 4), screen

    def _watch_seats(self, link):
        """Tell her where she could sit, and while she sits on a window, keep her on it: it moves, she rides along;
        it goes (closed, covered, made full-size), she hops down."""
        windows, free, screen = self._seats_here()
        box = self._avatar_rect().translated(self.pos())
        if not self._aloft and self._travel.done:
            self._floor_y = self._box_screen.y()                     # standing: this is her floor
        if self._aloft and not self._perch and not self._dropping and self._travel.done:
            self._perch = self._window_under()                      # landed before the window was read: look again
            if not self._perch:
                self._seat_gone(link, "no window under her after landing")
        if self._perch and self._perch[0] == PANEL:
            pass                                                    # the panel stays where it is
        elif self._perch:
            wid, left, top = self._perch
            mine = next((w for w in windows if w.id == wid), None)
            if mine and (mine.left, mine.top) != (left, top):        # it moved: so does she
                dx, dy = mine.left - left, mine.top - top
                self._place(self._box_screen + QPoint(dx, dy))
                self._perch = (wid, mine.left, mine.top)
                box = self._avatar_rect().translated(self.pos())
                if abs(dx) + abs(dy) >= 6 and hasattr(link, "seat_jolt"):
                    link.seat_jolt(dx, dy, False)
            cx = box.center().x()
            if any(s.id == wid and s.left <= cx <= s.right for s in free):
                self._seat_lost = None
            else:
                why = "window gone" if not mine else "edge covered or no room above it"
                self._seat_gone(link, why)
        # where she could hide: side edges of windows beside her, while she stands on her floor
        from ui.desktop_windows import covering, hideouts, usable_seats
        here = (box.left(), box.top(), box.right(), box.bottom())
        standing = not self._aloft and not self._perch and self._travel.done and self._behind is None
        if self._inside_where == "in":
            self._inside_seats(link, box, free, standing)
            return
        # (only edges she can walk out past with her whole box still on this screen)
        room = self.avatar_w // 2 + round(WALK_OUT_PX * self._avatar_scale)
        fits = lambda x, out: x >= screen.left() + room if out < 0 else x <= screen.right() - room   # noqa: E731
        link.set_hideouts([{"id": e.id, "x": e.x - box.center().x(), "out": e.out} for e in hideouts(windows, here)
                           if fits(e.x, e.out)] if standing else [])
        # a window opened or raised over her: she's behind it now (and goes out by an edge she can get to)
        over = covering(windows, here)
        over_id = over.id if over else None
        if standing and over and self._over not in ("unknown", over_id):
            far = 100_000                                           # an edge she can't use: out of the question
            left = over.left - box.center().x() if fits(over.left, -1) else -far
            right = over.right - box.center().x() if fits(over.right, 1) else far
            if (left, right) != (-far, far):
                link.hidden_by(over.id, left, right)
        self._over = over_id
        # a window come up right beside her while she stands still (opened, or moved there): she flinches away from
        # it and looks at it. Only between two readings with her box in the same place: her own walking past
        # windows changes what is beside her too, and isn't a surprise
        from ui.desktop_windows import arrived_beside, beside
        near = beside(windows, here) if standing and not over else None
        if near is not None and here == self._beside_at:
            side = arrived_beside(self._beside, near)
            if side:
                link.startle(side)
        self._beside, self._beside_at = near, here
        # where she could go: the free stretches, kept to where her whole box stays on the screen
        half_box = self.avatar_w // 2
        out = []
        # (only while she stands on her floor, not mid-jump or coming down: a seat's height is measured from where
        # her box is now, and measured in the air it sent her jumping short of the window, again and again)
        if standing and not self._dropping:
            for s in usable_seats(free, self._seat_bans, time.monotonic()):
                left, right = max(s.left, screen.left() + half_box), min(s.right, screen.right() - half_box)
                if right - left >= 2 * 60 + 20:
                    # which ends of the stretch are the window's own top corners (not where another window
                    # covers it or the screen cuts it): she may sit right on a corner and swing her legs
                    win = next((w for w in windows if w.id == s.id), None)
                    corners = [end for end, at, edge in ((-1, left, win and win.left), (1, right, win and win.right))
                               if win and abs(at - edge) <= 2]
                    out.append({"x": (left + right) // 2 - box.center().x(), "half": (right - left) // 2,
                                "y": s.top - box.bottom(), "corners": corners, "id": s.id})
        # an app maximized, or she stands at the bottom of the screen: the top edge of the bottom panel (the bottom of
        # the work area) is a seat, just below her feet: she sits down onto it where she stands (sitting "on the
        # floor" there floated over the app behind her: her feet are a little above the panel)
        from ui.desktop_windows import any_maximized
        at_bottom = box.bottom() >= screen.bottom() - 4
        if standing and not self._dropping and (at_bottom or any_maximized(own=int(self.winId()))):
            out.append({"x": 0, "half": screen.width(), "y": screen.bottom() + 1 - box.bottom() - 1, "low": 1})
        link.set_seats(out, self._floor_y - self._box_screen.y())
        self._sync_scene_props(link, box)

    def _on_scene_props(self, props):
        self._scene_props = list(props or ())

    def _on_desktop_event(self, ev):
        if not isinstance(ev, dict):
            return
        if self._desktop_ctrl:
            area = self._screen_area()
            screen = (area.left(), area.top(), area.right(), area.bottom())
            own_wid = int(self.winId()) if hasattr(self, "winId") else None
            self._desktop_ctrl.handle_avatar_event(ev, screen=screen, own_wid=own_wid)
        self.bridge.desktopEventReceived.emit(ev)

    def _sync_scene_props(self, link, box):
        """Sync study books (MyNotion) and real OS desktop elements (windows + ~/Desktop icons)."""
        if hasattr(link, "set_desktop_elements") and self._desktop_ctrl and not self._perch:
            area = self._screen_area()
            screen = (area.left(), area.top(), area.right(), area.bottom())
            own_wid = int(self.winId()) if hasattr(self, "winId") else None
            snap = self._desktop_ctrl.visible_snapshot(screen=screen, own_wid=own_wid)
            floor_y = self._floor_y + self.avatar_h
            cx = box.center().x()
            win_out = [{
                "id": w["id"], "title": w["title"], "movable": w["movable"],
                "leftPx": int(w["left"] - cx), "rightPx": int(w["right"] - cx),
                "topPx": int(floor_y - w["top"]), "bottomPx": int(floor_y - w["bottom"]),
            } for w in snap.get("windows") or ()]
            icon_out = [{
                "id": ic["id"], "name": ic["name"], "path": ic["path"], "kind": ic["kind"],
                "xPx": int(ic["x"] - cx), "yPx": int(floor_y - ic["y"]), "covered": bool(ic.get("covered")),
            } for ic in snap.get("icons") or ()]
            link.set_desktop_elements({"windows": win_out, "icons": icon_out})

        if not hasattr(link, "set_scene_props"):
            return
        raw = self._scene_props
        if not raw:
            link.set_scene_props([])
            return
        surface = str(self._perch[0]) if self._perch else "floor"
        formatted = []
        for i, p in enumerate(raw):
            item = dict(p)
            item["xPx"] = round((-120 if i % 2 == 0 else 120) + (i // 2) * (-75 if i % 2 == 0 else 75))
            item["minPx"] = -260
            item["maxPx"] = 260
            item["surface"] = surface
            formatted.append(item)
        link.set_scene_props(formatted)

    def _seat_gone(self, link, why):
        """Her seat looks gone. One reading isn't enough (a window being redrawn, raised or read mid-move looks gone
        for a moment): she hops down once it has looked gone for SEAT_LOST_S, and the log says why."""
        now = time.monotonic()
        if self._seat_lost is None:
            self._seat_lost = (now, why)
            if self._perch and self._perch[0] != PANEL and hasattr(link, "seat_jolt"):
                link.seat_jolt(0, 0, True)
            return
        if now - self._seat_lost[0] < SEAT_LOST_S:
            return
        print(f"[Avatar] hopped down: {why}" + (f" ({self._under_miss})" if "no window under" in why and
                                                 getattr(self, "_under_miss", None) else ""))
        if "no window under" in why and getattr(self, "_missed_seat", None):
            # the window she couldn't land on is not a seat for a while: she never jumps at it again and again
            self._seat_bans[self._missed_seat] = now + SEAT_BAN_S
        self._seat_lost, self._perch, self._dropping = None, None, True
        link.drop_down()

    def _follow_cover(self, link):
        """While she is behind a window: the part of her it covers is cut out, wherever it and she are now."""
        from ui.desktop_windows import window_rect
        win = window_rect(self._behind)
        box = self._avatar_rect().translated(self.pos())
        if win is None or not QRect(win.left, win.top, win.right - win.left, win.bottom - win.top).intersects(box):
            # it closed, was minimized or moved off her: all of her shows again, and she stops peeking at nothing
            self._behind = None
            self._set_cover(link, None)
            link.unhide()
            return
        self._set_cover(link, QRect(win.left, win.top, win.right - win.left, win.bottom - win.top).translated(-self.pos()))
        link.set_cover({"left": win.left - box.left(), "top": win.top - box.top(),
                        "right": win.right - box.left(), "bottom": win.bottom - box.top()})

    def _set_cover(self, link, rect):
        if rect is None:
            link.set_cover(None)
        self._cover = rect
        self._update_mask()

    def _on_travel(self, report, behind=None):
        """The page said where her walk (or jump) has got to: her window goes along (ui/avatar_view.Travel); and
        which window she is behind, if any."""
        if behind != self._behind and self._drag_from is None:     # (a late answer during a drag doesn't count)
            self._behind = behind
            if behind is None and self.avatar:
                self._set_cover(self.avatar.link, None)
        at = self._travel.follow(report, (self._box_screen.x(), self._box_screen.y()))
        if at is None or self._drag_from is not None:
            return
        if at != (self._box_screen.x(), self._box_screen.y()):
            self._place(QPoint(*at))
        if self._travel.done and len(report) == 4:                  # a jump just ended: up onto a window, or down
            on_panel = report[3] > 0 and self._box_screen.y() > self._floor_y and self._on_panel()
            # From the panel she jumps UP to stand on her floor, not onto another window.
            from_panel = self._perch is not None and self._perch[0] == PANEL
            self._aloft = (report[3] < 0 and not from_panel) or on_panel
            self._perch = (PANEL, 0, 0) if on_panel else self._window_under() if self._aloft else None
            self._seat_lost, self._dropping = None, False      # (landed on something we can't follow: _watch_seats looks again, then drops)

    def _on_panel(self):
        """Is she sitting on the top edge of the bottom panel (the bottom of the work area)?"""
        edge = self._box_screen.y() + self.avatar_h - (self._seat_h or 0)
        return abs(edge - (self._screen_area().bottom() + 1)) <= 12

    def _window_under(self):
        """The window whose top edge she has just landed on: (id, left, top), or None."""
        if not self._seat_h:
            return None
        windows, free, _ = self._seats_here()
        box = self._avatar_rect().translated(self.pos())
        edge, cx = box.bottom() - self._seat_h, box.center().x()
        tol = 18 if self._inside_where == "in" else 12
        for w in reversed(windows):
            if abs(w.top - edge) <= tol and w.left <= cx <= w.right:
                return w.id, w.left, w.top
        # (for the log: where she is and the nearest window top under her middle)
        near = min((w for w in windows if w.left <= cx <= w.right), key=lambda w: abs(w.top - edge), default=None)
        self._missed_seat = near.id if near else None
        self._under_miss = (f"box {box.top()}..{box.bottom()} (box_screen y={self._box_screen.y()}, window y={self.pos().y()}, "
                            f"by={self._by}, seat_h={self._seat_h:.0f}, floor={self._floor_y}, screen top={self._screen_area().top()}); ") + \
            f"her seat line y={edge} x={cx}, nearest window top " + (
            f"y={near.top} ({near.left}..{near.right})" if near else "none under her")
        return None

    def showEvent(self, e):
        super().showEvent(e)
        self._sync_avatar()
        self._on_every_desktop()
        QTimer.singleShot(300, self._on_every_desktop)       # again once the window manager has taken the window

    def _on_every_desktop(self):
        """She comes along when you switch desktop: her window is on all of them."""
        if QGuiApplication.platformName() == "xcb" and self.isVisible():
            from ui.desktop_windows import on_every_desktop
            on_every_desktop(int(self.winId()))

    def hideEvent(self, e):
        super().hideEvent(e)
        if self._drag_from is not None:
            self._end_drag()                # hidden mid-drag: she's put down, not left dangling
        self._sync_avatar()

    def _restore_position(self):
        # stored as the window's bottom-right corner (where the orb is), so a taller window keeps the orb in place
        settings = QSettings("Aria", "overlay")
        corner = settings.value("corner")
        pos = None
        if isinstance(corner, QPoint):
            pos = corner - QPoint(self.win_w, self.win_h)
        elif isinstance(settings.value("pos"), QPoint):
            pos = settings.value("pos") + QPoint(0, OLD_WIN_H - self.win_h)
        screen = QApplication.primaryScreen().availableGeometry()
        on = next((s.availableGeometry() for s in QApplication.screens() if isinstance(pos, QPoint)
                   and s.availableGeometry().contains(pos + QPoint(self.win_w - 60, self.win_h - 60))), None)
        if on is not None:
            if pos.y() < on.top():      # the window grew taller for the avatar: keep its top on the screen
                pos = QPoint(pos.x(), on.top())
        else:
            pos = QPoint(screen.right() - self.win_w - MARGIN, screen.bottom() - self.win_h - MARGIN)
        self.move(pos)
        self._box_screen = pos + QPoint(self._bx, self._by)

    def _save_position(self):
        # her box's (and the orb's) bottom-right corner, as before
        QSettings("Aria", "overlay").setValue("corner", self._box_screen + QPoint(self.avatar_w, self.avatar_h))

    # ── Bridge events ──

    def _on_state(self, state):
        if state in FLASH_COLORS:
            self.flash = 1.0 if state == "unknown" else 2.5  # alerts pulse longer
            self.flash_color = FLASH_COLORS[state]
            if self._avatar_on:
                self.avatar.link.hop()
            return
        if state == "sleeping":
            state = "companion"
        self.state = state
        self._sync_avatar()

    def _on_act(self, name):
        if self._shows_avatar() or (self.avatar and self._room_where == "in_room"):
            self.avatar.link.act(name)

    def _on_visit(self, window_id):
        if self._shows_avatar():
            self.avatar.link.visit(window_id)

    def _talking(self):
        """In a conversation with you: she speaks, listens or thinks, or the text box / a card is open."""
        return self.state in ("listening", "thinking", "speaking") or bool(self.input.isVisible() or self.card)

    def _on_glance(self, x, y, seconds):
        self._glance = (QPoint(x, y), time.monotonic() + seconds)

    def _on_remote(self, cmd):
        """Hotkey / second launch. Bring the orb forward and focus the text box."""
        if cmd == "quit":
            quit_app()
            return
        if cmd == "ping":
            return                      # only checks she's running: the orb stays as it is
        if cmd.startswith("act:"):          # a dev check: her avatar does that now (ui/instance.py)
            if self._shows_avatar():
                self.avatar.link.do(cmd[4:])
            return
        if not self.isVisible():
            self.show()
        self._add_wave(0.6)
        if cmd == "toggle" and self.input.isVisible():
            self._toggle_input(False)
            return
        self._set_capture(cmd == "capture")
        self._toggle_input(True)
        # the hotkey fires while another app has focus; ask the window manager for it
        if self.windowHandle():
            self.windowHandle().requestActivate()

    def _on_message(self, role, text):
        text = " ".join(text.split())
        if len(text) > MAX_CHARS:
            text = text[:MAX_CHARS].rsplit(" ", 1)[0] + "…"
        stay = 5.0 if role == "user" else max(7.0, len(text) / 14)
        now = time.monotonic()
        if role == "aria":
            # keep the user line visible as long as the reply it belongs to
            for b in self.bubbles[-1:]:
                if b["role"] == "user":
                    b["expire"] = now + stay
        self.bubbles.append({"role": role, "text": text, "expire": now + stay})
        self.bubbles = self.bubbles[-20:]

    # ── Cards ──

    def _on_card(self, card):
        if card.get("type") == "clear":
            if self.card and (card.get("kind") in (None, self.card.kind)):
                self._close_card()
            return
        if card.get("quiet") and not self.isVisible():
            return                      # from a MyNotion panel turn: the panel shows it, the hidden orb stays away
        self._close_card()
        self.card = Card(self, card, self._card_action)
        self.card.move(self._card_pos())
        self.card.show()
        self.card_expire = time.monotonic() + CARD_STAY.get(card["type"], 45)
        self._mask_key = None
        if not self.isVisible():
            self.show()

    def _card_pos(self) -> QPoint:
        right, bottom = self._stack_origin()
        return QPoint(int(right - CARD_W), int(bottom - self.card.height()))

    def _close_card(self):
        if self.card:
            self.card.hide()
            self.card.deleteLater()
            self.card = None
            self._mask_key = None

    def _card_action(self, kind, payload):
        aria = self.bridge.aria
        self.card_expire = time.monotonic() + CARD_STAY.get(self.card.kind if self.card else "", 45)
        if kind == "close":
            self._close_card()
        elif kind == "answer":
            self._close_card()
            if aria:
                aria.submit_text(payload)
        elif kind == "open" and aria:
            threading.Thread(target=aria.open_from_card, args=(payload,), daemon=True).start()
        elif kind == "snooze":
            self._close_card()
            if aria:
                threading.Thread(target=aria.snooze_from_card, args=(payload,), daemon=True).start()
        elif kind == "toggle" and aria:
            threading.Thread(target=aria.toggle_from_card, args=payload, daemon=True).start()

    # ── Animation ──

    def _tick(self):
        if self.avatar:
            self._room_step(time.monotonic())
            self._inside_step(time.monotonic())
        if not self.isVisible():
            self._last_tick = time.monotonic()      # started hidden from MyNotion: nothing to draw, no CPU spent
            return
        now = time.monotonic()
        dt = min(0.05, now - self._last_tick)
        self._last_tick = now
        self.t += dt
        if self.avatar:
            self._check_work_area()
            self._sync_avatar()
            self._step_inside_anim(now)
            # an unused, empty text box closes after a while (it used to stay up and ride along on her walks)
            if (self.input.isVisible() and not self.input.text() and now - self._input_used > INPUT_IDLE_S):
                self._toggle_input(False)
            if self._wants_wide() != self._wide:
                self._place()
            if self._avatar_on:
                self._feed_avatar(now)
            elif self._room_where == "in_room" and getattr(self.avatar, "link", None) is not None:
                self._feed_body(self.avatar.link, now)      # she's in MyNotion's room: it draws her
            if now - self._power_at >= 30:
                self._power_at = now
                self._sync_power()

        target = STATE_COLORS.get(self.state, STATE_COLORS["thinking"])
        k = 1 - math.exp(-dt * 6)
        self.color = [_lerp(c, tc, k) for c, tc in zip(self.color, target)]

        if self.state == "listening":
            raw = _clamp01(self.bridge.mic * 14)
        elif self.state == "speaking":
            raw = _clamp01(self.bridge.out * 5)
        else:
            raw = 0.0
        # fast attack, slow release, so it pulses with syllables instead of flickering
        # a sudden syllable / loud bit while speaking fires a shockwave ring
        if self.state == "speaking" and raw > 0.35 and raw > self.level + 0.12 and now - self._last_wave > 0.22:
            self._add_wave(0.5 + 0.5 * raw)
        self.level = _lerp(self.level, raw, 0.45 if raw > self.level else 0.12)
        if self.flash > self._prev_flash + 0.5:      # unknown face / reminder: big burst
            self._burst(36, self.flash_color)
            self._add_wave(1.0)
            self._add_wave(0.7, delay=0.18)
        self.flash = max(0.0, self.flash - dt / 1.6)
        self._prev_flash = self.flash

        speed = {"thinking": 4.0, "booting": 2.5, "speaking": 1.6 + 5 * self.level,
                 "listening": 1.0 + 3 * self.level, "sleeping": 0.25}.get(self.state, 1.0)
        self.spin += dt * speed
        self._update_particles(dt)

        if self.card:
            if self.hover:
                self.card_expire = max(self.card_expire, now + 8)
            elif now > self.card_expire:
                self._close_card()

        self._update_mask()
        self.update()

    # ── Particles & shockwaves ──

    def _add_wave(self, strength, delay=0.0):
        self.waves.append({"age": -delay, "life": 0.75, "strength": strength})
        self._last_wave = time.monotonic()

    def _burst(self, n, rgb=None):
        for _ in range(n):
            a = random.uniform(0, 2 * math.pi)
            v = random.uniform(60, 150)
            self.particles.append({"x": ORB_R * math.cos(a), "y": ORB_R * math.sin(a),
                                   "vx": v * math.cos(a), "vy": v * math.sin(a), "age": 0.0,
                                   "life": random.uniform(0.4, 0.8), "size": random.uniform(1.5, 3.2),
                                   "hue": random.uniform(-25, 25), "kind": "spark", "rgb": rgb})

    def _spawn(self, dt):
        lvl, st = self.level, self.state
        rate = {"listening": 8 + 70 * lvl, "speaking": 10 + 90 * lvl,
                "thinking": 22, "booting": 10, "sleeping": 1.2}.get(st, 0)
        self._spawn_acc += rate * dt
        while self._spawn_acc >= 1:
            self._spawn_acc -= 1
            a = random.uniform(0, 2 * math.pi)
            if st == "listening":       # sucked in towards the orb
                d = ORB_R * random.uniform(2.0, 2.5)
                v = -random.uniform(35, 70) * (1 + 2 * lvl)
                p = {"x": d * math.cos(a), "y": d * math.sin(a), "vx": v * math.cos(a), "vy": v * math.sin(a),
                     "life": 1.4, "size": random.uniform(1.2, 2.4), "kind": "in"}
            elif st == "speaking":      # thrown outwards with the voice
                v = random.uniform(30, 60) * (1 + 2.5 * lvl)
                p = {"x": ORB_R * math.cos(a), "y": ORB_R * math.sin(a), "vx": v * math.cos(a),
                     "vy": v * math.sin(a), "life": random.uniform(0.5, 0.9),
                     "size": random.uniform(1.4, 2.8), "kind": "spark"}
            elif st in ("thinking", "booting"):   # spiral around, slowly falling in
                d = ORB_R * random.uniform(1.5, 2.2)
                p = {"x": d * math.cos(a), "y": d * math.sin(a), "vx": 0, "vy": 0,
                     "life": random.uniform(1.0, 1.8), "size": random.uniform(1.0, 2.2), "kind": "swirl"}
            else:                         # sleeping: dust drifting up
                p = {"x": random.uniform(-ORB_R, ORB_R), "y": -ORB_R * 0.6,
                     "vx": random.uniform(-4, 4), "vy": -random.uniform(8, 14),
                     "life": 3.0, "size": random.uniform(1.0, 1.8), "kind": "dust"}
            p.update(age=0.0, hue=random.uniform(-30, 30), rgb=None)
            self.particles.append(p)

    def _update_particles(self, dt):
        self._spawn(dt)
        limit = ORB_BOX / 2 - 4
        alive = []
        for p in self.particles:
            p["age"] += dt
            if p["kind"] == "swirl":      # tangential + slight inward pull
                x, y = p["x"], p["y"]
                d = math.hypot(x, y) or 1
                tang, pull = 140 / d * 28, 18
                p["vx"] = (-y / d) * tang - (x / d) * pull
                p["vy"] = (x / d) * tang - (y / d) * pull
            elif p["kind"] == "spark":
                p["vx"] *= 0.97
                p["vy"] *= 0.97
            p["x"] += p["vx"] * dt
            p["y"] += p["vy"] * dt
            d = math.hypot(p["x"], p["y"])
            if p["age"] < p["life"] and d < limit and not (p["kind"] == "in" and d < ORB_R * 0.9):
                alive.append(p)
        self.particles = alive[-160:]
        for w in self.waves:
            w["age"] += dt
        self.waves = [w for w in self.waves if w["age"] < w["life"]]

    # ── Bubbles layout ──

    def _visible_bubbles(self):
        """Returns [(bubble, alpha)] newest last."""
        now = time.monotonic()
        if self._shows_history(now):
            return [(b, 1.0) for b in self.bubbles[-HOVER_HISTORY:]]
        out = []
        for b in self.bubbles[-HOVER_HISTORY:]:
            a = _clamp01(1 - (now - b["expire"]) / 0.6)
            if a > 0:
                out.append((b, a))
        return out

    def _shows_history(self, now):
        """Hovering brings earlier messages up only while the window is wide anyway (the orb, the text box, a card
        or a fresh bubble). Around just her box it would mean resizing the window, and every resize of a window
        holding WebEngine flashes on X11: hovering over her showed that flash (dropped 2026-11-23)."""
        if not self.hover:
            return False
        if not self._avatar_on or self.input.isVisible() or self.card:
            return True
        return any(now <= b["expire"] + 0.6 for b in self.bubbles[-HOVER_HISTORY:])

    def _layout_bubbles(self):
        """Returns [(rect, bubble, alpha)], stacked upward from above the orb, right-aligned."""
        right, bottom = self._stack_origin()
        if self.card:
            bottom = self.card.y() - 6
        laid = []
        for b, a in reversed(self._visible_bubbles()):
            fm = QFontMetrics(self.font_small if b["role"] == "user" else self.font_)
            tr = fm.boundingRect(QRect(0, 0, BUBBLE_MAX_W - 2 * BUBBLE_PAD_X, 2000),
                                 Qt.TextWordWrap, b["text"])
            w, h = tr.width() + 2 * BUBBLE_PAD_X, tr.height() + 2 * BUBBLE_PAD_Y
            top = bottom - h
            if top < 4:
                break
            laid.append((QRect(int(right - w), int(top), int(w), int(h)), b, a))
            bottom = top - 6
        return laid

    def _caption_rect(self):
        if self._avatar_on:
            r = self._avatar_rect()
            return QRect(max(4, min(r.center().x() - 140, self.win_w - 284)), r.bottom() + 1 - 44, 280, 22)
        c = self._orb_center()
        return QRect(int(c.x() - ORB_R - 18 - 280), int(c.y() - 11), 280, 22)

    def _update_mask(self):
        rects = [r for r, _, _ in self._layout_bubbles()]
        show_caption = self.hover and not self.input.isVisible() and not (self._avatar_on and self._input_shaped)
        card = self.card.geometry() if self.card else None
        key = (tuple((r.x(), r.y(), r.width(), r.height()) for r in rects),
               self.input.isVisible(), show_caption,
               (card.x(), card.y(), card.width(), card.height()) if card else None, self._avatar_on,
               self._cover.getRect() if self._cover else None,
               (self.width(), self.height()))
        if key == self._mask_key:
            return
        self._mask_key = key
        boxes = [r.adjusted(-2, -2, 2, 2) for r in rects]
        if self.input.isVisible():
            boxes.append(self._input_rect().adjusted(-2, -2, 2, 2))
        if show_caption:
            boxes.append(self._caption_rect())
        if card:
            boxes.append(card.adjusted(-1, -1, 1, 1))
        if self._avatar_on:
            # the whole picture is drawn (a mask would cut her hair with hard edges); only her outline, the
            # bubbles and the cards take clicks, so what's beside her stays clickable (ui/xshape.py)
            from ui import xshape
            if (QGuiApplication.platformName() == "xcb"
                    and xshape.set_input_rects(int(self.winId()),
                                           boxes + xshape.avatar_click_rects(self._avatar_rect(), hole=self._cover))):
                self._input_shaped = True
                # the whole window is drawn. Not clearMask(): on this desktop that left the orb's circle in
                # force and cut her down to it (seen 2026-11-13); a mask of the full window does lift it.
                # Re-applying setMask() on every hover toggle flashes WebEngine under X11, so only update it
                # when the full-window size itself changes. (A mask set once, larger than the window, made her
                # vanish completely: seen 2026-11-23.)
                if self._full_mask_size != self.size():
                    self._full_mask_size = self.size()
                    self.setMask(QRegion(self.rect()))
                return
            self.bridge.avatar_status = "showing, but clicks beside her are blocked (XFixes missing)"
            region = QRegion(self._avatar_rect())
        else:
            if self._input_shaped:
                from ui import xshape
                xshape.clear_input_rects(int(self.winId()))
                self._input_shaped = False
            region = QRegion(self._orb_rect(), QRegion.Ellipse)
        self._full_mask_size = None
        for box in boxes:
            region = region.united(QRegion(box))
        self.setMask(region)

    # ── Painting ──

    def paintEvent(self, _):
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing)
        p.setRenderHint(QPainter.TextAntialiasing)
        self._paint_bubbles(p)
        if not self._avatar_on and self._room_where != "in_room":     # (in MyNotion's room: drawn there)
            self._paint_orb(p)
        if self.hover and not self.input.isVisible():
            self._paint_caption(p)
        p.end()

    def _paint_bubbles(self, p: QPainter):
        accent = QColor(*[int(c) for c in self.color])
        for rect, b, a in self._layout_bubbles():
            p.setOpacity(a)
            bg = QColor(BUBBLE_BG)
            border = QColor(accent)
            border.setAlpha(110 if b["role"] == "aria" else 50)
            p.setPen(QPen(border, 1))
            p.setBrush(bg)
            p.drawRoundedRect(QRectF(rect).adjusted(0.5, 0.5, -0.5, -0.5), 14, 14)
            p.setPen(USER_TEXT if b["role"] == "user" else BUBBLE_TEXT)
            p.setFont(self.font_small if b["role"] == "user" else self.font_)
            p.drawText(rect.adjusted(BUBBLE_PAD_X, BUBBLE_PAD_Y, -BUBBLE_PAD_X, -BUBBLE_PAD_Y),
                       Qt.TextWordWrap, b["text"])
        p.setOpacity(1.0)

    def _paint_caption(self, p: QPainter):
        text = STATE_LABELS.get(self.state, self.state)
        if self.bridge.aria and self.bridge.aria.muted:
            text += " · muted"
        text += self._timer_caption()
        p.setFont(self.font_small)
        fm = QFontMetrics(self.font_small)
        cr = self._caption_rect()
        w = fm.horizontalAdvance(text) + 20
        r = QRect(cr.right() - w, cr.y(), w, cr.height())
        p.setPen(Qt.NoPen)
        p.setBrush(QColor(18, 14, 28, 200))
        p.drawRoundedRect(r, 11, 11)
        p.setPen(QColor(220, 212, 238))
        p.drawText(r, Qt.AlignCenter, text)

    def _active_timer(self):
        """Soonest timer or focus session (reminders at a clock time don't get a ring)."""
        items = [x for x in self.bridge.timers if x["kind"] in RING_COLORS and x["due"] > time.time()]
        return min(items, key=lambda x: x["due"]) if items else None

    def _paint_countdown(self, p: QPainter, c: QPointF):
        tm = self._active_timer()
        if not tm:
            return
        total = max(1.0, tm["due"] - tm["created"])
        frac = _clamp01((tm["due"] - time.time()) / total)
        rr = ORB_R + 21
        box = QRectF(c.x() - rr, c.y() - rr, 2 * rr, 2 * rr)
        col = QColor(*RING_COLORS[tm["kind"]])
        track = QColor(col)
        track.setAlpha(40)
        p.setBrush(Qt.NoBrush)
        p.setPen(QPen(track, 2.5))
        p.drawEllipse(box)
        col.setAlpha(220)
        pen = QPen(col, 2.5)
        pen.setCapStyle(Qt.RoundCap)
        p.setPen(pen)
        p.drawArc(box, 90 * 16, int(-360 * 16 * frac))  # from 12 o'clock, clockwise, shrinking

    def _timer_caption(self):
        tm = self._active_timer()
        if not tm:
            return ""
        left = int(tm["due"] - time.time())
        clock = f"{left // 3600}:{left % 3600 // 60:02d}:{left % 60:02d}" if left >= 3600 else f"{left // 60}:{left % 60:02d}"
        label = {"focus": "focus", "focusbreak": "break"}.get(tm["kind"]) or ("" if tm["text"] == "timer" else tm["text"])
        return f" · ⏱ {clock}" + (f" {label}" if label else "")

    @staticmethod
    def _hue(col: QColor, shift: float, alpha: int = 255, light: float = 0.0) -> QColor:
        h, sat, v, _ = col.getHsvF()
        h = ((h if h >= 0 else 0.75) + shift / 360) % 1.0
        out = QColor.fromHsvF(h, max(0.0, sat - light * 0.5), min(1.0, v + light))
        out.setAlpha(alpha)
        return out

    def _blob_path(self, c, r, wobble, t, spikes=0.0):
        path = QPainterPath()
        n = 96
        for i in range(n + 1):
            a = 2 * math.pi * i / n
            d = (math.sin(3 * a + t * 2.1) * 0.5 +
                 math.sin(5 * a - t * 3.3) * 0.3 +
                 math.sin(2 * a + t * 1.3) * 0.2)
            if spikes:
                d += spikes * max(0.0, math.sin(7 * a - t * 6)) ** 6
            rad = r * (1 + wobble * d)
            pt = QPointF(c.x() + rad * math.cos(a), c.y() + rad * math.sin(a))
            path.moveTo(pt) if i == 0 else path.lineTo(pt)
        path.closeSubpath()
        return path

    def _paint_orb(self, p: QPainter):
        c = self._orb_center()
        t, lvl, st = self.t, self.level, self.state
        flash = min(1.0, self.flash) * (0.6 + 0.4 * abs(math.sin(t * 6)) if self.flash > 1 else 1)
        rgb = [_lerp(x, u, flash) for x, u in zip(self.color, self.flash_color)]
        col = QColor(*[int(x) for x in rgb])

        r = ORB_R
        wobble, spikes = 0.03, 0.0
        glow_a = 90
        if st == "sleeping":
            breathe = 0.5 + 0.5 * math.sin(t * 2 * math.pi / 4.5)
            r *= 0.92 + 0.06 * breathe
            glow_a = int(35 + 45 * breathe)
            col = col.darker(130)
        elif st == "listening":
            r *= 1 + 0.12 * lvl + 0.02 * math.sin(t * 3)
            wobble = 0.03 + 0.05 * lvl
            glow_a = int(90 + 140 * lvl)
        elif st == "speaking":
            r *= 1 + 0.08 * lvl + 0.015 * math.sin(t * 9)
            wobble = 0.03 + 0.045 * lvl
            glow_a = int(110 + 140 * lvl)
        elif st in ("thinking", "booting"):
            r *= 1 + 0.03 * math.sin(t * 5)
            wobble, spikes = 0.04, 0.35
            glow_a = 120
        glow_a = min(255, int(glow_a + 140 * flash))

        # outer glow, slowly colour-shifting
        g = QRadialGradient(c, r * 2.4)
        g.setColorAt(0.3, self._hue(col, 18 * math.sin(t * 0.7), glow_a))
        g.setColorAt(0.6, self._hue(col, -30 * math.sin(t * 0.5), glow_a // 3))
        g.setColorAt(1.0, self._hue(col, 0, 0))
        p.setPen(Qt.NoPen)
        p.setBrush(g)
        p.drawEllipse(c, r * 2.4, r * 2.4)

        self._paint_countdown(p, c)
        self._paint_waves(p, c, r, col)

        # listening: equaliser spikes around the orb that jump with your voice
        if st == "listening":
            n = 48
            for i in range(n):
                a = 2 * math.pi * i / n + t * 0.4
                noise = 0.5 + 0.5 * math.sin(i * 1.7 + t * 9) * math.sin(i * 0.63 - t * 5.3)
                ln = 2 + 24 * lvl * noise
                c1 = self._hue(col, 40 * math.sin(a * 2 + t), int(90 + 160 * lvl * noise), 0.15)
                pen = QPen(c1, 2.2)
                pen.setCapStyle(Qt.RoundCap)
                p.setPen(pen)
                r0 = r + 6
                p.drawLine(QPointF(c.x() + r0 * math.cos(a), c.y() + r0 * math.sin(a)),
                           QPointF(c.x() + (r0 + ln) * math.cos(a), c.y() + (r0 + ln) * math.sin(a)))

        # thinking / booting: comets with tails + a counter-rotating dashed halo
        if st in ("thinking", "booting"):
            p.setBrush(Qt.NoBrush)
            halo = self._hue(col, -40, 120, 0.2)
            pen = QPen(halo, 1.3)
            pen.setDashPattern([2, 5])
            pen.setDashOffset(t * 30)
            p.setPen(pen)
            p.drawEllipse(c, r + 17, r + 17)
            for k in range(3):
                w = (4.2, -3.1, 5.6)[k]
                base = r + (11, 15, 20)[k]
                for j in range(14):
                    tt = t - j * 0.018
                    a = tt * w + k * 2.1
                    rr = base + 3 * math.sin(tt * 3 + k)
                    alpha = int(230 * (1 - j / 14) ** 1.5)
                    p.setPen(Qt.NoPen)
                    p.setBrush(self._hue(col, 60 * k - 40, alpha, 0.25))
                    p.drawEllipse(QPointF(c.x() + rr * math.cos(a), c.y() + rr * math.sin(a)),
                                  3.2 - j * 0.18, 3.2 - j * 0.18)

        # the orb body
        path = self._blob_path(c, r, wobble, t, spikes)
        body = QRadialGradient(c, r * 1.15)
        body.setColorAt(0.0, col.lighter(115))
        body.setColorAt(0.8, col)
        body.setColorAt(1.0, col.darker(180))
        p.setPen(Qt.NoPen)
        p.setBrush(body)
        p.drawPath(path)

        # plasma: coloured blobs swirling inside the orb like a lava lamp
        p.save()
        p.setClipPath(path)
        p.setCompositionMode(QPainter.CompositionMode_Plus)
        sp = self.spin
        for k, (hs, fx, fy, size) in enumerate(((50, 1.0, 1.3, 0.8), (-60, -1.4, 0.9, 0.7),
                                                 (150, 0.7, -1.1, 0.6), (0, 1.9, 1.6, 0.45))):
            bx = c.x() + r * 0.45 * math.sin(sp * fx + k)
            by = c.y() + r * 0.45 * math.cos(sp * fy + k * 1.7)
            bg = QRadialGradient(QPointF(bx, by), r * size)
            bg.setColorAt(0.0, self._hue(col, hs, int(75 + 45 * lvl), 0.15))
            bg.setColorAt(1.0, self._hue(col, hs, 0))
            p.setBrush(bg)
            p.drawEllipse(QPointF(bx, by), r * size, r * size)
        p.restore()

        # glassy highlight + rim
        hl = QRadialGradient(QPointF(c.x() - r * 0.35, c.y() - r * 0.42), r * 0.75)
        hl.setColorAt(0.0, QColor(255, 255, 255, 190))
        hl.setColorAt(1.0, QColor(255, 255, 255, 0))
        p.setBrush(hl)
        p.drawPath(path)
        p.setPen(QPen(QColor(255, 255, 255, 60 + int(80 * lvl)), 1.2))
        p.setBrush(Qt.NoBrush)
        p.drawPath(path)

        self._paint_particles(p, c, col)

    def _paint_waves(self, p, c, r, col):
        p.setBrush(Qt.NoBrush)
        for w in self.waves:
            if w["age"] < 0:
                continue
            f = w["age"] / w["life"]
            rr = r + (ORB_BOX / 2 - 4 - r) * (1 - (1 - f) ** 2.5)
            p.setPen(QPen(self._hue(col, 30 * f, int(200 * w["strength"] * (1 - f)), 0.25),
                          1 + 3 * w["strength"] * (1 - f)))
            p.drawEllipse(c, rr, rr)

    def _paint_particles(self, p, c, col):
        p.save()
        p.setCompositionMode(QPainter.CompositionMode_Plus)
        p.setPen(Qt.NoPen)
        for q in self.particles:
            f = q["age"] / q["life"]
            fade = min(1.0, q["age"] * 6) * (1 - f)
            base = QColor(*q["rgb"]) if q["rgb"] else col
            pc = self._hue(base, q["hue"], int(230 * fade), 0.3)
            pos = QPointF(c.x() + q["x"], c.y() + q["y"])
            s = q["size"] * (1.4 if q["kind"] == "in" else 1)
            gg = QRadialGradient(pos, s * 2.2)
            gg.setColorAt(0.0, pc)
            pc2 = QColor(pc)
            pc2.setAlpha(0)
            gg.setColorAt(1.0, pc2)
            p.setBrush(gg)
            p.drawEllipse(pos, s * 2.2, s * 2.2)
        p.restore()

    def _paint_zzz(self, p, c, r):
        p.save()
        for k in range(3):
            f = ((self.t * 0.35) + k / 3) % 1.0
            x = c.x() + r * 0.5 + 22 * f + 4 * math.sin(f * 9)
            y = c.y() - r * 0.6 - 34 * f
            font = QFont(self.font_)
            font.setPointSizeF(7 + 6 * f)
            font.setBold(True)
            p.setFont(font)
            p.setPen(QColor(200, 175, 255, int(200 * math.sin(f * math.pi))))
            p.drawText(QPointF(x, y), "z")
        p.restore()

    # ── Input ──

    def _toggle_input(self, show=None):
        show = (not self.input.isVisible()) if show is None else show
        self._input_used = time.monotonic()
        if show:
            self.input.show()
            self.activateWindow()
            self.raise_()
            self.input.setFocus()
        else:
            self.input.clear()
            self.input.hide()

    def _set_capture(self, on: bool):
        self.capture_mode = on
        self.input.setPlaceholderText("Quick capture: list item, event, reminder or note…" if on else "Message Aria…")
        self.input.setStyleSheet(INPUT_STYLE.replace("rgba(185, 120, 255, 140)", "rgba(110, 220, 150, 170)")
                                 if on else INPUT_STYLE)

    def eventFilter(self, obj, e):
        """↑ / ↓ in the text box walk through what was typed before, like a terminal."""
        if obj is self.input and e.type() == QEvent.KeyPress and e.key() in (Qt.Key_Up, Qt.Key_Down):
            if not self.history:
                return True
            if self._hist_pos == len(self.history):
                self._draft = self.input.text()
            step = -1 if e.key() == Qt.Key_Up else 1
            self._hist_pos = max(0, min(len(self.history), self._hist_pos + step))
            self.input.setText(self.history[self._hist_pos] if self._hist_pos < len(self.history) else self._draft)
            return True
        return super().eventFilter(obj, e)

    def _remember_typed(self, text):
        if not self.history or self.history[-1] != text:
            self.history = (self.history + [text])[-50:]
        self._hist_pos = len(self.history)
        self._draft = ""

    def _typed(self, _text):
        self._input_used = self.bridge.typed_at = time.monotonic()

    def _submit(self):
        text = self.input.text().strip()
        self.input.clear()
        if text:
            self._remember_typed(text)
        if not text:
            self._toggle_input(False)
            return
        if self.capture_mode:
            self._set_capture(False)
            self._toggle_input(False)
            self._on_message("user", "➕ " + text)
            if self.bridge.aria:
                threading.Thread(target=self.bridge.aria.quick_capture, args=(text,), daemon=True).start()
            return
        if self.bridge.aria:
            self.bridge.aria.submit_text(text)
        else:
            self._on_message("aria", "Still starting up — give me a second.")

    def keyPressEvent(self, e):
        if e.key() == Qt.Key_Escape:
            self._set_capture(False)
            self._toggle_input(False)
        else:
            super().keyPressEvent(e)

    # ── Mouse ──

    def mousePressEvent(self, e):
        if e.button() == Qt.LeftButton and self._in_orb(e.position()):
            self._drag_from = e.globalPosition().toPoint() - self.pos()
            self._press_at = e.globalPosition().toPoint()
            self._dragged = False

    def mouseMoveEvent(self, e):
        if self._drag_from is not None and not e.buttons() & Qt.LeftButton:
            self._end_drag()                # the release went missing (the grab was lost): she's put down here
        if self._drag_from is not None:
            gp = e.globalPosition().toPoint()
            if (gp - self._press_at).manhattanLength() > 4 and not self._dragged:
                self._dragged = True
                self._travel.drop()         # picked up on her way somewhere: she stops, and goes where she's put
                if self.avatar:
                    self.avatar.link.stop_trip()
                    self._behind = None
                    self._set_cover(self.avatar.link, None)
            if self._dragged:
                # Her box may have been cropped at the panel or above a high seat. Refit it at the new
                # position too, so carrying her away from that edge restores the missing part immediately.
                offset = QPoint(self._bx, self._by)
                self._place(gp - self._drag_from + offset)
                self._drag_from += QPoint(self._bx, self._by) - offset
                if self.avatar:
                    self.avatar.link.carried(self.x(), self.y())     # she swings as she's carried
        self.setCursor(Qt.PointingHandCursor if self._in_orb(e.position()) else Qt.ArrowCursor)

    def _finish_tap(self):
        self._add_wave(0.6)
        self._burst(14)
        if self._shows_avatar():
            self.avatar.link.tapped()                       # she feels the tap
        self._toggle_input()

    def mouseReleaseEvent(self, e):
        if e.button() == Qt.LeftButton and self._drag_from is not None:
            if self._dragged:
                self._end_drag()
            elif self._shows_avatar() and hasattr(self.avatar, "ask_prop_click") and (
                    self._scene_props):
                r = self._avatar_rect()
                pos = e.position()
                ndc_x = ((pos.x() - r.x()) / max(1, r.width())) * 2.0 - 1.0
                ndc_y = -(((pos.y() - r.y()) / max(1, r.height())) * 2.0 - 1.0)
                def on_pick(res):
                    hit = (res or {}).get("hit")
                    if hit:
                        self.bridge.propClicked.emit(str(hit), str(res.get("title") or ""))
                    else:
                        self._finish_tap()
                self.avatar.ask_prop_click(ndc_x, ndc_y, on_pick)
            else:
                self._finish_tap()
            self._drag_from = None

    def _end_drag(self):
        """A drag is over (released, or the release went missing): she is put down where she is."""
        if self._dragged:
            if self.avatar:
                self.avatar.link.carried(None, None)                # put down: her knees give
            screen = self._screen_area()
            self._place(QPoint(max(screen.left(), min(self._box_screen.x(), screen.right() + 1 - self.avatar_w)),
                               max(screen.top(), min(self._box_screen.y(), screen.bottom() + 1 - self.avatar_h))))
            self._save_position()
            self._perch, self._aloft, self._floor_y = None, False, self._box_screen.y()   # she stands where put
            self._seat_lost, self._dropping = None, False
        self._drag_from, self._dragged = None, False

    def contextMenuEvent(self, e):
        aria = self.bridge.aria
        menu = QMenu(self)
        menu.setStyleSheet(MENU_STYLE)

        type_act = QAction("Type a message", menu)
        type_act.triggered.connect(lambda: self._toggle_input(True))
        menu.addAction(type_act)

        stop_act = QAction("Stop listening", menu)
        stop_act.setEnabled(bool(aria) and self.state in ("listening", "thinking", "speaking"))
        stop_act.triggered.connect(lambda: aria.request_sleep())
        menu.addAction(stop_act)

        mute_act = QAction("Unmute voice" if aria and aria.muted else "Mute voice", menu)
        mute_act.setEnabled(bool(aria))
        mute_act.triggered.connect(lambda: aria.toggle_mute())
        menu.addAction(mute_act)

        clear_act = QAction("Clear bubbles", menu)
        clear_act.triggered.connect(lambda: (self.bubbles.clear(), self._close_card()))
        menu.addAction(clear_act)

        settings_act = menu.addAction("Settings…")
        settings_act.setEnabled(bool(aria) and hasattr(aria, "save_settings"))
        settings_act.triggered.connect(self._open_settings)
        diagnostics_act = menu.addAction("How is Aria running?")
        diagnostics_act.setEnabled(bool(aria) and hasattr(aria, "show_diagnostics"))
        diagnostics_act.triggered.connect(lambda: threading.Thread(target=aria.show_diagnostics, daemon=True).start())

        menu.addSeparator()
        quit_act = QAction("Quit Aria", menu)
        quit_act.triggered.connect(quit_app)
        menu.addAction(quit_act)
        menu.exec(e.globalPos())

    def _open_settings(self):
        from ui.settings import SettingsDialog
        dialog = getattr(self, "_settings_dialog", None)
        if dialog and dialog.isVisible():
            dialog.raise_()
            dialog.activateWindow()
            return
        self._settings_dialog = SettingsDialog(self.bridge.aria, self)
        self._settings_dialog.show()

    def enterEvent(self, _):
        self.hover = True

    def leaveEvent(self, _):
        self.hover = False


# ── App entry ─────────────────────────────────────────────────────────────────

_bridge = None


def quit_app():
    aria = _bridge.aria if _bridge else None
    if aria:
        # shutdown() saves the session and ends with os._exit; keep the UI responsive meanwhile
        threading.Thread(target=aria.shutdown, daemon=True).start()
    else:
        QApplication.quit()


def _avatar_maker(bridge):
    """The function that builds her view, or None when she can't show; why goes to bridge.avatar_status."""
    try:
        from ui import avatar_view
        path = avatar_view.avatar_path()
        ok, bridge.avatar_status = avatar_view.available(path)
    except Exception as e:
        ok, bridge.avatar_status = False, f"couldn't be checked ({type(e).__name__})"
    return (lambda parent: avatar_view.make_view(parent, path)) if ok else None


def run_with_overlay(make_aria, visible: bool = True):
    """make_aria(bridge) -> Aria. Builds Aria in a worker thread so the orb appears instantly.
    visible=False (MyNotion's Start): the orb stays hidden until the hotkey, the menu or a card shows it."""
    global _bridge
    from ui.avatar_view import unlock_frame_rate
    unlock_frame_rate()                     # (before the app exists: her page draws at the screen's own rate)
    app = QApplication.instance() or QApplication(sys.argv)
    app.setQuitOnLastWindowClosed(False)

    _bridge = OverlayBridge()
    overlay = Overlay(_bridge, _avatar_maker(_bridge))
    if visible:
        overlay.show()

    from ui import instance
    instance.listen(_bridge.remoteCommand.emit)

    # Ctrl+C in the terminal: Qt blocks Python signal handling unless the interpreter gets to run
    signal.signal(signal.SIGINT, lambda *_: quit_app())
    keepalive = QTimer()
    keepalive.timeout.connect(lambda: None)
    keepalive.start(200)

    def worker():
        try:
            aria = make_aria(_bridge)
            _bridge.aria = aria
            aria.run()
        except Exception:
            traceback.print_exc()
            _bridge.set_state("error")
            _bridge.message("aria", "I crashed — check the terminal.")

    threading.Thread(target=worker, daemon=True).start()
    sys.exit(app.exec())


if __name__ == "__main__":
    # Demo mode: `python -m ui.overlay` cycles through the states without loading Aria.
    class _Demo:
        muted = False
        def submit_text(self, text):
            _bridge.message("user", text)
            _bridge.set_state("thinking")
            QTimer.singleShot(1200, lambda: _bridge.message("aria", f"You said: {text}. Demo mode, no brain attached."))
            QTimer.singleShot(1200, lambda: _bridge.set_state("speaking"))
            QTimer.singleShot(4000, lambda: _bridge.set_state("listening"))
        def request_sleep(self): _bridge.set_state("sleeping")
        def toggle_mute(self): self.muted = not self.muted; return self.muted
        def shutdown(self): import os; os._exit(0)

    def demo(bridge):
        demo_aria = _Demo()
        time.sleep(1.5)
        script = [("sleeping", None, 3), ("unknown", None, 0.1), ("listening", None, 3),
                  ("thinking", "user:play some lana del rey", 2),
                  ("speaking", "aria:Playing tracks by Lana Del Rey.", 3), ("listening", None, 0)]
        for state, msg, wait in script:
            bridge.set_state(state)
            if msg:
                role, text = msg.split(":", 1)
                bridge.message(role, text)
            end = time.time() + wait
            while time.time() < end:  # fake audio levels
                bridge.mic = abs(math.sin(time.time() * 7)) * 0.05
                bridge.out = abs(math.sin(time.time() * 9) * math.sin(time.time() * 2.3)) * 0.25
                time.sleep(0.03)

        class _Runner:
            muted = False
            def run(self):
                while True:
                    bridge.mic = abs(math.sin(time.time() * 5)) * 0.03
                    bridge.out = abs(math.sin(time.time() * 9)) * 0.2
                    time.sleep(0.03)
        demo_aria.run = _Runner().run
        return demo_aria

    run_with_overlay(demo)
