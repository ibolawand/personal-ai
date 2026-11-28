"""What she says reaches her body: voice emotions and the overall mood through the UI (Engines/VoiceStyle.py)."""
import types

import pytest

import main
from conftest import FakeLLM


class MoodUI(main.NullUI):
    def __init__(self):
        self.calls = []

    def set_body_mood(self, name, strength, seconds, base=False):
        self.calls.append((name, strength, seconds, base))


def sentence_moods(ui):
    return [c for c in ui.calls if not c[3]]


def bases(ui):
    return [c for c in ui.calls if c[3]]


@pytest.mark.parametrize("reply, mood", [
    ("I'm so sorry, that sounds really rough.", "sad"),
    ("No way, you passed!", "excited"),
    ("You caught me!", "amused"),
])
def test_a_text_reply_sends_its_main_feeling_once(aria, reply, mood):
    aria.ui = MoodUI()
    aria.llm = FakeLLM(replies=[(reply, [])])
    aria._turn_and_speak("hi")
    assert [m[0] for m in sentence_moods(aria.ui)] == [mood]
    assert sentence_moods(aria.ui)[0][1] > 0
    assert sentence_moods(aria.ui)[0][2] == 8.0


def test_a_plain_text_reply_sends_no_sentence_mood(aria):
    aria.ui = MoodUI()
    aria.llm = FakeLLM(replies=[("The meeting is at three.", [])])
    aria._turn_and_speak("hi")
    assert sentence_moods(aria.ui) == []


def test_an_annoyed_overall_mood_is_a_weak_angry_base(aria):
    aria.ui = MoodUI()
    aria.emotions = types.SimpleNamespace(process=lambda t: None, get_mood_label=lambda: "annoyed")
    aria.llm = FakeLLM(replies=[("The meeting is at three.", [])])
    aria.handle_turn("hi", check_state=False)
    assert bases(aria.ui)[-1] == ("angry", 0.30, 90.0, True)


def test_the_my_notion_panel_sends_the_reply_one_mood(aria):
    aria.ui = MoodUI()
    aria.llm = FakeLLM(replies=[("I'm so sorry to hear that.", [])])
    aria.answer_app("hi")
    assert [m[0] for m in sentence_moods(aria.ui)] == ["sad"]
