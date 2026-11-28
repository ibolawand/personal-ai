"""
Speech to text with faster-whisper.

Against mishearing and phantom text:
  - voice activity detection (vad_filter): silence and noise are cut out before transcribing, which is where
    Whisper invents "Thanks for watching!" and friends
  - a word list (initial_prompt): Aria, MyNotion, app names and names Aria knows, so they come out right
  - known Whisper hallucinations are dropped when that's all that was "heard"
  - a confidence score per result (self.last_confidence, 0..1): main.py asks "did you say …?" when it's low

Knowing when you talk (_record): Silero voice detection (the one faster-whisper ships) decides when speech starts and
ends, not loudness. With a loudness threshold, a fan, music or a video kept the recording going for up to 30 s and
Whisper then wrote all of it out as if you'd said it. A third of a second before speech starts is kept, so the first
word isn't clipped. If the detector can't load, it falls back to loudness.

Speed (measured on the RTX 4070, Whisper medium): 0.2 s per sentence on the GPU against 2.6 s on the CPU, same text.
It runs on the GPU when it can (about 1.1 GB next to the chat model's 5.6 GB) and falls back to the CPU.
STT_DEVICE=cpu forces the CPU. The end of a sentence is SILENCE_S of quiet (it was 2 s: dead time on every turn).
"""

import os
import time

import math
import re

import numpy as np
import sounddevice as sd
from faster_whisper import WhisperModel

HINT_COPY = 0.6     # a segment this much made of hint words (and 4+ words long) is the hint read back
BASE_WORDS = ["Aria", "MyNotion", "Spotify", "PyCharm", "VS Code", "Packet Tracer", "Discord", "Chrome", "to-do list",
              "shopping list", "calendar", "remind me", "focus session", "Lina", "Sara"]
# what Whisper "hears" in silence or noise (from its YouTube-subtitle training data)
HALLUCINATIONS = re.compile(
    r"^\W*(thanks? (you )?for watching|thank you( so much)?( for watching)?|please subscribe|subscribe|"
    r"like and subscribe|see you (in the )?next (time|video)|bye\W*|you|so|\.+|music|applause|"
    r"subtitles by.*|amara\.org.*|www\..*|alright, have a great (week|day))\W*$", re.I)
LOW_CONFIDENCE = 0.40
SILENCE_S = 1.2           # max seconds of quiet that end what you said (adaptive endpointing uses less for crisp turns)
FAST_SILENCE_S = 0.68     # crisp utterances (0.5–2.5 s, no mid-sentence pause) end after this much silence
SHORT_SPEECH_SILENCE_S = 0.85  # very brief burst (<0.5 s like "Hey…"): wait a touch longer in case they continue
PAUSE_RESET_S = 0.35      # a pause this long followed by resumed speech means they're thinking mid-sentence
SPEECH_ON = 0.5           # voice detector probability that counts as speech
SPEECH_OFF = 0.3          # ...and below this it's a pause (in between: keeps the current state)
SPEECH_START_BLOCKS = 2   # this many blocks in a row (~130 ms) before it counts as you starting to talk
PRE_ROLL_S = 0.35         # kept from before speech started, so the first word isn't cut off
VAD_WINDOW = 8192         # samples the detector looks at each block (0.5 s of context)
MAX_COMPRESSION = 2.4     # a segment that repeats itself this much is a Whisper loop, not speech
MIN_LOGPROB = -1.0        # a segment Whisper is this unsure about is dropped
WAKE_MIN_VOICED_FRAMES = 3   # at least ~96 ms of speech in a wake clip (drops single-frame clicks)
GPU_RETRY_S = 300.0       # after the GPU was lost or unavailable, try moving STT back to it after this many seconds
GPU_OOM_COOLDOWN_S = 60.0 # after a GPU out-of-memory, use the CPU for this long before trying the GPU again
GPU_MIN_FREE_MB = 1200    # free VRAM (MB) required before reloading Whisper medium back onto the GPU
STT_COMPUTE_TYPE = os.environ.get("STT_COMPUTE_TYPE", "int8")
STT_BEAM_SIZE = int(os.environ.get("STT_BEAM_SIZE", "2"))


def adaptive_silence_s(speech_s: float, had_pause: bool, base_silence: float) -> float:
    """How much silence ends an utterance: crisp commands finish in FAST_SILENCE_S, while long or hesitant
    speech keeps up to `base_silence` so Lala isn't cut off mid-thought. Dictation (high base_silence) stays full."""
    if base_silence > SILENCE_S + 0.05 or base_silence <= FAST_SILENCE_S:
        return base_silence
    if had_pause:
        return base_silence
    if speech_s < 0.5:
        return min(base_silence, SHORT_SPEECH_SILENCE_S)
    if speech_s <= 2.5:
        return min(base_silence, FAST_SILENCE_S)
    # smoothly scale from FAST_SILENCE_S at 2.5 s up to base_silence at 6.0 s
    frac = min(1.0, (speech_s - 2.5) / 3.5)
    return min(base_silence, FAST_SILENCE_S + frac * (base_silence - FAST_SILENCE_S))


def _gpu_has_room(min_free_mb: int = GPU_MIN_FREE_MB) -> bool:
    """Does the CUDA device have at least `min_free_mb` free right now? False if the card is gone or full."""
    try:
        import torch
        if not torch.cuda.is_available():
            return False
        free_bytes, _ = torch.cuda.mem_get_info()
        return free_bytes >= min_free_mb * 1024 * 1024
    except Exception:
        return False


def _load_vad():
    try:
        from faster_whisper.vad import get_vad_model
        model = get_vad_model()
        model(np.zeros(VAD_WINDOW, dtype=np.float32))
        return model
    except Exception as e:
        print(f"[STT] Voice detector unavailable ({str(e)[:80]}), using loudness")
        return None


class STTEngine:
    def __init__(self, model_size="medium", device=None):
        print("[STT] Loading Whisper model...")
        self.model_size = model_size
        requested = device or os.environ.get("STT_DEVICE", "auto")
        self._want_gpu = requested in ("auto", "cuda")
        self._clock = time.monotonic
        self._gpu_retry_at = 0.0
        self._gpu_oom_until = 0.0
        self.model, self.device = self._load(model_size, requested)
        if self._want_gpu and self.device == "cpu":
            self._cpu_model = self.model
            self._gpu_retry_at = self._clock() + GPU_RETRY_S
        print(f"[STT] Whisper {model_size} on the {self.device.upper()}")
        self.sample_rate = 16000
        self.silence_threshold = 0.01
        self.silence_duration = float(os.environ.get("STT_SILENCE_S", SILENCE_S))  # quiet that ends a sentence
        self._last_silence_wait = self.silence_duration
        self.last_timing = {}        # {"transcribe": s} of the last listen(), for the speed log
        self.max_duration = 30.0     # max recording time
        self.on_level = None         # optional fn(volume: float) for UI meters
        self.vocabulary = lambda: [] # optional fn() -> extra words (names Aria knows), set by Aria
        self.last_confidence = 1.0
        self.last_level = 0.0              # loudness of the last speech (see _record)
        self.last_language = None          # (language, probability) of the last speech
        self.vad = _load_vad()

    def _now(self) -> float:
        return getattr(self, "_clock", time.monotonic)()

    def _maybe_restore_gpu(self):
        """After STT fell back to CPU (card lost or full at startup), move back to the GPU once it fits again."""
        if not getattr(self, "_want_gpu", False) or getattr(self, "device", "") != "cpu":
            return
        retry_at = getattr(self, "_gpu_retry_at", 0.0)
        now = self._now()
        if now < retry_at:
            return
        if not _gpu_has_room():
            self._gpu_retry_at = now + GPU_RETRY_S
            return
        model, dev = self._load(getattr(self, "model_size", "medium"), "cuda")
        if dev == "gpu":
            self.model, self.device = model, "gpu"
            self._gpu_retry_at = 0.0
            self._gpu_oom_until = 0.0
            print("[STT] graphics card is back, moved speech recognition back to the GPU")
        else:
            self._gpu_retry_at = now + GPU_RETRY_S

    def _on_any_device(self, work):
        """work(model) on the GPU model; when the graphics card can't do it, the same on a CPU copy: slower, but she
        still hears you. Two cases from real use, both used to shut Aria down: the card is full ("CUDA failed with
        error out of memory", 2026-11-13), and the card went away under her, e.g. after the laptop slept
        ("cudaErrorInvalidDevice", 2026-11-11). On a lost card she moves to the CPU and retries the GPU after
        GPU_RETRY_S once free VRAM is back."""
        self._maybe_restore_gpu()
        now = self._now()
        if (getattr(self, "device", "") != "cpu"
                and now < getattr(self, "_gpu_oom_until", 0.0)
                and getattr(self, "_cpu_model", None) is not None):
            return work(self._cpu_model)
        try:
            return work(self.model)
        except RuntimeError as e:
            text = str(e).lower()
            full, lost = "out of memory" in text, "cuda" in text and "out of memory" not in text
            if not (full or lost) or getattr(self, "device", "") == "cpu":
                raise
            print("[STT] graphics card full, transcribing on the CPU for now" if full
                  else f"[STT] graphics card lost ({str(e)[:80]}), transcribing on the CPU until it's back")
            try:
                from Engines import Diagnostics
                Diagnostics.problem("stt_gpu_full" if full else "stt_gpu_lost", "" if full else str(e)[:120])
            except Exception:
                pass
            if full:
                try:
                    import torch
                    if torch.cuda.is_available():
                        torch.cuda.empty_cache()
                except Exception:
                    pass
                self._gpu_oom_until = now + GPU_OOM_COOLDOWN_S
            if getattr(self, "_cpu_model", None) is None:
                self._cpu_model = WhisperModel(getattr(self, "model_size", "medium"), device="cpu", compute_type="int8")
            if lost:
                self.model, self.device = self._cpu_model, "cpu"
                self._want_gpu = getattr(self, "_want_gpu", True)
                self._gpu_retry_at = now + GPU_RETRY_S
            return work(self._cpu_model)

    @staticmethod
    def _load(model_size, device):
        if device in ("auto", "cuda"):
            try:
                import torch  # noqa: F401  (loads the CUDA libraries faster-whisper needs: libcublas)
                try:
                    return WhisperModel(model_size, device="cuda", compute_type=STT_COMPUTE_TYPE), "gpu"
                except Exception as first_err:
                    if STT_COMPUTE_TYPE == "int8_float16" or "compute type" not in str(first_err).lower():
                        raise
                    return WhisperModel(model_size, device="cuda", compute_type="int8_float16"), "gpu"
            except Exception as e:
                print(f"[STT] GPU not usable ({str(e)[:80]}), using the CPU")
        return WhisperModel(model_size, device="cpu", compute_type="int8"), "cpu"

    def _speech_prob(self, recent: np.ndarray) -> float:
        """How likely the newest block is speech (0..1). Without the detector: loudness."""
        if self.vad is None:
            return 1.0 if np.abs(recent[-1024:]).mean() > self.silence_threshold else 0.0
        window = recent[-VAD_WINDOW:]
        if len(window) < VAD_WINDOW:
            window = np.concatenate([np.zeros(VAD_WINDOW - len(window), dtype=np.float32), window])
        out = np.asarray(self.vad(window)).ravel()
        return float(out[-2:].max())         # the last two 32 ms frames = this block

    def has_voice(self, audio) -> bool:
        """Is anyone speaking in this clip? Real "hey Aria"s have many voiced 32 ms frames (0.98+); static, hum and
        single-frame clicks do not."""
        if self.vad is None:
            return True
        audio = np.asarray(audio, dtype=np.float32)
        if audio.size == 0:
            return False
        audio = np.concatenate([audio, np.zeros((-len(audio)) % 512, dtype=np.float32)])
        probs = np.asarray(self.vad(audio)).ravel()
        return bool(probs.size) and int(np.sum(probs >= SPEECH_ON)) >= WAKE_MIN_VOICED_FRAMES

    def _record(self, start_timeout=None, max_duration=None, stop=None):
        """Records one utterance: from when speech starts until adaptive silence without speech.
        Returns None if nobody starts speaking within start_timeout seconds, or `stop()` turns true before that."""
        print("[STT] Listening...")
        block = 1024
        rate = self.sample_rate
        pause_reset_blocks = max(1, round(PAUSE_RESET_S * rate / block))
        start_limit = int(start_timeout * rate / block) if start_timeout else None
        max_blocks = int((max_duration or self.max_duration) * rate / block)
        pre_roll = max(1, int(PRE_ROLL_S * rate / block))
        recent = np.zeros(0, dtype=np.float32)     # rolling audio for the detector
        frames, waited, voiced, silent = [], 0, 0, 0
        speech_blocks, had_pause = 0, False
        speaking = False
        levels = []                                 # loudness of the blocks that are speech

        with sd.InputStream(samplerate=rate, channels=1, dtype='float32', blocksize=block) as stream:
            while True:
                data, _ = stream.read(block)
                data = data[:, 0].copy()
                if self.on_level:
                    self.on_level(float(np.abs(data).mean()))
                recent = np.concatenate([recent, data])[-VAD_WINDOW:]
                prob = self._speech_prob(recent)
                frames.append(data)

                if prob >= SPEECH_ON:
                    levels.append(float(np.abs(data).mean()))
                if not speaking:
                    voiced = voiced + 1 if prob >= SPEECH_ON else 0
                    if voiced >= SPEECH_START_BLOCKS:
                        speaking = True
                        speech_blocks = voiced
                        frames = frames[-(pre_roll + voiced):]
                        silent = 0
                        continue
                    frames = frames[-(pre_roll + SPEECH_START_BLOCKS):]
                    waited += 1
                    if (start_limit and waited >= start_limit) or (stop and not voiced and stop()):
                        return None
                    continue

                if prob < SPEECH_OFF:
                    silent += 1
                    target_s = adaptive_silence_s(speech_blocks * block / rate, had_pause, self.silence_duration)
                    if silent >= max(1, round(target_s * rate / block)):
                        break
                elif prob >= SPEECH_ON:
                    if silent >= pause_reset_blocks:
                        had_pause = True
                    speech_blocks += silent + 1
                    silent = 0
                else:
                    speech_blocks += 1
                if len(frames) >= max_blocks:
                    break

        # how loud the speech was: someone right at the mic is much louder than a person across the room or a video
        self.last_level = float(np.median(levels)) if levels else 0.0
        self._last_silence_wait = silent * block / rate
        return np.concatenate(frames)

    def _prompt(self) -> str:
        try:
            extra = [w for w in self.vocabulary() if w]
        except Exception:
            extra = []
        words = list(dict.fromkeys(BASE_WORDS + extra))[:60]
        return "Talking to Aria, my desk assistant. Words: " + ", ".join(words) + "."

    @staticmethod
    def _words(text) -> list:
        return re.findall(r"[a-z0-9#+']+", (text or "").lower())

    def _reads_back(self, text, hint_words) -> bool:
        """Is this segment Whisper copying the word hint ("aria, mynotion, spotify, pycharm, …") instead of speech?"""
        words = self._words(text)
        return len(words) >= 4 and sum(w in hint_words for w in words) >= HINT_COPY * len(words)

    def transcribe(self, audio) -> tuple[str, float]:
        """(text, confidence 0..1). Empty text when only silence, noise or a known hallucination was heard."""
        prompt = self._prompt()
        hint_words = set(self._words(prompt.split("Words:", 1)[-1]))
        segments = self._on_any_device(lambda model: list(model.transcribe(
            audio, language="en", beam_size=STT_BEAM_SIZE, vad_filter=True,
            vad_parameters={"min_silence_duration_ms": 500},
            initial_prompt=prompt, condition_on_previous_text=False)[0]))
        kept, weighted_lp, total_w = [], 0.0, 0
        for seg in segments:
            if self._reads_back(seg.text, hint_words):
                continue                          # the word hint read back, nobody said it
            if seg.no_speech_prob > 0.6 and seg.avg_logprob < -0.8:
                continue                          # Whisper itself thinks nobody spoke
            if seg.compression_ratio > MAX_COMPRESSION or seg.avg_logprob < MIN_LOGPROB:
                continue                          # a repeating loop, or a guess
            if any(seg.text.strip().lower() == k.strip().lower() for k in kept):
                continue                          # the same sentence again
            kept.append(seg.text)
            w = max(1, len(self._words(seg.text)))
            weighted_lp += seg.avg_logprob * w
            total_w += w
        text = " ".join(t.strip() for t in kept).strip()
        if not text or HALLUCINATIONS.match(text):
            return "", 0.0
        return text, math.exp(weighted_lp / total_w) if total_w else 0.0

    def transcribe_short(self, audio) -> str:
        """A 2-3 s clip (the wake word check): no noise filter or confidence cut-offs, which can drop a short
        "hey Aria" entirely. Only the known phantom phrases are removed."""
        segments = self._on_any_device(lambda model: list(model.transcribe(
            audio, language="en", beam_size=1, vad_filter=False,
            initial_prompt="Hey Aria.", condition_on_previous_text=False)[0]))
        text = " ".join(seg.text.strip() for seg in segments).strip()
        return "" if HALLUCINATIONS.match(text) else text

    def listen(self, start_timeout=None, max_duration=None, stop=None):
        audio = self._record(start_timeout, max_duration, stop)
        if audio is None:
            return None
        print("[STT] Transcribing...")
        t = time.time()
        text, self.last_confidence = self.transcribe(audio)
        self.last_language = None
        if text:
            from Engines.Addressee import NAME_RE
            if not NAME_RE.search(text):    # addressed by name: Addressee skips the language check anyway
                try:                        # which language it really was (the transcript is forced to English)
                    lang, prob, _ = self._on_any_device(lambda model: model.detect_language(audio))
                    self.last_language = (lang, float(prob))
                except Exception:
                    pass
        self.last_timing = {"transcribe": time.time() - t,
                            "silence_wait": getattr(self, "_last_silence_wait", self.silence_duration),
                            "audio_s": len(audio) / self.sample_rate}
        print(f"[STT] Heard: {text!r} (confidence {self.last_confidence:.2f})")
        return text or None

    def listen_short(self, timeout=0.5, stop=None):
        """While Aria is speaking: waits up to `timeout` for speech, then records it (at most 10 s).
        `stop()` ends the wait early (she finished talking), but never cuts off someone mid-sentence."""
        try:
            return self.listen(start_timeout=timeout, max_duration=10.0, stop=stop)
        except Exception:
            return None
