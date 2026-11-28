"""
Pure text/streaming filters and turn-routing helpers extracted from `main.py` so they can be tested and imported
without GUI or X11 dependencies.
"""
import re

from Engines import SpeechTags

# customer-service tails the model likes to add; Aria is spoken, so the closing sentence goes
FILLER_RE = re.compile(
    r"anything else|let me know if|feel free to|don'?t hesitate|how can i (?:help|assist)|"
    r"hope (?:this|that) helps|happy to help|is there something else|what'?s on your mind|"
    r"i'?m (?:just )?here (?:if|to (?:chat|help)|whenever)|just let me know|if you (?:ever )?need (?:help|anything)|"
    r"need (?:any )?help with anything|anything (?:specific|in particular) (?:you|i)\b|help with anything specific", re.I)

# "Want me to…?" / "Should I…?" tacked onto a reply: the model does it on almost every turn, which turns every
# exchange into a yes/no. Dropped when the reply has something else in it (kept while a confirmation is pending).
OFFER_RE = re.compile(
    r"^\W*(?:(?:so|oh|also|and|or|btw|maybe|anyway|hey)\b,?\s*)*(?:"
    r"(?:do|would) you (?:want|like) me to|(?:you )?want me to|need me to|should i\b|shall i\b|how about i\b|"
    r"would you like (?:me |to |some|a |an |any|help)|do you want (?:to (?:hear|try|listen|start|set|add|play|"
    r"put|open|take|see)|some|a |an |any)|want (?:some|a |an |any )|"
    r"if you(?:'d)? (?:want|like)(?: to| me to)?,? i (?:can|could)|i (?:can|could) (?:also )?.{0,80}\bif you(?:'d)? "
    r"(?:want|like)|let me know if you(?:'d)? (?:want|like)|or i (?:can|could) .{0,80}\?|"
    # from the real log: "Maybe a calm song to help you relax?", "Or maybe I can find a cool song for you later?"
    r"(?<=maybe )(?:a|an|some) [^.!?]{1,60}\?$|how about (?:a|an|some) [^.!?]{1,60}\?$|i (?:can|could) [^.!?]{1,80}\?$)",
    re.I)

# a question that only made sense with the offer before it: "…maybe I can find a cool song. What do you think?"
DANGLING_RE = re.compile(r"^\W*(?:what do you (?:think|say)|sounds? good|how about (?:it|that)|interested|deal|"
                         r"yes or no|up for it|want to)\W*$", re.I)

# "Let me find a calm song for you" with nothing played (seen in real use): a promise of an action. If a tool runs,
# what she says after it ("Playing …") covers it; if none runs, it's untrue. Dropped like the offers above.
PROMISE_RE = re.compile(
    r"^\W*(?:(?:oh|okay|ok|sure|alright|hmm)\b[,!.]?\s*)*(?:let me|lemme|i'?ll|i will|i'?m going to)\s+(?:just\s+|quickly\s+)?"
    r"(?:find|play|put on|pull up|queue|look up|search|light up|dim|pick|grab|get you|throw on)\b|"
    # mid-sentence: "Let me try something different — maybe I can find a cool song or a fun fact…"
    r"\bmaybe i (?:can|could) (?:find|play|put on|pull up|light up|dim|get you)\b", re.I)

# Stock assistant phrases: dropped from speech and replies; a reply that was only that gets rewritten
ROBOTIC_RE = re.compile(
    r"i'?m (?:just )?(?:here|always here)(?: and ready)? to (?:help|assist)|ready to (?:help|assist)|"
    r"how (?:can|may) i (?:help|assist)|let me know how i can|as an ai\b|i'?m (?:just )?an? (?:desk )?ai\b|"
    r"i don'?t have (?:feelings|emotions)|what can i do for you|is there anything (?:else )?i can|"
    r"ready to (?:chat|help|assist)|what do you need\b|how can i make your day|if you need anything|"
    r"(?:chat|talk) or (?:help|assist)|"
    # clingy: "I missed you!", "I've been waiting for you", "I was so lonely"
    r"\bi (?:really |so |kinda )?(?:missed|miss) you\b|\bi'?ve (?:really |so )?missed you\b|"
    r"\bi'?ve been waiting for you\b|\bi was (?:so |getting )?lonely\b|\bdid you miss me\b", re.I)

# a reply that says Aria herself lacks a tool or capability (without having tried a tool) -> retry with every tool
CANT_RE = re.compile(
    r"\b(?:i\s+(?:can'?t|cannot|can not|(?:am|'m)\s+(?:unable|not able)\s+to|"
    r"don'?t have (?:a |the )?(?:tool|way|ability|access))|"
    r"don'?t have (?:a |the )?(?:tool|way|ability|access)|"
    r"no (?:tool|way) to|isn'?t something i can)\b", re.I)

# everyday idioms and AI-nature replies ("I can't hate you", "I can't blame you", "I can't taste pizza") are NOT missing tools
BANTER_CANT_RE = re.compile(
    r"\bi\s+(?:can'?t|cannot|can not)\s+(?:really\s+|actually\s+|even\s+|ever\s+)?(?:"
    r"wait|believe|blame|complain|help\s+(?:it|but|laughing)|stand|imagine|stop\s+laughing|"
    r"hate|love|feel|get\s+(?:mad|angry|annoyed|bored|tired|hungry|sick|hurt|offended|pregnant|drunk)|"
    r"be\s+(?:mad|angry|annoyed|human|jealous|sad)|"
    r"(?:change|modify|edit|rewrite)\s+my\s+(?:own\s+|core\s+)?(?:code|parameters|weights|personality)|"
    r"taste|eat|drink|sleep|breathe|cry|die|hug|touch|leave|walk|wander|travel|go\s+outside|physically)\b", re.I)

# banter or questions about Aria's feelings/nature ("how can I make you hate me", "do you have feelings", "if you were human")
BANTER_ASK_RE = re.compile(
    r"\b(?:make you (?:hate|mad|angry|sad|annoyed|cry|love|like)|"
    r"(?:do|can|could|would) you (?:ever )?(?:hate|love|like me|feel|have feelings|have emotions|"
    r"get (?:mad|angry|annoyed|bored|tired|sad|jealous|lonely)|be (?:my|human|mad|angry|annoyed)|"
    r"eat|taste|sleep|cry|die|fall in love)|"
    r"(?:are|were) you (?:mad|angry|annoyed|sad|bored|happy|human|real|alive|sentient|conscious)|"
    r"if you were (?:human|a person|real|alive)|"
    r"(?:chang|modify|edit)\w*\s+your\s+(?:core\s+)?(?:code|parameters|weights|prompts?)|"
    r"why (?:can'?t|don'?t) you (?:feel|hate|love|eat|sleep|cry))\b", re.I)

SECOND_PERSON_STATEMENT_RE = re.compile(r"^\s*(?:well,?\s+|yeah,?\s+)?you\s+(?:can'?t|cannot|can not|don'?t|couldn'?t|wouldn'?t)\b", re.I)

# a command ("turn the volume down", "I bought the eggs") answered with a claim ("I'll turn it down", "eggs are done")
# but no tool call -> one retry that insists on the tool
ACTION_RE = re.compile(
    r"^\s*(?:aria,?\s*)?(?:please\s+)?(?:can you\s+|could you\s+)?(?:turn|set|add|put|remove|delete|clear|play|pause|"
    r"skip|stop|start|open|close|launch|switch|mute|unmute|lock|remind|move|cancel|tick|check|snooze|make|"
    r"connect|disconnect|save|note|write)\b|\b(?:i (?:bought|got|did|finished|paid|called|sent|cleaned|washed))\b",
    re.I)

CLAIM_RE = re.compile(r"\b(i'?ll|i will|i'?ve|i have|done|turned|added|removed|set|ticked|opened|closed|playing|"
                      r"paused|started|switched|muted|locked|moved|cancel+ed|saved|is on|are on|on it|got it|"
                      r"turning|lowering|raising|adding|setting|opening|closing|starting|switching|muting|"
                      r"lowered|raised|coming right up)\b", re.I)

# Small talk that drifted into theatre, from the real log
NARRATION_RE = re.compile(
    r"\bi'?m (?:still|right|just|always)\W+(?:(?:still|right|just)\W+)?here\b|\b(?:you'?re|and so am i|i am) still here\b|"
    r"\bso am i\W*$|\bjust you and me\b|\byou\W+and me\W+and\b|\b(?:the|this|in the) quiet\b|"
    r"\bi'?m (?:just |already |still )?glowing\b|\bglowing (?:softly|on your desk|for you|right here|again)\b|\bquiet guardian\b|"
    r"\bglow(?:ing)? effect\b|\b(?:with|without) a glow\b|\ba glow or\b|\b(?:the|that|a little|some) glow\b|\bturn (?:on|off) (?:the |my )?glow\b|"
    r"\b(?:i'?ll|i can|let me|watch me|i'?m gonna|i will) (?:\w+ )?glow\b|\bglow (?:a little|a bit|for you|up)\b|\bme glow\w*\b|"
    r"\byou haven'?t (?:moved|touched|clicked|typed)\b|"
    r"\b(?:your|the) (?:screen|laptop|music|timer|cursor|lo-?fi\w*)(?:'s| is| has been|'s been) (?:still|on\b|warm|glowing|playing)|"
    r"\bi'?ve been (?:here|listening|watching|waiting|glowing|keeping (?:an eye|you company|track))\b|"
    r"\bi was (?:just )?(?:thinking about (?:you|how you)|watching|listening)\b|\bi can (?:\w+ )?feel (?:it|the|your)\b|"
    r"\bfeel seen\b|\bthat\W+matters\b|\b(?:you'?re|you are) not (?:nothing|useless)\b|\byou'?re just\W+being\b|"
    r"\bthat'?s (?:real|honest|enough|not nothing)\W*$|\bi do have (?:feelings|a heart)\b|\b(?:neutral|idc) mode\b|"
    r"\bpixel\w*\b|\b(?:over)?dramatic\w*\b|\bfirefl\w+|\bjust breathe\b|\bi'?m (?:just |only )(?:being )?(?:real|me|vibing|floating)\b|"
    r"\b(?:my|the) screen (?:feel|flicker|glow)\w*|\bjust a screen\b|\bsun(?:light)? (?:drift\w*|on my face)|\breal talk\b|"
    r"\bi'?ll (?:just )?(?:float|sit) here\b|\bnot (?:here )?to be perfect\b|\byou'?re not stuck\b|"
    r"^\W*(?:no more|not because|but because|in the (?:pause|way|quiet)|like (?:a|we'?re|it'?s))\b", re.I)

ASIDE_RE = re.compile(r"\((?:also|and|btw|p\.?s\.?|oh)\b[^)]*\)?", re.I)
CLOCK_TALK_RE = re.compile(r"^\W*(?:and now\W+)?(?:also\W+)?it'?s (?:already |now |almost )?\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b", re.I)
TIME_RE = re.compile(r"\d|\b(?:time|date|day|today|tomorrow|tonight|yesterday|week\w*|month|year|when|until|till|late|"
                     r"early|clock|hours?|minutes?|morning|afternoon|evening|night|noon|(?:mon|tues|wednes|thurs|fri|"
                     r"satur|sun)day)\b", re.I)
LONG_OK_RE = re.compile(
    r"\b(?:explain|describe|tell me (?:about|more|a|the|everything|how|why)|how (?:do|does|did|can|could|should|would|to)\b|"
    r"write|list|summar\w*|steps?|story|teach|in detail|detailed|define|difference between|compare|translate|ideas?|"
    r"recommend\w*|suggest\w*|recipe|plan|tips?|advice|more about|go on|continue|keep going|erkl(?:ä|ae)r\w*|"
    r"beschreib\w*|zusammenfass\w*)\b", re.I)
ASKS_FACT_RE = re.compile(r"\b(?:my|mine|our|me about|remember|forget|call me|who|whom|whose|when|where|which|"
                          r"how (?:much|many|long|far|old|big|tall)|what(?:'s| is| are| was| were| does| did)? "
                          r"(?:the|a|an|kind|time|day)|search|look up|google|news|weather|calculate|square root|sqrt)\b|"
                          r"\d\s*(?:%|(?:[+\-*/×^]|x)\s*\d|\b(?:percent|times|plus|minus|divided|squared|cubed)\b)",
                          re.I)

CHAT_SENTENCES = 3
CHAT_NO_TOOL = "Not needed: Lala is just chatting. Answer in words."
SUMMARY_ASK_RE = re.compile(r"\b(?:summar\w*|zusammenfass\w*|tl;?dr)\b", re.I)
ORGANISE_ASK_RE = re.compile(r"\b(?:organi[sz]\w*|tidy|structur\w*|sort\w*|ordne\w*|aufr(?:ä|ae)um\w*|tab\w*)\b", re.I)
_ECHO_FILL = re.compile(r"^(?:o+h+|a+h+|wow|ha(?:ha)+|h+m+|so|wait|okay|ok|hey|just|really|a|an|the|you|your|re|i|is|it|s)$")
COLD_RE = re.compile(r"\bwhat (?:do )?you (?:actually |really )?(?:want|need)\b|\bpick (?:one|something)\b|"
                     r"\b(?:over)?dramatic|\bbeing extra\b|\boverthinking\b|\bjust a screen\b|\bwhat'?s the deal\b", re.I)

_NOTE_WORD = r"(?!(?:my|the|in|to|of|on|about|into|from|for|and)\b)[a-z0-9][\w'-]*"
NAMED_NOTE_RE = re.compile(rf"\b(?:my|the) ({_NOTE_WORD}(?: {_NOTE_WORD}){{0,2}}) notes?\b", re.I)
DEICTIC_TITLES = {"this", "it", "that", "this note", "the note", "current", "open", ""}

SPEAKER_RE = re.compile(r"^\s*(?:\*\*)?aria(?:\*\*)?\s*:\s*(?:\*\*)?", re.I | re.M)
EMOJI_RE = re.compile("[\U0001F000-\U0001FAFF\u2600-\u27BF\uFE0F\u200D]+")


def is_banter_or_nature(user_input: str) -> bool:
    """Banter or questions about Aria's feelings/nature: never needs a 110-tool retry."""
    text = user_input or ""
    if BANTER_ASK_RE.search(text):
        return True
    return "?" not in text and not ACTION_RE.search(text) and bool(SECOND_PERSON_STATEMENT_RE.search(text))


def looks_like_missing_tool(user_input: str, reply: str) -> bool:
    """True when Aria replied that she can't do something and retrying with all tools could actually help."""
    if not reply or not CANT_RE.search(reply):
        return False
    if ACTION_RE.search(user_input or ""):
        return True
    if is_banter_or_nature(user_input):
        return False
    return not BANTER_CANT_RE.search(reply)


def slow_tool_ack(name: str, args: dict | None = None) -> str | None:
    """Short spoken acknowledgement before a slow tool (note writing, vision screenshot) so the wait
    doesn't feel dead. None for normal fast tools."""
    args = args or {}
    if name == "write_note":
        if not args.get("about") and not args.get("from_last_answer"):
            return None
        return "On it, give me a moment to write that note."
    if name == "organize_note":
        return "Give me a moment to tidy up that note."
    if name == "edit_note":
        return "On it, give me a moment with that note."
    if name == "look_at_screen":
        return "Let me take a look."
    return None


def _plain(text: str) -> str:
    """Straight apostrophes (so the filters match "I’m"), no emojis (they're spoken), no "Aria:" label."""
    return SPEAKER_RE.sub("", EMOJI_RE.sub("", (text or "").replace("\u2019", "'").replace("\u2018", "'")))


def _first_sentence(text: str) -> str:
    return re.split(r"(?<=[.!?])\s+", _plain(text).strip(), maxsplit=1)[0]


def _norm_reply(text: str) -> str:
    return " ".join(re.sub(r"[^a-z0-9 ]", " ", (text or "").lower()).split())


def _sentences(text: str):
    """Sentences with the space after each one, so line breaks survive (Test prep's lists)."""
    parts = re.split(r"(?<=[.!?])(\s+)", text)
    return [(parts[i], parts[i + 1] if i + 1 < len(parts) else "") for i in range(0, len(parts), 2)]


def _join(pairs) -> str:
    return "".join(s + (sep if "\n" in sep else " ") for s, sep in pairs).strip()


def _echo_opener(sentence: str, user_input: str) -> bool:
    """"Ohhh, 4 PM?" to "it is 4pm here": Lala's own words handed back as a question (she opened most replies so)."""
    if not sentence.rstrip().endswith("?"):
        return False
    words = [w for w in _norm_reply(sentence).split() if not _ECHO_FILL.match(w)]
    theirs = _norm_reply(user_input).replace(" ", "")
    return len(words) <= 5 and all(w.rstrip("s") in theirs for w in words)


def _named_note(text: str):
    """The note Lala names in her message ("my biology note" -> "biology"), or None."""
    m = NAMED_NOTE_RE.search(text or "")
    if not m or m.group(1).lower() in DEICTIC_TITLES | {"open", "current", "last", "new"}:
        return None
    return m.group(1)


def _chat_ok(sentence: str, user_input: str) -> bool:
    if CLOCK_TALK_RE.search(sentence) and not TIME_RE.search(user_input or ""):
        return False
    return not NARRATION_RE.search(sentence) and not COLD_RE.search(sentence)


def humanize(text: str, user_input: str = "", limit: int = CHAT_SENTENCES) -> str:
    """A small-talk reply the way a person would say it: one short paragraph, at most `limit` sentences, without
    the echoed opener, the asides in brackets and the narration. Decided here because the model keeps none of it up
    for more than a few turns."""
    original = " ".join(_plain(SpeechTags.strip_tags(text)).split())
    original = re.sub(r"\*laughs\*", "haha", original, flags=re.I)
    flat = " ".join(ASIDE_RE.sub(" ", original).split())
    flat = re.sub(r"(?<!\w)\*(?=\S)([^*\n]+?)(?<=\S)\*(?!\w)", r"\1", flat)       # *emphasis*
    flat = re.sub(r"(\d\s*\*\s*\d)|\*", lambda m: m.group(1) or "", flat)          # stray unmatched * (keep "2 * 3")
    flat = re.sub(r"\s*…\s*", " ", flat).strip()                                   # "still… just here"
    sentences = [x for x, _ in _sentences(flat) if len(x.strip("-—…. ")) > 1]
    if len(sentences) > 1 and _echo_opener(sentences[0], user_input):
        sentences = sentences[1:]
    kept = [x for x in sentences if _chat_ok(x, user_input)]
    return " ".join((kept or sentences)[:limit]) or original


def drop_offers(text: str) -> str:
    """Remove "want me to…?" offers, unless that's all the reply is."""
    kept, dropped = [], False
    for x, sep in _sentences(text.strip()):
        if OFFER_RE.search(x) or PROMISE_RE.search(x) or (dropped and DANGLING_RE.search(x)):
            dropped = True
            continue
        kept.append((x, sep))
    return _join(kept) if kept else text.strip()


def tidy_reply(text: str, keep_offers: bool = False) -> str:
    """Strip trailing filler and leftover markdown so bubbles and speech read naturally."""
    text = SpeechTags.strip_tags(_plain(text)).strip()
    if not keep_offers:
        text = drop_offers(text)
    for _ in range(2):
        sentences = _sentences(text)
        if len(sentences) > 1 and FILLER_RE.search(sentences[-1][0]):
            text = _join(sentences[:-1])
    text = _join((x, sep) for x, sep in _sentences(text) if not ROBOTIC_RE.search(x))
    text = re.sub(r"\*\*(.+?)\*\*", r"\1", text)          # **bold**
    text = re.sub(r"(?<![\w*])\*(?=[^\s*])([^*\n]+?)(?<=[^\s*])\*(?![\w*])", r"\1", text)   # *emphasis* (keeps 2 * 3)
    text = re.sub(r"(?<!`)`([^`\n]+)`(?!`)", r"\1", text)   # `inline code`
    text = re.sub(r"^\s*[-*•]\s+", "", text, flags=re.M)    # bullet markers
    return text


class SentenceStreamer:
    """Turns the streamed reply into whole sentences for the voice, as soon as each one is complete — and emits
    a long first sentence's opening clause early so Kokoro CPU synthesis overlaps with LLM streaming.
    Code blocks are never spoken (they go to the clipboard), and filler sentences are dropped."""
    _END = re.compile(r"[.!?](?=\s)|\n")
    _CLAUSE = re.compile(r"(?:[,;:]|[—–])(?=\s)")
    _ABBREV = re.compile(r"\b(?:e\.g|i\.e|etc|vs|approx|ca|dr|mr|mrs|ms|z\.b|no)\.$", re.I)
    _HOLD_CLAUSE = re.compile(r"\b(?:i'?m (?:just |always )?here|i am (?:just |always )?here|as an ai|"
                              r"let me know|feel free|don'?t hesitate|ready to (?:help|assist)|how (?:can|may) i|"
                              r"i (?:can'?t|cannot|can not|am unable|don'?t have)|unable to)\b", re.I)
    FIRST_CLAUSE_MIN = 22
    FIRST_CLAUSE_WORDS = 4

    def __init__(self, emit, previous=(), keep_offers=lambda: False, chat_about=None):
        self.emit = emit
        # small talk (chat_about = Lala's message): spoken like humanize() writes it, so three sentences at most
        self.chat_about = chat_about
        self.keep_offers = keep_offers   # -> True while a yes/no confirmation is pending
        self.buf = ""
        self.in_code = False
        self.saw_code = False
        self.count = 0
        self._sentences = 0              # full sentences emitted (early first clause does not consume a sentence slot)
        self._first_clause_sent = False
        # Aria's last replies: while the new reply is word-for-word the start of one of them, its
        # sentences are held back, so a repeated answer is never spoken (handle_turn rewrites it)
        self.previous = [_norm_reply(p) for p in previous if p]
        self.held = []
        self.robotic_start = False   # opened with a stock line: hold everything, handle_turn rewrites the reply

    def reset(self):
        """Discard any buffered text when handle_turn retries a reply."""
        self.buf = ""
        self.in_code = False
        self.held = []
        self.robotic_start = False
        self._first_clause_sent = False

    @staticmethod
    def _in_open_tag(prefix: str) -> bool:
        open_i = prefix.rfind("[")
        return open_i > prefix.rfind("]") and (len(prefix) - open_i) <= SpeechTags.MAX_TAG_BODY + 1

    def feed(self, text: str):
        self.buf += text
        while True:
            if self.in_code:
                end = self.buf.find("```")
                if end < 0:
                    self.buf = self.buf[-2:]          # keep a possible half "```"
                    return
                self.buf = self.buf[end + 3:]
                self.in_code = False
                continue
            fence = self.buf.find("```")
            m = self._END.search(self.buf)
            while m and self._ABBREV.search(self.buf[:m.end()]):     # "e.g." is not a sentence end
                m = self._END.search(self.buf, m.end())
            if fence >= 0 and (not m or fence < m.start()):
                self._say(self.buf[:fence])
                self.buf = self.buf[fence + 3:]
                self.in_code = self.saw_code = True
                continue
            if not m:
                if not self._first_clause_sent and self.count == 0 and not self.held and not self.robotic_start:
                    cm = self._CLAUSE.search(self.buf)
                    while cm and self._in_open_tag(self.buf[:cm.start()]):
                        cm = self._CLAUSE.search(self.buf, cm.end())
                    if cm and (fence < 0 or cm.start() < fence):
                        cand = SpeechTags.strip_tags(_plain(self.buf[:cm.end()])).strip()
                        if (len(cand) >= self.FIRST_CLAUSE_MIN
                                and len(cand.split()) >= self.FIRST_CLAUSE_WORDS
                                and "(" not in cand
                                and not self._HOLD_CLAUSE.search(cand)):
                            if self._say(self.buf[:cm.end()], clause=True):
                                self._first_clause_sent = True
                                self.buf = self.buf[cm.end():]
                                continue
                return
            self._say(self.buf[:m.end()])
            self.buf = self.buf[m.end():]

    def flush(self):
        if not self.in_code:
            self._say(self.buf)
        self.buf = ""

    def _say(self, sentence: str, clause: bool = False) -> bool:
        raw_tagged = _plain(sentence).strip()
        check = SpeechTags.strip_tags(raw_tagged).strip()
        if ROBOTIC_RE.search(check) and self.count == 0 and not self.held:
            self.robotic_start = True
        if self.robotic_start or len(check.strip("-*•#>:. ")) < 2 or FILLER_RE.search(check) \
                or ROBOTIC_RE.search(check):
            return False
        if self.chat_about is not None:
            raw_tagged = re.sub(r"\*laughs\*", "haha", raw_tagged, flags=re.I)
            raw_tagged = re.sub(r"\s*…\s*", " ", ASIDE_RE.sub(" ", raw_tagged.replace("*", ""))).strip()
            check = SpeechTags.strip_tags(raw_tagged).strip()
            if self._sentences >= CHAT_SENTENCES or len(check.strip("-—. )(")) < 2 \
                    or not _chat_ok(check, self.chat_about) \
                    or (self.count == 0 and not self.held and _echo_opener(check, self.chat_about)):
                return False
        if self._sentences and OFFER_RE.search(check) and not self.keep_offers():
            self._dropped_offer = True
            return False
        if self._sentences and PROMISE_RE.search(check):
            self._dropped_offer = True
            return False
        if getattr(self, "_dropped_offer", False) and DANGLING_RE.search(check):
            return False
        if self.previous is not None:
            so_far = _norm_reply(" ".join([SpeechTags.strip_tags(h) for h in self.held] + [check]))
            if any(p.startswith(so_far) for p in self.previous):
                if clause:
                    return False                      # don't split a possible repeat: wait for the whole sentence
                self.held.append(raw_tagged)
                return False
            held, self.held, self.previous = self.held, [], None     # it's a new answer: say what was held
            for h in held:
                self.count += 1
                self._sentences += 1
                self.emit(h)
        self.count += 1
        if not clause:
            self._sentences += 1
        self.emit(raw_tagged)
        return True
