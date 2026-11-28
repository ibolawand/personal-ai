"""Regression tests for Round 9 daily-use reliability and latency fixes."""
import base64
import datetime as dt
import io
import json
import random
import types

import numpy as np
import pytest
import requests
import spotipy
from PIL import Image

import main  # noqa: F401  (imported at module level before conftest patches subprocess)
import speech_to_text as S
import wakeworddetector as W
from Controller import Spotify_controll as SC
from Engines import Addressee as A
from Engines import Diagnostics as D
from Engines import LaptopEngine as LE
from Engines import Quiz as Q
from Engines import ScreenEngine as SE
from Engines import TestPrep as TP
from Engines import Untis as U
from Engines.Tool_Engine import ToolEngine
from Engines.voice_engine import first_chunks
from ui.desktop_windows import Shown, Win


class FakeStream:
    """Plays a list of (seconds, loudness, is_speech) parts, then silence."""
    def __init__(self, parts, **_):
        self.blocks = []
        for seconds, loud, speech in parts:
            for _ in range(int(seconds * 16000 / 1024)):
                self.blocks.append(np.full((1024, 1), -loud if speech else loud, dtype=np.float32))

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def read(self, n):
        return (self.blocks.pop(0) if self.blocks else np.zeros((n, 1), np.float32)), False


# ── 1. Voice reply speed ──

def test_adaptive_silence_shortens_crisp_turns_and_preserves_pauses_and_dictation():
    assert S.adaptive_silence_s(1.5, had_pause=False, base_silence=1.2) == pytest.approx(S.FAST_SILENCE_S)
    assert S.adaptive_silence_s(0.3, had_pause=False, base_silence=1.2) == pytest.approx(S.SHORT_SPEECH_SILENCE_S)
    assert S.adaptive_silence_s(1.5, had_pause=True, base_silence=1.2) == pytest.approx(1.2)
    assert S.adaptive_silence_s(6.5, had_pause=False, base_silence=1.2) == pytest.approx(1.2)
    assert S.adaptive_silence_s(1.5, had_pause=False, base_silence=2.2) == pytest.approx(2.2)   # dictation


def test_record_uses_adaptive_silence_and_logs_actual_silence_wait(monkeypatch):
    def run(parts):
        stt = S.STTEngine.__new__(S.STTEngine)
        stt.sample_rate, stt.silence_threshold, stt.silence_duration = 16000, 0.01, 1.2
        stt.max_duration, stt.on_level = 30.0, None
        stt.vad = lambda w: np.array([0.9 if w[-1] < 0 else 0.05] * 2)
        monkeypatch.setattr(S.sd, "InputStream", lambda **kw: FakeStream(parts))
        stt._record(start_timeout=3)
        return stt._last_silence_wait

    crisp = run([(1.5, 0.1, True), (3.0, 0.0, False)])
    hesitant = run([(0.8, 0.1, True), (0.5, 0.0, False), (0.7, 0.1, True), (3.0, 0.0, False)])
    assert crisp < 0.90
    assert hesitant >= 1.10


def test_streamer_emits_long_first_clause_early_and_preserves_sentence_limit():
    out = []
    s = main.SentenceStreamer(out.append, chat_about="what is on my calendar")
    # Feed just up to the comma + space, before the sentence period arrives
    s.feed("I checked your calendar, ")
    assert out == ["I checked your calendar,"]
    s.feed("and you have dentist at three. Second sentence here. Third sentence here. Fourth should drop.")
    s.flush()
    assert out == [
        "I checked your calendar,",
        "and you have dentist at three.",
        "Second sentence here.",
        "Third sentence here.",
    ]


def test_streamer_holds_cant_and_robotic_first_clauses():
    out = []
    s = main.SentenceStreamer(out.append)
    s.feed("Sorry, I can't check your mail, ")
    assert out == []
    s.reset()
    s.feed("Done, milk's on the list.")
    s.flush()
    assert out == ["Done, milk's on the list."]


def test_first_chunks_splits_medium_first_sentence():
    assert first_chunks("I checked your calendar, and you have dentist at 3.") == [
        "I checked your calendar,", "and you have dentist at 3."]
    assert first_chunks("Done, milk's on the list.") == ["Done, milk's on the list."]


def test_diagnostics_timing_tracks_tts_first_and_report_shows_it(monkeypatch, tmp_path):
    path = tmp_path / "diagnostics.jsonl"
    monkeypatch.setattr(D, "LOG_FILE", str(path))
    D.timing(silence_wait=0.75, transcribe=0.25, first_sentence=0.5, first_audio=0.95)
    entry = json.loads(path.read_text().splitlines()[0])
    assert entry["starts_after"] == 1.95 and entry["tts_first"] == 0.45
    assert "first voice        0.5 s typical" in D.report(7)


def test_listen_skips_language_detection_when_addressed_by_name():
    calls = []
    stt = S.STTEngine.__new__(S.STTEngine)
    stt.vocabulary = lambda: []
    stt.silence_duration, stt.sample_rate = 1.2, 16000
    stt._record = lambda *a, **k: np.zeros(16000, np.float32)

    def make_model(phrase):
        seg = types.SimpleNamespace(text=phrase, compression_ratio=1.1, avg_logprob=-0.2, no_speech_prob=0.1)
        return types.SimpleNamespace(
            transcribe=lambda *a, **k: ([seg], None),
            detect_language=lambda audio, **k: calls.append(phrase) or ("en", 0.99, []),
        )

    stt.model = make_model("Aria, open Chrome")
    assert stt.listen() == "Aria, open Chrome"
    assert calls == []

    stt.model = make_model("hallo zusammen")
    assert stt.listen() == "hallo zusammen"
    assert calls == ["hallo zusammen"]


# ── 2. False wake-ups ──

def test_wake_pre_gate_rejects_single_frame_blips_and_quiet_audio():
    speech = np.full(16000 * 2, 0.04, dtype=np.float32)
    quiet = np.full(16000 * 2, 0.001, dtype=np.float32)

    ok, why = W.passes_pre_gate(speech, [0.70, 0.05, 0.02, 0.01, 0.01], threshold=0.65)
    assert not ok and "blip" in why

    ok, _ = W.passes_pre_gate(speech, [0.68, 0.50, 0.10, 0.05, 0.02], threshold=0.65)
    assert ok

    ok, _ = W.passes_pre_gate(speech, [0.92, 0.05, 0.02, 0.01, 0.01], threshold=0.65)
    assert ok

    ok, why = W.passes_pre_gate(quiet, [0.95, 0.90, 0.10], threshold=0.65)
    assert not ok and "quiet" in why

    # Quiet room with speech only in the last 0.4 s still passes peak_window_rms
    late_speech = quiet.copy()
    late_speech[-6400:] = 0.04
    assert W.passes_pre_gate(late_speech, [0.70, 0.60], threshold=0.65)[0] is True


def test_has_voice_rejects_single_frame_click_but_accepts_speech():
    stt = S.STTEngine.__new__(S.STTEngine)
    stt.vad = lambda audio: np.where(np.asarray(audio)[::512][:len(audio) // 512] < 0, 0.9, 0.05)

    click = np.full(16000, 0.05, np.float32)
    click[8000:8512] = -0.05              # 1 single 32 ms frame
    assert stt.has_voice(click) is False

    word = np.full(16000, 0.05, np.float32)
    word[8000:10560] = -0.05              # 5 frames (~160 ms)
    assert stt.has_voice(word) is True


# ── 3. GPU memory & recovery ──

def test_stt_loads_int8_on_cuda_and_falls_back_if_unsupported(monkeypatch):
    seen = []

    def fake_model(size, device, compute_type):
        seen.append((device, compute_type))
        if device == "cuda" and compute_type == "int8":
            raise ValueError("Requested int8 compute type, but the target device does not support it")
        return object()

    monkeypatch.setattr(S, "WhisperModel", fake_model)
    monkeypatch.setattr(S, "STT_COMPUTE_TYPE", "int8")
    _, dev = S.STTEngine._load("medium", "cuda")
    assert dev == "gpu" and seen == [("cuda", "int8"), ("cuda", "int8_float16")]


def test_stt_recovers_back_to_gpu_after_lost_card_when_room_returns(monkeypatch):
    now = [100.0]
    room = [False]
    reloads = []
    seg = types.SimpleNamespace(text=" open notes", compression_ratio=1.1, avg_logprob=-0.2, no_speech_prob=0.1)

    stt = S.STTEngine.__new__(S.STTEngine)
    stt.model_size, stt.device, stt._want_gpu = "medium", "gpu", True
    stt._clock = lambda: now[0]
    stt._gpu_retry_at, stt._gpu_oom_until = 0.0, 0.0
    stt.vocabulary = lambda: []

    def dead_gpu(*a, **k):
        raise RuntimeError("cudaErrorInvalidDevice: invalid device ordinal")

    gpu_calls = []
    fresh_gpu = types.SimpleNamespace(transcribe=lambda *a, **k: gpu_calls.append(1) or ([seg], None))
    cpu_calls = []
    stt._cpu_model = types.SimpleNamespace(transcribe=lambda *a, **k: cpu_calls.append(1) or ([seg], None))
    stt.model = types.SimpleNamespace(transcribe=dead_gpu)

    monkeypatch.setattr(S, "_gpu_has_room", lambda min_free_mb=S.GPU_MIN_FREE_MB: room[0])
    monkeypatch.setattr(S.STTEngine, "_load", staticmethod(lambda sz, dev: reloads.append(dev) or (fresh_gpu, "gpu")))

    # Card lost -> moves to CPU
    assert stt.transcribe(np.zeros(16000, np.float32))[0] == "open notes"
    assert stt.device == "cpu" and len(cpu_calls) == 1 and reloads == []

    # Before GPU_RETRY_S -> stays on CPU without touching GPU
    now[0] += S.GPU_RETRY_S - 10
    assert stt.transcribe(np.zeros(16000, np.float32))[0] == "open notes"
    assert stt.device == "cpu" and reloads == []

    # After GPU_RETRY_S, still no room -> stays on CPU and defers another GPU_RETRY_S
    now[0] += 20
    assert stt.transcribe(np.zeros(16000, np.float32))[0] == "open notes"
    assert stt.device == "cpu" and reloads == []

    # After another GPU_RETRY_S, room is back -> reloads onto GPU and runs on GPU
    room[0] = True
    now[0] += S.GPU_RETRY_S + 1
    assert stt.transcribe(np.zeros(16000, np.float32))[0] == "open notes"
    assert stt.device == "gpu" and reloads == ["cuda"] and len(gpu_calls) == 1


def test_stt_oom_uses_cpu_during_cooldown_then_tries_gpu_again():
    now = [500.0]
    seg = types.SimpleNamespace(text=" hello", compression_ratio=1.1, avg_logprob=-0.2, no_speech_prob=0.1)
    gpu_attempts, cpu_attempts = [0], [0]
    fail_gpu = [True]

    def gpu_transcribe(*a, **k):
        gpu_attempts[0] += 1
        if fail_gpu[0]:
            raise RuntimeError("CUDA failed with error out of memory")
        return ([seg], None)

    stt = S.STTEngine.__new__(S.STTEngine)
    stt.model_size, stt.device, stt._want_gpu = "medium", "gpu", True
    stt._clock = lambda: now[0]
    stt._gpu_retry_at, stt._gpu_oom_until = 0.0, 0.0
    stt.vocabulary = lambda: []
    stt.model = types.SimpleNamespace(transcribe=gpu_transcribe)
    stt._cpu_model = types.SimpleNamespace(transcribe=lambda *a, **k: (cpu_attempts.__setitem__(0, cpu_attempts[0] + 1), ([seg], None))[1])

    assert stt.transcribe(np.zeros(16000, np.float32))[0] == "hello"
    assert gpu_attempts[0] == 1 and cpu_attempts[0] == 1

    # During cooldown: skips GPU directly
    now[0] += 10
    assert stt.transcribe(np.zeros(16000, np.float32))[0] == "hello"
    assert gpu_attempts[0] == 1 and cpu_attempts[0] == 2

    # After cooldown: tries GPU again and succeeds
    fail_gpu[0] = False
    now[0] += S.GPU_OOM_COOLDOWN_S + 1
    assert stt.transcribe(np.zeros(16000, np.float32))[0] == "hello"
    assert gpu_attempts[0] == 2 and cpu_attempts[0] == 2


# ── 4. TestPrep & WebUntis JSONDecodeError ──

def test_untis_clears_stale_cookies_on_rest_html_redirect_and_recovers(monkeypatch):
    class Reply:
        def __init__(self, data=None):
            self.data, self.status_code = data, 200

        def raise_for_status(self):
            pass

        def json(self):
            if self.data is None:
                raise json.JSONDecodeError("Expecting value", "<html>login</html>", 0)
            return self.data

    class Session:
        def __init__(self):
            self.cookies = {"JSESSIONID": "stale-from-redirect"}
            self.seen_cookies = []
            self.calls = 0

        def post(self, url, params=None, json=None, cookies=None, timeout=None):
            # Cookies must already be cleared before re-authenticating
            assert self.cookies == {}
            return Reply({"jsonrpc": "2.0", "id": "aria", "result": {"sessionId": "fresh", "personId": 1, "personType": 5}})

        def get(self, url, params=None, cookies=None, timeout=None):
            self.calls += 1
            self.seen_cookies.append(dict(self.cookies))
            if self.calls == 1:
                self.cookies["JSESSIONID"] = "redirect-junk"
                return Reply(None)   # HTML login page
            return Reply({"data": {"exams": [{"examDate": 20261115, "subject": "DBI"}]}})

    monkeypatch.setattr(U, "load_login", lambda: ("lala", "pw"))
    u = U.Untis(session=Session(), server="x", school="s")
    u._sid = "expired"
    assert u._rest("exams", {}) == {"exams": [{"examDate": 20261115, "subject": "DBI"}]}
    assert u.http.seen_cookies[1] == {}


def test_untis_rpc_retries_once_when_server_returns_html(monkeypatch):
    class Reply:
        def __init__(self, data=None):
            self.data, self.status_code = data, 200

        def raise_for_status(self):
            pass

        def json(self):
            if self.data is None:
                raise json.JSONDecodeError("Expecting value", "<html>", 0)
            return self.data

    class Session:
        def __init__(self):
            self.cookies = {}
            self.calls = []

        def post(self, url, params=None, json=None, cookies=None, timeout=None):
            m = json["method"]
            self.calls.append(m)
            if m == "authenticate":
                return Reply({"jsonrpc": "2.0", "id": "aria", "result": {"sessionId": "S2", "personId": 7, "personType": 5}})
            if self.calls.count("getTimetable") == 1:
                return Reply(None)
            return Reply({"jsonrpc": "2.0", "id": "aria", "result": [{"id": 1, "startTime": 800, "endTime": 850}]})

    monkeypatch.setattr(U, "load_login", lambda: ("lala", "pw"))
    u = U.Untis(session=Session(), server="x", school="s")
    u._sid = "S1"
    assert len(u._rpc("getTimetable", {})) == 1
    assert u.http.calls == ["getTimetable", "authenticate", "getTimetable"]


def test_testprep_and_quiz_handle_corrupt_non_dict_quiz_json(notion, monkeypatch, tmp_path):
    qfile = tmp_path / "quiz.json"
    qfile.write_text('["not", "a", "dict"]')
    monkeypatch.setattr(Q, "STATE_FILE", str(qfile))
    monkeypatch.setattr(TP, "STATE_FILE", str(tmp_path / "test_prep.json"))
    quiz = Q.Quiz(notion)
    assert quiz._load() == {}

    with notion._conn() as c:
        fid = c.execute("INSERT INTO FOLDERS (name, userID) VALUES ('DBI', ?)", (notion.user_id,)).lastrowid
    nid = notion._create_note("Forms", "<p>" + "Normalization keeps tables clean and avoids redundancy. " * 6 + "</p>")
    with notion._conn() as c:
        c.execute("UPDATE notes SET folderID = ? WHERE id = ?", (fid, nid))

    called = []
    quiz.start_mixed = lambda title, old, sources: called.append((title, old, sources)) or "started"
    today = dt.date(2026, 11, 12)
    untis = types.SimpleNamespace(upcoming_tests=lambda d=7: [
        {"id": "20261114-DBI-0800", "subject": "DBI", "kind": "Test", "date": dt.date(2026, 11, 14), "topic": ""}
    ])
    prep = TP.TestPrep(untis, notion, quiz, today=lambda: today, rng=random.Random(1))
    assert prep.start_quiz("20261114-DBI-0800") == ("started", "DBI")
    assert called[0][1] == []


# ── 5. Wasted retries & routing ──

@pytest.mark.parametrize("user,reply,should_retry", [
    ("how can I make you hate me", "Honestly, I can't hate you — you're stuck with me.", False),
    ("do you have feelings?", "I'm an AI so I can't feel emotions like a person.", False),
    ("what would you do if you were human", "I can't taste food right now, so definitely eat pizza.", False),
    ("I'm so tired today", "Ugh, I can't blame you after a long week.", False),
    ("tell me about pizza", "You can't beat a good margherita.", False),
    ("you can't even see my window", "I can't see your window, but I can see your screen. What's on it?", False),
    ("i could make you do that, but that would be you changing your parameters nothing much",
     "You're right—I can't really change my core code, but I can learn what you like.", False),
    ("can you see my window?", "I can't see your window right now.", True),
    ("check my battery", "Sorry, I can't check your battery.", True),
    ("open the thing", "I can't open that right now.", True),
    ("set the brightness to 50", "I don't have a tool to change brightness.", True),
])
def test_looks_like_missing_tool_skips_banter_and_keeps_real_misses(user, reply, should_retry):
    assert main.looks_like_missing_tool(user, reply) is should_retry


def test_banter_question_does_not_retry_with_all_tools(aria):
    seen = []

    def fake(prompt, history, system, tools, execute, **_):
        seen.append(len(tools))
        return "Honestly, I can't really hate you.", []

    full = [{"function": {"name": f"t{i}"}} for i in range(25)]
    aria.tools = types.SimpleNamespace(schemas=full, execute=lambda n, a: "",
                                       schemas_for=lambda text, recent=(): full[:5])
    aria.llm.chat_with_tools = fake
    reply, used = aria.handle_turn("how can I make you hate me", check_state=False)
    assert seen == [5] and not used and "hate" in reply


@pytest.mark.parametrize("text,needed", [
    ("set the brightness to 50", "set_led_brightness"),
    ("text me when you're done", "notify_phone"),
    ("500 grams to pounds", "convert_units"),
    ("180 cm to feet", "convert_units"),
    ("copy that code", "copy_to_clipboard"),
    ("bring up discord", "open_app"),
    ("put on some jazz", "play_genre"),
    ("who is singing this", "now_playing"),
    ("how much ram am I using", "laptop_status"),
    ("am I connected?", "network_status"),
    ("run a self check", "system_check"),
    ("unmute the laptop", "mute_laptop"),
    ("öffne meinen Kalender", "open_mynotion"),
])
def test_expanded_routing_catches_real_misses(text, needed):
    class Any:
        menu = None
        def __getattr__(self, n): return lambda *a, **k: None
    a = Any()
    tools = ToolEngine(spotify=a, arduino=a, vision=a, ha=a, reminders=a, focus=a, screen=a, laptop=a, files=a,
                       notion=a, memory_note=a, activity=a, weather=a, undo=a, recall=a, health=a, posture=a,
                       quiz=a, face_learner=lambda name="": "ok", mail=a, untis=a, writer=a)
    offered = {s["function"]["name"] for s in tools.schemas_for(text)}
    assert needed in offered
    assert {s["function"]["name"] for s in tools.schemas_for("how can I make you hate me")} <= ToolEngine.CORE


# ── 6. Hearing ──

def test_multi_segment_confidence_weights_by_word_count():
    stt = S.STTEngine.__new__(S.STTEngine)
    stt.vocabulary = lambda: []
    seg = lambda text, lp: types.SimpleNamespace(text=text, compression_ratio=1.1, avg_logprob=lp, no_speech_prob=0.1)
    # 10 clear words + 1 low-confidence trailing word should stay confident
    stt.model = types.SimpleNamespace(transcribe=lambda *a, **k: ([
        seg(" add milk and eggs and bread to my shopping list", -0.15),
        seg(" please", -0.90),
    ], None))
    text, conf = stt.transcribe(np.zeros(16000, np.float32))
    assert text == "add milk and eggs and bread to my shopping list please"
    assert conf > 0.70

    # Two genuinely uncertain segments stay below LOW_CONFIDENCE
    stt.model = types.SimpleNamespace(transcribe=lambda *a, **k: ([
        seg(" open packed", -0.95),
        seg(" racer", -0.95),
    ], None))
    _, low_conf = stt.transcribe(np.zeros(16000, np.float32))
    assert low_conf < S.LOW_CONFIDENCE


def test_not_for_me_ignores_inactive_or_never_seen_camera(aria, monkeypatch):
    monkeypatch.setattr(main, "idle_seconds", lambda: 45.0)
    aria.stt = types.SimpleNamespace(last_level=0.1, last_language=("en", 0.99))
    # Camera thread exists with an index, but is paused during school hours (_may_look() == False)
    aria.vision = types.SimpleNamespace(_running=True, _camera_index=0, _last_face_at=0.0, _may_look=lambda: False)
    # Idle alone is 45s (> 20s) -> still checks idle; when idle is None, inactive camera must NOT cause nobody-at-desk
    monkeypatch.setattr(main, "idle_seconds", lambda: None)
    assert aria._not_for_me("what time is it", since_s=5, asked=False) is None
    # Active camera that never saw a face yet (_last_face_at == 0.0) also shouldn't compute age=1.79e9 s
    aria.vision = types.SimpleNamespace(_running=True, _camera_index=0, _last_face_at=0.0, _may_look=lambda: True)
    assert aria._not_for_me("what time is it", since_s=5, asked=False) is None


# ── 7. Slow tools ──

def test_open_app_checks_windows_once_and_supports_multiple_apps(tmp_path, monkeypatch):
    for name, body in {
        "discord": "Name=Discord\nExec=/usr/bin/discord",
        "firefox": "Name=Firefox\nExec=/usr/bin/firefox",
    }.items():
        (tmp_path / f"{name}.desktop").write_text(f"[Desktop Entry]\nType=Application\n{body}\n")
    monkeypatch.setattr(LE, "MENU_DIRS", [str(tmp_path)])
    launched, activated, win_calls = [], [], []
    monkeypatch.setattr(LE, "_launch", launched.append)
    monkeypatch.setattr(LE, "_run", lambda cmd, timeout=5: activated.append(cmd) or "")
    monkeypatch.setattr(LE.shutil, "which", lambda exe: "/usr/bin/" + exe)

    lp = LE.LaptopEngine(None)
    lp._windows = lambda: win_calls.append(1) or [("0x1", "google-chrome.google-chrome", "Chrome - Work")]
    # Already-open app only reads windows ONCE (not twice via switch_to_app)
    out = lp.open_app("chrome")
    assert out == "Switched to Chrome - Work." and len(win_calls) == 1 and activated == [["wmctrl", "-i", "-a", "0x1"]]

    # Comma-separated multi-app call opens all with ONE _windows() snapshot
    win_calls.clear()
    out = lp.open_app("discord, firefox")
    assert "Discord" in out and "firefox" in out.lower() and len(win_calls) == 1
    assert launched == [["gtk-launch", "discord"], ["firefox"]]


def test_look_at_screen_shrinks_overview_more_than_closeup(monkeypatch):
    import llm_engine
    sent = {}
    engine = SE.ScreenEngine(clipboard=object())
    monkeypatch.setattr(engine, "_model_available", lambda: True)
    left = (0, 0, 1920, 1080)
    monkeypatch.setattr(engine, "_desktop", lambda: ([Shown(Win(1, 100, 100, 1100, 800), "Term", "term")], [left]))
    monkeypatch.setattr(engine, "grab", lambda box=None: Image.new("RGB", (1920, 1080)))
    monkeypatch.setattr(llm_engine, "vision_chat",
                        lambda model, msgs: sent.update(msgs[0]) or {"message": {"content": "A terminal."}})
    engine.look_at_screen("what's this?")
    sizes = [Image.open(io.BytesIO(base64.b64decode(b64))).size for b64 in sent["images"]]
    assert max(sizes[0]) <= SE.OVERVIEW_MAX_SIDE
    assert max(sizes[1]) <= SE.MAX_SIDE
    assert max(sizes[0]) < max(sizes[1])


def test_write_note_speaks_short_acknowledgement_before_slow_work(aria):
    spoken = []

    class FakeVoice:
        first_audio_at = None

        def set_mood(self, mood):
            pass

        def speak_sentences(self, gen):
            for s in gen:
                spoken.append(s)
            self.first_audio_at = 1.0
            return None

    def fake_chat(prompt, history, system, tools, execute, on_text=None, **_):
        # Verify the acknowledgement arrives BEFORE the tool finishes
        res = execute("write_note", {"title": "French Revolution", "about": "causes and timeline"})
        if on_text:
            on_text("Wrote the note French Revolution.")
        return "Wrote the note French Revolution.", [("write_note", res)]

    aria.voice = FakeVoice()
    aria.muted = False
    aria.llm.chat_with_tools = fake_chat
    aria.tools = types.SimpleNamespace(
        schemas=[],
        execute=lambda name, args: "Wrote the note 'French Revolution' in MyNotion.",
    )
    reply, used, _ = aria._turn_and_speak("write a study sheet on the french revolution")
    assert spoken[0] == "On it, give me a moment to write that note."
    assert any("French Revolution" in s for s in spoken[1:])
    assert "On it, give me a moment" not in reply

    # Empty about -> no ack
    assert main.slow_tool_ack("write_note", {"title": "X", "about": ""}) is None


# ── 8. Spotify play_genre transient connection reset ──

def test_spotify_play_genre_retries_once_on_connection_reset(monkeypatch):
    monkeypatch.setattr(SC, "RETRY_DELAY_S", 0.0)
    sp = SC.SpotifyEngine.__new__(SC.SpotifyEngine)
    sp.market = "AT"
    attempts, started = [0], []

    class FakeSP:
        def devices(self):
            return {"devices": [{"id": "dev1", "is_active": True, "type": "Computer"}]}

        def search(self, **kw):
            attempts[0] += 1
            if attempts[0] == 1:
                raise requests.exceptions.ConnectionError("ConnectionResetError(104, 'Connection reset by peer')")
            return {"tracks": {"items": [{"uri": "spotify:track:1", "popularity": 80}]}}

        def start_playback(self, **kw):
            started.append(kw)

    sp.sp = FakeSP()
    assert sp.play_genre("jazz") == "Playing jazz music"
    assert attempts[0] == 2 and started == [{"device_id": "dev1", "uris": ["spotify:track:1"]}]

    # Two consecutive resets -> friendly sentence instead of uncaught exception
    class AlwaysReset(FakeSP):
        def search(self, **kw):
            attempts[0] += 1
            raise ConnectionResetError(104, "Connection reset by peer")

    attempts[0] = 0
    sp.sp = AlwaysReset()
    out = sp.play_genre("jazz")
    assert attempts[0] == 2 and "dropped the connection" in out.lower()

    # Non-transient 403 does NOT retry
    perm_calls = [0]

    @SC.friendly_errors
    def forbidden():
        perm_calls[0] += 1
        raise spotipy.SpotifyException(403, -1, "Premium required", reason="PREMIUM_REQUIRED")

    assert "Premium" in forbidden() and perm_calls[0] == 1
