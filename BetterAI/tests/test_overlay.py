"""The overlay, rendered off-screen (no window appears)."""
import os
import time
from types import SimpleNamespace

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

import pytest  # noqa: E402

pytest.importorskip("PySide6")
from PySide6.QtCore import QPoint, Qt  # noqa: E402
from PySide6.QtTest import QTest  # noqa: E402
from PySide6.QtWidgets import QApplication, QCheckBox  # noqa: E402


@pytest.fixture(scope="module")
def app():
    return QApplication.instance() or QApplication([])


@pytest.fixture
def overlay(app, monkeypatch, tmp_path):
    from PySide6.QtCore import QSettings
    for fmt in (QSettings.IniFormat, QSettings.NativeFormat):        # never the real saved orb position
        QSettings.setPath(fmt, QSettings.UserScope, str(tmp_path))
    from ui.overlay import Overlay, OverlayBridge
    bridge = OverlayBridge()
    sent = []
    bridge.aria = type("A", (), {"muted": False, "submit_text": lambda self, t: sent.append(t),
                                  "quick_capture": lambda self, t: sent.append(("capture", t)),
                                  "toggle_from_card": lambda self, *a: sent.append(("toggle",) + a)})()
    o = Overlay(bridge)
    o.sent = sent
    return o


def type_and_enter(o, text):
    o.input.setText(text)
    QTest.keyClick(o.input, Qt.Key_Return)


def test_history_with_arrow_keys(overlay):
    overlay._toggle_input(True)
    type_and_enter(overlay, "first")
    type_and_enter(overlay, "second")
    overlay.input.setText("draft")
    QTest.keyClick(overlay.input, Qt.Key_Up)
    assert overlay.input.text() == "second"
    QTest.keyClick(overlay.input, Qt.Key_Up)
    assert overlay.input.text() == "first"
    QTest.keyClick(overlay.input, Qt.Key_Down)
    QTest.keyClick(overlay.input, Qt.Key_Down)
    assert overlay.input.text() == "draft"
    assert overlay.sent == ["first", "second"]


def test_capture_mode_sends_to_capture(overlay, app):
    overlay._on_remote("capture")
    assert "Quick capture" in overlay.input.placeholderText()
    type_and_enter(overlay, "buy batteries")
    app.processEvents()
    import time
    time.sleep(0.2)
    assert ("capture", "buy batteries") in overlay.sent
    assert overlay.input.placeholderText() == "Message Aria…"


def test_list_card_checkbox(overlay, app):
    overlay.bridge.show_card({"type": "list", "note_id": 7, "title": "Shopping list",
                              "items": [{"text": "eggs", "checked": False}]})
    app.processEvents()
    box = overlay.card.findChildren(QCheckBox)[0]
    box.click()
    import time
    time.sleep(0.2)
    assert ("toggle", 7, "eggs", True) in overlay.sent


def test_settings_dialog_validates_and_saves(app, tmp_path):
    from Engines.Preferences import Preferences
    from ui.settings import SettingsDialog
    prefs = Preferences(path=tmp_path / "settings.json")
    aria = type("A", (), {"settings_snapshot": lambda self: prefs.values,
                           "save_settings": lambda self, values: prefs.save(values)})()
    dialog = SettingsDialog(aria)
    dialog.quiet.setText("bad time")
    dialog.save()
    assert dialog.error.text() and not prefs.path.exists()
    dialog.quiet.setText("23:00-07:00")
    dialog.checks["muted"].setChecked(True)
    dialog.save()
    assert Preferences(path=prefs.path).values["muted"] is True
    assert dialog.result() == dialog.DialogCode.Accepted


def test_diagnostics_card_renders_as_plain_text(overlay, app):
    from PySide6.QtWidgets import QLabel
    overlay.bridge.show_card({"type": "diagnostics", "title": "How Aria is running",
                              "text": "2.0 s typical\nMyNotion: set DB_PATH\n<literal>"})
    app.processEvents()
    labels = overlay.card.findChildren(QLabel)
    assert any("<literal>" in label.text() and label.textFormat() == Qt.PlainText for label in labels)


# ── starting hidden (MyNotion's Start button): only the hotkey, the menu or a card shows the orb ──

def test_ping_is_an_instance_command():
    from ui import instance
    assert "ping" in instance.COMMANDS


def test_ping_leaves_a_hidden_overlay_alone(overlay):
    overlay.hide()
    overlay._on_remote("ping")
    assert not overlay.isVisible() and not overlay.input.isVisible()


def test_ping_leaves_an_open_text_box_open(overlay):
    overlay.show()
    overlay._on_remote("show")
    assert overlay.input.isVisible()
    overlay._on_remote("ping")
    assert overlay.input.isVisible()


@pytest.mark.parametrize("cmd", ["show", "toggle"])
def test_the_hotkey_shows_a_hidden_orb(overlay, cmd):
    overlay.hide()
    overlay._on_remote(cmd)
    assert overlay.isVisible()


def test_a_card_shows_a_hidden_orb(overlay, app):
    overlay.hide()
    overlay.bridge.show_card({"type": "list", "note_id": 7, "title": "Shopping list",
                              "items": [{"text": "eggs", "checked": False}]})
    app.processEvents()
    assert overlay.isVisible()


# ── a hidden Aria (fixes from the review) ──

LIST_CARD = {"type": "list", "note_id": 7, "title": "Shopping list", "items": [{"text": "eggs", "checked": False}]}


def test_a_card_from_a_panel_turn_leaves_a_hidden_orb_hidden(overlay, app):
    overlay.hide()
    with overlay.bridge.panel_turn():
        overlay.bridge.show_card(dict(LIST_CARD))
    app.processEvents()
    assert not overlay.isVisible() and overlay.card is None


def test_a_card_from_a_panel_turn_still_shows_on_a_visible_orb(overlay, app):
    overlay.show()
    with overlay.bridge.panel_turn():
        overlay.bridge.show_card(dict(LIST_CARD))
    app.processEvents()
    assert overlay.card is not None


def test_only_the_panel_thread_is_quiet(overlay, app):
    import threading
    got = []
    overlay.bridge.cardRequested.connect(lambda c: got.append(c.get("quiet", False)))
    with overlay.bridge.panel_turn():
        t = threading.Thread(target=overlay.bridge.show_card, args=({"type": "reminder", "text": "Call"},))
        t.start(); t.join()                              # a reminder from another thread meanwhile
        overlay.bridge.show_card(dict(LIST_CARD))
    overlay.bridge.show_card(dict(LIST_CARD))
    app.processEvents()
    assert sorted(got) == [False, False, True]


def test_the_overlay_hands_her_battery_state_to_the_avatar(overlay, monkeypatch):
    calls = []
    overlay.avatar = SimpleNamespace(set_power=lambda status: calls.append(status))
    monkeypatch.setattr("Engines.Battery.read_battery", lambda: (42, "Discharging"))
    overlay._sync_power()
    assert calls == ["Discharging"]
    monkeypatch.setattr("Engines.Battery.read_battery", lambda: None)
    overlay._sync_power()
    assert calls == ["Discharging", ""]                  # no battery: full quality


def test_a_hidden_orb_does_not_animate(overlay, monkeypatch):
    overlay.hide()
    painted = []
    monkeypatch.setattr(overlay, "update", lambda *a: painted.append(1))
    monkeypatch.setattr(overlay, "_update_mask", lambda *a: painted.append(1))
    overlay._tick()
    assert painted == []


def test_the_bridge_reports_the_microphone_only_when_it_changes(app):
    from ui.overlay import OverlayBridge
    b, seen = OverlayBridge(), []
    b.micOpenChanged.connect(seen.append)
    assert b.mic_open is False
    b.set_mic_open(True); b.set_mic_open(True); b.set_mic_open(False)
    app.processEvents()
    assert seen == [True, False] and b.mic_open is False


def test_typing_in_the_box_tells_aria_you_are_still_there(overlay):
    """She fell asleep (back to the orb) while you were writing a long answer: the conversation's minute ran out."""
    import time
    assert overlay.bridge.typed_at == 0.0
    QTest.keyClicks(overlay.input, "wait")
    assert time.monotonic() - overlay.bridge.typed_at < 1


def test_a_click_on_her_is_felt_once_and_a_drag_is_not(overlay, monkeypatch):
    from types import SimpleNamespace
    from PySide6.QtCore import QPoint
    taps = []
    overlay.avatar = SimpleNamespace(link=SimpleNamespace(tapped=lambda: taps.append(1), carried=lambda *a: None))
    monkeypatch.setattr(overlay, "_shows_avatar", lambda: True)
    monkeypatch.setattr(overlay, "_save_position", lambda: None)
    release = SimpleNamespace(button=lambda: Qt.LeftButton)
    overlay._drag_from, overlay._dragged = QPoint(0, 0), False            # pressed on her, not moved: a click
    overlay.mouseReleaseEvent(release)
    assert taps == [1]
    overlay._drag_from, overlay._dragged = QPoint(0, 0), True             # pressed on her and moved: a drag
    overlay.mouseReleaseEvent(release)
    assert taps == [1]
    overlay.mouseReleaseEvent(release)                                    # a release with no press on her
    assert taps == [1]


def test_clicking_scene_prop_emits_prop_clicked_and_skips_tap(overlay, monkeypatch):
    from types import SimpleNamespace
    from PySide6.QtCore import QPoint, QPointF
    taps, clicked = [], []
    overlay._scene_props = [{"id": "note-7", "kind": "book", "title": "Linear Algebra"}]
    overlay.bridge.propClicked.connect(lambda pid, title: clicked.append((pid, title)))
    pick_result = {"hit": "note-7", "title": "Linear Algebra"}
    overlay.avatar = SimpleNamespace(
        link=SimpleNamespace(tapped=lambda: taps.append(1), carried=lambda *a: None),
        ask_prop_click=lambda nx, ny, cb: cb(pick_result),
    )
    monkeypatch.setattr(overlay, "_shows_avatar", lambda: True)
    release = SimpleNamespace(button=lambda: Qt.LeftButton, position=lambda: QPointF(10, 10))
    overlay._drag_from, overlay._dragged = QPoint(0, 0), False
    overlay.mouseReleaseEvent(release)
    assert clicked == [("note-7", "Linear Algebra")]
    assert taps == []
    # When raycast misses props, normal tap runs instead
    pick_result = {"hit": None}
    overlay._drag_from, overlay._dragged = QPoint(0, 0), False
    overlay.mouseReleaseEvent(release)
    assert taps == [1]


def test_seats_are_only_measured_standing_and_a_missed_window_is_not_jumped_at_again(overlay, monkeypatch):
    """The jump-sit-jump loop: seats measured while she was in the air sent her jumping short of the window; she
    was dropped and jumped at it again and again."""
    import time
    from types import SimpleNamespace
    from PySide6.QtCore import QRect
    from ui.desktop_windows import Seat, Win
    import ui.overlay as ov
    win = Win(7, 138, 241, 1578, 900)
    screen = QRect(0, 0, 1920, 1040)
    monkeypatch.setattr(overlay, "_seats_here", lambda: ([win], [Seat(7, 138, 1578, 241)], screen))
    monkeypatch.setattr(ov, "any_maximized", lambda own=None: False, raising=False)
    import ui.desktop_windows as dw
    monkeypatch.setattr(dw, "any_maximized", lambda own=None: False)
    sent = []
    link = SimpleNamespace(set_hideouts=lambda e: None, hidden_by=lambda *a: None, startle=lambda s: None,
                           set_seats=lambda seats, floor: sent.append(seats), drop_down=lambda: sent.append("drop"))
    overlay._seat_h, overlay._headroom = 177, 200
    overlay._watch_seats(link)                                  # standing on her floor: the window is a seat
    assert sent[-1] and sent[-1][0]["y"] < 0
    overlay._aloft = True                                       # up in the air (landed nowhere): no seats measured
    clock = [1000.0]
    monkeypatch.setattr(time, "monotonic", lambda: clock[0])
    overlay._watch_seats(link)
    assert sent[-1] == []
    clock[0] += ov.SEAT_LOST_S + 0.1
    overlay._watch_seats(link)                                  # still no window under her: dropped
    assert "drop" in sent
    overlay._aloft, overlay._perch, overlay._dropping = False, None, False   # back on her floor
    overlay._watch_seats(link)
    assert sent[-1] == [], "the window she missed is not offered again straight away"
    clock[0] += ov.SEAT_BAN_S + 1
    overlay._watch_seats(link)
    assert sent[-1], "after a while it is a seat again"


def _room_overlay(overlay, monkeypatch, front=("mynotion", 77), visible=True, subscribed=True):
    import ui.desktop_windows as dw
    calls, pushed = [], []
    info = {"now": (front[1], front[0], "MyNotion", 9)}
    monkeypatch.setattr(dw, "active_window_info", lambda: info["now"])
    overlay.bridge.set_room_link(lambda: (visible, subscribed), pushed.append)
    overlay.avatar = SimpleNamespace(link=SimpleNamespace(
        ready=True, failed=None, visit=lambda wid: calls.append(("visit", wid)), stop_trip=lambda: calls.append("stop")))
    overlay.show()
    overlay.state = "idle"
    return info, calls, pushed


def test_mynotion_in_front_walks_her_over_then_she_steps_in(overlay, monkeypatch):
    info, calls, pushed = _room_overlay(overlay, monkeypatch)
    overlay._room_step(100.0)
    assert calls == [] and overlay._room_where == "desktop"            # not yet: MyNotion only just came up
    overlay._room_step(102.0)
    assert calls == [("visit", 77)] and overlay._room_where == "entering"
    overlay._perch = (77, 0, 0)                                          # she sat down on its window
    overlay._room_step(102.5)
    assert overlay._room_where == "in_room"
    assert pushed == [{"type": "enter"}]
    assert overlay._shows_avatar() is False                             # the overlay hides her: she's in the room


def test_another_app_brings_her_back_out(overlay, monkeypatch):
    info, calls, pushed = _room_overlay(overlay, monkeypatch)
    overlay._room_where, overlay._room_since = "in_room", 0.0
    info["now"] = (88, "firefox", "Firefox", 12)
    overlay._room_step(50.0)
    assert overlay._room_where == "desktop"
    assert pushed == [{"type": "leave"}]
    assert overlay._shows_avatar() is True


def test_her_own_text_box_in_front_keeps_her_in_the_room(overlay, monkeypatch):
    import os
    info, calls, pushed = _room_overlay(overlay, monkeypatch)
    overlay._room_where = "in_room"
    info["now"] = (99, "python3", "Aria", os.getpid())
    overlay._room_step(50.0)
    assert overlay._room_where == "in_room" and pushed == []


def test_no_orb_while_she_is_in_the_room(overlay, monkeypatch):
    painted = []
    monkeypatch.setattr(overlay, "_paint_orb", lambda p: painted.append(1))
    overlay.grab()                                                       # renders it (paintEvent)
    assert painted == [1]                                                # (the orb is painted normally)
    overlay._room_where = "in_room"
    overlay.grab()
    assert painted == [1]


def test_hiding_the_overlay_takes_her_out_of_the_room(overlay, monkeypatch):
    info, calls, pushed = _room_overlay(overlay, monkeypatch)
    overlay._room_where = "in_room"
    overlay.hide()
    overlay._tick()
    assert overlay._room_where == "desktop" and pushed == [{"type": "leave"}]


def test_in_the_room_her_state_and_voice_still_reach_her_body(overlay, monkeypatch):
    """In MyNotion's room the overlay doesn't show her, but her state, talk level and speech still go to her link
    (it shares them with the room)."""
    info, calls, pushed = _room_overlay(overlay, monkeypatch)
    got = []
    link = overlay.avatar.link
    link.set_state = lambda s: got.append(("state", s))
    link.set_level = lambda mic, out: got.append(("level", out))
    link.set_speech = lambda seg, ago: got.append(("speech", seg))
    link.set_focus = lambda phase: None
    link.act = lambda name: got.append(("act", name))
    overlay._room_where = "in_room"
    overlay.state = "speaking"
    overlay.bridge.out = 0.4
    overlay.bridge.speaking = (time.monotonic(), [[0, 0.2, "a", 0.8]])
    overlay._tick()
    overlay._on_act("curious")
    assert ("state", "speaking") in got
    assert ("level", 0.4) in got
    assert ("speech", [[0, 0.2, "a", 0.8]]) in got
    assert ("act", "curious") in got


# ── going into other apps (ui/app_inside.py decides, ui/app_ledges.py says where she can be) ──

def _page(dy=0):
    """A file-manager-like page: 20 px rows and two wide headings, inside the window (300, 200)-(1300, 900)."""
    rows = [{"kind": "paragraph", "x": 350, "y": 560 + i * 25 + dy, "w": 600, "h": 20} for i in range(3)]
    return rows + [{"kind": "heading", "x": 350, "y": 450 + dy, "w": 500, "h": 30},
                   {"kind": "heading", "x": 350, "y": 750 + dy, "w": 500, "h": 30}]


def _inside_overlay(overlay, monkeypatch, elements):
    import ui.desktop_windows as dw
    from ui.desktop_windows import Win
    front = {"info": (55, "nemo", "Home", 999)}
    monkeypatch.setattr(dw, "active_window_info", lambda: front["info"])
    monkeypatch.setattr(dw, "window_rect", lambda wid: Win(wid, 300, 200, 1300, 900) if wid == 55 else None)
    scan = {"elements": elements}
    overlay._app_layout = SimpleNamespace(request=lambda pid, rect: None,
                                          latest=lambda: (999, (300, 200, 1000, 700), scan["elements"], time.monotonic()))
    calls = []
    rec = lambda name: (lambda *a: calls.append((name,) + a))  # noqa: E731
    overlay.avatar = SimpleNamespace(box=(overlay.avatar_w, overlay.avatar_h), base_box=overlay._avatar_base,
                                     setGeometry=lambda *a: None, show=lambda: None, hide=lambda: None, link=SimpleNamespace(
        ready=True, failed=None, visit=rec("visit"), stop_trip=rec("stop_trip"), set_clip=rec("clip"),
        drop_down=rec("drop"), fade=rec("fade"), seat_jolt=rec("jolt"), set_seats=rec("seats"),
        set_hideouts=rec("hideouts")))
    overlay.bridge.set_room_link(lambda: (False, False), lambda obj: None)
    overlay.show()
    overlay.state = "idle"
    return front, scan, calls


def _go_in(overlay):
    overlay._inside_step(1000.0)
    overlay._inside_step(1000.0 + 21)
    overlay._inside_step(1000.0 + 27)


def test_after_twenty_seconds_in_an_app_she_walks_over_and_steps_in(overlay, monkeypatch):
    front, scan, calls = _inside_overlay(overlay, monkeypatch, _page())
    h = overlay.avatar_h
    overlay._inside_step(1000.0)
    overlay._inside_step(1010.0)
    assert ("visit", 55) not in calls                                   # not yet
    overlay._inside_step(1021.0)
    assert ("visit", 55) in calls and overlay._inside_where == "going"
    overlay._inside_step(1027.0)
    assert overlay._inside_where == "in"
    assert overlay.avatar_h < h                                        # small, to the app's text
    clip = [c for c in calls if c[0] == "clip"][-1][1]
    box = overlay._box_screen
    assert clip == {"left": 300 - box.x(), "top": 200 - box.y(), "right": 1300 - box.x(), "bottom": 900 - box.y()}
    assert 300 <= box.x() and box.x() + overlay.avatar_w <= 1300 and box.y() + overlay.avatar_h <= 900


def test_inside_her_seats_are_the_apps_ledges(overlay, monkeypatch):
    _inside_overlay(overlay, monkeypatch, _page())
    _go_in(overlay)
    windows, free, _ = overlay._seats_here()
    assert free and all(s.id <= -2000 for s in free)
    assert {s.top for s in free} >= {450, 750}


def test_scrolling_moves_her_with_her_ledge(overlay, monkeypatch):
    front, scan, calls = _inside_overlay(overlay, monkeypatch, _page())
    _go_in(overlay)
    ledge = next(l for l in overlay._inside_ledges if l["y"] == 750)
    overlay._perch, overlay._aloft = (ledge["id"], ledge["x0"], ledge["y"]), True
    y = overlay._box_screen.y()
    scan["elements"] = _page(dy=-50)                                    # the page scrolled up
    overlay._inside_step(1028.0)
    overlay._watch_seats(overlay.avatar.link)
    assert overlay._box_screen.y() == y - 50
    assert overlay._perch[0] == ledge["id"]


def test_her_ledge_scrolled_away_makes_her_hop(overlay, monkeypatch):
    front, scan, calls = _inside_overlay(overlay, monkeypatch, _page())
    _go_in(overlay)
    ledge = next(l for l in overlay._inside_ledges if l["y"] == 750)
    overlay._perch, overlay._aloft = (ledge["id"], ledge["x0"], ledge["y"]), True
    gone = []
    monkeypatch.setattr(overlay, "_seat_gone", lambda link, why: gone.append(why))
    scan["elements"] = ([e for e in _page() if e["y"] != 750]
                        + [{"kind": "heading", "x": 350, "y": 860, "w": 500, "h": 30}])
    overlay._inside_step(1028.0)
    overlay._watch_seats(overlay.avatar.link)
    assert gone


def test_stepping_out_restores_size_and_clip(overlay, monkeypatch):
    front, scan, calls = _inside_overlay(overlay, monkeypatch, _page())
    h, at = overlay.avatar_h, overlay._box_screen
    _go_in(overlay)
    front["info"] = (88, "code", "x.py - VS Code", 12)                  # another app
    overlay._inside_step(1030.0)
    assert overlay._inside_where == "out"
    assert overlay.avatar_h == h and overlay._box_screen == at
    assert calls[-1][0] != "clip" or calls[-1][1] is None
    assert ("clip", None) in calls


def test_talking_brings_her_out_to_you(overlay, monkeypatch):
    front, scan, calls = _inside_overlay(overlay, monkeypatch, _page())
    h = overlay.avatar_h
    _go_in(overlay)
    overlay.state = "listening"
    overlay._inside_step(1030.0)
    assert overlay._inside_where == "out" and overlay.avatar_h == h


def test_the_slider_still_works_after_she_comes_out(overlay, monkeypatch):
    front, scan, calls = _inside_overlay(overlay, monkeypatch, _page())
    _go_in(overlay)
    overlay.state = "speaking"
    overlay._inside_step(1030.0)
    h = overlay.avatar_h
    overlay.set_avatar_size(1.5)
    assert overlay.avatar_h > h


def test_her_own_text_box_in_front_keeps_her_inside(overlay, monkeypatch):
    import os
    front, scan, calls = _inside_overlay(overlay, monkeypatch, _page())
    _go_in(overlay)
    front["info"] = (99, "python3", "Aria", os.getpid())
    overlay._inside_step(1030.0)
    assert overlay._inside_where == "in"


def test_coming_out_after_the_window_closed_she_stands_on_her_floor_not_on_air(overlay, monkeypatch):
    import ui.desktop_windows as dw
    front, scan, calls = _inside_overlay(overlay, monkeypatch, _page())
    floor = overlay._floor_y
    overlay._perch, overlay._aloft = (55, 300, 200), True                # she sat on its top before going in
    overlay._box_screen = QPoint(overlay._box_screen.x(), 200 - overlay.avatar_h + 40)
    _go_in(overlay)
    monkeypatch.setattr(dw, "window_rect", lambda wid: None)             # it closed
    front["info"] = (88, "code", "x.py", 12)
    overlay._inside_step(1030.0)
    assert overlay._inside_where == "out"
    assert overlay._box_screen.y() == floor and overlay._floor_y == floor
    assert not overlay._perch


def test_coming_out_with_the_window_still_there_she_sits_on_it_again(overlay, monkeypatch):
    front, scan, calls = _inside_overlay(overlay, monkeypatch, _page())
    overlay._perch, overlay._aloft = (55, 300, 200), True
    seat = QPoint(overlay._box_screen.x(), 200 - overlay.avatar_h + 40)
    overlay._box_screen = QPoint(seat)
    _go_in(overlay)
    front["info"] = (88, "code", "x.py", 12)
    overlay._inside_step(1030.0)
    assert overlay._box_screen == seat
    assert overlay._perch == (55, 300, 200) and overlay._aloft


def test_inside_her_floor_follows_the_windows_bottom(overlay, monkeypatch):
    import ui.desktop_windows as dw
    from ui.desktop_windows import Win
    front, scan, calls = _inside_overlay(overlay, monkeypatch, _page())
    _go_in(overlay)
    monkeypatch.setattr(dw, "window_rect", lambda wid: Win(wid, 300, 200, 1300, 800))   # resized from the bottom
    overlay._inside_step(1028.0)
    assert overlay._floor_y == 800 - overlay.avatar_h - 4
    assert overlay._box_screen.y() + overlay.avatar_h <= 800


def test_inside_her_walking_room_is_the_window(overlay, monkeypatch):
    front, scan, calls = _inside_overlay(overlay, monkeypatch, _page())
    _go_in(overlay)
    left, right = overlay._room()
    box = overlay._avatar_rect().translated(overlay.pos())
    assert left == box.left() - 300 and right == 1300 - box.right()


def test_inside_desktop_icons_and_windows_are_not_offered(overlay, monkeypatch):
    front, scan, calls = _inside_overlay(overlay, monkeypatch, _page())
    got = []
    overlay.avatar.link.set_desktop_elements = lambda d: got.append(d)
    _go_in(overlay)
    assert got and got[-1] == {"windows": [], "icons": []}


def test_inside_there_are_no_hideouts_yet(overlay, monkeypatch):
    front, scan, calls = _inside_overlay(overlay, monkeypatch, _page() + [
        {"kind": "image", "x": 980, "y": 300, "w": 200, "h": 200}])
    _go_in(overlay)
    overlay._watch_seats(overlay.avatar.link)
    assert [c for c in calls if c[0] == "hideouts"][-1][1] == []


def test_her_clip_follows_her_box_when_it_moves(overlay, monkeypatch):
    front, scan, calls = _inside_overlay(overlay, monkeypatch, _page())
    _go_in(overlay)
    overlay._place(overlay._box_screen + QPoint(-30, -50))
    box = overlay._box_screen
    assert [c for c in calls if c[0] == "clip"][-1][1] == {"left": 300 - box.x(), "top": 200 - box.y(),
                                                         "right": 1300 - box.x(), "bottom": 900 - box.y()}


def test_a_scan_of_where_the_window_was_is_moved_to_where_it_is(overlay, monkeypatch):
    import ui.desktop_windows as dw
    from ui.desktop_windows import Win
    front, scan, calls = _inside_overlay(overlay, monkeypatch, _page())
    _go_in(overlay)
    monkeypatch.setattr(dw, "window_rect", lambda wid: Win(wid, 400, 250, 1400, 950))   # moved by (100, 50)
    overlay._inside_step(1028.0)                    # the scan was made with the window at (300, 200)
    assert {l["y"] for l in overlay._inside_ledges} >= {500, 800}


def test_no_scans_while_she_could_not_go_in_anyway(overlay, monkeypatch):
    front, scan, calls = _inside_overlay(overlay, monkeypatch, _page())
    asked = []
    overlay._app_layout.request = lambda pid, rect: asked.append(pid)
    overlay.state = "speaking"
    overlay._inside_step(1000.0)
    overlay._inside_step(1030.0)
    overlay.state = "idle"
    overlay._inside_step(1031.0)                    # just back to idle: this app's 20 s start again
    overlay._inside_step(1040.0)
    assert asked == []
    overlay._inside_step(1050.0)                    # 19 s on: time to look
    assert asked


def test_once_inside_she_jumps_up_onto_a_ledge_right_away(overlay, monkeypatch):
    front, scan, calls = _inside_overlay(overlay, monkeypatch, _page())
    overlay.avatar.link.do = lambda name: calls.append(("do", name))
    overlay._seat_h = 100
    _go_in(overlay)
    overlay._step_inside_anim(time.monotonic() + 1.0)
    overlay._watch_seats(overlay.avatar.link)
    assert calls.count(("do", "stand")) == 1                            # (sitting, she'd ignore the jump)
    overlay._watch_seats(overlay.avatar.link)
    assert calls.count(("do", "perch")) == 2                            # asked again until she's up
    seats = [c for c in calls if c[0] == "seats"]
    assert seats and seats[-1][1]                                        # (with the ledges to jump to)
    overlay._aloft = True                                               # up she went
    overlay._watch_seats(overlay.avatar.link)
    assert calls.count(("do", "perch")) == 2


def test_stepping_in_and_out_animates_a_jump_arc_with_hop(overlay, monkeypatch):
    front, scan, calls = _inside_overlay(overlay, monkeypatch, _page())
    overlay.avatar.link.hop = lambda: calls.append(("hop",))
    overlay.avatar.link.act = lambda name: calls.append(("act", name))
    overlay._perch, overlay._aloft = (55, 300, 200), True
    overlay._box_screen = QPoint(600, 200 - overlay.avatar_h + 40)

    _go_in(overlay)
    assert ("hop",) in calls
    assert overlay._inside_anim is not None
    # Start near top edge inside window, arcing down toward window floor as frames advance
    top_y = overlay._box_screen.y()
    floor_y = overlay._inside_anim["to"].y()
    assert top_y < floor_y

    t0, dur = overlay._inside_anim["t0"], overlay._inside_anim["dur"]
    overlay._step_inside_anim(t0 + dur * 0.5)
    assert overlay._inside_anim is not None
    assert top_y < overlay._box_screen.y() < floor_y

    overlay._step_inside_anim(t0 + dur + 0.1)
    assert overlay._inside_anim is None
    assert overlay._box_screen.y() == floor_y
    assert ("act", "happy") in calls

    hops_before = calls.count(("hop",))
    front["info"] = (88, "code", "x.py", 12)
    overlay._inside_step(1030.0)
    assert calls.count(("hop",)) == hops_before + 1


def test_room_handover_hops_and_sends_entry_side(overlay, monkeypatch):
    import ui.desktop_windows as dw
    from ui.desktop_windows import Win
    info, calls, pushed = _room_overlay(overlay, monkeypatch)
    overlay.avatar.link.hop = lambda: calls.append(("hop",))
    overlay._place(QPoint(250, 300))
    monkeypatch.setattr(dw, "window_rect", lambda wid: Win(wid, 200, 100, 1200, 800) if wid == 77 else None)

    overlay._room_step(100.0)
    overlay._room_step(102.0)
    overlay._perch = (77, 200, 100)
    overlay._room_step(102.5)
    assert pushed == [{"type": "enter", "side": "left"}]
    assert ("hop",) in calls

    hops_before = calls.count(("hop",))
    info["now"] = (88, "firefox", "Firefox", 12)
    overlay._room_step(105.0)
    assert pushed[-1] == {"type": "leave"}
    assert calls.count(("hop",)) == hops_before + 1


def test_inside_seats_filters_unjumpable_floor_ledges_and_bans_missed_ledges(overlay, monkeypatch):
    """Regression for 33x 'no window under her after landing' loop inside browsers:
    ledges below her standing seat line must never be offered as perch targets, and a missed ledge is banned."""
    import ui.overlay as ov
    elems = _page() + [{"kind": "toolbar", "x": 350, "y": 890, "w": 500, "h": 18}]
    front, scan, calls = _inside_overlay(overlay, monkeypatch, elems)
    overlay.avatar.link.do = lambda name: calls.append(("do", name))
    overlay._seat_h = 240
    _go_in(overlay)
    assert overlay._seat_h == pytest.approx(240 * overlay._avatar_scale)
    overlay._step_inside_anim(time.monotonic() + 1.0)
    clock = [2000.0]
    monkeypatch.setattr(ov.time, "monotonic", lambda: clock[0])

    overlay._watch_seats(overlay.avatar.link)
    offered = [c[1] for c in calls if c[0] == "seats"][-1]
    box_bottom = overlay._box_screen.y() + overlay.avatar_h
    # Every offered ledge must sit well above her standing seat line (box_bottom - seat_h)
    assert offered and all(box_bottom - (box_bottom + s["y"]) > overlay._seat_h + 10 for s in offered)

    # Simulate landing miss near the offered ledge (y=450): after SEAT_LOST_S she drops and bans that ledge,
    # and _inside_jump stops hammering perch retries.
    target = offered[0]
    target_id = target["id"]
    target_top = box_bottom + target["y"]
    overlay._aloft, overlay._perch = True, None
    overlay._place(QPoint(overlay._box_screen.x(), int(target_top + overlay._seat_h - overlay.avatar_h + 30)))
    overlay._watch_seats(overlay.avatar.link)
    assert [c[1] for c in calls if c[0] == "seats"][-1] == []
    clock[0] += ov.SEAT_LOST_S + 0.1
    overlay._watch_seats(overlay.avatar.link)
    assert ("drop",) in calls
    assert target_id in overlay._seat_bans

    # Back on the floor: the missed ledge is excluded from seats, and _inside_jump was cleared by the drop
    overlay._aloft, overlay._dropping = False, False
    overlay._place(QPoint(overlay._box_screen.x(), overlay._floor_y))
    perch_before = calls.count(("do", "perch"))
    overlay._watch_seats(overlay.avatar.link)
    offered_after = [c[1] for c in calls if c[0] == "seats"][-1]
    assert all(s["id"] != target_id for s in offered_after)
    assert calls.count(("do", "perch")) == perch_before


def test_inside_ledges_stay_stable_mid_jump_and_place_never_sets_negative_height(overlay, monkeypatch):
    """A flickering element mid-jump must not drop her target ledge before she lands, and off-screen boxes keep h >= 1."""
    front, scan, calls = _inside_overlay(overlay, monkeypatch, _page())
    overlay._seat_h = 100
    _go_in(overlay)
    overlay._step_inside_anim(time.monotonic() + 1.0)
    assert any(l["y"] == 750 for l in overlay._inside_ledges)

    # Mid-jump (not _travel.done): a toolbar appears at y=610 that would otherwise evict y=750 via _spaced
    overlay._travel.done = False
    scan["elements"] = _page() + [{"kind": "toolbar", "x": 350, "y": 610, "w": 500, "h": 28}]
    overlay._inside_step(1029.0)
    assert any(l["y"] == 750 for l in overlay._inside_ledges)

    # Off-screen box placement (above top or below bottom) never produces a negative widget height
    screen = overlay._screen_area()
    overlay._place(QPoint(400, screen.bottom() + 25))
    assert overlay.height() >= 1
    overlay._place(QPoint(400, screen.top() - overlay.avatar_h - 25))
    assert overlay.height() >= 1

