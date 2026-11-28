"""Regression tests for Round 8 existing-feature refinements."""
import datetime as dt
import io
import json
import sqlite3
import subprocess
import time
import types

import numpy as np
import pytest
import spotipy

import main  # noqa: F401  (imported before the fixtures stub out subprocess)

from Controller import arduino_controller as AC
from Controller import homeController as HC
from Controller.Spotify_controll import SpotifyEngine
from Engines import CameraSense as CS
from Engines import Calc
from Engines import FilesEngine as FE
from Engines import FocusMode as FM
from Engines import LaptopEngine as LE
from Engines import Quiz as Q
from Engines import Telegram as TG
from Engines import Untis as U
from Engines import Weather as W
from Engines import WebSearch as WS
from Engines.Beat import BeatReader
from Engines.Confirm import Confirmer
from Engines.Dictation import Dictation
from Engines.Emotionengine import EmotionEngine
from Engines.MailEngine import MailEngine
from Engines.MemoryNote import MemoryNote
from Engines.Recall import past_day
from Engines.Reminders import Reminders
from Engines.Tool_Engine import ToolEngine
from Engines.Undo import Undo
from Engines.voice_engine import normalize_for_tts
from speech_to_text import STTEngine
from tests.conftest import FakeLLM
import vision.vision as V


# ── Reminders ──

def test_one_off_weekday_reminder_does_not_repeat(memory):
    rem = Reminders(memory, on_due=lambda r: None)
    msg = rem.set_reminder("book the train", at_time="10:00", day="monday")
    assert "every" not in msg.lower()
    by_text = lambda r, t: next(x for x in r.pending() if t in x["text"])   # pending() is sorted by time, not order
    assert by_text(rem, "train")["repeat"] is None

    rem2 = Reminders(memory, on_due=lambda r: None)
    rem2.set_reminder("take out bins", at_time="19:00", day="mondays")
    assert by_text(rem2, "bins")["repeat"] == "mon"


def test_non_positive_or_invalid_timer_reminder_and_snooze_refused(memory):
    rem = Reminders(memory, on_due=lambda r: None)
    assert "more than zero" in rem.set_timer(0)
    assert "more than zero" in rem.set_timer(-5)
    assert "minutes" in rem.set_timer("abc").lower()
    assert "in the future" in rem.set_reminder("call mum", in_minutes=0)
    assert "minutes" in rem.set_reminder("call mum", in_minutes="soon").lower()
    rem.last_fired = {"text": "call mum", "kind": "reminder", "due": time.time() - 5}
    assert "more than zero" in rem.snooze(0)
    assert "minutes" in rem.snooze("later").lower()
    assert rem.pending() == []


def test_snooze_refuses_focus_break(memory):
    rem = Reminders(memory, on_due=lambda r: None)
    rem.last_fired = {"text": "Break over", "kind": "focusbreak", "due": time.time() - 5}
    assert rem.snooze(5) == "There's nothing to snooze."
    assert rem.pending() == []


# ── MyNotion & Recall ──

def test_restore_note_uses_past_day_parser(notion):
    from pathlib import Path
    note_id = notion._create_note("Maths", "<p>new version</p>")
    bk = Path(notion.db_path).parent / "backups"
    bk.mkdir(exist_ok=True)
    three_days_ago = dt.date.today() - dt.timedelta(days=3)
    today = dt.date.today()
    for day, text in ((three_days_ago, "old maths"), (today, "today maths")):
        p = bk / f"noted-{day.isoformat()}.db"
        conn = sqlite3.connect(str(p))
        conn.execute("CREATE TABLE notes (id INTEGER, title TEXT, content TEXT, userID INTEGER, deleted INTEGER)")
        conn.execute("INSERT INTO notes VALUES (?, ?, ?, ?, 0)", (note_id, "Maths", f"<p>{text}</p>", notion.user_id))
        conn.commit()
        conn.close()

    out = notion.restore_note("Maths", "3 days ago")
    assert "NEEDS CONFIRMATION" in out and three_days_ago.strftime("%B") in out
    assert "Restored" in notion.confirm.resolve("yes")
    assert "old maths" in notion.read_note("Maths")


def test_past_day_handles_leap_day():
    assert past_day("29 feb", dt.date(2024, 1, 10)) == dt.date(2020, 2, 29)
    assert past_day("29 feb", dt.date(2024, 5, 10)) == dt.date(2024, 2, 29)


def test_multi_weekday_all_day_event_omits_reminder_and_keeps_clash(notion):
    msg = notion.add_event("School trip", "monday and wednesday")
    assert "15 minutes" not in msg

    notion.add_event("Dentist", "monday", "18:00")
    clashing = notion.add_event("Gym", "monday and wednesday", "18:00")
    assert "Heads up:" in clashing and "Dentist" in clashing


def test_move_event_requires_date_or_time(notion):
    notion.add_event("Dentist", "tomorrow", "15:00")
    assert notion.move_event("Dentist") == "When should I move it to?"


# ── MemoryNote ──

def test_memory_note_forget_and_clean_up_sync_user_edits_first(notion, memory):
    mn = MemoryNote(memory, notion)
    mn.sync()
    note = notion._find_note("What Aria knows about me")
    notion._set_content(note["id"], "<p>Likes green tea</p><p>Plays guitar</p>")
    assert "Forgot" in mn.forget("green tea")
    assert "Likes green tea" not in memory.get_memories(50)
    assert "Plays guitar" in memory.get_memories(50)

    # Another direct edit in MyNotion must survive clean_up()
    note = notion._find_note("What Aria knows about me")
    notion._set_content(note["id"], note["content"] + "<p>Lives in Linz</p>")
    mn.clean_up()
    assert "Lives in Linz" in memory.get_memories(50)


# ── ToolEngine (schemas, undoable, German music routing, phone battery) ──

def test_schemas_respects_phone_mode_and_unplugged_arduino():
    class Any:
        menu = None
        def __getattr__(self, name):
            return lambda *a, **k: None

    a = Any()
    strip = types.SimpleNamespace(is_connected=False, set_rgb=lambda *x: None,
                                  set_effect=lambda *x: None, set_brightness=lambda *x: None)
    t = ToolEngine(spotify=a, arduino=strip, laptop=a, notion=a, reminders=a)
    all_names = {s["function"]["name"] for s in t.schemas}
    assert "set_led_color" not in all_names
    assert "lock_screen" in all_names

    strip.is_connected = True
    assert "set_led_color" in {s["function"]["name"] for s in t.schemas}

    with t.phone():
        phone_names = {s["function"]["name"] for s in t.schemas}
        assert "lock_screen" not in phone_names
        assert "set_led_color" not in phone_names
        assert "add_to_list" in phone_names


def test_undoable_includes_cancel_snooze_and_mail_todo(notion, memory):
    assert {"cancel_reminder", "snooze_reminder", "mail_todo"} <= ToolEngine.UNDOABLE
    rem = Reminders(memory, on_due=lambda r: None)
    undo = Undo(notion, rem)
    tools = ToolEngine(notion=notion, reminders=rem, undo=undo)
    rem.set_reminder("call mum", in_minutes=30)
    tools.execute("cancel_reminder", {"text": "call mum"})
    assert rem.pending() == []
    assert undo.undo().startswith("Undone:")
    assert [r["text"] for r in rem.pending()] == ["call mum"]


@pytest.mark.parametrize("phrase", ["spiel Klaviermusik", "mach mal leise Musik an", "spiel ein Lied"])
def test_german_music_phrases_route_music_group(phrase):
    class Any:
        menu = None
        def __getattr__(self, name):
            return lambda *a, **k: None

    t = ToolEngine(spotify=Any())
    offered = {s["function"]["name"] for s in t.schemas_for(phrase)}
    assert "play_genre" in offered and "play_song" in offered


def test_phone_battery_omits_charging_when_unknown():
    ha = types.SimpleNamespace(get_phone_battery=lambda: 42, is_phone_charging=lambda: None)
    t = ToolEngine(ha=ha)
    assert t.execute("check_phone_battery", {}) == "Phone is at 42%."


# ── FocusMode ──

def test_focus_distraction_silent_while_paused_and_desk_off_checks_connection(memory, monkeypatch, tmp_path):
    monkeypatch.setattr(FM, "STATE_FILE", str(tmp_path / "focus.json"))
    rem = Reminders(memory, on_due=lambda r: None)
    led_calls = []
    arduino = types.SimpleNamespace(is_connected=False, set_rgb=lambda *a: led_calls.append(a),
                                    set_effect=lambda *a: led_calls.append(a),
                                    set_brightness=lambda *a: led_calls.append(a))
    fm = FM.FocusMode(rem, arduino=arduino, memory=memory)
    fm.activity = types.SimpleNamespace(current=lambda: ("Discord", 5), watching=lambda: False)
    fm.on_nudge = lambda m: m
    fm.start(25, "maths")
    fm.idle_seconds = lambda: 600
    fm.user_left(time.time() - 300)
    fm.check_away()
    assert fm.paused
    assert fm.check_distraction() is None
    fm.stop()
    assert led_calls == []


# ── Weather ──

def test_weather_day_after_tomorrow_null_precip_and_home_reset(monkeypatch, tmp_path):
    monkeypatch.setattr(W, "STATE_FILE", str(tmp_path / "weather.json"))
    geo = {"results": [{"name": "Linz", "country": "", "latitude": 48.3, "longitude": 14.3}]}
    forecast = {
        "current": {"temperature_2m": 5.0, "apparent_temperature": 3.0, "weather_code": 0, "wind_speed_10m": 4.0},
        "daily": {"weather_code": [3, 61, 0], "temperature_2m_max": [9.0, 8.0, 14.0],
                  "temperature_2m_min": [1.0, 2.0, 5.0], "precipitation_probability_max": [None, 80, None]},
    }

    class FakeResp:
        def __init__(self, data):
            self._data = data
        def json(self):
            return self._data

    monkeypatch.setattr(W.requests, "get", lambda url, params=None, timeout=None: FakeResp(geo if "geocoding" in url else forecast))
    w = W.Weather()
    w._rain = (time.time(), True)
    assert w.set_home_city("Linz") == "Got it, your city is Linz."
    assert w._rain is None
    out = w.get_weather("day after tomorrow")
    assert out.startswith("The day after tomorrow in Linz: clear, 5 to 14 degrees, 0% chance of rain.")


# ── Calc ──

def test_calc_x_operator_overflow_empty_bool_and_comma_bill():
    assert Calc.calculate("3x4") == "3x4 = 12"
    assert Calc.calculate("hex").startswith("I can't calculate")
    assert Calc.calculate("10.0**1000").startswith("I can't calculate")
    assert Calc.calculate("") == "What should I calculate?"
    assert Calc.calculate(None) == "What should I calculate?"
    assert Calc.split_bill("87,40", 3, 15) == "Bill 87.40 + 15% tip (13.11) = 100.51, split 3 ways: 33.50 each."


# ── Spotify ──

def test_spotify_friendly_errors_clamped_volume_null_playlist_and_ad():
    eng = SpotifyEngine.__new__(SpotifyEngine)
    err = spotipy.SpotifyException(404, -1, "No active device", reason="NO_ACTIVE_DEVICE")

    class FakeSP:
        def __init__(self):
            self.vol = None
            self.started = None
        def pause_playback(self):
            raise err
        def next_track(self):
            raise err
        def previous_track(self):
            raise err
        def volume(self, v):
            self.vol = v
        def devices(self):
            return {"devices": [{"id": "dev1", "is_active": True}]}
        def search(self, q, type=None, limit=5, market=None):
            if type == "playlist":
                return {"playlists": {"items": [None, {"name": "Chill Beats", "uri": "spotify:playlist:1"}]}}
            return {"tracks": {"items": []}}
        def start_playback(self, **kw):
            self.started = kw
        def current_playback(self):
            return {"is_playing": True, "item": None}

    eng.sp = FakeSP()
    eng.market = "AT"
    assert "Spotify isn't running" in eng.pause()
    assert "Spotify isn't running" in eng.skip()
    assert "Spotify isn't running" in eng.previous()
    assert eng.set_volume(150) == "Volume set to 100%"
    assert eng.sp.vol == 100
    assert eng.play_playlist("chill") == "Playing playlist 'Chill Beats'"
    assert eng.now_playing() == "Something is playing, but Spotify didn't give track details."
    assert "Which artist" in eng.play_artist("")
    assert "Which playlist" in eng.play_playlist("  ")
    assert "What kind of music" in eng.play_genre("")


# ── Arduino LED controller ──

def test_arduino_disconnect_on_write_error_does_not_deadlock():
    ctrl = AC.ArduinoLEDController.__new__(AC.ArduinoLEDController)
    ctrl._lock = __import__("threading").RLock()
    ctrl._connected = True
    ctrl._running = False
    ctrl.baudrate = 115200
    ctrl.port = "/dev/ttyACM0"

    class BrokenSerial:
        def write(self, data):
            raise AC.serial.SerialException("device unplugged")
        def close(self):
            pass

    ctrl._serial = BrokenSerial()
    assert ctrl._write("OFF") is False
    assert ctrl.is_connected is False


def test_arduino_rgb_clamping_and_effect_validation():
    sent = []
    ctrl = AC.ArduinoLEDController.__new__(AC.ArduinoLEDController)
    ctrl._write = lambda cmd: sent.append(cmd) or True
    ctrl.set_rgb(300, -10, 128)
    assert sent == ["RGB:255,0,128"]
    assert ctrl.set_effect("strobe") is False
    assert ctrl.set_effect("breathe") is True
    assert sent[-1] == "EFFECT:breathe"


# ── Home Assistant ──

def test_ha_reads_env_at_init_and_handles_bad_json(monkeypatch):
    monkeypatch.setenv("HA_URL", "http://ha.local:8123/")
    monkeypatch.setenv("HA_TOKEN", "fresh-token")

    class OkResp:
        status_code = 200
        def json(self):
            return {"message": "API running."}

    class BadResp:
        status_code = 200
        def raise_for_status(self):
            pass
        def json(self):
            raise ValueError("not json")

    monkeypatch.setattr(HC.requests, "get", lambda *a, **k: OkResp())
    ha = HC.HomeAssistantController()
    assert ha._url == "http://ha.local:8123"
    assert ha._headers["Authorization"] == "Bearer fresh-token"

    monkeypatch.setattr(HC.requests, "get", lambda *a, **k: BadResp())
    assert ha.get_state("sensor.phone") is None


# ── LaptopEngine ──

def test_laptop_volume_none_ssid_colon_empty_site_and_close_app_race(monkeypatch):
    lp = LE.LaptopEngine(Confirmer())
    monkeypatch.setattr(lp, "_volume", lambda: (None, False))
    assert "Couldn't read" in lp.change_laptop_volume(10)
    assert "how much" in lp.change_laptop_volume("up")
    assert "0 to 100" in lp.set_laptop_volume("loud")

    outputs = {
        "general": "enabled\n",
        "connection": r"Home\:5G:802-11-wireless" + "\n",
        "show": "Controller x\n\tPowered: no\n",
    }
    monkeypatch.setattr(LE, "_run", lambda cmd, timeout=5: next(outputs[k] for k in outputs if k in cmd))
    assert lp.network_status() == "Wi-Fi is on, connected to Home:5G; Bluetooth is off."

    assert "Which website" in lp.open_website("")

    lp._windows = lambda: [("0x1", "firefox", "Firefox")]
    monkeypatch.setattr(LE, "_run", lambda cmd, timeout=5: (_ for _ in ()).throw(subprocess.CalledProcessError(1, cmd)))
    prompt = lp.close_app("firefox")
    assert "NEEDS CONFIRMATION" in prompt
    assert lp.confirm.resolve("yes") == "Closed firefox."


# ── FilesEngine & WebSearch ──

def test_files_edge_cases(tmp_path, monkeypatch):
    monkeypatch.setattr(FE, "INDEX_FILE", tmp_path / "idx.db")
    monkeypatch.setattr(FE, "TIDY_LOG", tmp_path / "tidy.json")
    monkeypatch.setattr(FE.Path, "home", classmethod(lambda cls: tmp_path))
    monkeypatch.setattr(FE, "HOME", tmp_path)          # never plan a tidy of the real ~/Downloads
    fe = FE.FilesEngine(Confirmer(), roots=[str(tmp_path)])
    assert "Which folder" in fe.open_folder("")
    assert fe._search(query="abc", days="not-a-number") == []
    assert fe._tidy_plan() == []
    FE.TIDY_LOG.write_text("{corrupt")
    assert fe.undo_tidy_downloads() == "There's no tidy to undo."


def test_websearch_page_text_closes_response(monkeypatch):
    closed = []
    body = b"<p>This is a long enough sentence for page text extraction to keep in the returned output.</p>"

    class RawStream:
        def read(self, n, decode_content=True):
            return body

    class CtxResp:
        status_code = 200
        headers = {"content-type": "text/html"}
        encoding = "utf-8"
        raw = RawStream()
        def __enter__(self):
            return self
        def __exit__(self, *a):
            closed.append(True)

    monkeypatch.setattr(WS.requests, "get", lambda *a, **k: CtxResp())
    out = WS.page_text("https://example.com")
    assert "long enough sentence" in out and closed == [True]


# ── MailEngine ──

def test_mail_string_booleans_empty_search_empty_recipient_and_bad_draft(notion_db, notion):
    class QuietIMAP:
        def __call__(self, *a, **k):
            raise OSError("offline")

    eng = MailEngine(notion_db, Confirmer(), notion=notion, llm=FakeLLM(chats=["Summary here."]),
                     password=lambda a: "pw", imap=QuietIMAP())
    eng._bg = lambda fn: fn()
    now_iso = dt.datetime.now(dt.timezone.utc).isoformat()
    with sqlite3.connect(notion_db) as c:
        c.execute("INSERT INTO mail_state (key, value) VALUES ('address', 'lala@gmail.com'), ('last_sync', ?)", (now_iso,))
        c.execute("INSERT INTO mail_message (gm_msgid, from_name, from_addr, to_addrs, subject, date, preview, "
                  "body_text, body_html, unread, filtered) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                  ("m1", "Sara K", "sara@gmail.com", "lala@gmail.com", "Plan", "not-a-date", "body",
                   "word " * 300, "", 0, 0))

    assert eng.mark_mail_read("sara", read="false") == "Marked the email from Sara K as unread."
    with sqlite3.connect(notion_db) as c:
        assert c.execute("SELECT unread FROM mail_message").fetchone()[0] == 1

    # String "false" for full must summarise instead of reading everything
    assert "Summary here." in eng.read_mail("sara", full="false")

    assert eng.search_mail("") == "What should I search your mail for?"
    assert "Sara K" in eng.search_mail("Plan")

    # Filler-only recipient must not match everyone
    addr, name, err = eng._recipient("the email")
    assert addr is None and name is None and err

    # Empty gist and LLM errors must never produce a sendable confirmation
    assert "What should" in eng.draft_reply("sara", "")
    assert "What should" in eng.draft_mail("sara@gmail.com", "  ")
    eng.llm = FakeLLM(chats=["Error: Ollama not reachable"])
    assert "couldn't draft" in eng.draft_reply("sara", "see you at 3").lower()
    assert "couldn't draft" in eng.draft_mail("sara@gmail.com", "hello").lower()


# ── Untis ──

def test_untis_reads_env_at_init_and_excludes_past_exams(monkeypatch):
    monkeypatch.setenv("UNTIS_SERVER", "custom.webuntis.com")
    monkeypatch.setenv("UNTIS_SCHOOL", "custom-school")
    monkeypatch.setattr(U, "load_login", lambda: ("lala", "pw"))

    class FakeResp:
        def __init__(self, data):
            self._data = data
        def json(self):
            return self._data
        def raise_for_status(self):
            pass

    class FakeSession:
        def post(self, url, **kw):
            return FakeResp({"jsonrpc": "2.0", "id": 1,
                             "result": {"sessionId": "S1", "personType": 5, "personId": 1, "klasseId": 1}})
        def get(self, url, **kw):
            return FakeResp({"data": {"exams": [
                {"examType": "Test", "examDate": 20261105, "startTime": 800, "subject": "OLD", "text": ""},
                {"examType": "Test", "examDate": 20261110, "startTime": 800, "subject": "NEW", "text": ""},
            ]}})

    u = U.Untis(session=FakeSession(), today=lambda: dt.date(2026, 11, 9))
    assert u.server == "custom.webuntis.com" and u.school == "custom-school"
    assert [t["subject"] for t in u.upcoming_tests()] == ["NEW"]


# ── Telegram ──

def test_telegram_ok_false_and_http_error(capsys):
    tok = "999:TOPSECRET"

    class BadResp:
        def __init__(self, status, data):
            self.status_code, self._data = status, data
        def json(self):
            return self._data

    class BadSession:
        def get(self, url, **kw):
            return BadResp(200, {"ok": False, "description": f"Conflict for {tok}"})
        def post(self, url, **kw):
            return BadResp(400, {"ok": False, "description": "Bad Request"})

    bot = TG.TelegramBot(tok, owner=42, answer=str, session=BadSession())
    assert bot.poll_once() is False
    assert "TOPSECRET" not in capsys.readouterr().out
    assert bot.send("hi") is False


# ── Quiz & Dictation ──

def test_quiz_malformed_items_and_singular_word_hint(notion, monkeypatch, tmp_path):
    monkeypatch.setattr(Q, "STATE_FILE", str(tmp_path / "quiz.json"))
    monkeypatch.setattr(Q.ollama, "chat", lambda **kw: {
        "message": {"content": json.dumps({"questions": ["garbage", {"q": "What is H2O", "a": "water"}]})}
    })
    qz = Q.Quiz(notion)
    qs = qz.make_questions("Chem", "Water is H2O.", 2)
    assert qs == [{"q": "What is H2O?", "a": "water"}]
    qz.active = {"title": "Chem", "questions": qs, "i": 0, "score": 0, "misses": []}
    assert qz.answer("hint").startswith("It starts with 'W', 1 word.")


def test_dictation_filler_only_not_saved():
    saved = []
    d = Dictation(lambda text, title: saved.append((text, title)) or "ok", cleanup=lambda p: [])
    d.start("ideas")
    d.feed("um uh")
    out = d.feed("stop")
    assert "didn't say anything" in out and saved == []


# ── EmotionEngine ──

def test_emotion_whole_word_matching():
    e = EmotionEngine()
    e.mood = 0
    e.process("whatever, shut down the laptop")
    assert e.mood == 0
    e.process("shut up")
    assert e.mood == -25


# ── Voice & STT ──

def test_voice_invalid_iso_date_and_stt_empty_audio():
    assert "1234-56-78" in normalize_for_tts("code 1234-56-78")
    stt = STTEngine.__new__(STTEngine)
    stt.vad = lambda x: x
    assert stt.has_voice(np.array([], dtype=np.float32)) is False


# ── CameraSense, Vision, main.py ──

def test_camera_note_not_contradictory_when_walked_off_again():
    note = CS.camera_note(running=True, face_age=45.0, back_after=600, back_age=30)
    assert "just came back" not in note
    assert "isn't in front of the camera" in note


def test_unknown_user_clears_gone_since_and_learn_face_respects_camera_off(aria):
    aria._announce = lambda t: None
    aria._focus_back = lambda: None
    aria._presence_may_wake = lambda: True
    aria._unknown_in_progress = False
    aria._gone_since = time.time() - 600
    aria.memory = types.SimpleNamespace(get_memories=lambda n: ["User's name is Lala"],
                                        get_face_profiles=lambda: {})
    aria._on_unknown_user()
    assert aria._gone_since is None

    aria.vision = types.SimpleNamespace(_camera_index=None, _running=True, _may_look=lambda: False)
    assert "off right now" in aria.learn_my_face("Lala")


def test_vision_candidate_indexes_reads_env(monkeypatch):
    monkeypatch.setattr(V, "CAMERA_INDEX", None)
    monkeypatch.setenv("CAMERA_INDEX", "3")
    assert V._candidate_indexes() == [3]


# ── Beat ──

def test_beat_close_reaps_process():
    events = []

    class FakeProc:
        stdout = types.SimpleNamespace(close=lambda: events.append("stdout"))
        def poll(self):
            return None
        def terminate(self):
            events.append("terminate")
        def wait(self, timeout=None):
            events.append("wait")

    r = BeatReader(types.SimpleNamespace(set_beat=lambda *a: None), lambda: False)
    r._proc = FakeProc()
    r._close()
    assert events == ["terminate", "wait"] and r._proc is None


def test_math_question_is_not_blocked_as_small_talk(aria):
    """'what's 17% of 2340' used to hit no_tools=True and refuse calculate() with CHAT_NO_TOOL."""
    aria.tools = ToolEngine()
    results = []

    def fake_chat(prompt, history, system, tools, execute, **_):
        res = execute("calculate", {"expression": "17% of 2340"})
        results.append(res)
        return "397.8.", [("calculate", res)]

    aria.llm.chat_with_tools = fake_chat
    reply, used = aria.handle_turn("what's 17% of 2340", check_state=False)
    assert results == ["17% of 2340 = 397.8"]
    assert used == [("calculate", "17% of 2340 = 397.8")]
    assert not main.ASKS_FACT_RE.search("it is 4pm here")
