import time
"""Presence and recognition from the camera loop, without a camera (the decisions only)."""
import types

import pytest

import main  # noqa: F401  (imported at collection, before the subprocess guard is in place)
import vision.vision as V


@pytest.fixture
def cam():
    v = V.AriaVision.__new__(V.AriaVision)
    v._present, v._current_user, v._last_face_at, v._unknown_fired = False, None, 0.0, False
    v._label_map = {1: "Lala"}
    v.memory = types.SimpleNamespace(record_face_seen=lambda i: None, forget_like=lambda p: None,
                                     save_memory=lambda f: None)
    v.events = []
    v.on_known_user = lambda n: v.events.append(("known", n))
    v.on_unknown_user = lambda: v.events.append(("unknown",))
    v.on_user_gone = lambda: v.events.append(("gone",))
    return v


def test_someone_is_present_even_when_not_recognised(cam):
    # the bug: with no face learnt, nobody was ever "present" (no conversation starters, no focus pause)
    cam._face_seen(100)
    assert cam.is_present
    cam._recognised(None)
    cam._recognised(None)
    assert cam.events == [("unknown",)]                    # announced once per visit


def test_known_face(cam):
    cam._face_seen(100)
    cam._recognised("Lala")
    cam._recognised(None)                                  # one shaky recognition doesn't make her a stranger
    assert cam.events == [("known", "Lala")] and cam.current_user == "Lala"


def test_leaving_and_coming_back(cam):
    cam._face_seen(100)
    cam._recognised(None)
    cam._no_face(100 + V.GONE_AFTER_SECONDS - 1)
    assert cam.is_present                                  # looking down at the keyboard isn't leaving
    cam._no_face(100 + V.GONE_AFTER_SECONDS + 1)
    assert not cam.is_present and cam.events[-1] == ("gone",)
    cam._face_seen(500)
    cam._recognised(None)
    assert cam.events.count(("unknown",)) == 2             # a new visit


def test_owner_without_a_learnt_face_gets_a_hint_not_a_question(aria):
    said = []
    aria._announce = said.append
    aria._focus_back = lambda: None
    aria._presence_may_wake = lambda: True
    aria._unknown_in_progress = False
    aria.memory = types.SimpleNamespace(get_memories=lambda n: ["User's name is Lala", "Likes pasta"],
                                        get_face_profiles=lambda: {})
    aria._on_unknown_user()
    aria._on_unknown_user()                                # not again for hours
    assert said == ["Hey Lala! I can't recognise faces yet. Say 'learn my face' when you've got ten seconds "
                    "to look at the camera."]


def test_learn_my_face_tool(aria, monkeypatch):
    said = []
    aria._announce = said.append
    aria.memory = types.SimpleNamespace(get_memories=lambda n: ["User's name is Lala"])
    taken = []
    aria.vision = types.SimpleNamespace(_camera_index=0, _running=True,
                                        learn_face=lambda name, samples: taken.append(name) or 40)
    monkeypatch.setattr(main.threading, "Thread", lambda target, daemon: types.SimpleNamespace(start=target))
    out = aria.learn_my_face()
    assert out.startswith(main.FINAL_PREFIX + "Okay Lala, look at the camera")
    assert taken == ["Lala"] and said == ["Done, Lala. I'll recognise you from now on."]
    aria.vision.learn_face = lambda name, samples: 3          # nobody in front of the camera
    aria.learn_my_face("Sam")
    assert said[-1].startswith("I couldn't see your face well enough")


def test_learn_my_face_needs_a_name(aria):
    aria.memory = types.SimpleNamespace(get_memories=lambda n: [])
    aria.vision = types.SimpleNamespace(_camera_index=0, _running=True)
    assert aria.learn_my_face() == "Tell me your name with it, like: learn my face, I'm Sam."


# ── the camera is off unless ARIA_CAMERA=1 ──

@pytest.fixture
def whole_cam(monkeypatch):
    """A complete AriaVision whose loop and camera are recorded instead of run."""
    v = V.AriaVision(lambda n: None, lambda: None, lambda: None, memory=types.SimpleNamespace(get_face_profiles=lambda: []))
    v.opened = []
    monkeypatch.setattr(V.AriaVision, "_loop", lambda self: self.opened.append("loop"))
    monkeypatch.setattr(V, "open_camera", lambda: (v.opened.append("camera"), (None, None))[1])
    return v


class _FakeCap:
    def __init__(self, log):
        self.log = log
    def read(self):
        import numpy as np
        return True, np.zeros((120, 160, 3), dtype=np.uint8)      # an empty picture: no face
    def release(self):
        self.log.append("released")


@pytest.fixture
def real_cam(monkeypatch):
    """A complete AriaVision running its real loop on a fake camera (opening and releasing are recorded)."""
    v = V.AriaVision(lambda n: None, lambda: None, lambda: None, memory=types.SimpleNamespace(get_face_profiles=lambda: []))
    v.opened = []
    monkeypatch.setattr(V, "open_camera", lambda: (v.opened.append("camera"), (_FakeCap(v.opened), 0))[1])
    real_sleep = time.sleep
    monkeypatch.setattr(V.time, "sleep", lambda s: real_sleep(min(s, 0.02)))     # its waits, shortened
    yield v
    v.stop()


_real_sleep = time.sleep


def _until(cond, tries=100):
    for _ in range(tries):
        if cond():
            return True
        _real_sleep(0.02)
    return False


def test_the_camera_stays_off_by_default(real_cam, monkeypatch):
    monkeypatch.delenv("ARIA_CAMERA", raising=False)
    real_cam.start()                    # the loop waits for allowed() (main.py: the setting, after school)
    _real_sleep(0.2)
    assert real_cam.snapshot() is None and real_cam.opened == []      # nothing ever opens it, not even a snapshot
    assert real_cam._camera_index is None


def test_the_camera_is_let_go_when_no_longer_allowed(real_cam):
    allowed = [True]
    real_cam.allowed = lambda: allowed[0]
    real_cam.start()
    assert _until(lambda: real_cam._camera_index == 0) and real_cam.opened == ["camera"]
    allowed[0] = False                  # a lesson starts: the camera is released, its light goes off
    assert _until(lambda: real_cam._camera_index is None)
    assert "released" in real_cam.opened and real_cam.snapshot() is None
    allowed[0] = True                   # school is over again: it opens once more
    assert _until(lambda: real_cam.opened.count("camera") == 2)


def test_aria_camera_1_turns_it_on(whole_cam, monkeypatch):
    monkeypatch.setenv("ARIA_CAMERA", "1")
    whole_cam.start()
    whole_cam._thread.join(2)
    assert whole_cam.opened == ["loop"]



def test_a_name_sticks_for_the_visit():
    """Two learnt profiles of one person flipped Lala/lawand every few seconds: each flip was an 'arrival'."""
    seen, saved = [], []
    v = V.AriaVision(seen.append, lambda: None, lambda: None,
                     memory=types.SimpleNamespace(get_face_profiles=lambda: [], record_face_seen=lambda i: None,
                                                  forget_like=lambda p: None, save_memory=saved.append))
    v._get_label_id = lambda name: 1
    for name in ["Lala", "lawand", "Lala", "lawand"]:
        v._recognised(name)
    assert seen == ["Lala"] and len(saved) == 1
    v._current_user = None                    # gone, then back: a new visit
    v._recognised("lawand")
    assert seen == ["Lala", "lawand"]


def test_faces_are_found_on_a_small_copy_and_scaled_back(monkeypatch):
    import numpy as np
    v = V.AriaVision(lambda n: None, lambda: None, lambda: None, memory=types.SimpleNamespace(get_face_profiles=lambda: []))
    sizes = []
    class Det:
        def detectMultiScale(self, img, **kw):
            sizes.append(img.shape)
            return [(80, 60, 40, 40)]
    v._detector = Det()
    boxes = v._faces(np.zeros((480, 640), dtype=np.uint8))
    assert sizes == [(240, 320)] and boxes == [(160, 120, 80, 80)]
