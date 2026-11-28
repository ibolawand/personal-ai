import pytest
"""When the microphone counts as someone talking: the voice detector decides, not loudness."""
import types

import numpy as np

import speech_to_text as S


class FakeStream:
    """Plays a list of (seconds, loudness, is_speech) parts, then silence."""
    def __init__(self, parts, **_):
        self.blocks = []
        for seconds, loud, speech in parts:
            for _ in range(int(seconds * 16000 / 1024)):
                self.blocks.append(np.full((1024, 1), loud if not speech else -loud, dtype=np.float32))

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def read(self, n):
        return (self.blocks.pop(0) if self.blocks else np.zeros((n, 1), np.float32)), False


def make_stt(monkeypatch, parts):
    stt = S.STTEngine.__new__(S.STTEngine)
    stt.sample_rate, stt.silence_threshold, stt.silence_duration = 16000, 0.01, 1.2
    stt.max_duration, stt.on_level = 30.0, None
    # the fake detector: negative samples are "speech" (loud noise is positive, so loudness alone fools nothing)
    stt.vad = lambda window: np.array([0.9 if window[-1] < 0 else 0.05] * 2)
    monkeypatch.setattr(S.sd, "InputStream", lambda **kw: FakeStream(parts))
    return stt


def test_loud_noise_is_not_speech(monkeypatch):
    stt = make_stt(monkeypatch, [(5, 0.2, False)])           # a fan / music, well above the old threshold
    assert stt._record(start_timeout=3) is None


def test_records_speech_and_ends_on_silence_despite_noise(monkeypatch):
    stt = make_stt(monkeypatch, [(1, 0.2, False), (2, 0.1, True), (4, 0.2, False), (5, 0.1, True)])
    audio = stt._record(start_timeout=3)
    seconds = len(audio) / 16000
    assert 3.0 < seconds < 4.0                 # pre-roll + 2 s of speech + 1.2 s of quiet, not the later talking
    assert audio[0] > 0                        # a bit of what came before the first word is kept


def test_stop_ends_the_wait_but_not_someone_talking(monkeypatch):
    stt = make_stt(monkeypatch, [(3, 0.1, True)])
    assert stt._record(start_timeout=5, stop=lambda: True) is not None
    stt = make_stt(monkeypatch, [(3, 0.0, False)])
    assert stt._record(start_timeout=5, stop=lambda: True) is None


def test_whisper_loops_and_guesses_are_dropped():
    stt = S.STTEngine.__new__(S.STTEngine)
    stt.vocabulary = lambda: []
    seg = lambda text, cr=1.2, lp=-0.3: types.SimpleNamespace(text=text, compression_ratio=cr, avg_logprob=lp,
                                                               no_speech_prob=0.1)
    stt.model = types.SimpleNamespace(transcribe=lambda *a, **k: ([
        seg(" open my notes"), seg(" open my notes"), seg(" who said who said who said", cr=3.1),
        seg(" mumble", lp=-1.4)], None))
    text, _ = stt.transcribe(np.zeros(16000, np.float32))
    assert text == "open my notes"


def test_her_own_voice_and_unsure_guesses_dont_interrupt():
    from Engines.voice_engine import VoiceEngine, _words
    v = VoiceEngine.__new__(VoiceEngine)
    v._spoken_words = _words("I didn't miss you either, I've been glowing right here.")
    assert v._is_echo("i didn't miss you either. i've been glowing right here.")
    assert not v._is_echo("aria stop")


def test_speech_level_is_measured(monkeypatch):
    stt = make_stt(monkeypatch, [(1, 0.01, False), (2, 0.12, True)])
    stt._record(start_timeout=3)
    assert abs(stt.last_level - 0.12) < 0.02          # only the speech counts, not the quiet before it


def test_language_is_detected():
    stt = S.STTEngine.__new__(S.STTEngine)
    stt.vocabulary = lambda: []
    seg = types.SimpleNamespace(text=" hallo zusammen", compression_ratio=1.1, avg_logprob=-0.2, no_speech_prob=0.1)
    stt.model = types.SimpleNamespace(transcribe=lambda *a, **k: ([seg], None),
                                      detect_language=lambda audio, **k: ("de", 0.93, []))
    stt._record = lambda *a, **k: np.zeros(16000, np.float32)
    stt.silence_duration, stt.sample_rate = 1.2, 16000
    assert stt.listen() == "hallo zusammen"
    assert stt.last_language == ("de", 0.93)


def test_a_long_first_sentence_starts_at_its_first_clause():
    from Engines.voice_engine import first_chunks
    assert first_chunks("Planes don't crash from the weight of clouds, because clouds are made of tiny droplets.") == [
        "Planes don't crash from the weight of clouds,", "because clouds are made of tiny droplets."]
    assert first_chunks("Done, milk's on the list.") == ["Done, milk's on the list."]           # short: as is
    assert first_chunks("A sentence without any comma that is long enough to matter here for sure.") == [
        "A sentence without any comma that is long enough to matter here for sure."]
    # Long comma-less sentence with a real clause conjunction splits cleanly for faster first-audio latency
    assert first_chunks("I can organize your biology notes right now and then quiz you on the key chapters.") == [
        "I can organize your biology notes right now", "and then quiz you on the key chapters."]


def test_natural_barge_in_hooks_are_accepted():
    from Engines.voice_engine import VoiceEngine
    v = VoiceEngine.__new__(VoiceEngine)
    for phrase in ("hey aria", "okay stop", "never mind", "cancel that"):
        assert v._is_real_interrupt(phrase, level=1000), phrase


def test_a_clip_without_a_voice_is_noticed():
    stt = S.STTEngine.__new__(S.STTEngine)
    stt.vad = lambda audio: np.where(np.asarray(audio)[::512][:len(audio) // 512] < 0, 0.9, 0.05)
    hum = np.full(40000, 0.05, np.float32)
    assert not stt.has_voice(hum)
    voice = hum.copy()
    voice[20000:24000] = -0.05
    assert stt.has_voice(voice)
    stt.vad = None                              # no detector installed: never block a wake on it
    assert stt.has_voice(hum)


def _detector(verify):
    import wakeworddetector as W
    d = W.WakeWordDetector.__new__(W.WakeWordDetector)
    d.verify, d.sample_rate, d._recent = verify, 16000, [b"\0\0" * 1280]
    return d


def test_static_is_not_a_wake_word_even_though_whisper_says_hey_aria():
    """With its "Hey Aria." hint Whisper writes "Hey Aria." for plain static (10 of 10 noise clips), so in real use
    she woke every ~90 s with nobody there. A clip with no voice in it is a no, also for the heard-nothing fallback."""
    assert _detector(lambda audio: (False, None))._confirmed(0.95) is False
    assert _detector(lambda audio: (False, ""))._confirmed(0.95) is True      # a voice, just no clear words


def test_wake_check_needs_a_voice(aria):
    aria.stt = types.SimpleNamespace(has_voice=lambda a: False, transcribe_short=lambda a: "Hey Aria.")
    assert aria._verify_wake(np.zeros(16000, np.float32)) == (False, None)
    aria.stt.has_voice = lambda a: True
    assert aria._verify_wake(np.zeros(16000, np.float32)) == (True, "Hey Aria.")


def test_the_word_hint_read_back_is_not_speech():
    """Whisper read its own word list back while she talked: "______ ______ aria, mynotion, spotify, pycharm, vs code,
    packet tracer, discord, chrome, aria, lawand…" and that counted as Lala interrupting her."""
    stt = S.STTEngine.__new__(S.STTEngine)
    stt.vocabulary = lambda: ["Lawand", "Lina", "Sara"]
    seg = lambda text: types.SimpleNamespace(text=text, compression_ratio=1.3, avg_logprob=-0.3, no_speech_prob=0.1)
    stt.model = types.SimpleNamespace(transcribe=lambda *a, **k: ([seg(
        " ______ ______ aria, mynotion, spotify, pycharm, vs code, packet tracer, discord, chrome, aria, lawand, lina")], None))
    assert stt.transcribe(np.zeros(16000, np.float32)) == ("", 0.0)
    for said in [" Open MyNotion and Spotify.", " Aria, open Discord.", " Tell Sara and Lina I'm late."]:
        stt.model = types.SimpleNamespace(transcribe=lambda *a, said=said, **k: ([seg(said)], None))
        assert stt.transcribe(np.zeros(16000, np.float32))[0] == said.strip()


def test_a_full_graphics_card_falls_back_to_the_cpu_instead_of_crashing():
    """"CUDA failed with error out of memory" during transcription shut Aria down."""
    stt = S.STTEngine.__new__(S.STTEngine)
    stt.vocabulary = lambda: []
    seg = types.SimpleNamespace(text=" open my notes", compression_ratio=1.2, avg_logprob=-0.2, no_speech_prob=0.1)

    def oom():
        raise RuntimeError("CUDA failed with error out of memory")
        yield
    stt.model = types.SimpleNamespace(transcribe=lambda *a, **k: (oom(), None))
    stt._cpu_model = types.SimpleNamespace(transcribe=lambda *a, **k: ([seg], None))
    assert stt.transcribe(np.zeros(16000, np.float32))[0] == "open my notes"
    assert stt.transcribe_short(np.zeros(16000, np.float32)) == "open my notes"


def test_a_lost_graphics_card_moves_her_to_the_cpu_for_good():
    """After the laptop slept: "cudaErrorInvalidDevice: invalid device ordinal" on every transcription. It ended her
    main loop ("I crashed") until she was restarted (2026-11-11)."""
    stt = S.STTEngine.__new__(S.STTEngine)
    stt.vocabulary, stt.device = (lambda: []), "cuda"
    seg = types.SimpleNamespace(text=" open my notes", compression_ratio=1.2, avg_logprob=-0.2, no_speech_prob=0.1)
    tries = []

    def gone():
        tries.append(1)
        raise RuntimeError("parallel_for failed: cudaErrorInvalidDevice: invalid device ordinal")
        yield
    stt.model = types.SimpleNamespace(transcribe=lambda *a, **k: (gone(), None))
    stt._cpu_model = types.SimpleNamespace(transcribe=lambda *a, **k: ([seg], None))
    assert stt.transcribe(np.zeros(16000, np.float32))[0] == "open my notes"
    assert stt.transcribe(np.zeros(16000, np.float32))[0] == "open my notes"
    assert len(tries) == 1 and stt.device == "cpu", "the dead card is tried once, not on every sentence"


def test_an_error_that_is_not_the_graphics_card_is_not_hidden():
    stt = S.STTEngine.__new__(S.STTEngine)
    stt.vocabulary, stt.device = (lambda: []), "cuda"

    def broken(*a, **k):
        raise RuntimeError("model file is corrupt")
    stt.model = types.SimpleNamespace(transcribe=broken)
    with pytest.raises(RuntimeError):
        stt.transcribe(np.zeros(16000, np.float32))


def test_lift_raises_pitch_and_keeps_the_pace():
    """Her voice is lifted (pitch and voice size together); Kokoro speaks slower by the same factor, so the pace
    she ends up at is unchanged."""
    import numpy as np
    from Engines.voice_engine import lift, lift_rate
    sr = 24000
    t = np.arange(sr) / sr
    tone = np.sin(2 * np.pi * 200 * t).astype(np.float32)
    up = lift(tone, 2.0)
    peak = np.argmax(np.abs(np.fft.rfft(up))) * sr / len(up)
    assert abs(peak - 200 * 2 ** (2 / 12)) < 3                     # ~224 Hz
    assert abs(len(tone) / len(up) - lift_rate(2.0)) < 0.01         # shorter by exactly the rate Kokoro slows by
    assert lift(tone, 0) is tone


def test_blend_voice_averages_weighted_voices():
    import torch
    from Engines.voice_engine import blend_voice

    class Pipe:
        def load_single_voice(self, name):
            return {"af_a": torch.ones(2), "af_b": torch.zeros(2)}[name]
    assert blend_voice(Pipe(), "af_heart") == "af_heart"
    assert torch.allclose(blend_voice(Pipe(), "af_a*0.75+af_b*0.25"), torch.full((2,), 0.75))
    assert torch.allclose(blend_voice(Pipe(), "af_a+af_b"), torch.full((2,), 0.5))
