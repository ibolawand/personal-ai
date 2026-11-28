"""Inline emotion/gesture tags (Engines/SpeechTags.py) and live TTS + avatar gesture sync."""
import queue
import random
import numpy as np
import pytest

from Engines import SpeechTags as ST
from Engines import VoiceStyle as V
from Engines.voice_engine import VoiceEngine
from main import SentenceStreamer, humanize, tidy_reply
from ui.avatar_view import AvatarLink


def test_extract_tags_parses_allowlisted_styles_and_gestures_and_strips_cleanly():
    clean, tags = ST.extract_tags("[happy | smile] Hey you! [curious | tilt] How was school?")
    assert clean == "Hey you! How was school?"
    assert tags == [(0, "happy", "smile"), (9, "curious", "curious")]


def test_extract_tags_maps_aliases_and_strips_prefixed_hallucinations_without_touching_math_or_notes():
    clean, tags = ST.extract_tags("[mood:playful, act:shrug] Fair enough. [emo:sleepy | act:wink] My bad.")
    assert clean == "Fair enough. My bad."
    assert tags[0] == (0, "teasing", "shoulderRoll")
    assert tags[1][0] == 13

    # Ordinary brackets in prose, math, or prompt context are never stripped
    prose = "Check arr[0] and items [1, 2] in [Right now: evening]."
    clean_prose, prose_tags = ST.extract_tags(prose)
    assert clean_prose == prose
    assert prose_tags == []


def test_tag_stream_filter_holds_partial_tags_and_flushes_non_tags():
    flt = ST.TagStreamFilter()
    chunks = ["[hap", "py | ", "smile] ", "Hey", " there! ", "See [1", "] and ", "[cur", "ious] ", "what's up?"]
    out = "".join(flt.feed(c) for c in chunks) + flt.flush()
    assert out == "Hey there! See [1] and what's up?"

    # Unclosed long bracket flushes without stalling
    flt2 = ST.TagStreamFilter()
    raw = "[this is definitely not a tag because it is way too long to be one"
    out2 = flt2.feed(raw) + flt2.flush()
    assert out2 == raw


def test_delivery_pieces_carry_tagged_and_fallback_gestures_without_leaking_tags_to_tts():
    d = V.Delivery(profile="expressive", rand=random.Random(7))
    pieces = d.pieces("[happy | wave] Hey there! [curious | tilt] Wait, you play piano?")
    assert [(p.text, p.style, p.gesture) for p in pieces] == [
        ("Hey there!", "happy", "wave"),
        ("Wait, you play piano?", "curious", "curious"),
    ]

    # Untagged expressive sentence still infers a natural gesture once, then cools down
    d2 = V.Delivery(profile="expressive", rand=random.Random(7))
    untagged = d2.pieces("What's on your mind?")
    assert untagged[0].style == "curious"
    assert untagged[0].gesture == "curious"
    follow = d2.pieces("Where did you put it?")
    assert follow[0].gesture == ""


class _SyncController:
    def __init__(self):
        self.events = []

    def speech(self, segments):
        self.events.append(("speech", segments))

    def set_body_mood(self, name, strength, seconds, base=False):
        self.events.append(("mood", name, strength))

    def speech_gesture(self, name):
        self.events.append(("gesture", name))

    def feed_audio(self, chunk):
        self.events.append(("audio", len(chunk)))

    def stop_talking(self):
        self.events.append(("stop",))


class _FakeStream:
    def write(self, data):
        pass

    def stop_stream(self):
        pass

    def close(self):
        pass


class _FakePA:
    def open(self, **kwargs):
        return _FakeStream()


def test_playback_worker_fires_speech_visemes_body_mood_and_gesture_on_first_audio_chunk():
    voice = VoiceEngine.__new__(VoiceEngine)
    voice.controller = _SyncController()
    voice._pa = _FakePA()
    voice._out_rate = None
    voice._interrupted = False
    voice.stt = None
    voice._first_audio = None

    q = queue.Queue()
    mouth = [[0.0, 0.2, "aa", 0.8, 1]]
    q.put((np.zeros(512, dtype=np.float32), 24000, mouth, "curious", "curious"))
    q.put(None)

    voice._playback_worker(q)
    kinds = [e[0] for e in voice.controller.events]
    # Viseme timeline, body mood, and discrete sentence gesture all fire right as chunk 1 plays
    assert kinds[:4] == ["speech", "mood", "gesture", "audio"]
    assert ("gesture", "curious") in voice.controller.events


def test_tidy_reply_humanize_and_streamer_handle_inline_tags_cleanly():
    assert tidy_reply("[happy | smile] Done, milk's on the list.") == "Done, milk's on the list."
    assert humanize("[teasing | smile] Ouch. Fine, I'll be more fun.", "boring") == "Ouch. Fine, I'll be more fun."

    emitted = []
    streamer = SentenceStreamer(emitted.append, chat_about="it is 4pm here")
    streamer.feed("[curious] Ohhh, 4 PM? [happy | smile] Pretty quiet afternoon over here.")
    streamer.flush()
    # Echoed opener is still caught even when prefixed with a tag; second sentence keeps its tag for VoiceEngine
    assert len(emitted) == 1
    assert "[happy | smile]" in emitted[0]
    assert ST.strip_tags(emitted[0]) == "Pretty quiet afternoon over here."


def test_avatar_link_shares_speech_gesture_with_overlay_and_mynotion_room():
    ran, shared = [], []
    link = AvatarLink(ran.append, share=lambda m, a: shared.append((m, a)))
    link.mark_ready()
    link.set_speech_gesture("curious")
    assert ran[-1] == 'window.aria.setSpeechGesture("curious")'
    assert shared[-1] == ("setSpeechGesture", ["curious"])


def test_multi_tag_sentence_keeps_tts_normalization_for_each_span():
    from Engines.voice_engine import normalize_for_tts
    raw = "[happy | smile] It's 14:30 btw, [curious | tilt] did you check C#?"
    d = V.Delivery(profile="expressive", rand=random.Random(7))
    pieces = d.pieces(normalize_for_tts(raw), raw, normalize=normalize_for_tts)
    assert len(pieces) == 2
    assert pieces[0].style == "happy" and pieces[0].gesture == "smile"
    assert "2 30 in the afternoon" in pieces[0].text and "by the way" in pieces[0].text
    assert pieces[1].style == "curious" and pieces[1].gesture == "curious"
    assert "C sharp" in pieces[1].text


def test_sentence_streamer_does_not_split_inside_comma_tag_or_count_tag_chars():
    emitted = []
    streamer = SentenceStreamer(emitted.append)
    # Comma inside `[mood:playful, act:shrug]` must not trigger an early clause split
    streamer.feed("[mood:playful, act:shrug] Short, ")
    assert emitted == []
    streamer.feed("still going now.")
    streamer.flush()
    assert len(emitted) == 1
    assert emitted[0] == "[mood:playful, act:shrug] Short, still going now."


def test_aria_speak_strips_tags_for_bubble_but_keeps_tags_for_voice(aria):
    shown, spoken = [], []
    aria.ui.message = lambda role, text: shown.append((role, text))
    aria.muted = False
    aria.voice = type("FakeVoice", (), {"speak": lambda self, t: spoken.append(t)})()
    aria.speak("[happy | smile] Hey there!")
    assert shown == [("aria", "Hey there!")]
    assert spoken == ["[happy | smile] Hey there!"]


def test_turn_and_speak_non_streamed_uses_raw_tags_only_when_clean_text_matches(aria):
    shown, spoken = [], []
    aria.ui.message = lambda role, text: shown.append((role, text))
    aria.muted = False
    aria.voice = type("FakeVoice", (), {
        "speak": lambda self, t: spoken.append(t),
        "speak_sentences": lambda self, s: list(s),
    })()

    # Non-streamed reply whose clean text matches _last_raw_reply keeps its tag for VoiceEngine
    def fake_handle(user_input, **kw):
        aria._last_raw_reply = "[curious | tilt] Want to check it?"
        return "Want to check it?", []

    aria.handle_turn = fake_handle
    aria._turn_and_speak("check it")
    assert shown[-1] == ("aria", "Want to check it?")
    assert spoken[-1] == "[curious | tilt] Want to check it?"

    # When tidy/rewrite changed the text, stale _last_raw_reply is NOT spoken
    def fake_rewritten(user_input, **kw):
        aria._last_raw_reply = "[happy] I'm here to help!"
        return "Hey, what's up?", []

    aria.handle_turn = fake_rewritten
    aria._turn_and_speak("hi")
    assert shown[-1] == ("aria", "Hey, what's up?")
    assert spoken[-1] == "Hey, what's up?"
