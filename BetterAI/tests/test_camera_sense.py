"""The camera after school: what it tells her replies, how her avatar reacts, where she looks, and the setting."""
import datetime as dt

import main  # noqa: F401  (imported before the sandbox patches subprocess, as the other tests do)

from Engines import CameraSense as C
from Engines.Preferences import Preferences, validate


# ── the note for her reply ──

def test_no_note_when_the_camera_is_off_or_you_are_simply_at_the_desk():
    assert C.camera_note(running=False, face_age=None) == ""
    assert C.camera_note(running=True, face_age=2.0) == ""


def test_note_when_you_are_not_in_front_of_the_camera():
    assert "isn't in front of the camera" in C.camera_note(running=True, face_age=60.0)
    assert "isn't in front of the camera" in C.camera_note(running=True, face_age=None)


def test_note_when_you_just_came_back_then_it_fades():
    note = C.camera_note(running=True, face_age=1.0, back_after=25 * 60, back_age=30)
    assert "just came back" in note and "25 minutes" in note
    assert C.camera_note(running=True, face_age=1.0, back_after=25 * 60, back_age=10 * 60) == ""
    assert C.camera_note(running=True, face_age=1.0, back_after=60, back_age=5) == ""      # a minute away: no news
    assert "2 hours" in C.camera_note(running=True, face_age=1.0, back_after=2 * 3600, back_age=5)


def test_note_for_posture_only_when_in_view():
    assert "very close to the screen" in C.camera_note(running=True, face_age=1.0, posture="close")
    assert "slouching" in C.camera_note(running=True, face_age=1.0, posture="slouch")
    assert "slouching" not in C.camera_note(running=True, face_age=60.0, posture="slouch")


# ── her avatar's reactions ──

def test_wave_when_you_come_back_after_a_while():
    assert C.reaction("back", showing=True, speaking=False, away_s=20 * 60) == "wave"
    assert C.reaction("back", showing=True, speaking=False, away_s=60) is None
    assert C.reaction("back", showing=False, speaking=False, away_s=20 * 60) is None
    assert C.reaction("back", showing=True, speaking=True, away_s=20 * 60) is None


def test_glance_when_you_leave_and_curious_when_you_lean_in_not_too_often():
    assert C.reaction("left", showing=True, speaking=False) == "quietGlance"
    assert C.reaction("face", showing=True, speaking=False, w=0.30, ref_w=0.20, now=1000.0) == "curious"
    assert C.reaction("face", showing=True, speaking=False, w=0.22, ref_w=0.20, now=1000.0) is None
    assert C.reaction("face", showing=True, speaking=False, w=0.30, ref_w=None, now=1000.0) is None
    assert C.reaction("face", showing=True, speaking=False, w=0.30, ref_w=0.20, last_lean=900.0, now=1000.0) is None


# ── where she looks ──

def test_she_looks_toward_your_face_only_in_a_conversation():
    from ui.overlay import face_look
    face = (0.8, 0.5, 100.0)                       # right in the camera's picture = left of the screen for you
    assert face_look(face, True, 100.5)[0] < 0
    assert face_look(face, False, 100.5) == (0.0, 0.0)     # idle: straight ahead, her eyes wander from there
    assert face_look(face, True, 103.0) == (0.0, 0.0)      # not seen lately
    assert face_look(None, True, 100.5) == (0.0, 0.0)


# ── the setting ──

def test_camera_setting_defaults_off_and_is_validated(tmp_path, monkeypatch):
    monkeypatch.delenv("ARIA_CAMERA", raising=False)
    prefs = Preferences(path=tmp_path / "s.json")
    assert prefs.values["camera"] is False
    prefs.save({**prefs.values, "camera": True})
    assert Preferences(path=tmp_path / "s.json").values["camera"] is True
    try:
        validate({**prefs.values, "camera": "yes"})
        assert False, "a non-bool camera setting must be refused"
    except ValueError:
        pass


def test_camera_only_after_school(aria, monkeypatch):
    import main
    aria.camera_wanted = True

    class Companion:
        class probes:
            @staticmethod
            def school_span():
                return (800, 1530)
        def __init__(self, now):
            self._now = now
        def now(self):
            return self._now
    aria.companion = Companion(dt.datetime(2026, 11, 23, 10, 0))     # a Monday lesson
    assert not aria._camera_allowed()
    aria.companion = Companion(dt.datetime(2026, 11, 23, 16, 0))     # after school
    assert aria._camera_allowed()
    aria.camera_wanted = False
    assert not aria._camera_allowed()
