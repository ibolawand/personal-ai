"""
Inline emotion and gesture tags in Aria's replies (`[happy | smile]`, `[curious]`, `[thinking | think]`).

Tags are optional hints for how a sentence is spoken and how her avatar moves as the audio starts.
They are stripped from bubbles, MyNotion's streamed panel text, and saved conversation history, while
ordinary brackets (`[1]`, `arr[0]`, `[Right now: ...]`) are left untouched.
"""

import re

VALID_STYLES = frozenset({
    "neutral", "happy", "excited", "teasing", "curious", "thinking", "soft", "sad", "laugh",
})

STYLE_ALIASES = {
    "warm": "happy", "cheerful": "happy", "glad": "happy", "bright": "happy",
    "joyful": "excited", "hyped": "excited", "proud": "excited",
    "playful": "teasing", "amused": "teasing", "wry": "teasing", "sly": "teasing", "cheeky": "teasing",
    "wondering": "curious", "interested": "curious", "puzzled": "curious", "questioning": "curious",
    "thoughtful": "thinking", "pensive": "thinking", "pondering": "thinking", "hmm": "thinking",
    "gentle": "soft", "calm": "soft", "quiet": "soft", "empathetic": "soft", "kind": "soft", "shy": "soft",
    "sorry": "sad", "down": "sad", "sympathetic": "sad",
    "giggle": "laugh", "chuckle": "laugh",
}

SPEECH_GESTURES = (
    "smile", "curious", "think", "sigh", "shoulderRoll", "lookAround", "hop", "wave", "nod", "headShake",
)
VALID_GESTURES = frozenset(SPEECH_GESTURES)

GESTURE_ALIASES = {
    "smile": "smile", "grin": "smile", "beam": "smile",
    "curious": "curious", "tilt": "curious", "headtilt": "curious", "head_tilt": "curious",
    "think": "think", "ponder": "think", "chin": "think",
    "sigh": "sigh", "exhale": "sigh",
    "shoulderroll": "shoulderRoll", "shoulder_roll": "shoulderRoll", "shrug": "shoulderRoll", "relax": "shoulderRoll",
    "lookaround": "lookAround", "look_around": "lookAround", "glance": "lookAround",
    "hop": "hop", "bounce": "hop", "cheer": "hop",
    "wave": "wave", "greet": "wave",
    "nod": "nod", "yes": "nod", "agree": "nod",
    "headshake": "headShake", "head_shake": "headShake", "shake": "headShake", "no": "headShake",
}

# Single-word tags that imply both a voice emotion and a matching body gesture unless overridden
IMPLIED_GESTURE = {
    "curious": "curious",
    "sigh": "sigh",
}
IMPLIED_STYLE = {
    "sigh": "soft",
    "wave": "happy",
    "hop": "excited",
    "smile": "happy",
}

PREFIXES = ("mood", "emo", "emotion", "style", "tone", "act", "action", "gesture")
MAX_TAG_BODY = 36
_BRACKET_RE = re.compile(r"\[([^\[\]\n]{1," + str(MAX_TAG_BODY) + r"})\]")
_SPLIT_RE = re.compile(r"\s*(?:\||,|/|;)\s*")


def _norm_key(token: str) -> str:
    return re.sub(r"[\s-]+", "_", token.strip().lower())


def parse_tag_body(body: str) -> tuple[str | None, str | None] | None:
    """Return `(style, gesture)` if `[body]` is a speech/gesture tag, or `None` for normal bracketed prose."""
    raw = (body or "").strip()
    if not raw or len(raw) > MAX_TAG_BODY:
        return None
    parts = [p.strip() for p in _SPLIT_RE.split(raw) if p.strip()]
    if not parts or len(parts) > 3:
        return None

    style = None
    gesture = None
    saw_explicit_prefix = False

    for part in parts:
        prefix = ""
        val = part
        if ":" in part:
            p, _, rest = part.partition(":")
            pk = _norm_key(p)
            if pk not in PREFIXES:
                return None
            prefix = pk
            val = rest.strip()
            saw_explicit_prefix = True
        key = _norm_key(val)
        compact = key.replace("_", "")
        if not key:
            return None

        if prefix in ("mood", "emo", "emotion", "style", "tone"):
            s = key if key in VALID_STYLES else STYLE_ALIASES.get(key) or STYLE_ALIASES.get(compact)
            if s:
                style = s
            continue
        if prefix in ("act", "action", "gesture"):
            g = val if val in VALID_GESTURES else GESTURE_ALIASES.get(key) or GESTURE_ALIASES.get(compact)
            if g:
                gesture = g
            continue

        # Unprefixed token: must match an allowlisted style or gesture (never arbitrary prose like [1] or [x])
        s = key if key in VALID_STYLES else STYLE_ALIASES.get(key) or STYLE_ALIASES.get(compact)
        g = val if val in VALID_GESTURES else GESTURE_ALIASES.get(key) or GESTURE_ALIASES.get(compact)
        if not s and not g and not saw_explicit_prefix:
            return None
        if s and style is None:
            style = s
        if g and gesture is None:
            gesture = g
        if s and gesture is None and s in IMPLIED_GESTURE and len(parts) == 1:
            gesture = IMPLIED_GESTURE[s]
        if g and style is None and g in IMPLIED_STYLE:
            style = IMPLIED_STYLE[g]

    return style, gesture


def extract_tags(text: str) -> tuple[str, list[tuple[int, str | None, str | None]]]:
    """Strip inline speech tags from `text` and return `(clean_text, [(offset_in_clean, style, gesture), ...])`."""
    if not text or "[" not in text:
        return text or "", []

    out = []
    tags = []
    pos = 0
    clean_len = 0

    for m in _BRACKET_RE.finditer(text):
        parsed = parse_tag_body(m.group(1))
        if parsed is None:
            continue
        chunk = text[pos:m.start()]
        if chunk:
            out.append(chunk)
            clean_len += len(chunk)
        pos = m.end()
        # Trim one space right after a stripped tag when at the start or preceded by whitespace
        at_boundary = clean_len == 0 or (out and out[-1][-1:] in " \t\n")
        while pos < len(text) and text[pos] == " " and (at_boundary or (pos + 1 < len(text) and text[pos + 1] == " ")):
            pos += 1
            if at_boundary:
                break
        tags.append((clean_len, parsed[0], parsed[1]))

    if not tags:
        return text, []
    tail = text[pos:]
    if tail:
        out.append(tail)
    clean = "".join(out)
    clean = re.sub(r" {2,}", " ", clean)
    return clean, tags


def strip_tags(text: str) -> str:
    """Return `text` with any inline speech/gesture tags removed."""
    return extract_tags(text)[0]


def first_tag(text: str) -> tuple[str, str | None, str | None]:
    """Return `(clean_text, first_style, first_gesture)`."""
    clean, tags = extract_tags(text)
    if not tags:
        return clean, None, None
    style = next((s for _, s, _ in tags if s), None)
    gesture = next((g for _, _, g in tags if g), None)
    return clean, style, gesture


def split_tagged_spans(text: str) -> list[tuple[str, str | None, str | None]]:
    """Split `text` at inline speech tags into `[(segment_text, style, gesture), ...]`."""
    clean, tags = extract_tags(text)
    if not tags:
        return [(clean, None, None)] if clean.strip() else []

    spans = []
    # Merge tags that land at the exact same character offset
    merged = []
    for off, s, g in tags:
        if merged and merged[-1][0] == off:
            prev_off, ps, pg = merged[-1]
            merged[-1] = (prev_off, s or ps, g or pg)
        else:
            merged.append((off, s, g))

    if merged[0][0] > 0:
        lead = clean[:merged[0][0]].strip()
        if lead:
            spans.append((lead, None, None))

    for idx, (off, s, g) in enumerate(merged):
        end = merged[idx + 1][0] if idx + 1 < len(merged) else len(clean)
        seg = clean[off:end].strip()
        if seg:
            spans.append((seg, s, g))
    return spans


class TagStreamFilter:
    """Stateful token-stream stripper so partial `[happy | ...]` tags never flash in streamed UI deltas."""

    def __init__(self):
        self._buf = ""
        self._at_boundary = True
        self._drop_leading_space = False

    def feed(self, chunk: str) -> str:
        if not chunk:
            return ""
        out = []
        for ch in chunk:
            if self._drop_leading_space:
                self._drop_leading_space = False
                if ch == " ":
                    continue
            if self._buf:
                if ch == "[":
                    # Previous bracket wasn't closed; flush it literally and start buffering the new one
                    out.append(self._buf)
                    self._at_boundary = self._buf[-1:] in " \t\n"
                    self._buf = "["
                elif ch == "]":
                    body = self._buf[1:]
                    self._buf = ""
                    if parse_tag_body(body) is not None:
                        if self._at_boundary:
                            self._drop_leading_space = True
                    else:
                        lit = f"[{body}]"
                        out.append(lit)
                        self._at_boundary = False
                elif ch == "\n" or len(self._buf) >= MAX_TAG_BODY + 1:
                    lit = self._buf + ch
                    self._buf = ""
                    out.append(lit)
                    self._at_boundary = ch in " \t\n"
                else:
                    self._buf += ch
            else:
                if ch == "[":
                    self._buf = "["
                else:
                    out.append(ch)
                    self._at_boundary = ch in " \t\n"
        return "".join(out)

    def flush(self) -> str:
        rem, self._buf = self._buf, ""
        self._drop_leading_space = False
        return rem
