"""Linux desktop context sensor (Engines/DesktopSensor.py) and cooldowned ProactiveGate (Engines/ProactiveEngine.py)."""
import datetime as dt
import threading
import pytest

from Engines import DesktopSensor as DS
from Engines.ProactiveEngine import ProactiveGate, Suggestion
from Engines.Companion import Companion, Probes


GDBUS_SPOTIFY_PLAYING = """({'PlaybackStatus': <'Playing'>, 'Metadata': <{'mpris:trackid': <'/org/spotify/track/123'>, 'xesam:title': <'Midnight City'>, 'xesam:artist': <['M83']>}>},)"""
GDBUS_FIREFOX_PAUSED = """({'PlaybackStatus': <'Paused'>, 'Metadata': <{'xesam:title': <'Lo-Fi Coding Mix - YouTube'>, 'xesam:artist': <['ChilledCow']>}>},)"""


def test_parse_mpris_properties_extracts_status_title_and_artist():
    info = DS.parse_mpris_properties("org.mpris.MediaPlayer2.spotify", GDBUS_SPOTIFY_PLAYING)
    assert info == DS.MediaInfo(player="spotify", status="Playing", title="Midnight City", artist="M83")

    paused = DS.parse_mpris_properties("org.mpris.MediaPlayer2.firefox.instance_1_99", GDBUS_FIREFOX_PAUSED)
    assert paused == DS.MediaInfo(player="firefox", status="Paused", title="Lo-Fi Coding Mix - YouTube", artist="ChilledCow")


def test_read_mpris_media_prefers_playing_player_over_paused():
    def fake_run(cmd, timeout=1.5):
        if cmd[0] == "dbus-send":
            return '   string "org.mpris.MediaPlayer2.firefox.instance_1"\n   string "org.mpris.MediaPlayer2.spotify"\n'
        dest = cmd[cmd.index("--dest") + 1]
        return GDBUS_SPOTIFY_PLAYING if "spotify" in dest else GDBUS_FIREFOX_PAUSED

    media = DS.read_mpris_media(run=fake_run)
    assert media is not None
    assert media.player == "spotify" and media.status == "Playing" and media.title == "Midnight City"


def test_desktop_sensor_tracks_stretch_switches_ttl_cache_and_cache_safe_turn_note():
    now_t = [1000.0]
    win = [("code", "VoiceStyle.py - BetterAI - Visual Studio Code")]
    idle = [4.0]
    bat_calls = [0]

    def fake_bat():
        bat_calls[0] += 1
        return (62, "Discharging")

    sensor = DS.DesktopSensor(
        active_window=lambda: win[0],
        idle_s=lambda: idle[0],
        battery=fake_bat,
        media=lambda: DS.MediaInfo("spotify", "Playing", "Sunset Lover", "Petit Biscuit"),
        fullscreen=lambda: False,
        locked=lambda: False,
        on_call=lambda: False,
        quiet=lambda: False,
        clock=lambda: now_t[0],
    )

    s0 = sensor.snapshot(hour=17, school_over=True)
    assert s0.kind == "code"
    assert "VoiceStyle.py" in s0.detail
    assert s0.battery_pct == 62 and s0.charging is False
    assert bat_calls[0] == 1

    # Within 15s battery TTL, battery probe is not re-read; brief focus on Aria herself doesn't reset code stretch
    now_t[0] += 5.0
    win[0] = ("python3", "Aria")
    s1 = sensor.snapshot(hour=17, school_over=True)
    assert bat_calls[0] == 1
    assert s1.stretch_min == pytest.approx(5.0 / 60.0, rel=1e-2)

    # Advance 45 minutes in code
    win[0] = ("code", "main.py - BetterAI - Visual Studio Code")
    now_t[0] += 45 * 60
    s2 = sensor.snapshot(hour=17, school_over=True)
    assert s2.stretch_min >= 45.0

    # Turn note stays empty on casual small talk (preserving clean prompt) and attaches on relevant live queries
    assert DS.turn_note(s2, "hey how are you doing?") == ""
    note = DS.turn_note(s2, "what song is playing right now and how is my battery?")
    assert "Sunset Lover" in note and "62%" in note


def test_proactive_gate_suppressors_cooldowns_and_ignore_backoff():
    gate = ProactiveGate()
    day = dt.date(2026, 11, 27)
    t0 = 10_000.0
    gate.woke(t0)

    base = dict(
        wm_class="code", title="main.py - Visual Studio Code", kind="code", detail="main.py",
        stretch_min=80.0, switch_count=2, idle_s=8.0, battery_pct=70, charging=False,
        media=None, fullscreen=False, locked=False, on_call=False, quiet_hours=False,
        school_over=True, in_focus_work=False, hour=17,
    )
    snap = DS.DesktopSnapshot(**base)

    # 1) Blocked during startup grace (first 10 min)
    assert gate.evaluate(snap, t=t0 + 120, day=day) is None

    # 2) Blocked by hard suppressors (awake, fullscreen, call, quiet, school, focus work, away, mid-typing burst)
    t = t0 + 11 * 60
    assert gate.evaluate(snap, awake=True, t=t, day=day) is None
    assert gate.evaluate(DS.DesktopSnapshot(**{**base, "fullscreen": True}), t=t, day=day) is None
    assert gate.evaluate(DS.DesktopSnapshot(**{**base, "on_call": True}), t=t, day=day) is None
    assert gate.evaluate(DS.DesktopSnapshot(**{**base, "school_over": False}), t=t, day=day) is None
    assert gate.evaluate(DS.DesktopSnapshot(**{**base, "in_focus_work": True}), t=t, day=day) is None
    assert gate.evaluate(DS.DesktopSnapshot(**{**base, "idle_s": 240.0}), t=t, day=day) is None
    assert gate.evaluate(DS.DesktopSnapshot(**{**base, "idle_s": 0.4}), t=t, day=day) is None

    # 3) Unplugged low-battery work warning (18%) fires even while actively typing
    low_bat = DS.DesktopSnapshot(**{**base, "battery_pct": 18, "idle_s": 0.4})
    sug_bat = gate.evaluate(low_bat, t=t, day=day)
    assert isinstance(sug_bat, Suggestion) and sug_bat.rule == "battery_unplugged"
    gate.record_shown(sug_bat, t, day)

    # 4) Global 25-min cooldown blocks immediate follow-up suggestion
    assert gate.evaluate(snap, t=t + 10 * 60, day=day) is None

    # 5) After 26 min, work_stretch fires; leaving previous suggestion unanswered increments ignore backoff
    t2 = t + 26 * 60
    sug_work = gate.evaluate(snap, t=t2, day=day)
    assert sug_work is not None and sug_work.rule == "work_stretch" and "80" in sug_work.text
    gate.record_shown(sug_work, t2, day)
    assert gate.ignored == 1

    # Unanswered again -> next gap backs off (25m * 2^1 = 50m), so +30m is still blocked even for late_night
    late_snap = DS.DesktopSnapshot(**{**base, "hour": 23, "stretch_min": 45.0})
    assert gate.evaluate(late_snap, t=t2 + 30 * 60, day=day) is None
    sug_late = gate.evaluate(late_snap, t=t2 + 51 * 60, day=day)
    assert sug_late is not None and sug_late.rule == "late_night"
    gate.record_shown(sug_late, t2 + 51 * 60, day=day)

    # Answering resets backoff
    gate.answered()
    assert gate.ignored == 0


def test_companion_surfaces_proactive_suggestion_without_opening_mic():
    now_dt = [dt.datetime(2026, 11, 27, 17, 0)]
    now_t = [20_000.0]
    bat = [(19, "Discharging")]

    class StubAria:
        awake = False
        muted = False
        option = 2
        _sleep_request = threading.Event()
        _wake_event = threading.Event()
        said = []

        def remember_said(self, text):
            self.said.append(text)

    class StubUI:
        def __init__(self):
            self.events = []

        def set_state(self, s): self.events.append(("state", s))
        def message(self, r, t): self.events.append(("message", r, t))
        def avatar_act(self, g): self.events.append(("act", g))
        def avatar_visit(self, wid): pass
        def glance(self, x, y, s): pass
        def set_test(self, c): pass
        def set_rain(self, r): pass
        def set_mic_open(self, on): self.events.append(("mic", on))

    aria, ui = StubAria(), StubUI()
    probes = Probes(
        idle_s=lambda: 4.0,
        active_window=lambda: ("code", "app.py - Visual Studio Code"),
        active_rect=lambda: (0, 0, 800, 600),
        fullscreen=lambda: False,
        on_call=lambda: False,
        locked=lambda: False,
        quiet=lambda: False,
        school_span=lambda: (800, 1400),
        tests=lambda: [],
        rain_soon=lambda: False,
        battery=lambda: bat[0],
    )
    comp = Companion(aria, ui, probes, clock=lambda: now_t[0], now=lambda: now_dt[0])
    comp._run = lambda fn: fn()

    # Initial wake after school
    comp.tick()
    ui.events.clear()

    # Advance past 10-min startup grace + 20s app settle with 19% unplugged battery in VS Code
    now_t[0] += 11 * 60
    now_dt[0] += dt.timedelta(minutes=11)
    comp.tick()

    msgs = [e for e in ui.events if e[0] == "message"]
    acts = [e for e in ui.events if e[0] == "act"]
    assert any("19%" in m[2] for m in msgs)
    assert ("act", "curious") in acts
    assert not aria._wake_event.is_set()
    assert [e for e in ui.events if e[0] == "mic"] == []
    assert any("19%" in s for s in aria.said)


def test_companion_respects_proactive_disabled_toggle(monkeypatch):
    now_dt = [dt.datetime(2026, 11, 27, 17, 0)]
    now_t = [30_000.0]

    class StubAria:
        awake = False
        muted = False
        proactive_enabled = False
        _sleep_request = threading.Event()
        _wake_event = threading.Event()

    class StubUI:
        def __init__(self):
            self.events = []

        def set_state(self, s): pass
        def message(self, r, t): self.events.append(("message", r, t))
        def avatar_act(self, g): self.events.append(("act", g))
        def avatar_visit(self, wid): pass
        def glance(self, x, y, s): pass
        def set_test(self, c): pass
        def set_rain(self, r): pass

    aria, ui = StubAria(), StubUI()
    probes = Probes(
        idle_s=lambda: 4.0,
        active_window=lambda: ("code", "app.py - Visual Studio Code"),
        active_rect=lambda: (0, 0, 800, 600),
        fullscreen=lambda: False,
        on_call=lambda: False,
        locked=lambda: False,
        quiet=lambda: False,
        school_span=lambda: (800, 1400),
        tests=lambda: [],
        rain_soon=lambda: False,
        battery=lambda: (18, "Discharging"),
    )
    comp = Companion(aria, ui, probes, clock=lambda: now_t[0], now=lambda: now_dt[0])
    comp._run = lambda fn: fn()
    comp.tick()
    ui.events.clear()

    now_t[0] += 11 * 60
    now_dt[0] += dt.timedelta(minutes=11)
    assert comp._maybe_proactive(probes, now_t[0], now_dt[0]) is False
    assert ui.events == []

    # Also honors ARIA_PROACTIVE=0 when aria has no explicit attribute
    delattr(StubAria, "proactive_enabled")
    monkeypatch.setenv("ARIA_PROACTIVE", "0")
    assert comp._maybe_proactive(probes, now_t[0], now_dt[0]) is False


def test_companion_uses_single_snapshot_glances_on_proactive_and_uses_live_media_in_music_lines():
    from Engines.Companion import contextual_line

    snap_media = DS.DesktopSnapshot(
        wm_class="spotify", title="Spotify", kind="music", detail="Spotify",
        stretch_min=2.0, switch_count=0, idle_s=4.0, battery_pct=80, charging=True,
        media=DS.MediaInfo("spotify", "Playing", "Midnight City", "M83"),
        fullscreen=False, locked=False, on_call=False, quiet_hours=False,
        school_over=True, in_focus_work=False, hour=18,
    )
    assert contextual_line("music", "what are we listening to?", snap=snap_media) == "Ooh, Midnight City by M83 — good pick."
    assert contextual_line("music", "good song choice", snap=snap_media) == "good song choice"

    # Single active_window poll per _react tick + glance when a proactive nudge surfaces
    now_dt = [dt.datetime(2026, 11, 27, 17, 0)]
    now_t = [40_000.0]
    win_calls = [0]
    glances = []

    def count_win():
        win_calls[0] += 1
        return ("code", "main.py - Visual Studio Code")

    class StubAria:
        awake = False
        muted = False
        _sleep_request = threading.Event()
        _wake_event = threading.Event()

    class StubUI:
        def set_state(self, s): pass
        def message(self, r, t): pass
        def avatar_act(self, g): pass
        def avatar_visit(self, wid): pass
        def glance(self, x, y, s): glances.append((x, y))
        def set_test(self, c): pass
        def set_rain(self, r): pass

    probes = Probes(
        idle_s=lambda: 4.0,
        active_window=count_win,
        active_rect=lambda: (100, 100, 900, 700),
        fullscreen=lambda: False,
        on_call=lambda: False,
        locked=lambda: False,
        quiet=lambda: False,
        school_span=lambda: (800, 1400),
        tests=lambda: [],
        rain_soon=lambda: False,
        battery=lambda: (19, "Discharging"),
    )
    comp = Companion(StubAria(), StubUI(), probes, clock=lambda: now_t[0], now=lambda: now_dt[0])
    comp._run = lambda fn: fn()
    comp.tick()                     # wakes companion
    win_calls[0] = 0
    now_t[0] += 11 * 60
    now_dt[0] += dt.timedelta(minutes=11)
    comp.tick()                     # single _react tick fires proactive battery nudge
    assert win_calls[0] == 1
    assert glances == [(500, 400)]
