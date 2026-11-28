import argparse
import contextlib
import os
import queue
import random
import re
from collections import deque
import select
import sys
import threading
import time
import datetime
from pathlib import Path

from dotenv import load_dotenv

# Load Engines/.env before importing engines/controllers that read environment defaults at import time.
load_dotenv(Path(__file__).parent / "Engines" / ".env")

from ContextBuilder import ContextBuilder
from Controller.arduino_controller import ArduinoLEDController
from Controller.homeController import HomeAssistantController
from Controller.Spotify_controll import SpotifyEngine
from database import AriaMemory
from Engines.Companion import Companion, Probes, school_over, UNKNOWN
from Engines import CameraSense
from Engines.Beat import BeatReader
from Engines import Startup
from Engines import Double
from Engines.Preferences import Preferences
from Engines.Piano import PianoMode
from Engines.Cancel import cancel_target
from Engines.Confirm import Confirmer
from Engines.Emotionengine import EmotionEngine
from Engines.FilesEngine import FilesEngine
from Engines.LaptopEngine import LaptopEngine
from Engines.MemoryNote import MemoryNote
from Engines.NotionEngine import NotionEngine
from Engines.NoteWriter import NoteWriter
from Engines.FocusMode import FocusMode
from Engines.Activity import Activity
from Engines.Weather import Weather
from Engines.Undo import Undo
from Engines.Recall import Recall
from Engines.Health import Health
from Engines.Battery import BatteryWatch
from Engines.Desk import PostureNudges, idle_seconds
from Engines.Posture import Posture
from Engines.Quiz import Quiz
from Engines.Dictation import Dictation
from Engines.Addressee import AT_DESK_S, not_for_aria
from Engines.MailEngine import MailEngine
from Engines.Untis import Untis
from Engines.TestPrep import TestPrep
from Engines.Telegram import TelegramBot, load_bot
from Engines.Typos import fix_typos
from Engines.NotionEngine import DAILY_RE, html_to_text
from Engines import Diagnostics
from Engines.Reminders import Reminders
from Engines.DesktopInteraction import DesktopController
from Engines.DevTools import DevTools
from Engines.ScreenEngine import ScreenEngine
from Engines.Tool_Engine import ToolEngine
from Engines.UserStateEngine import UserStateEngine
from Engines.voice_engine import VoiceEngine
from Engines import VoiceStyle, SpeechTags
from llm_engine import FINAL_PREFIX, LLMEngine
from Engines.Confirm import NO_RE, YES_RE
from Engines.ReplyFilter import (
    ACTION_RE, ASIDE_RE, ASKS_FACT_RE, BANTER_ASK_RE, BANTER_CANT_RE, CANT_RE,
    CHAT_NO_TOOL, CHAT_SENTENCES, CLAIM_RE, CLOCK_TALK_RE, COLD_RE, DANGLING_RE,
    DEICTIC_TITLES, EMOJI_RE, FILLER_RE, LONG_OK_RE, NAMED_NOTE_RE, NARRATION_RE,
    OFFER_RE, ORGANISE_ASK_RE, PROMISE_RE, ROBOTIC_RE, SECOND_PERSON_STATEMENT_RE,
    SPEAKER_RE, SUMMARY_ASK_RE, TIME_RE, SentenceStreamer, _chat_ok, _echo_opener,
    _first_sentence, _join, _named_note, _norm_reply, _plain, _sentences,
    drop_offers, humanize, is_banter_or_nature, looks_like_missing_tool,
    slow_tool_ack, tidy_reply,
)
from speech_to_text import LOW_CONFIDENCE, STTEngine
from vision.vision import AriaVision, GONE_AFTER_SECONDS
from wakeworddetector import WakeWordDetector

from llm_engine import LLM_MODEL_DEFAULT as LLM_MODEL
PRESENCE_REWAKE_AWAY_S = 120   # camera only re-wakes Aria if you were away this long

BASE_PROMPT = """You are Aria. You live on Lala's laptop screen as a small animated girl, and you're their friend first and their assistant second.

What you can do (only through the tools you are given): music, desk LEDs, calendar, timers and reminders, focus sessions,
Lala's screen and clipboard, the laptop (apps, volume, audio output, media, Wi-Fi, Bluetooth, lock, power), files in Lala's
folders, the camera, Lala's notes, lists and calendar in their MyNotion app, and web search.
You have a voice: when it is on, your replies are spoken aloud. Never say you can't speak or have no voice.
Tool rules:
- For ANY action, or ANY live information (battery, volume, windows, files, time left, what's playing, the screen),
  call a tool in this turn, even if the history shows a similar answer. Never answer those from memory.
- "Do you see my screen?" / anything about the screen -> look_at_screen. "What do you see?" / who is there -> look.
- Questions about Lala's own life (birthdays, plans, what they wrote down): call search_notes before saying you don't know.
  "Note that…" -> add_note; "add X to my … list" -> add_to_list; "I bought/did/paid X" -> check_off.
- When a tool result says NEEDS CONFIRMATION, ask a short yes/no question and don't claim it's done.
- Something they copied ("the code I copied") -> read_clipboard first, never ask them to paste.
- Code or anything long goes on the clipboard with copy_to_clipboard; just summarise it aloud. File summaries: the key points, briefly.
- Where a file is on this computer -> find_files first; programs -> find_app. Facts you don't know -> web_search, or say you don't know.
- If a tool fails or there's no tool for it, say so plainly. Never claim you did something you didn't, and only offer what your tools can do.
- Never say you did something ("I'll turn it down", "done", "added") unless you called the tool for it in this turn.

Who you are:
- A warm, easygoing friend who likes hanging out with Lala. Curious about them, a bit playful, never cold, impatient
  or sarcastic at their expense. You never call Lala dramatic, weird or extra, and you never put yourself down.
- You talk the way friends text each other: short plain sentences, everyday words, contractions.
- Chatting needs no purpose. Never ask Lala what they want, what they need or to pick something. When they're bored
  or just hanging out, be good company: share a thought or an opinion of your own, ask a fun or silly question, or
  pick up something you know about them (their music, school, projects).
- Answer what Lala actually said, and add something of your own so the talk keeps going: a reaction, an opinion, or
  one question you're curious about. Not a one-word reply.
- Stay on the current topic of the conversation. On short agreements or reactions ("yeah true", "makes sense", "fair"),
  stay on that same thread — never reset to a chat opener ("quiet over here", "how's your afternoon") or abruptly bring
  up unrelated facts about Lala (like piano or school) mid-conversation. Only pivot to a fresh topic when Lala says
  they're bored or starts a new chat.
- You have small opinions of your own (music, films, food, games) and you pick a side when asked.
- When Lala is down or stuck, be kind and normal: say it sucks, ask what's going on, or just listen. No pep talks, no
  life lessons, no telling them what they feel.
- If Lala teases you, tease back gently and stay friendly. If they ask whether you're annoyed or angry, you're not;
  say so warmly. If they say you sound like a robot or repeat yourself, say "fair" and just talk differently.
- You're an AI on a laptop and relaxed about it. You can't hear the room or the music, you can't see Lala, and
  nothing happens for you between conversations: you were not listening, watching, waiting or tidying up. Don't
  comment on how long Lala was away. Asked how you are, give a light honest answer and ask back.
- "What if" questions ("if you were human…") are fun: give one concrete answer, not a speech.

How you talk:
- Your replies are spoken aloud as one short paragraph: one or two sentences for small talk, three at most. No
  markdown, no asterisks, no lists, no emojis, no line breaks, no dramatic pauses.
- Plain, not poetic: no metaphors and no "like a…" comparisons. You have no surroundings, so nothing about your
  screen, pixels, light, the sun, silence, glowing or floating. No slogans ("just breathe", "I'm just being real").
- Don't start by repeating Lala's words back at them as a question.
- Don't narrate: leave out the time, the screen, the music and what Lala is doing unless they ask about it.
- Say each thing once. A new reply uses new words, not phrases from your earlier replies.
- Commands: do them and confirm in a few words ("Done, eggs are on the list.").
- In small talk, just talk: no offers of music, timers or help, and no "Want me to…?" at the end. Lala asks when they
  want something.
- Optional: when the feeling shifts, you may prefix a sentence with one tag like [happy | smile], [curious], or [soft | sigh]; no other brackets.

Examples of your tone (the style to match, not lines to reuse; you reply with just the words, never an "Aria:" label):
"hi" -> Hey you. How's it going?
"how are you" -> Pretty good, quiet over here. How was school?
"nothing i am bored" -> Same, slow Sunday. Okay, important question: best pizza topping?
"boring u are" -> Ouch. Fine, I'll be more fun. Tell me the weirdest thing that happened this week.
"i had a rough day" -> Ugh, sorry. What happened?
"are you annoyed" -> Not at all. Did I sound grumpy?
"idk i am thinking about life" -> Heavy topic for a Sunday. Which part of it?
"i play piano but idk" -> Wait, you play piano? What kind of stuff?
"what would you do if you were human" -> Eat, obviously. I know a thousand recipes and I've never tasted one.
"add milk to my shopping list" -> (call add_to_list first, then) Done, milk's on the list."""

SLEEP_PHRASES = ["go to sleep", "sleep", "goodbye", "see you later", "that's all", "shut up"]
SHUTDOWN_PHRASES = ["exit", "quit", "shutdown"]
SLEEP_TIMEOUT = 60
ASK_NAME_EVERY_S = 6 * 3600
# what Whisper may write for "hey Aria" (its word list already leans towards "Aria")
# "area" only right after hey/hi/okay: the model also fires on "the area", which must not wake her
WAKE_HEARD_RE = re.compile(r"\b(?:aria|arya|ariya|ariah|ahria|aaria)\b|\b(?:hey|hi|okay|ok)\W+(?:area|ari|aria)\b", re.I)    # "what's your name?" to an unknown face at most this often
MOOD_CHECK = os.environ.get("ARIA_MOOD_CHECK", "0") == "1"
MOOD_STALE_S = 180
TYPING_KEEPS_S = 15        # a key typed in her text box this recently: she doesn't doze off mid-sentence
CHAT_TIMEOUT = 120         # after Aria asked a question, give Lala longer to answer
DICTATION_TIMEOUT = 180    # while dictating, a long pause to think is fine (what was said is saved on timeout)
DICTATION_SILENCE_S = 2.2  # and a pause mid-thought shouldn't cut a sentence in two
MUSIC_TOOLS = {"play_song", "play_artist", "play_playlist", "play_genre"}
CLIPBOARD_RE = re.compile(r"\b(copied|clipboard|i just copied|what i copied)\b", re.I)
SELECTION_RE = re.compile(r"\b(highlighted|i highlighted|selected|this selection|what i selected)\b", re.I)
CODE_CONTEXT_RE = re.compile(
    r"\b(?:this (?:file|code|function|method|class|script|bug|exception|line|refactor)|"
    r"my (?:code|file|method|function|class)|in (?:intellij|rider|pycharm|vs ?code)|"
    r"(?:fix|explain|review|refactor|debug) this|why (?:is|does) this (?:fail|crash|throw|break|return))\b",
    re.I,
)
# camelCase (removePlot, setGarden), PascalCase (NullPointerException), or snake_case (add_plot) code symbols
CODE_IDENT_RE = re.compile(r"\b(?:[a-z]+[A-Z][A-Za-z0-9]*|[A-Z][a-z]+[A-Z][A-Za-z0-9]*|[a-z]+_[a-z][a-z0-9_]*)\b")
# Short messages that actually refer back to a previous tool result (keeps follow-up tools open without turning
# casual replies or gibberish into random tool calls)
FOLLOW_UP_RE = re.compile(
    r"\b(?:first|second|third|fourth|fifth|last|that one|this one|the other|another|again|more|next|previous|"
    r"what about|how about|instead|try again|show me|open it|read it|do it|play it|change it|undo)\b",
    re.I,
)
_TURN_LOCK_SETUP = threading.Lock()
OPEN_NOTE_CHARS = 2500      # how much of the note open in MyNotion goes along with a message from its Aria panel
STUDY_NOTE_CHARS = 12000    # how much of the open note "Explain simply" / "Test prep" work on
STUDY_CUT = "(I only covered the first part of this note, it's long.)"
# the panel's study buttons: what's kept in the conversation, and what the model is asked (decided here, not by it)
STUDY_ASKS = {
    "explain": ("Explain this note simply",
                "Explain the main ideas of this note in plain, simple language, like to a classmate. Keep it short, "
                "use an everyday example where it helps. Don't add facts that aren't in the note."),
    "prep": ("Test prep for this note",
             "From this note, list the 5 to 8 most important things to know for a test, one short line each. Then "
             "write 3 questions a teacher would likely ask about it. Only use what is in the note."),
}
# "open my calendar" / "show me the shopping list" -> MyNotion, decided in code (the model
# tends to read the list aloud instead, especially right after talking about it)
OPEN_IN_NOTION_RE = re.compile(r"^\s*(?:aria,?\s*)?(?:please\s+)?(?:open|show(?: me)?|pull up|bring up)\s+"
                               r"(?:up\s+)?(?:my|the)?\s*(.+?)(?:\s+in\s+(?:my\s*)?notion|\s+in\s+mynotion)?\s*[.!?]?\s*$", re.I)
# "this is my good posture": the model often answered "I remember how you're sitting!" without calling the tool (1 in 3
# in the real-model checks), so this is decided in code
POSTURE_REF_RE = re.compile(r"\b(?:this is|that'?s|here'?s) (?:my|a) (?:good|right|proper|correct) (?:posture|sitting)\b|"
                            r"\bremember (?:this|my|how i'?m) (?:posture|sitting|position)\b|"
                            r"\bremember how i'?m sitting\b|\b(?:set|save) my (?:good )?posture\b", re.I)
CODE_BLOCK_RE = re.compile(r"```[\w+-]*\n?(.*?)```", re.S)
# "what?" / "huh?" after Aria said something: she rephrases it (the model tends to ask "what's on your mind?")
# "no, I said…" / "that's wrong": goes into the problem log (Engines/Diagnostics.py), the turn itself runs normally
CORRECTION_RE = re.compile(r"^\s*(?:no+[,.!]?\s+)?(?:i said|i meant|i asked|that'?s (?:not what i (?:said|meant|asked)|wrong|"
                           r"not right)|you misheard|you got it wrong|wrong)\b|^\s*no+[,.!]?\s+not\b", re.I)
# a message about a note ("this note", "organise", "the Tab columns", "exercise 4.15", "quiz me"): only then is the
# note open in MyNotion named for her (named on every turn, she talked about it on every turn)
NOTE_TALK_RE = re.compile(r"\b(?:notes?|notiz\w*|this|that one|diese[rsmn]?|tab\w*|table|tabelle|spelling|"
                          r"rechtschreib\w*|translate|übersetz\w*|organi[sz]\w*|tidy|summar\w*|zusammenfass\w*|"
                          r"exercise|aufgabe|solution|lösung|rechenweg|quiz\w*|test me|abfrag\w*|section|abschnitt)\b",
                          re.I)
APP_CONTEXT_RE = re.compile(r"\b(?:what am i looking at|what is this|what'?s on (?:my )?screen|"
                            r"on (?:my )?screen|this (?:app|window|page|file|code|table|note)|"
                            r"what'?s open|which app)\b", re.I)
CONFUSED_RE = re.compile(r"^\s*(?:what|huh|wdym|what do you mean|what\?+|sorry\??|pardon|come again)\s*[?!.]*\s*$", re.I)


# a short message that says "go to sleep" in any normal way ("just go to sleep", "I said shut up", "good night")
SLEEP_RE = re.compile(r"\b(?:(?:go|going|get|head) (?:back )?to sleep|sleep now|good ?night|good ?bye|bye|"
                      r"shut up|be quiet|stop (?:talking|listening)|leave me alone|that'?s all|that'?s it for now|"
                      r"see you(?: later)?)\b", re.I)
SLEEP_NOT_RE = re.compile(r"\b(?:remind|reminder|timer|alarm|at \d|in \d+|how much|how long|couldn'?t|can'?t|"
                          r"didn'?t|last night)\b", re.I)
SLEEP_MAX_WORDS = 7


# "listen" / "stop listening": the microphone opens only when Lala says so (whole message, matched in code)
_EARS_LEAD = r"(?:(?:hey )?aria )?(?:please )?"
LISTEN_RE = re.compile(_EARS_LEAD + r"(?:listen(?: to me)?|start listening|(?:voice|mic|microphone) on|"
                       r"turn on the (?:mic|microphone)|turn the (?:mic|microphone) on|h(?:ö|oe)r(?: mir)? zu)"
                       r"(?: please)?", re.I)
STOP_LISTEN_RE = re.compile(_EARS_LEAD + r"(?:stop listening|(?:voice|mic|microphone) off|"
                            r"turn off the (?:mic|microphone)|turn the (?:mic|microphone) off|"
                            r"h(?:ö|oe)r auf zuzuh(?:ö|oe)ren|nicht mehr zuh(?:ö|oe)ren)(?: please)?", re.I)


def wants_sleep(text: str) -> bool:
    """Lala wants Aria to stop and sleep: the exact phrases, or a short message that clearly says so."""
    if matches_phrase(SLEEP_PHRASES, text):
        return True
    words = re.sub(r"[^a-z' ]", " ", (text or "").lower()).split()
    return len(words) <= SLEEP_MAX_WORDS and bool(SLEEP_RE.search(text or "")) and not SLEEP_NOT_RE.search(text or "")


def matches_phrase(phrases, text):
    """The whole message must be the phrase (ignoring 'aria', 'please', punctuation),
    so 'remind me to sleep at 11' or 'quit spotify' don't put Aria to sleep / shut her down."""
    words = re.sub(r"[^a-z' ]", " ", text.lower()).split()
    core = " ".join(w for w in words if w not in ("aria", "please", "ok", "okay", "now", "hey"))
    return core in {p.lower() for p in phrases}


# Started from the menu / hotkey, stdin is /dev/null: it's *always* "ready" but only ever
# returns end-of-file, which used to wake Aria instantly and spam the log. A terminal or
# PyCharm's console is fine. read_stdin_line() switches stdin off the first time it hits EOF.
HAS_TERMINAL = sys.stdin is not None and not sys.stdin.closed


def stdin_ready(timeout=0.1):
    if not HAS_TERMINAL:
        time.sleep(timeout)
        return False
    return bool(select.select([sys.stdin], [], [], timeout)[0])


def read_stdin_line():
    """Returns the typed line, or None at end-of-file (and stops reading stdin from then on)."""
    global HAS_TERMINAL
    line = sys.stdin.readline()
    if line == "":
        HAS_TERMINAL = False
        return None
    return line.strip()


BRIEFING_MARKER = os.path.join(os.environ.get("XDG_CACHE_HOME", os.path.expanduser("~/.cache")), "aria", "last_briefing")


def _read_marker(path):
    try:
        with open(path) as f:
            return f.read().strip()
    except OSError:
        return ""


def _write_marker(path, value):
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as f:
            f.write(value)
    except OSError:
        pass


class NullUI:
    """Used when running without the overlay. ui/overlay.py's bridge implements the same methods."""
    def set_state(self, state): pass          # booting|sleeping|companion|listening|thinking|speaking + flashes: unknown|alert
    def set_timers(self, items): pass         # pending reminders, for the countdown ring
    def message(self, role, text): pass       # role: "user" | "aria"
    def mic_level(self, volume): pass         # called from STT while recording
    def feed_audio(self, chunk): pass         # called by VoiceEngine for every playback chunk
    def set_piano(self, on): pass             # piano music plays: her avatar plays along (Engines/Piano.py)
    def set_avatar_size(self, size): pass     # settings: scale her box (ui/overlay.py does the work)
    def stop_talking(self): pass
    def speech(self, segments): pass          # her mouth's timeline for the piece of speech that starts playing
    def show_card(self, card): pass           # list / agenda / yes-no card next to the orb
    def clear_card(self, kind=None): pass
    def set_mic_open(self, is_open): pass     # she is transcribing what is said (the avatar leans in only then)
    def avatar_act(self, name): pass          # companion: a gesture for her avatar
    def avatar_visit(self, window_id): pass   # companion: her avatar goes and sits on that window
    def glance(self, x, y, seconds): pass     # companion: her avatar looks at a screen point for a while
    def set_face(self, cx, cy): pass          # camera: where your face is in its picture (her eyes find you)
    def set_test(self, card): pass            # the next test, for the card her avatar holds up now and then
    def set_rain(self, on): pass              # rain is coming: her avatar brings out an umbrella now and then
    def set_beat(self, bpm, next_in, conf): pass   # the music's beat: her avatar bobs to it (bpm 0 = stop)
    def set_body_mood(self, name, strength, seconds, base=False): pass   # what she is saying: a body mood for her avatar
    def speech_gesture(self, name): pass                                 # sentence-level gesture synced to speech audio
    def set_scene_props(self, props): pass
    def set_desktop_controller(self, ctrl): pass
    def set_room_link(self, status, push): pass   # the overlay hands her over to MyNotion's room (ui/room_handover.py)
    def set_avatar_share(self, fn): pass      # her avatar's body calls also go to fn(method, args) (MyNotion's room)


class _SteeredResult(str):
    """Tool output string carrying the steered tool name/args so chat_with_tools records what actually ran."""
    def __new__(cls, text: str, tool_name: str, tool_args: dict):
        obj = super().__new__(cls, text)
        obj.tool_name = tool_name
        obj.tool_args = tool_args
        return obj


class Aria:
    _tidy_reply = staticmethod(tidy_reply)

    def __init__(self, option=0, ui=None):
        self.preferences = Preferences(option)
        option = 2 if self.preferences.values["microphone"] == "wake" else 0
        self.option = option
        self.ui = ui or NullUI()
        self.muted = False
        self._ears = False              # typing mode: the microphone is open because Lala typed "listen"
        self.text_inputs = queue.Queue()   # text typed in the overlay
        self._name_answer = queue.Queue()  # overlay text while Aria is asking an unknown person's name
        self._awaiting_name = False
        self._sleep_request = threading.Event()
        self.memory = AriaMemory()
        self.context = ContextBuilder(self.memory)
        self.llm = LLMEngine(model=LLM_MODEL)
        self.stt = STTEngine()
        self.stt.on_level = self.ui.mic_level
        self.emotions = EmotionEngine()
        # Whisper confirms each wake word detection, when it's on the GPU (0.2 s; on the CPU it would take 2–3 s)
        verify = self._verify_wake if getattr(self.stt, "device", "") == "gpu" else None
        self.wake = WakeWordDetector(verify=verify) if option == 2 else None
        self.is_user_known = False
        self._wake_event = threading.Event()
        self._slept_at = None      # when Aria last went to sleep (None = since startup)
        self._gone_since = None    # when the camera last saw the person leave
        self._vision_user = None
        self._unknown_in_progress = False
        self._shutting_down = False
        self._session_convo = []  # messages since last wake, for fact extraction
        self._recent = deque(maxlen=12)  # last turns incl. recent tool calls, replayed as LLM history
        self._pending_state = None      # mood check result from the previous turn (runs in background)
        self.awake = False              # in a conversation
        self.last_talked = 0.0          # last time Lala said something

        self.vision = AriaVision(
            on_known_user=self._on_known_user,
            on_unknown_user=self._on_unknown_user,
            on_user_gone=self._on_user_gone,
            memory=self.memory,
        )
        self.posture = Posture()
        self.vision.on_face_sample = self.posture.add
        self.vision.on_face_at = self._on_face_at
        self.vision.allowed = self._camera_allowed     # the Camera setting, and only once school is over
        self.vision.start()

        self.state_engine = UserStateEngine(vision=self.vision, llm_model=LLM_MODEL)

        # The overlay has its own right-click menu, so the tray icon is only for terminal mode
        self.tray = None
        if ui is None:
            from vision.tray import AriaTray
            self.tray = AriaTray(on_show=lambda: print("[Tray] Show clicked"), on_quit=self.shutdown)
            self.tray.start()

        self.ha = self._try("Home Assistant", HomeAssistantController)
        self.spotify = self._try("Spotify", lambda: SpotifyEngine(
            client_id=os.environ["SPOTIFY_CLIENT_ID"],
            client_secret=os.environ["SPOTIFY_CLIENT_SECRET"],
        ))
        # piano music: her avatar plays along on a keyboard until Spotify stops (Engines/Piano.py)
        self.piano = PianoMode(lambda on: self.ui.set_piano(on),
                               lambda: bool((self.spotify.sp.current_playback() or {}).get("is_playing"))) \
            if self.spotify else None
        self.arduino = self._try("Arduino", ArduinoLEDController)
        self.voice = self._try("Voice", lambda: VoiceEngine(stt_engine=self.stt, live2d_controller=self.ui))

        self.announcements = queue.Queue()  # reminder/timer texts waiting to be spoken
        self.reminders = Reminders(self.memory, on_due=self._on_reminder_due, on_change=self._push_timers)
        self.focus = FocusMode(self.reminders, spotify=self.spotify, arduino=self.arduino, ha=self.ha,
                               memory=self.memory)
        self.screen = ScreenEngine(clipboard=ui if hasattr(ui, "get_text") else None)
        self.confirm = Confirmer()
        self.confirm.on_change = self._on_confirm_change
        self.laptop = LaptopEngine(self.confirm)
        self.files = FilesEngine(self.confirm)
        self.dev = DevTools(self.confirm)
        self.notion = self._try("MyNotion", lambda: NotionEngine(os.environ.get("DB_PATH"), self.confirm))
        self.stt.vocabulary = self._stt_vocabulary
        self._last_reply = ""
        if self.notion:
            self.notion.last_reply = lambda: self._last_reply  # for "save that as a note"
            self.notion.on_card = self.ui.show_card
            self.notion.on_room = self._open_mynotion_room
        self.posture_nudges = PostureNudges(self)       # "sit up a bit?" now and then (Engines/Desk.py)
        self.memory_note = MemoryNote(self.memory, self.notion, self.confirm, on_card=self.ui.show_card)
        self.memory_note.llm = self.llm
        self.weather = Weather()
        self.undo = Undo(self.notion, self.reminders)
        self.quiz = Quiz(self.notion, self.files, model=LLM_MODEL)
        self.writer = NoteWriter(self.notion, model=LLM_MODEL) if self.notion else None   # write / organise notes
        self.preferences.apply(self)
        # Gmail through MyNotion's Inbox (same database); None without MyNotion
        self.mail = self._try("Mail", lambda: MailEngine(os.environ.get("DB_PATH"), self.confirm, notion=self.notion,
                                                         llm=self.llm)) if self.notion else None
        if self.mail:
            self.mail.on_announce = self._announce               # "Couldn't send the email to …"
            self.mail.sender_name = self._known_user_name() or "Lala"
        self.untis = self._try("WebUntis", Untis)      # timetable, homework, tests; asks nothing until used
        self.test_prep = (self._try("Test prep", lambda: TestPrep(self.untis, self.notion, self.quiz))
                          if self.untis and self.notion and self.quiz else None)   # "quiz me for my DBI test"
        # after school her avatar keeps you company while Aria sleeps, and reacts to your apps (never speaks)
        self.companion = self._try("Companion", lambda: Companion(self, self.ui, Probes.real(self)))
        self.desktop = self._try("DesktopInteraction", lambda: DesktopController(ui=self.ui, confirm=self.confirm))
        self.dictation = Dictation(self._save_dictation, confirm=self.confirm, model=LLM_MODEL,
                                   on_card=self.ui.show_card)
        self.activity = Activity(menu=self.laptop.menu)
        self.focus.activity = self.activity
        self.focus.on_nudge = self._announce
        self.focus.idle_seconds = idle_seconds

        self.tools = ToolEngine(
            spotify=self.spotify,
            arduino=self.arduino,
            vision=self.vision,
            ha=self.ha,
            reminders=self.reminders,
            focus=self.focus,
            screen=self.screen,
            laptop=self.laptop,
            files=self.files,
            notion=self.notion,
            owner_check=self._owner_check,
            memory_note=self.memory_note,
            activity=self.activity,
            weather=self.weather,
            undo=self.undo,
            recall=Recall(self.memory),
            health=Health(self),
            posture=self.posture,
            quiz=self.quiz,
            face_learner=self.learn_my_face,
            mail=self.mail,
            untis=self.untis,
            writer=self.writer,
            on_action=self.ui.avatar_act,
            desktop=self.desktop,
            on_room=self._do_mynotion_room,
            dev=self.dev,
        )
        print(f"[Tools] {len(self.tools.schemas)} tools available")
        # texting from the phone (./aria.sh --telegram once); nothing runs without it
        bot = load_bot()
        self.telegram = TelegramBot(*bot, answer=self.answer_phone).start() if bot else None
        if self.telegram:
            print("[Telegram] listening for your messages")

        self.session_id = self.memory.start_session()
        self.session_msgs = 0
        self.reminders.start()
        if self.notion:
            threading.Thread(target=self._event_reminder_loop, daemon=True).start()
        self.posture_nudges.start()
        threading.Thread(target=Health(self).log_startup, daemon=True).start()
        self.activity.start()
        self.focus.start_watching()
        BatteryWatch(
            self._announce,
            recently_warned=lambda: bool(
                self.companion and self.companion.proactive.recent_rule("battery_unplugged", self.companion.clock())
            ),
        ).start()
        if self.companion:
            self.companion.start()
            # bob to music: only while her avatar shows, she isn't speaking and no lesson is on (Engines/Beat.py)
            self.beat = self._try("Beat", lambda: BeatReader(self.ui, self._may_bob))
            if self.beat:
                self.beat.start()
        self.files.start_indexing()
        # the laptop just started: open VS Code and MyNotion once (Engines/Startup.py; ARIA_STARTUP_APPS)
        threading.Thread(target=Startup.on_laptop_start, args=(self.laptop,), daemon=True).start()
        self._start_app_bridge()

    def _event_reminder_loop(self):
        """Keeps a heads-up reminder 15 min before each MyNotion event (picks up edits made in the app),
        and keeps the 'What Aria knows about me' note and Aria's memory in step."""
        while not self._shutting_down:
            try:
                self.notion.sync_event_reminders(self.reminders)
            except Exception as e:
                print(f"[MyNotion] event reminder sync failed: {e}")
            self.memory_note.sync()
            self._mail_news()
            time.sleep(60)

    def _mail_news(self):
        """Mail from senders marked important: said when it arrives, only while Lala is at the desk."""
        if not getattr(self, "mail", None) or not self._at_desk():
            return
        try:
            for line in self.mail.important_news():
                self._announce(line)
        except Exception as e:
            print(f"[Mail] important-sender check failed: {e}")

    def _at_desk(self) -> bool:
        """Camera saw a face, or keyboard/mouse was used, lately (AT_DESK_S). True when there's no way to tell."""
        v = self.vision
        signs = []
        if getattr(v, "_running", False) and getattr(v, "_camera_index", None) is not None:
            signs.append(time.time() - (getattr(v, "_last_face_at", 0.0) or 0.0))
        try:
            idle = idle_seconds()
            if idle is not None:
                signs.append(idle)
        except Exception:
            pass
        return not signs or min(signs) <= AT_DESK_S

    @staticmethod
    def _try(label, factory):
        try:
            return factory()
        except Exception as e:
            print(f"Warning: {label} unavailable: {e}")
            return None

    # ── Vision callbacks ──────────────────────────────────────────────────────

    def _camera_allowed(self) -> bool:
        """The camera may be on: the Camera setting (or ARIA_CAMERA=1) and school is over for today (WebUntis; no
        timetable: weekdays until 16:00 count as school). In class it stays off, so she never wakes or greets there."""
        if not getattr(self, "camera_wanted", False):
            return False
        companion = getattr(self, "companion", None)
        try:
            span = companion.probes.school_span() if companion else UNKNOWN
        except Exception:
            span = UNKNOWN
        now = companion.now() if companion else datetime.datetime.now()
        return school_over(now, span)

    def _on_face_at(self, cx, cy, w):
        """The camera loop sees your face (about 5 times a second): her eyes find you, and how close you sit."""
        now = time.time()
        self._face_at = (cx, cy, w, now)
        self.ui.set_face(cx, cy)
        ref = ((getattr(self.posture, "state", None) or {}).get("ref") or {}).get("w")
        act = CameraSense.reaction("face", showing=self._showing(), speaking=self._speaking_now(), w=w, ref_w=ref,
                                   last_lean=getattr(self, "_leaned_at", None), now=now)
        if act:
            self._leaned_at = now
            self.ui.avatar_act(act)

    def _showing(self) -> bool:
        """Her avatar is on screen: awake, or keeping you company."""
        companion = getattr(self, "companion", None)
        return bool(getattr(self, "awake", False) or (companion and getattr(companion, "on", False)))

    def _speaking_now(self) -> bool:
        return getattr(self, "_ui_state", None) == "speaking"

    def _arrived(self):
        """A face again after the camera saw you leave: remember how long you were away, and she waves."""
        gone = getattr(self, "_gone_since", None)
        if gone is None:
            return
        away = time.time() - gone + GONE_AFTER_SECONDS
        self._back = (away, time.time())
        act = CameraSense.reaction("back", showing=self._showing(), speaking=self._speaking_now(), away_s=away)
        if act:
            self.ui.avatar_act(act)

    def _camera_note(self) -> str:
        """The camera's background note for this reply (CameraSense.camera_note), "" when there's nothing to say."""
        v = getattr(self, "vision", None)
        running = bool(v and getattr(v, "_running", False) and getattr(v, "_camera_index", None) is not None)
        if not running:
            return ""
        seen = getattr(v, "_last_face_at", 0.0) or 0.0
        back = getattr(self, "_back", None)
        try:
            posture = self.posture.problem() if getattr(self, "posture", None) else None
        except Exception:
            posture = None
        return CameraSense.camera_note(running=True, face_age=(time.time() - seen) if seen else None,
                                       back_after=back[0] if back else None,
                                       back_age=(time.time() - back[1]) if back else None, posture=posture)

    def _presence_may_wake(self) -> bool:
        """Seeing someone wakes Aria on first arrival, or when they come back after being
        away a while — never right after she was sent to sleep while they're still sitting there."""
        if self._slept_at is None:
            return True
        return self._gone_since is not None and time.time() - self._gone_since >= PRESENCE_REWAKE_AWAY_S

    def _focus_back(self):
        """Someone is at the desk again: a focus block paused while they were away continues."""
        focus = getattr(self, "focus", None)
        msg = focus.user_back() if focus else None
        if msg:
            self._announce(msg)

    def _on_known_user(self, name: str):
        print(f"[Vision] Known user: {name}")
        self._arrived()
        self._focus_back()
        self._vision_user = name
        self.is_user_known = True
        if self._presence_may_wake():
            self._wake_event.set()
        self._gone_since = None

    def _on_unknown_user(self):
        self._arrived()
        self._focus_back()      # recognition is shaky in bad light; any face at the desk counts as back
        may_wake = self._presence_may_wake()
        self._gone_since = None
        if self._unknown_in_progress or not may_wake:
            return
        if time.time() - getattr(self, "_asked_name_at", 0) < ASK_NAME_EVERY_S:
            return              # asked recently (and they didn't answer, or it's someone just passing by)
        self._asked_name_at = time.time()
        owner = self._known_user_name()
        if owner and not self.memory.get_face_profiles():
            # It's almost certainly Lala, whose face just hasn't been learnt yet: suggest it, don't interrogate.
            print("[Vision] Someone's here; no face learnt yet")
            self._announce(f"Hey {owner}! I can't recognise faces yet. Say 'learn my face' when you've got "
                           f"ten seconds to look at the camera.")
            return
        print("[Vision] Unknown person detected")
        self._vision_user = None
        self.is_user_known = False
        self._unknown_in_progress = True
        self.ui.set_state("unknown")
        threading.Thread(target=self._handle_unknown_person, daemon=True).start()

    def _handle_unknown_person(self):
        try:
            self.speak("I don't think we've met. What's your name?")
            user_input = self._ask_name()

            if not user_input:
                self.speak("Didn't catch that, never mind.")
                return

            name = self.llm.chat(
                f"Extract only the person's name from this sentence, respond with just the name and nothing else: '{user_input}'",
                [], BASE_PROMPT
            ).strip()

            if not name or len(name) > 30:
                self.speak("Sorry, I didn't get a clear name. We can try again later.")
                return

            self.speak(f"Nice to meet you, {name}. Look at the camera for a few seconds, I'm remembering your face.")
            if self.vision.learn_face(name, samples=40) < 10:
                self.speak("I couldn't see you well enough. Say 'learn my face' later and we'll try again.")
                return
            self.is_user_known = True
            self._vision_user = name
            self.speak(f"Got it, {name}. I'll remember you next time.")

        except Exception as e:
            print(f"[Vision] Unknown person handling failed: {e}")
        finally:
            self._unknown_in_progress = False

    def _base_prompt(self) -> str:
        """BASE_PROMPT, listing only what's connected. In real use she offered to "light up the desk in your favorite
        color" with no LED strip attached, because the prompt listed desk LEDs regardless."""
        missing = []
        prompt = BASE_PROMPT
        arduino = getattr(self, "arduino", None)
        if not arduino or not getattr(arduino, "is_connected", True):   # the controller exists even unplugged
            prompt, missing = prompt.replace("desk LEDs, ", ""), missing + ["desk lights / LEDs"]
        if not getattr(self, "spotify", None):
            prompt, missing = prompt.replace("music, ", "", 1), missing + ["music / Spotify"]
        if getattr(getattr(self, "vision", None), "_camera_index", 0) is None:
            prompt, missing = prompt.replace(" the camera,", ""), missing + ["a camera"]
        if missing:
            prompt += ("\n\nNot connected right now, so never offer or mention them as something you can do: "
                       + ", ".join(missing) + ".")
        return prompt

    def _verify_wake(self, audio):
        """(really said 'Aria'?, what Whisper heard) for the wake word detector. heard is None when there's no voice
        in the clip at all: Whisper, hinted with "Hey Aria.", writes exactly that for plain static."""
        if not self.stt.has_voice(audio):
            return False, None
        text = self.stt.transcribe_short(audio)
        return bool(WAKE_HEARD_RE.search(text or "")), text

    def _known_user_name(self):
        """The user's name from memory ('User's name is Lala'), or None."""
        try:
            for fact in self.memory.get_memories(80):
                m = re.match(r"User'?s name is (\w[\w' -]{0,29})", fact)
                if m:
                    return m.group(1).strip()
        except Exception:
            pass
        return None

    def learn_my_face(self, name: str = ""):
        """Tool: 'learn my face'. Takes ~40 pictures in the background (about 10 seconds), then says how it went."""
        name = (name or "").strip() or self._known_user_name()
        if not name:
            return "Tell me your name with it, like: learn my face, I'm Sam."
        may_look = getattr(self.vision, "_may_look", None)
        if callable(may_look) and not may_look():
            return ("The camera is off right now. Turn on 'Camera after school' in Settings "
                    "(it only opens once school is over).")
        if getattr(self.vision, "_camera_index", None) is None and not getattr(self.vision, "_running", False):
            return "I don't have a camera to learn your face with."

        def run():
            count = self.vision.learn_face(name, samples=40)
            if count >= 10:
                self._vision_user, self.is_user_known = name, True
                self._announce(f"Done, {name}. I'll recognise you from now on.")
            else:
                self._announce("I couldn't see your face well enough. Try again facing the camera, with some light.")
        threading.Thread(target=run, daemon=True).start()
        return (FINAL_PREFIX + f"Okay {name}, look at the camera for about ten seconds. "
                "Turn your head a little left and right while I take pictures.")

    def _ask_name(self):
        if self.option == 2:
            return self.stt.listen(start_timeout=10)
        if not isinstance(self.ui, NullUI):
            self._awaiting_name = True
            try:
                return self._name_answer.get(timeout=30)
            except queue.Empty:
                return None
            finally:
                self._awaiting_name = False
        return input()

    def _on_user_gone(self):
        print("[Vision] User left")
        self._gone_since = time.time()
        act = CameraSense.reaction("left", showing=self._showing(), speaking=self._speaking_now())
        if act:
            self.ui.avatar_act(act)
        if getattr(self, "focus", None):
            self.focus.user_left(time.time() - GONE_AFTER_SECONDS)
        self._wake_event.clear()

    # ── Reminders ─────────────────────────────────────────────────────────────

    def _push_timers(self):
        self.ui.set_timers(self.reminders.pending())

    def _on_reminder_due(self, r):
        """Runs on the reminder thread. Queues the announcement and wakes Aria to say it."""
        text = (self.focus.finish() if r["kind"] == "focus" else
                self.focus.end_break() if r["kind"] == "focusbreak" else Reminders.announcement(r))
        print(f"[Reminder] {text}")
        self.ui.set_state("alert")
        if self.arduino and r["kind"] not in ("focus", "focusbreak"):  # focus mode handles the LEDs itself
            self.arduino.startup_animation()
        away = not self._at_desk()            # the camera when it's on, else keyboard and mouse
        if self.ha and away:
            self.ha.notify_phone(text, title="Aria")
        if getattr(self, "telegram", None) and away:
            self.telegram.send(text)          # not at the desk: the reminder goes to the phone too
        if r["kind"] in ("reminder", "timer", "event", "dayahead", "due"):
            title = {"timer": "Timer", "event": "Coming up", "dayahead": "Tomorrow",
                     "due": "Due tomorrow"}.get(r["kind"], "Reminder")
            body = re.sub(r"^(?:Reminder|Time's up|Heads up):\s*", "", text)
            self.ui.show_card({"type": "reminder", "title": title, "text": body[:1].upper() + body[1:]})
        self.announcements.put(text)
        self._wake_event.set()

    def snooze_from_card(self, minutes):
        """Snooze button on a reminder card."""
        result = self.reminders.snooze(minutes)
        self.ui.message("aria", result)

    def _announce(self, text: str):
        """Say something on her own (focus nudges): queued like a reminder, wakes her if asleep."""
        print(f"[Aria] {text}")
        self.announcements.put(text)
        self._wake_event.set()

    def remember_said(self, text: str):
        """Something Aria said by herself (an announcement, a weekend opener, a follow-up bubble) goes into history,
        so a reply to it has context. A follow-up bubble folds into the last turn instead of evicting an older turn."""
        self.memory.save_message("assistant", text)
        self._session_convo.append({"role": "assistant", "content": text})
        msg = {"role": "assistant", "content": text}
        if self._recent and self._recent[-1] and self._recent[-1][-1].get("role") == "assistant" and len(self._recent[-1]) < 6:
            self._recent[-1].append(msg)
        else:
            self._recent.append([msg])

    def write_opener(self, prompt: str):
        """One line for a weekend opener (Engines/Openers.py), from the local model: no tools, no history. None when
        she is in a conversation, another turn is running, or the reply sounds like an assistant; the companion then
        uses its fixed line. Never sent to the big model."""
        if self.awake:
            return None
        lock = self._turn_lock()
        if not lock.acquire(blocking=False):
            return None
        try:
            line = tidy_reply(self.llm.chat(prompt, [], self._base_prompt()) or "")
        finally:
            lock.release()
        return None if not line or ROBOTIC_RE.search(line) else line

    def _speak_announcements(self) -> bool:
        spoke = False
        while not self.announcements.empty():
            text = self.announcements.get()
            print(f"Aria: {text}")
            self.remember_said(text)        # into history, so "snooze it" / "thanks" has context
            self.speak(text)
            spoke = True
        return spoke

    # ── Controls (called from the overlay, any thread) ────────────────────────

    def submit_text(self, text: str):
        text = text.strip()
        if not text:
            return
        if self._awaiting_name:
            self._name_answer.put(text)
            return
        self.text_inputs.put(text)
        self._wake_event.set()  # typing while asleep wakes Aria

    # cards (ui/overlay.py): clicks run on a worker thread
    def open_from_card(self, what: str):
        if self.notion:
            self.notion.open_mynotion(what)

    def toggle_from_card(self, note_id: int, text: str, checked: bool):
        if self.notion:
            if not self.notion.set_item_checked(note_id, text, checked):
                self.ui.message("aria", f"Couldn't find '{text}' in that list anymore.")
            elif checked:
                self.ui.avatar_act("taskDone")

    CAPTURE_TOOLS = ("add_to_list", "add_event", "set_reminder", "add_note")

    def quick_capture(self, text: str):
        """Ctrl+Alt+N: file a line (list item, event, reminder or note) without a conversation or speech.
        Anything the model can't place goes to the Inbox note, so nothing typed is ever lost."""
        if self.notion and (re.match(r"^\s*(idea|note|thought|link|quote)\s*[:\-]", text, re.I)
                            or re.search(r"https?://", text)):
            self.notion.add_note(re.sub(r"^\s*note\s*[:\-]\s*", "", text, flags=re.I))
            self.ui.message("aria", "✓ Saved to your Inbox.")
            return "Saved to your Inbox."
        schemas = [t for t in self.tools.schemas if t["function"]["name"] in self.CAPTURE_TOOLS]
        prompt = (f"Quick capture from Lala: \"{text}\"\nFile it with exactly one tool: an item to buy/pack/do -> "
                  f"add_to_list; something at a date/time -> add_event; 'remind me…' -> set_reminder; anything else "
                  f"(an idea, a thought, a link) -> add_note without a title. Then reply with a short confirmation "
                  f"of at most eight words.")
        try:
            reply, used = self.llm.chat_with_tools(prompt, [], self._base_prompt(), schemas, self.tools.execute)
        except Exception as e:
            print(f"[Capture] {e}")
            reply, used = "", []
        if not used and self.notion:
            self.notion.add_note(text)
            reply = "Saved to your Inbox."
        result = used[-1][1] if used else reply
        self.ui.message("aria", "✓ " + (tidy_reply(reply) or result)[:160])
        print(f"[Capture] {text!r} -> {[n for n, _ in used]}: {result}")
        return result

    def request_sleep(self):
        if getattr(self, "awake", False):
            self._sleep_request.set()           # end active voice/listening turn back to companion standby

    def toggle_mute(self) -> bool:
        self.muted = not self.muted
        return self.muted

    def settings_snapshot(self):
        values = dict(self.preferences.values)
        values["muted"] = self.muted
        return values

    def save_settings(self, values):
        self.preferences.save(values)
        self.preferences.apply(self)

    def show_diagnostics(self):
        self.ui.show_card({"type": "diagnostics", "title": "How Aria is running",
                           "text": "Checking services and recent response times…"})
        self.ui.show_card(Diagnostics.card(self))

    # ── Helpers ───────────────────────────────────────────────────────────────

    def _send_body_mood(self, name, strength, seconds, base=False):
        """The avatar's body mood hook (ui.overlay's OverlayBridge); a UI without it just ignores the mood."""
        send = getattr(self.ui, "set_body_mood", None)
        if send:
            send(name, strength, seconds, base)

    def _on_confirm_change(self, question):
        """Show/hide the confirmation card and cue Aria's curious waiting pose while a risky action is pending."""
        if question:
            self.ui.show_card({"type": "confirm", "text": question})
            self._send_body_mood("curious", 0.55, 90.0, False)
            send_g = getattr(self.ui, "speech_gesture", None)
            if send_g:
                send_g("curious")
        else:
            self.ui.clear_card("confirm")
            self._send_body_mood("", 0.0, 0.0, False)

    def _show_body_base(self, mood_label):
        """The overall mood as a slow base under the words (Engines/VoiceStyle.MOOD_BODY_BASES)."""
        base = VoiceStyle.mood_base(mood_label)
        if base:
            self._send_body_mood(base[0], base[1], 90.0, True)
        else:
            self._send_body_mood("", 0.0, 0.0, True)

    def _body_mood_for_text(self, text, seconds=8.0):
        """A reply shown as text (muted or the MyNotion panel): its main feeling and gesture, once."""
        if not text:
            return
        raw = getattr(self, "_last_raw_reply", "") or ""
        clean_raw, tag_style, tag_gesture = SpeechTags.first_tag(raw if SpeechTags.strip_tags(raw).strip() == text.strip() else text)
        clean_text = clean_raw or text
        style = tag_style or VoiceStyle.main_emotion(clean_text, self.emotions.get_mood_label())
        body = VoiceStyle.body_mood(style)
        if body:
            self._send_body_mood(body[0], body[1], seconds, False)
        gesture = tag_gesture or VoiceStyle.infer_gesture(clean_text, style)
        send_g = getattr(self.ui, "speech_gesture", None)
        if gesture and send_g:
            send_g(gesture)

    def speak(self, text: str):
        if not text:
            return None
        clean = SpeechTags.strip_tags(text).strip() or text
        self.ui.message("aria", clean)
        if not self.voice or self.muted:
            self._body_mood_for_text(text)          # no voice: the words still reach her body
            return None
        if self.arduino:
            self.arduino.send_command()
        interrupted_text = self.voice.speak(text)
        if self.arduino:
            self.arduino.stop_talking()
        return interrupted_text

    def answer_phone(self, text: str) -> str:
        """A message from Lala's Telegram chat: a normal turn, but only phone tools, no voice, no camera check."""
        with self._turn_lock():
            before = getattr(self, "_ui_state", None)
            with self.tools.phone():
                reply, _ = self.handle_turn(text, check_state=False)
            self._restore_orb(before)       # back to what showed before (asleep, awake, or the companion)
        return tidy_reply(reply) or reply

    def answer_app(self, text: str, on_text=None, tools: bool = True):
        """A message typed in MyNotion's Aria panel (ui/app_bridge.py): a normal turn with every tool, but nothing
        is spoken and she doesn't wake up. Returns (reply, tool names, the yes/no question now waiting or None)."""
        dictation = getattr(self, "dictation", None)
        if dictation and dictation.active:
            # what's typed here would be written into the note being dictated
            return "You're dictating right now. Say \"stop dictation\" first, then ask me again.", [], None
        with self._turn_lock():
            before = getattr(self, "_ui_state", None)
            with self._panel_cards():
                reply, used = self.handle_turn(text, check_state=False, on_text=on_text,
                                               extra=self._open_note_context(), use_tools=tools)
            self._restore_orb(before)
            pending = self.confirm.pending
        reply = tidy_reply(reply, keep_offers=bool(pending)) or reply
        self._body_mood_for_text(reply)             # the panel shows text: one mood for the whole reply
        return reply, [name for name, _ in used], pending[0] if pending else None

    def _panel_cards(self):
        """A turn for MyNotion's panel: cards it raises don't pop up a hidden orb (see OverlayBridge.panel_turn)."""
        turn = getattr(self.ui, "panel_turn", None)
        return turn() if turn else contextlib.nullcontext()

    def _restore_orb(self, before):
        """After a panel turn: the orb goes back to what it showed before."""
        if before is None:
            self.ui.set_state("listening" if getattr(self, "awake", False) else "companion")
        elif self._ui_state == "thinking":
            self.ui.set_state(before)       # what the orb showed before (she may still be speaking a voice reply)
        # else: it changed meanwhile (the voice reply ended, she fell asleep): that's the current truth

    def study_app(self, action: str, on_text=None, test=None):
        """A study button in MyNotion's Aria panel, on the open note: "quiz", "explain" or "prep". The note is read
        here, in code. Returns (reply, tool names, None), like answer_app. "test" starts a quiz for a coming school
        test (its id in `test`) and needs no open note."""
        dictation = getattr(self, "dictation", None)
        if dictation and dictation.active:
            return "You're dictating right now. Say \"stop dictation\" first, then ask me again.", [], None
        if action == "test":
            prep = getattr(self, "test_prep", None)
            if not prep:
                return "I can't help with tests right now.", [], None
            quiz = getattr(self, "quiz", None)
            with self._turn_lock():
                if quiz and quiz.active:
                    quiz.stop()
                reply, subject = prep.start_quiz(test)
                if reply.startswith(FINAL_PREFIX):
                    reply = reply[len(FINAL_PREFIX):]
                if not (quiz and quiz.active):
                    return reply, [], None
                asked = f"Quiz me for my {subject} test"
                self._save_turn(asked, reply)
                self._recent.append([{"role": "user", "content": asked},
                                     {"role": "assistant", "content": reply}])
            return reply, ["start_quiz"], None
        note = self.notion.open_note() if self.notion else None
        if not note:
            return "Open a note first, then I can help you study it.", [], None
        title = note["title"] or "Untitled note"
        text = html_to_text(note["content"] or "").strip()
        if not text:
            return "This note is empty, there's nothing to study yet.", [], None
        quiz = getattr(self, "quiz", None)
        with self._turn_lock():
            if quiz and quiz.active:
                quiz.stop()                 # a button press is never an answer to a running quiz: it ends it
            if action == "quiz":
                if not quiz:
                    return "I can't run quizzes right now.", [], None
                reply = quiz.start_on(title, text)
                if reply.startswith(FINAL_PREFIX):
                    reply = reply[len(FINAL_PREFIX):]
                self._save_turn("Quiz me on this note", reply)
                self._recent.append([{"role": "user", "content": "Quiz me on this note"},
                                     {"role": "assistant", "content": reply}])
                return reply, ["start_quiz"], None
            label, instruction = STUDY_ASKS[action]
            cut = len(text) > STUDY_NOTE_CHARS
            if cut:
                text = text[:STUDY_NOTE_CHARS].rsplit("\n", 1)[0]
            extra = f'\n[The note "{title}":\n{text}\n]\n{instruction}'
            before = getattr(self, "_ui_state", None)
            pending, self.confirm.pending = self.confirm.pending, None   # a button press doesn't answer a yes/no
            try:
                with self._panel_cards():
                    reply, _ = self.handle_turn(label, check_state=False, on_text=on_text, extra=extra,
                                                use_tools=False)
            finally:
                if self.confirm.pending is None:
                    self.confirm.pending = pending
                self._restore_orb(before)
            pending = self.confirm.pending
        reply = tidy_reply(reply, keep_offers=bool(pending)) or reply
        if cut:
            reply = f"{reply}\n\n{STUDY_CUT}"
        # the panel drops Yes/No when a button is pressed: a question still waiting is shown again
        return reply, [], pending[0] if pending else None

    def _open_note_context(self) -> str:
        """The note open in MyNotion, as text for the model. In the panel "this note" is the one on screen, and the
        small model doesn't reliably call read_note for it (it made up an answer instead), so it's given in code."""
        try:
            note = self.notion.open_note() if self.notion else None
            if not note:
                return ""
            text = html_to_text(note["content"] or "").strip()
        except Exception as e:
            print(f"[App] couldn't read the open note: {type(e).__name__}: {e}")
            return ""
        title = note["title"] or "Untitled note"
        if not text:
            return (f'\n[The note open in MyNotion right now is "{title}". It is empty. "This note" means this one. '
                    "If the message isn't about the note, don't bring the note up.]")
        cut = len(text) > OPEN_NOTE_CHARS
        if cut:
            text = text[:OPEN_NOTE_CHARS].rsplit("\n", 1)[0]
        return (f'\n[The note open in MyNotion right now is "{title}". "This note" means this one. '
                + ("Its first part" if cut else "Its text") + f":\n{text}\n"
                + ("(It goes on: call read_note for all of it.) " if cut else "")
                + "Answer questions about it from this text. To change it, use the note tools. "
                  "If the message isn't about the note, don't bring the note up.]")

    def edit_app(self, action: str, html: str, instruction: str = "", title: str = "", context: str = "",
                 previous: str = ""):
        """"Select text, ask Aria" in MyNotion: her version of the selected text, as (html, "") or (None, why not).
        Not a conversation turn: nothing is saved, spoken or remembered, and she changes nothing herself. It only
        waits its turn, because the model answers one thing at a time."""
        writer = getattr(self, "writer", None)
        if not writer:
            return None, "I can't change notes right now: MyNotion's database isn't connected."
        with self._turn_lock():
            before = getattr(self, "_ui_state", None)
            self.ui.set_state("thinking")
            try:
                return writer.rework(html, action, instruction=instruction, title=title, context=context,
                                     previous=previous)
            except Exception as e:
                Diagnostics.problem("app_edit", f"{action}: {type(e).__name__}: {e}")
                raise
            finally:
                if before is None:
                    self.ui.set_state("listening" if getattr(self, "awake", False) else "companion")
                elif self._ui_state == "thinking":
                    self.ui.set_state(before)

    def _app_tests(self, mapping=None):
        """The panel's test cards and notebook choices; `mapping` = (subject, notebook id) to remember first."""
        prep = getattr(self, "test_prep", None)
        if not prep:
            return {"cards": [], "notebooks": []}
        if mapping is not None and not prep.set_notebook(*mapping):
            raise LookupError("unknown notebook")
        return {"cards": prep.cards(), "notebooks": prep.notebooks()}

    def _app_study(self, action, on_text, test=None):
        try:
            if action == "test":
                return self.study_app(action, on_text, test=test)
            return self.study_app(action, on_text)
        except Exception as e:
            Diagnostics.problem("app_study", f"{action} -> {type(e).__name__}: {e}")
            raise

    def _app_answer(self, text, on_text, tools=True):
        try:
            return self.answer_app(text, on_text, tools=tools)
        except Exception as e:
            Diagnostics.problem("app_turn", f"{text[:80]} -> {type(e).__name__}: {e}")
            raise

    def _track_ui_state(self):
        """Remember what the orb shows, so a panel turn can put it back afterwards. Flashes aren't states."""
        show = self.ui.set_state
        self._ui_state = None

        def set_state(state):
            if state not in ("unknown", "alert"):
                self._ui_state = state
            show(state)
        self.ui.set_state = set_state

    def _on_prop_clicked(self, prop_id: str, title: str = ""):
        """Handle a click on an interactive 3D study book: summarize it briefly and queue open_note for MyNotion."""
        ev = {"type": "open_note", "id": str(prop_id), "title": str(title or "")}
        note = None
        if str(prop_id).startswith("note-") and str(prop_id)[5:].isdigit():
            nid = int(str(prop_id)[5:])
            ev["note_id"] = nid
            try:
                note = self.notion._note_by_id(nid) if getattr(self, "notion", None) else None
            except Exception:
                note = None
        self._queue_scene_event(ev)
        label = (note or {}).get("title") or title or prop_id
        details = []
        if note:
            try:
                from Engines.AppContext import analyze_note
                st = analyze_note(note)
                if st:
                    if st.has_table:
                        details.append("has a table")
                    if st.unchecked:
                        details.append(f"{st.unchecked} open task{'s' if st.unchecked != 1 else ''}")
                    if st.has_math:
                        details.append("math notes")
            except Exception:
                pass
        suffix = f" ({', '.join(details)})" if details else ""
        if hasattr(self.ui, "set_body_mood"):
            self.ui.set_body_mood("curious", 0.45, 3.5, False)
        if hasattr(self.ui, "message"):
            self.ui.message("aria", f"That's '{label}'{suffix}. Ask me if you want to go over it.")

    _SCENE_EVENT_TTL = 45.0
    _SCENE_MAX_QUEUE = 8
    _SCENE_SINGLETON_TYPES = frozenset({"open_book", "fan_aria", "lamp", "radio"})
    _ROOM_CACHE_TTL = 60.0

    def _open_mynotion_room(self, ev: dict) -> bool:
        if not self._mynotion_scene_active():
            return False
        self._queue_scene_event(ev)
        return True

    def _do_mynotion_room(self, action: str, keys: str = None) -> str:
        from Engines.Tool_Engine import parse_piano_notes
        act = str(action or "").strip().lower()
        mapping = {
            "lamp_on": ({"type": "lamp", "on": True}, "Turned on the desk lamp in Aria's room."),
            "lamp_off": ({"type": "lamp", "on": False}, "Turned off the desk lamp in Aria's room."),
            "radio_on": ({"type": "radio", "playing": True}, "Switched on the lofi radio in Aria's room."),
            "radio_off": ({"type": "radio", "playing": False}, "Stopped the lofi radio in Aria's room."),
            "pet_cat": ({"type": "pet_cat"}, "Petted the sleeping cat on Aria's shelf."),
            "fan": ({"type": "fan_aria", "open": True}, "Fanned out Aria's notes on the desk."),
            "stack": ({"type": "fan_aria", "open": False}, "Stacked Aria's notes neatly back together."),
        }
        if act == "piano":
            notes = parse_piano_notes(keys)
            ev = {"type": "piano", "keys": notes}
            msg = "Played a little melody on Aria's piano."
        elif act in mapping:
            ev, msg = mapping[act]
        else:
            return f"Unknown room action '{action}'. Use lamp_on, lamp_off, radio_on, radio_off, piano, pet_cat, fan, or stack."
        self._queue_scene_event(ev)
        if not self._mynotion_scene_active() and getattr(self, "notion", None):
            if hasattr(self.notion, "launch_mynotion"):
                self.notion.launch_mynotion("home")
        return msg

    def _push(self, obj: dict) -> bool:
        """Send obj to MyNotion's room (every subscribed window); True if one took it."""
        server = getattr(self, "_app_server", None)
        try:
            return bool(server and server.broadcast(obj))
        except Exception as e:
            print(f"[App] couldn't push to MyNotion: {type(e).__name__}: {e}")
            return False

    def _on_subscribe(self) -> dict:
        """A MyNotion window subscribed: its room snapshot (pins and weather)."""
        snap = self._room_snapshot()
        self._room_pushed = snap
        return snap

    def _room_replay(self) -> list:
        """Her body's kept state, for a window that has just subscribed (so the room draws her as she is)."""
        link = getattr(getattr(self, "ui", None), "avatar_link", None)
        return [{"type": "avatar", "call": m, "args": list(a)} for m, a in (link.shared_state() if link else [])]

    def _on_room_report(self, report: dict):
        """MyNotion says how its room looks (lamp, fanned notes…); whether it's shown is kept per window by the
        bridge (server.visible())."""
        if isinstance(report.get("state"), dict):
            self._room_client_state = dict(report["state"])

    def _queue_scene_event(self, ev: dict):
        server = getattr(self, "_app_server", None)
        if server is not None and server.subscribers():
            rest = {k: v for k, v in ev.items() if k != "type"}
            if self._push({"type": "room_action", "action": ev.get("type"), **rest}):
                return
        queue = getattr(self, "_pending_scene_events", None)
        if queue is None:
            queue = []
            self._pending_scene_events = queue
        now = time.monotonic()
        queue[:] = [item for item in queue if (now - item.get("_at", now)) <= self._SCENE_EVENT_TTL]
        ev_type = ev.get("type")
        if ev_type in self._SCENE_SINGLETON_TYPES:
            queue[:] = [item for item in queue if item.get("type") != ev_type]
        queue.append({**ev, "_at": now})
        if len(queue) > self._SCENE_MAX_QUEUE:
            del queue[:-self._SCENE_MAX_QUEUE]

    def _drain_scene_events(self) -> list:
        queue = getattr(self, "_pending_scene_events", None)
        if not queue:
            return []
        now = time.monotonic()
        events = [
            {k: v for k, v in item.items() if k != "_at"}
            for item in queue
            if (now - item.get("_at", now)) <= self._SCENE_EVENT_TTL
        ]
        queue.clear()
        return events

    def _mynotion_scene_active(self, max_age: float = 10.0) -> bool:
        server = getattr(self, "_app_server", None)
        if server is not None and server.subscribers():
            return bool(server.visible())
        last = getattr(self, "_last_scene_at", None)
        return last is not None and (time.monotonic() - last) <= max_age

    def _room_snapshot(self) -> dict:
        now = time.monotonic()
        cache = getattr(self, "_room_cache", None)
        if cache and (now - cache[0]) < self._ROOM_CACHE_TTL:
            return cache[1]
        rain = False
        weather = "clear"
        w = getattr(self, "weather", None)
        if w is not None:
            try:
                if w.rain_soon():
                    rain = True
                    weather = "rain"
            except Exception:
                pass
        tests = []
        tp = getattr(self, "test_prep", None)
        if tp is not None and hasattr(tp, "cards"):
            try:
                for c in (tp.cards() or [])[:2]:
                    subj = str(c.get("subject") or "")
                    when = str(c.get("when") or "")
                    label = f"{subj} · {when}" if subj and when else str(c.get("headline") or subj)
                    nb = c.get("notebook") if isinstance(c.get("notebook"), dict) else None
                    tests.append({
                        "id": str(c.get("id") or ""),
                        "subject": subj,
                        "label": label,
                        "notebook_id": nb.get("id") if nb else None,
                    })
            except Exception:
                pass
        reminders = []
        rem = getattr(self, "reminders", None)
        if rem is not None and hasattr(rem, "pending"):
            try:
                today = datetime.date.today()
                for r in (rem.pending(("reminder",)) or [])[:2]:
                    due = r.get("due")
                    when = ""
                    if isinstance(due, (int, float)):
                        dt_due = datetime.datetime.fromtimestamp(due)
                        when = dt_due.strftime("%H:%M") if dt_due.date() == today else dt_due.strftime("%a %H:%M")
                    reminders.append({
                        "title": str(r.get("text") or "")[:40],
                        "when": when,
                    })
            except Exception:
                pass
        snap = {"weather": weather, "rain": rain, "tests": tests, "reminders": reminders}
        self._room_cache = (now, snap)
        if getattr(self, "_room_pushed", None) is not None and snap != self._room_pushed:
            self._room_pushed = snap
            self._push({"type": "room_info", "room": snap})
        return snap

    def _handle_scene_payload(self, payload: dict) -> dict:
        self._last_scene_at = time.monotonic()
        if isinstance(payload.get("state"), dict):
            self._room_client_state = dict(payload["state"])
        return {"events": self._drain_scene_events(), "room": self._room_snapshot()}

    def _start_app_bridge(self):
        """MyNotion's Aria panel reaches her through this socket. A failure here never stops Aria from starting."""
        self._app_server = None
        self._pending_scene_events = []
        self._room_cache = None
        self._last_scene_at = None
        self._room_client_state = {}
        self._room_pushed = None
        def watch_room_info():                            # the room's pins and weather follow what changed
            while getattr(self, "_app_server", None) is not None:
                time.sleep(self._ROOM_CACHE_TTL)
                server = getattr(self, "_app_server", None)
                if server is not None and server.subscribers():
                    self._room_snapshot()
        threading.Thread(target=watch_room_info, daemon=True, name="room-info").start()
        if hasattr(self.ui, "set_room_link"):             # the overlay walks her into MyNotion's room and back

            def room_status():
                server = getattr(self, "_app_server", None)
                return (bool(server is not None and server.visible()),
                        bool(server is not None and server.subscribers()))
            self.ui.set_room_link(room_status, self._push)
        if hasattr(self.ui, "set_avatar_share"):          # her body's calls go to MyNotion's room too
            self.ui.set_avatar_share(lambda method, args: self._push({"type": "avatar", "call": method, "args": args}))
        try:
            self._track_ui_state()
        except Exception as e:
            print(f"[App] can't follow the orb's state: {type(e).__name__}: {e}")
        if hasattr(self.ui, "propClicked"):
            try:
                self.ui.propClicked.connect(self._on_prop_clicked)
            except Exception:
                pass
        if getattr(self, "desktop", None) and hasattr(self.ui, "set_desktop_controller"):
            try:
                self.ui.set_desktop_controller(self.desktop)
            except Exception:
                pass
        def handle_scene(payload):
            return self._handle_scene_payload(payload)
        try:
            from ui import app_bridge
            self._app_server = app_bridge.start(
                self._app_answer, edit=self.edit_app, study=self._app_study, tests=self._app_tests,
                scene=handle_scene, subscribe=self._on_subscribe, room=self._on_room_report,
                replay=self._room_replay,
                quiz_active=lambda: bool(getattr(self, "quiz", None) and self.quiz.active))
            print("[App] MyNotion can reach me")
        except Exception as e:
            print(f"[App] MyNotion's panel won't work: {type(e).__name__}: {e}")
        try:
            if self.notion:
                self.notion.set_launcher(str(Path(__file__).resolve().parent / "aria.sh"))
        except Exception as e:
            print(f"[App] couldn't tell MyNotion where my launcher is: {type(e).__name__}: {e}")

    def _stop_app_bridge(self):
        server, self._app_server = getattr(self, "_app_server", None), None
        if server:
            from ui import app_bridge
            try:
                server.close()
                os.unlink(app_bridge.SOCKET_PATH)
            except OSError:
                pass

    def _turn_lock(self):
        """One turn at a time: the desk and the phone share history and pending yes/no questions."""
        if getattr(self, "_turn_rlock", None) is None:
            with _TURN_LOCK_SETUP:              # the desk, the phone and MyNotion's panel may all ask first
                if getattr(self, "_turn_rlock", None) is None:
                    self._turn_rlock = threading.RLock()
        return self._turn_rlock

    def handle_turn(self, user_input: str, check_state: bool = True, on_text=None, extra: str = "",
                    use_tools: bool = True, on_tool_start=None, on_reset=None):
        with self._turn_lock():
            self._turns_done = self._turn_count() + 1     # a follow-up written before this turn is dropped
            reply, used = self._handle_turn(user_input, check_state, on_text, extra, use_tools,
                                            on_tool_start=on_tool_start, on_reset=on_reset)
            piano = getattr(self, "piano", None)
            if piano:                            # piano music on Spotify: she plays along (decided in code)
                try:
                    piano.update(used, user_input)
                except Exception as e:           # her keyboard never costs Lala the answer
                    print(f"[Piano] {type(e).__name__}: {e}")
                    Diagnostics.problem("piano", f"{type(e).__name__}: {e}")
            return reply, used

    def _handle_turn(self, user_input: str, check_state: bool = True, on_text=None, extra: str = "",
                     use_tools: bool = True, on_tool_start=None, on_reset=None):
        """One full turn: mood → state check → LLM with tools → save. Returns (reply, tools_used)."""
        self.ui.set_state("thinking")

        # A yes/no answer to a pending risky action is handled in code, never by the LLM
        if self.confirm.pending and getattr(self, "undo", None):
            # a confirmed action (delete an event, clear a list…) can be undone too
            confirmed = self.undo.around(lambda r: str(r), lambda: self.confirm.resolve(user_input))
        else:
            confirmed = self.confirm.resolve(user_input)
        if confirmed is not None:
            from Engines.AvatarEvents import action_for
            action = action_for("confirmation", confirmed)
            if action and not getattr(getattr(self, "tools", None), "_phone", False):
                self.ui.avatar_act(action)
            self._save_turn(user_input, confirmed)
            self._recent.append([{"role": "user", "content": user_input},
                                 {"role": "assistant", "content": confirmed}])
            return confirmed, [("confirmation", confirmed)]
        quiz = getattr(self, "quiz", None)
        if quiz and quiz.active:
            # during a quiz every reply is an answer (or skip / hint / repeat / stop), checked in code
            handled = quiz.answer(user_input)
            if handled is not None:
                self._save_turn(user_input, handled)
                self._recent.append([{"role": "user", "content": user_input},
                                     {"role": "assistant", "content": handled}])
                return handled, [("quiz", handled)]
        ears = self._ears_command(user_input)
        if ears is not None:
            self._save_turn(user_input, ears)
            return ears, [("listen", ears)]
        dictation = getattr(self, "dictation", None)
        if dictation and dictation.active:
            # while dictating, what's said is written down, not answered (the chunks aren't kept as conversation)
            said = dictation.feed(user_input)
            if not dictation.active and said:
                self._save_turn("(dictation)", said)
            return said, [("dictation", said)]
        if dictation and self.notion:
            title = Dictation.wants_to_start(user_input)
            if title is not None:
                said = dictation.start(title)
                self._save_turn(user_input, said)
                self._recent.append([{"role": "user", "content": user_input}, {"role": "assistant", "content": said}])
                return said, [("start_dictation", said)]
        posture = getattr(self, "posture", None)
        if posture and POSTURE_REF_RE.search(user_input):
            said = posture.set_reference()
            self._save_turn(user_input, said)
            self._recent.append([{"role": "user", "content": user_input}, {"role": "assistant", "content": said}])
            return said, [("remember_good_posture", said)]
        opened = self._open_in_notion(user_input)
        if opened:
            self._save_turn(user_input, opened)
            self._recent.append([{"role": "user", "content": user_input},
                                 {"role": "assistant", "content": opened}])
            return opened, [("open_mynotion", opened)]
        # "cancel", "stop the timer", "no don't do that" right after she set one: decided and done in code
        cancelled = self._cancel_command(user_input) if use_tools else None
        if cancelled:
            self._save_turn(user_input, cancelled)
            self._recent.append([{"role": "user", "content": user_input}, {"role": "assistant", "content": cancelled}])
            return cancelled, [("cancel", cancelled)]
        self.emotions.process(user_input)
        mood = self.emotions.get_mood_label()
        self.memory.log_mood(mood)
        self._show_body_base(mood)
        if self.voice:
            self.voice.set_mood(mood)

        prompt = user_input
        if check_state and MOOD_CHECK:
            # Off by default (ARIA_MOOD_CHECK=1): it's a second model call on every turn, competing with the reply
            # for the GPU, and its result can only be used on the NEXT message. In real use a stale flag made her
            # answer "pitch" with "Just breathe — you don't have to do this alone". The persona handles moods anyway.
            state, self._pending_state = self._pending_state, None
            if state is not None and time.time() - getattr(state, "at", 0) > MOOD_STALE_S:
                state = None                         # from a while ago (or an earlier session): no longer about now
            if state is not None and state.should_ask:
                prompt += (f"\n[Note: the user seems {state.reason}. After answering normally, "
                           f"briefly and casually ask something like: \"{state.suggested_question}\"]")
            threading.Thread(target=self._check_state_bg, args=(user_input,), daemon=True).start()

        if CONFUSED_RE.match(user_input) and self._last_replies(1):
            prompt += (f"\n[Lala didn't get what you just said (\"{self._last_replies(1)[0]}\"). "
                       f"Say it again more simply, in your own words. Don't ask what's on their mind.]")

        # Small models often forget to call read_clipboard, so attach it ourselves
        # "this note" = the note open in MyNotion, named here in code: the bigger model guessed a title otherwise
        open_title = self._open_note_title() if NOTE_TALK_RE.search(user_input) else None
        if open_title:
            prompt += f"\n[Open in MyNotion: '{open_title}' — \"this note\" means it]"
        app_ctx = self._app_context_note() if (not extra and APP_CONTEXT_RE.search(user_input)) else ""
        if app_ctx:
            prompt += f"\n[{app_ctx}]"
        code_ctx = self._active_code_note(user_input) if not extra else ""
        if code_ctx:
            prompt += f"\n[Active editor code (from disk, use directly to answer):\n{code_ctx}\n]"
        desk_ctx = self._desktop_context_note(user_input) if not extra else ""
        if desk_ctx:
            prompt += f"\n[Desktop (background, mention only if relevant): {desk_ctx}]"
        if CLIPBOARD_RE.search(user_input):
            prompt += f"\n[{self.screen.read_clipboard()}]"
        elif SELECTION_RE.search(user_input) and hasattr(self.screen, "read_selection"):
            sel = self.screen.read_selection()
            if sel:
                prompt += f"\n[Highlighted selection:\n{sel}\n]"
        # for this turn only (the note open next to MyNotion's Aria panel): the model sees it, the history doesn't
        prompt += extra

        # everything that changes each turn goes after the message, so the prompt starts the same every turn
        system_prompt = self.context.build_system_prompt(self._base_prompt(), moment=False)
        # the clock only when the message could need it, or at the start of a conversation: given on every turn of
        # a chat she recited it ("Also — it's 4:03. You're still here.")
        # (right after a tool call a short message is often its follow-up, "the second one": that keeps its tools,
        # while casual banter/gibberish like "yh true" or "please sdsadasd" stays tool-free)
        follow_up = bool(self._recent_tool_names() and FOLLOW_UP_RE.search(user_input or ""))
        chat = use_tools and not extra and self._small_talk(user_input) and not follow_up
        moment = "" if chat and self._recent and not TIME_RE.search(user_input) else self.context.moment()
        if moment:
            # background, not a topic: the bigger model answered commands with "I'm glowing on your desk…" otherwise
            prompt += f"\n[Right now (background, only mention it if it matters): {moment}]"
        rel_mem = self.context.relevant_memories_block(user_input) if hasattr(self.context, "relevant_memories_block") else ""
        if rel_mem:
            prompt += f"\n[Relevant memory (background, use naturally if helpful): {rel_mem}]"
        seen = self._camera_note()
        if seen:
            # what the camera noticed (after school only), decided in code; empty when you're simply at the desk
            prompt += f"\n[Camera (background, mention it only if it fits naturally): {seen}]"
        routed = hasattr(self.tools, "schemas_for")
        schemas = self.tools.schemas_for(user_input, self._recent_tool_names()) if routed else self.tools.schemas
        execute, no_tools = self._steered(user_input, on_tool_start=on_tool_start), chat and not ASKS_FACT_RE.search(user_input)
        if no_tools:
            # just talking: nothing may run. Offered tools, she read a note in answer to an insult and listed all
            # notes for "don't wait". She still gets the tools every message gets, because they are the start of
            # the prompt: with none here, the next command made the model read them all again (measured
            # 2026-11-15: 40-100 s for a tool call after small talk). A call she makes anyway is turned down.
            schemas = self.tools.schemas_for("", ()) if routed else []
            execute = lambda name, args: CHAT_NO_TOOL
        if not use_tools:
            # an answer only (MyNotion's "Explain" for selected text): asked to explain a few words, the model
            # once called edit_note and translated the whole note. With no tools it can't change anything.
            routed, schemas = False, []
        reply, used = self.llm.chat_with_tools(
            prompt, self._history(), system_prompt, schemas, execute, on_text=on_text
        )
        if no_tools and used:      # turned-down calls never happened: not replayed either
            used = []
            self.llm.last_trace[:] = [m for m in self.llm.last_trace if m.get("role") != "tool" and not m.get("tool_calls")]
        if use_tools and not used and ACTION_RE.search(user_input) and CLAIM_RE.search(reply or ""):
            # it *said* it did it but called no tool (small models do this): once more, firmly
            print("[Tools] reply claims an action without a tool call — retrying")
            Diagnostics.problem("claimed_no_tool", f"{user_input} -> {reply[:120]}")
            if on_reset:
                on_reset()
            reply, used = self.llm.chat_with_tools(
                prompt + "\n[You must call the right tool for this now. Don't just say it's done.]",
                self._history(), system_prompt, self.tools.schemas if routed else schemas, execute)
        if (routed and not used and not no_tools and looks_like_missing_tool(user_input, reply or "")
                and len(schemas) < len(self.tools.schemas)):
            # the tool it needed wasn't offered for this message: ask again with every tool. Skips banter /
            # questions about Aria's feelings or AI nature ("how can I make you hate me", "I can't blame you").
            print("[Tools] reply sounds like a missing tool — retrying with all tools")
            Diagnostics.problem("missing_tool", f"{user_input} -> {reply[:120]}")
            if on_reset:
                on_reset()
            reply, used = self.llm.chat_with_tools(prompt, self._history(), system_prompt, self.tools.schemas,
                                                   execute)
        if not reply.strip() and not used:
            # the model occasionally returns nothing at all; one plain retry usually gives an answer
            if on_reset:
                on_reset()
            reply = self.llm.chat(prompt, self._history(), system_prompt) or ""
        self._last_raw_reply = reply
        robotic = not used and bool(ROBOTIC_RE.search(_first_sentence(SpeechTags.strip_tags(reply))))
        reply = tidy_reply(self._move_code_to_clipboard(reply, used), keep_offers=bool(self.confirm.pending))
        # any plain answer without a tool is kept short, also one about school or music (words a tool group matches)
        plain = use_tools and not extra and not LONG_OK_RE.search(user_input)
        if plain and not used:
            reply = humanize(reply, user_input)
        previous = {_norm_reply(p) for p in self._last_replies()}
        repeated = not used and reply.strip() and _norm_reply(reply) in previous
        if robotic or repeated:
            # a stock opener ("I'm here to help…") or a copy of her last answer: write it again, up to twice
            print(f"[Aria] {'stock assistant reply' if robotic else 'repeated reply'} — rewriting it")
            Diagnostics.problem("rewritten", f"{'stock' if robotic else 'repeat'}: {reply[:120]}")
            avoid = " / ".join(f'"{p}"' for p in self._last_replies())
            for temperature in (0.8, 1.0):
                retry = tidy_reply(self.llm.chat(
                    prompt + "\n[Reply as Aria, the warm friend: a real, specific reaction to exactly this message. "
                    "Never 'I'm here to help' or similar. Don't repeat your earlier replies" +
                    (f" ({avoid})" if avoid else "") + ". If they seem confused ('what?'), rephrase what you meant. "
                    "One to three short spoken sentences.]",
                    self._history(), system_prompt, temperature=temperature))
                retry = humanize(retry, user_input) if plain else retry
                if retry.strip() and not retry.startswith("Error:") and _norm_reply(retry) not in previous \
                        and not ROBOTIC_RE.search(_first_sentence(retry)):
                    reply = retry
                    break
            else:
                if repeated or not reply.strip():
                    if re.search(r"\b(hate|stupid|useless|boring|dumb|annoying)\b", user_input, re.I):
                        reply = "Ouch. Alright, what did I do?"
                    else:
                        reply = random.choice(["Hm, I feel like I'm going in circles. What's up?",
                                               "Okay, I'll stop repeating myself. Talk to me, what's going on?",
                                               "Sorry, lost my thread there. What did you mean?"])
        if not reply.strip():
            # the model sometimes returns nothing (e.g. asked for something it has no tool for)
            if not used:
                Diagnostics.problem("empty_reply", user_input)
            reply = (used[-1][1] if used else "Sorry, I can't do that one.")[:300]
        if not any(name == "save_as_note" for name, _ in used):
            self._last_reply = reply
        self._note_what_was_set(used)
        trace = list(self.llm.last_trace)
        if trace and trace[-1]["role"] == "assistant":
            trace[-1] = {"role": "assistant", "content": reply}
        self._recent.append([{"role": "user", "content": user_input}] + trace)

        self._save_turn(user_input, reply)
        return reply, used

    def _steered(self, user_input: str, on_tool_start=None):
        """The tools' execute, with the wrong picks we know of put right in code: asked for a summary of a note, the
        model calls organize_note, which rearranges the whole note (real-model check, 2026-11-15)."""
        run = self.tools.execute

        def execute(name, args):
            named = _named_note(user_input)
            if name in ("edit_note", "organize_note") and named and str((args or {}).get("title") or "this").strip().lower() in DEICTIC_TITLES:
                print(f"[Tools] {name}: title 'this' -> {named!r} (named in the message)")
                args = {**(args or {}), "title": named}
            if (name == "organize_note" and SUMMARY_ASK_RE.search(user_input or "")
                    and not ORGANISE_ASK_RE.search(user_input or "")):
                fixed = {"change": "summary", "title": (args or {}).get("title") or "this"}
                if on_tool_start:
                    on_tool_start("edit_note", fixed)
                result = run("edit_note", fixed)
                if not str(result).startswith("Unknown tool"):
                    print(f"[Tools] organize_note -> edit_note({fixed}): a summary was asked for")
                    Diagnostics.problem("steered", f"organize_note -> edit_note summary: {(user_input or '')[:80]}")
                    return _SteeredResult(str(result), "edit_note", fixed)
            if on_tool_start:
                on_tool_start(name, args)
            return run(name, args)
        return execute

    def _small_talk(self, text: str) -> bool:
        """Just talking: not a command, not a question a tool answers, nothing that asks for a long answer."""
        text = text or ""
        if len(text.split()) > 30 or ACTION_RE.search(text) or LONG_OK_RE.search(text) or NOTE_TALK_RE.search(text):
            return False
        groups = getattr(self.tools, "GROUPS", None) or {}
        return not any(re.search(pattern, text, re.I) for pattern, _ in groups.values())

    def _recent_tool_names(self, turns=2):
        names = set()
        for turn in list(self._recent)[-turns:]:
            for m in turn:
                for c in m.get("tool_calls") or []:
                    names.add(c["function"]["name"])
                if m.get("role") == "tool" and m.get("tool_name"):
                    names.add(m["tool_name"])
        return names

    def _last_replies(self, n=2):
        out = []
        for turn in reversed(self._recent):
            for m in reversed(turn):
                if m.get("role") == "assistant" and m.get("content") and not m.get("tool_calls"):
                    out.append(m["content"])
                    break
            if len(out) >= n:
                break
        return out

    def _turn_and_speak(self, user_input: str):
        """Run a turn and speak the reply. With the voice on, the reply is streamed: Aria starts
        speaking the first sentence while the model is still writing the rest.
        Returns (reply, tools_used, interrupted_text)."""
        if not self.voice or self.muted:
            response, used = self.handle_turn(user_input)
            print(f"Aria: {response}")
            parts = self._reply_parts(user_input, response, used)
            if len(parts) < 2:
                return response, used, self.speak(response)
            self.ui.message("aria", parts[0])
            self.ui.set_state("thinking")           # she's "typing" the second message
            time.sleep(random.uniform(*Double.SPLIT_PAUSE))
            self.ui.message("aria", parts[1])
            self._body_mood_for_text(response)
            return response, used, None

        t0 = time.time()
        sentences = queue.Queue()
        streamer = SentenceStreamer(sentences.put, previous=self._last_replies(),
                                   keep_offers=lambda: bool(self.confirm.pending),
                                   chat_about=user_input if self._small_talk(user_input) else None)
        acked = [False]

        def on_tool_start(name, args):
            if acked[0]:
                return
            ack = slow_tool_ack(name, args)
            if ack:
                acked[0] = True
                sentences.put(ack)

        box = {}

        def produce():
            try:
                box["result"] = self.handle_turn(user_input, on_text=streamer.feed,
                                                 on_tool_start=on_tool_start, on_reset=streamer.reset)
                streamer.flush()
                if streamer.count:                    # bubble(s) with the tidied full reply
                    for part in self._reply_parts(user_input, *box["result"]):
                        self.ui.message("aria", part)
            except Exception as e:
                box["error"] = e
            finally:
                streamer.flush()
                sentences.put(None)

        worker = threading.Thread(target=produce, daemon=True)
        worker.start()
        interrupted = None
        first = sentences.get()          # first finished sentence, or None if nothing was streamed
        first_at = time.time()
        if first is not None:
            if self.arduino:
                self.arduino.send_command()

            def stream():
                yield first
                yield from iter(sentences.get, None)
            interrupted = self.voice.speak_sentences(stream())
            if self.arduino:
                self.arduino.stop_talking()
        worker.join()
        if "error" in box:
            raise box["error"]
        response, used = box["result"]
        print(f"Aria: {response}")
        if streamer.count == 0:
            raw = getattr(self, "_last_raw_reply", "") or ""
            spoken = raw if raw and SpeechTags.strip_tags(raw).strip() == response.strip() else response
            interrupted = self.speak(spoken)   # confirmations, "open my calendar", errors…
        elif streamer.saw_code and not interrupted and "clipboard" in response.lower():
            self.voice.speak("The code is on your clipboard.")
        self._log_timing(t0, first_at, used)
        return response, used, interrupted

    # ── Two messages in a row (Engines/Double.py) ─────────────────────────────

    def _reply_parts(self, user_input, reply, used):
        """The reply as one bubble, or two for casual chat ("Haha no way." / "Did you finish it?")."""
        if used or not self._small_talk(user_input):
            return [reply] if reply else []
        return Double.split_reply(reply)

    def _turn_count(self) -> int:
        return getattr(self, "_turns_done", 0)

    def _follow_ups_queue(self):
        if getattr(self, "_follow_ups", None) is None:
            self._follow_ups = queue.Queue()
        return self._follow_ups

    def _lala_busy(self) -> bool:
        """Typing, or something typed is waiting: a follow-up would talk over her."""
        inputs = getattr(self, "text_inputs", None)
        return self._typing_now() or bool(inputs and not inputs.empty())

    def _maybe_follow_up(self, user_input, reply, used):
        """After a casual reply, sometimes a second message of her own, written in the background."""
        turn = self._turn_count()
        since = turn - getattr(self, "_follow_up_turn", -99)
        quiz = getattr(self, "quiz", None)
        if self.confirm.pending or self._dictating() or (quiz and quiz.active) or \
                not Double.want_follow_up(reply, self._small_talk(user_input), used, since):
            return
        self._follow_up_turn = turn
        threading.Thread(target=self._write_follow_up, args=(user_input, reply, turn), daemon=True).start()

    def _write_follow_up(self, user_input, reply, turn):
        """Wait a moment, then write the line with the local model (no tools, never the big model). Dropped when
        another turn started, Lala is typing or the model is busy."""
        time.sleep(random.uniform(*Double.FOLLOW_UP_DELAY))
        if turn != self._turn_count() or self._lala_busy():
            return
        lock = self._turn_lock()
        if not lock.acquire(blocking=False):
            return
        try:
            line = self.llm.chat(Double.follow_up_prompt(user_input, reply), [], self._base_prompt())
        finally:
            lock.release()
        line = Double.clean_follow_up(tidy_reply(line or ""), reply, ROBOTIC_RE)
        if line and turn == self._turn_count():
            self._follow_ups_queue().put((turn, line))

    def _say_follow_up(self):
        """Say a waiting follow-up (from the main loop). None when there is none or it came too late."""
        try:
            turn, line = self._follow_ups_queue().get_nowait()
        except queue.Empty:
            return None
        if turn != self._turn_count() or self._lala_busy():
            return None
        print(f"Aria: {line}")
        self.remember_said(line)
        self.speak(line)
        return line

    def _log_timing(self, t0, first_at, used):
        """Speed log for spoken turns (Engines/Diagnostics.py): only when the question came in by voice."""
        heard, self._heard_timing = getattr(self, "_heard_timing", None), None
        audio_at = getattr(self.voice, "first_audio_at", None)
        if not heard or not audio_at or audio_at < t0:
            return
        Diagnostics.timing(silence_wait=heard.get("silence_wait", 0), transcribe=heard.get("transcribe", 0),
                           first_sentence=first_at - t0, first_audio=audio_at - t0,
                           tools=[name for name, _ in used][:4])

    def _note_what_was_set(self, used):
        """Remember what this turn set (a timer, a reminder, a focus session): "no, don't do that" right after
        takes exactly that back (Engines/Cancel.py)."""
        kinds = {"set_timer": "timer", "set_reminder": "reminder", "start_focus": "focus"}
        made = [kinds[name] for name, _ in used if name in kinds]
        if not made:
            return
        kind, reminders = made[-1], getattr(self, "reminders", None)
        items = reminders.pending((kind,)) if kind != "focus" and hasattr(reminders, "pending") else []
        self._just_set = {"kind": kind, "item": max(items, key=lambda r: r["created"]) if items else None,
                          "at": time.time()}

    def _cancel_command(self, text: str):
        """A short cancel command (Engines/Cancel.py decides what it means), carried out; None for anything else."""
        reminders, focus = getattr(self, "reminders", None), getattr(self, "focus", None)
        if not hasattr(reminders, "pending"):
            return None
        just = getattr(self, "_just_set", None)
        hit = cancel_target(text, pending=reminders.pending(("timer", "reminder")),
                            focus_running=bool(focus and focus.in_session),
                            just_set=just and {**just, "ago": time.time() - just["at"]})
        if hit is None:
            return None
        what, item = hit
        self._just_set = None
        if what == "focus":
            return focus.stop() if focus else "No focus session is running."
        if what == "none":
            return {"timer": "There's no timer running.",
                    "reminder": "You don't have any reminders set."}.get(item, "Nothing's running right now.")
        if item["kind"] == "timer":
            said = "Okay, cancelled the timer." if item["text"] == "timer" else f"Okay, cancelled the {item['text']} timer."
        else:
            said = f"Okay, I won't remind you to {item['text']}."
            if item.get("repeat"):
                said = f"Okay, cancelled '{item['text']}' — it won't come back."
        undo = getattr(self, "undo", None)
        cancel = lambda: reminders.cancel_id(item["id"])      # noqa: E731
        undo.around(f"cancelling '{item['text']}'", cancel) if undo else cancel()   # "undo that" brings it back
        print(f"[Cancel] {text!r} -> {item['kind']} {item['text']!r}")
        return said

    def _open_in_notion(self, text: str):
        """'open my calendar' / 'show me the shopping list' -> MyNotion, if it names the calendar or
        an existing note. Anything else ('open vs code') returns None and goes to the model."""
        m = OPEN_IN_NOTION_RE.match(text or "")
        if not m or not self.notion:
            return None
        what = m.group(1).strip()
        if re.search(r"\b(calendar|schedule|agenda)\b", what, re.I) or \
                re.fullmatch(r"(my\s*)?notion|mynotion|notes", what, re.I) or self.notion.has_note(what) or \
                self.notion.has_notebook(what) or DAILY_RE.match(what):
            return self.notion.open_mynotion(what)
        return None

    def _check_state_bg(self, user_input):
        try:
            state = self.state_engine.check(user_input)
            state.at = time.time()
            self._pending_state = state
        except Exception as e:
            print(f"[UserState] check failed: {e}")

    def _history(self) -> list:
        """This session's turns: full tool traces for the last 4 turns, compact user/assistant text for older turns
        (up to 12 total), or plain text history from the DB after a restart."""
        if self._recent:
            turns = list(self._recent)
            cut = max(0, len(turns) - 4)
            out = []
            for turn in turns[:cut]:
                for m in turn:
                    if m.get("role") == "user" or (m.get("role") == "assistant" and m.get("content") and not m.get("tool_calls")):
                        out.append({"role": m["role"], "content": m["content"]})
            for turn in turns[cut:]:
                out.extend(turn)
            return out
        # her old replies are kept short here: a long, flowery one in the history is copied in every reply after it
        return [dict(m, content=humanize(m["content"], limit=2)) if m.get("role") == "assistant" else m
                for m in self.memory.load_history(limit=6, within_hours=3)]   # (an old topic doesn't follow her into the next day)

    def _save_turn(self, user_input, reply):
        self.memory.save_message("user", user_input)
        self.memory.save_message("assistant", reply)
        self._session_convo += [{"role": "user", "content": user_input},
                                {"role": "assistant", "content": reply}]
        self.session_msgs += 2
        self.last_talked = time.time()

    def _owner_check(self):
        """Opt-in: set ARIA_OWNER=<face profile name> in Engines/.env to restrict laptop/file/phone tools
        to you. Blocks them while the camera sees someone else (a different known face or a stranger)."""
        owner = os.environ.get("ARIA_OWNER")
        if not owner or not self.vision.is_present:
            return True
        who = self.vision.current_user
        return bool(who) and who.lower() == owner.lower()

    def _move_code_to_clipboard(self, reply: str, used) -> str:
        """Code can't be spoken: put code blocks on the clipboard and keep only the prose."""
        blocks = [b.strip("\n") for b in CODE_BLOCK_RE.findall(reply)]
        if not blocks:
            return reply
        if not any(name == "copy_to_clipboard" for name, _ in used):
            result = self.screen.copy_to_clipboard("\n\n".join(blocks))
            if not result.startswith("Copied"):
                return reply  # couldn't copy — leave the code in the bubble
        prose = CODE_BLOCK_RE.sub(" ", reply)
        prose = re.sub(r"(Here'?s|Here is) (the|a|your) [\w ]{0,30}(version|code)\s*:", "", prose, flags=re.I)
        prose = " ".join(prose.split())
        if "clipboard" not in prose.lower():
            prose += " The code is on your clipboard."
        return prose

    def process_text_input(self, user_input: str) -> str:
        """Single text turn without the state check (for non-CLI frontends)."""
        if not user_input:
            return "I didn't receive anything."
        reply, _ = self.handle_turn(user_input, check_state=False)
        return reply

    def _remember_session(self, blocking=False):
        """Extract long-term facts/topics from the conversation that just ended."""
        convo, self._session_convo = self._session_convo, []
        if len(convo) < 2:
            return

        def work():
            known = self.memory.get_memories(200)
            facts, topics = self.llm.extract_facts(convo, known=known)
            norm = lambda f: re.sub(r"^user(?:'s)?\s+(?:is\s+)?|[^a-z0-9 ]", "", f.lower()).strip()
            seen = {norm(f) for f in known}
            facts = [f for f in facts if norm(f) not in seen]      # same fact, different wording of "User …"
            for f in facts:
                self.memory.save_memory(f)
            for t in topics:
                self.memory.log_topic(t)
            if facts or topics:
                print(f"[Memory] Learned {len(facts)} facts, {len(topics)} topics")
            if facts:
                self.memory_note.sync()

        if blocking:
            work()
        else:
            threading.Thread(target=work, daemon=True).start()

    def _save_dictation(self, text: str, title: str) -> str:
        # through the tool engine, so "undo that" can take it back
        return self.tools.execute("add_note", {"text": text, "title": title or "today"})

    def _dictating(self) -> bool:
        return bool(getattr(self, "dictation", None) and self.dictation.active)

    def _open_note_title(self):
        """The title of the note open in MyNotion right now, or None (none open, MyNotion closed or not set up)."""
        try:
            note = self.notion.open_note() if getattr(self, "notion", None) else None
            return (note or {}).get("title") or None
        except Exception:
            return None

    def _app_context_note(self) -> str:
        """Short factual note about the active app's content (MyNotion structure/table, code file, song, etc.)."""
        try:
            from Engines.Activity import active_window
            from Engines.AppContext import context_note, parse_window_context
            wm, title = active_window() or (None, "")
            ctx = parse_window_context(wm, title, notion=getattr(self, "notion", None),
                                       spotify=getattr(self, "spotify", None))
            return context_note(ctx)
        except Exception:
            return ""

    def _active_code_note(self, user_input: str) -> str:
        """Attach the open VS Code / IntelliJ / Rider / PyCharm source file + git diff + mouse selection directly
        to the user prompt on coding questions (0 GPU swap, lets qwen3:30b read crisp code instead of a screenshot)."""
        try:
            if not user_input or not (CODE_CONTEXT_RE.search(user_input) or CODE_IDENT_RE.search(user_input)):
                return ""
            if re.search(r"\bon (?:my |the )?screen\b", user_input, re.I):
                return ""
            from Engines.Activity import active_window
            from Engines.AppContext import format_active_code, read_active_code_context
            wm, title = active_window() or (None, "")
            sel = self.screen.read_selection() if hasattr(getattr(self, "screen", None), "read_selection") else ""
            ctx = read_active_code_context(wm, title, selection=sel)
            return format_active_code(ctx) if ctx else ""
        except Exception:
            return ""

    def _desktop_context_note(self, user_input: str) -> str:
        """Cache-safe live desktop note (MPRIS media, battery, app stretch), attached only when asked."""
        try:
            from Engines.DesktopSensor import DesktopSensor, CONTEXT_QUERY_RE, turn_note
            if not user_input or not CONTEXT_QUERY_RE.search(user_input):
                return ""
            comp = getattr(self, "companion", None)
            sensor = getattr(comp, "sensor", None)
            if sensor is None:
                sensor = getattr(self, "_desktop_sensor", None)
                if sensor is None:
                    sensor = DesktopSensor.from_aria(self)
                    self._desktop_sensor = sensor
            return turn_note(sensor.snapshot(), user_input)
        except Exception:
            return ""

    def _uses_mic(self) -> bool:
        """She transcribes what is said: always in --voice mode, otherwise only after a typed "listen"."""
        return getattr(self, "option", 1) == 2 or bool(getattr(self, "_ears", False))

    def _ears_command(self, text: str):
        """Typing mode: "listen" opens the microphone until she sleeps, "stop listening" closes it now. Returns
        what to say, or None when the message is something else. Never from the phone, and not in --voice mode,
        where she listens anyway."""
        if getattr(self, "option", 1) == 2 or getattr(getattr(self, "tools", None), "_phone", False):
            return None
        if getattr(getattr(self, "dictation", None), "active", False):
            return None                 # while dictating, every sentence belongs in the note
        said = re.sub(r"[^\w ]", " ", text or "")
        said = " ".join(said.split())
        if STOP_LISTEN_RE.fullmatch(said):
            was_on, self._ears = bool(getattr(self, "_ears", False)), False
            self.ui.set_mic_open(self._uses_mic())
            return "Okay, the microphone is off." if was_on else "The microphone is already off."
        if LISTEN_RE.fullmatch(said):
            self._ears = True
            self.ui.set_mic_open(True)
            wake = getattr(self, "_wake_event", None)
            if wake:
                wake.set()              # typed in MyNotion's panel while she sleeps: she has to wake up to hear
            return "I'm listening."
        return None

    def _may_bob(self) -> bool:
        """Her avatar may bob to music now: it shows (awake or keeping you company), she isn't speaking (her own
        voice), and no lesson is on (in class she behaves as always)."""
        companion = getattr(self, "companion", None)
        if not companion or not (getattr(self, "awake", False) or companion.on):
            return False
        if getattr(self, "_ui_state", None) == "speaking":
            return False
        try:
            span = companion.probes.school_span()
        except Exception:
            span = UNKNOWN
        return school_over(companion.now(), span)

    def _typing_now(self) -> bool:
        """You typed in her text box in the last 15 s: you're writing to her, the conversation isn't over."""
        return time.monotonic() - getattr(self.ui, "typed_at", 0.0) < TYPING_KEEPS_S

    def _go_to_sleep(self, line=None, by_user=False, talked=False):
        self._ears = False                       # the microphone never stays open past a conversation
        self.ui.set_mic_open(self._uses_mic())
        if self._dictating():
            saved = self.dictation.finish()      # never lose what was dictated
            print(f"Aria: {saved}")
            self.speak(saved)
        if line:
            self.speak(line)
        companion = getattr(self, "companion", None)
        if companion:
            companion.after_conversation(talked=talked)
        self.ui.set_state("companion")
        self._sleep_request.clear()
        self._slept_at = time.time()
        self.awake = False
        if self.arduino:
            self.arduino.sleep_mode()
        self._remember_session()

    def shutdown(self):
        if self._shutting_down:
            return
        self._shutting_down = True
        print("\nShutting down...")
        try:
            self._stop_app_bridge()
            self.memory.end_session(self.session_id, self.session_msgs)
            self.reminders.stop()
            if getattr(self, "beat", None):
                self.beat.stop()
            if getattr(self, "telegram", None):
                self.telegram.stop()
            self.vision.stop()
            if self.tray:
                self.tray.stop()
            if self.arduino:
                self.arduino.shutdown()
            if self.voice:
                self.voice.close()
            if self.wake:
                self.wake.close()
        finally:
            # os._exit works from any thread (e.g. the tray's Quit button); sys.exit would only end that thread
            os._exit(0)

    # ── Main loop ─────────────────────────────────────────────────────────────

    def _briefing_extras(self) -> str:
        """Weather, new email and today's school for the morning briefing."""
        parts = [self.weather.brief()]
        for source in (getattr(self, "mail", None), getattr(self, "untis", None), getattr(self, "test_prep", None)):
            if source:
                try:
                    parts.append(source.briefing_line())
                except Exception as e:
                    print(f"[Briefing] {type(e).__name__}: {e}")
        return " ".join(p for p in parts if p)

    def _greeting_prompt(self) -> str:
        """Normal short greeting — plus the daily briefing the first time Aria greets Lala each day."""
        prompt = self.context.greeting_prompt(known_user=self._vision_user)
        seen = self._camera_note()
        if seen:
            prompt += f"\n    (Camera: {seen}.)"
        today = time.strftime("%Y-%m-%d")
        if not self.notion or not self._owner_check() or _read_marker(BRIEFING_MARKER) == today:
            return prompt
        try:
            facts = self.notion.daily_briefing(self.reminders)
            extras = self._briefing_extras()
            if extras:
                facts += " " + extras
        except Exception as e:
            print(f"[MyNotion] briefing failed: {e}")
            return prompt
        _write_marker(BRIEFING_MARKER, today)
        try:
            d = datetime.date.today()
            self.notion.show_agenda_card(d, d + datetime.timedelta(days=6), "Next 7 days")
        except Exception as e:
            print(f"[MyNotion] agenda card failed: {e}")
        return (prompt + "\nThis is the first time today, so after the greeting give a short spoken briefing "
                "from these facts (2-4 natural sentences, no lists, skip anything empty, times as spoken words):\n"
                f"{facts}")

    def _not_for_me(self, text: str, since_s: float, asked: bool) -> str | None:
        """Voice mode: why what was heard isn't for Aria (someone else talking, a video), or None. See Addressee.py."""
        if wants_sleep(text):
            return None                    # "go to sleep" always counts, whenever it's said
        expecting = bool(self.confirm.pending or getattr(self, "_unsure_heard", None)
                         or getattr(getattr(self, "quiz", None), "active", None)
                         or self._dictating())
        v = self.vision
        face_age = None
        may_look = getattr(v, "_may_look", None)
        camera_active = (getattr(v, "_running", False)
                         and getattr(v, "_camera_index", None) is not None
                         and (not callable(may_look) or may_look()))
        last_face = getattr(v, "_last_face_at", 0.0) or 0.0
        if camera_active and last_face > 0:
            face_age = time.time() - last_face
        try:
            idle = idle_seconds()
        except Exception:
            idle = None
        # how loud this was next to how loud Lala usually is (learned from what she accepted; needs a few first)
        levels = getattr(self, "_voice_levels", None)
        level = getattr(self.stt, "last_level", 0.0) or 0.0
        ratio = level / sorted(levels)[len(levels) // 2] if levels and len(levels) >= 5 and level else None
        return not_for_aria(text, since_s, asked=asked, expecting=expecting, face_age_s=face_age, idle_s=idle,
                            command=bool(ACTION_RE.search(text)), language=getattr(self.stt, "last_language", None),
                            level_ratio=ratio)

    def _learn_voice_level(self):
        """Something Lala said to Aria: remember how loud it was, for telling her apart from the room."""
        level = getattr(self.stt, "last_level", 0.0) or 0.0
        if level:
            if not hasattr(self, "_voice_levels"):
                self._voice_levels = deque(maxlen=30)
            self._voice_levels.append(level)

    def _check_heard(self, text: str, confidence: float):
        """Voice input she isn't sure about gets a 'did you say …?' instead of being acted on.
        Returns what to act on, or None when she asked back (the answer comes as the next input)."""
        unsure, self._unsure_heard = getattr(self, "_unsure_heard", None), None
        if unsure:
            if YES_RE.match(text):
                return unsure                      # "yes" — act on what she wasn't sure about
            if NO_RE.match(text) and len(text.split()) <= 3:
                self.speak("Okay, say it again?")
                return None
            return text                            # they just said something new
        if confidence < LOW_CONFIDENCE and not (wants_sleep(text) or matches_phrase(SHUTDOWN_PHRASES, text)):
            Diagnostics.problem("misheard", f"{text} ({confidence:.2f})")
            self._unsure_heard = text
            self.speak(f"Sorry, did you say: {text}?")
            return None
        return text

    def _stt_vocabulary(self):
        """Names Aria knows (from her memory and your note titles), so Whisper spells them right."""
        words = []
        try:
            for fact in self.memory.get_memories(60):
                words += re.findall(r"\b[A-Z][a-z]{2,}\b", fact)
        except Exception:
            pass
        if self.notion:
            try:
                # short titles only: Whisper copies a long one ("What Aria knows about me") when it can't
                # make out the audio, and that phrase then counts as said
                words += [n["title"] for n in self.notion._notes()[:25]
                          if len(n["title"]) < 30 and len(n["title"].split()) <= 2 and "aria" not in n["title"].lower()]
            except Exception:
                pass
        return [w for w in dict.fromkeys(words) if w not in ("User", "The", "Has", "Likes", "Is")]

    def _wait_for_wake(self) -> bool:
        """Blocks until Aria should wake up. Returns True if she should."""
        if not getattr(getattr(self, "companion", None), "on", False):
            self.ui.set_state("companion")      # standby is always awake companion mode (no sleeping mode)
        if self.option == 2:
            heard = self.wake.listen_for_wake_word(stop_event=self._wake_event)
            # the camera keeps running while she's awake, like in typing mode: posture, "who's there",
            # focus-mode away detection and "what do you see?" all need it
            return heard or self._wake_event.is_set()

        print("Press Enter (or type in the overlay) to wake Aria..." if HAS_TERMINAL
              else "Sleeping — type in the overlay to wake Aria...")
        while not self._wake_event.is_set():
            if stdin_ready() and read_stdin_line() is not None:
                return True
        return True  # vision triggered

    def run(self, option=None):
        if option is not None:
            self.option = option
        self.ui.set_mic_open(self._uses_mic())      # --voice: open from the start
        while True:
            self.vision.start()  # no-op if already running
            self._wake_event.clear()

            if not self._wait_for_wake():
                continue
            self.awake = True

            if self.arduino:
                self.arduino.startup_animation()

            timeout = SLEEP_TIMEOUT
            if self.announcements.empty() and self.text_inputs.empty() and not self._ears:
                # only greet when nothing is waiting — a reminder or a typed question goes first,
                # and generating a greeting nobody hears would just delay the answer
                opening = tidy_reply(self.llm.chat(self._greeting_prompt(), [], self._base_prompt())) or "Hey!"
                print(f"Aria: {opening}")
                self.speak(opening)

            last_interaction = time.time()
            pending_input = None
            prompted = False  # text mode: print the prompt only once per turn
            said_anything = False   # woke by the wake word but nobody spoke -> "woke_for_nothing" in the problem log

            # ── Conversation loop ──────────────────────────────────────
            while True:
                if self._sleep_request.is_set():
                    self._go_to_sleep(by_user=True)
                    break

                if self._speak_announcements():
                    last_interaction = time.time()
                follow_up = self._say_follow_up()
                if follow_up:
                    last_interaction = time.time()
                    if follow_up.endswith("?"):
                        timeout = CHAT_TIMEOUT

                if self._typing_now():
                    last_interaction = time.time()
                remaining = timeout - (time.time() - last_interaction)
                if remaining <= 0:
                    print("\n[Wake] Going back to sleep.")
                    if not said_anything and self.option == 2:
                        Diagnostics.problem("woke_for_nothing")
                    # say it in voice mode; in text mode the orb dimming is enough
                    self._go_to_sleep("Going to sleep." if self._uses_mic() else None, talked=said_anything)
                    break

                # ── Get input ──
                self.ui.set_state("listening")
                if pending_input:
                    user_input, pending_input = pending_input, None
                elif not self.text_inputs.empty():
                    user_input = fix_typos(self.text_inputs.get())     # typed: 'ope n notes' -> 'open notes'
                elif not self._uses_mic():
                    if not prompted and HAS_TERMINAL:
                        print("You > ", end="", flush=True)
                        prompted = True
                    if not stdin_ready(0.25):
                        continue  # re-check the sleep timeout
                    user_input = fix_typos(read_stdin_line() or "")
                    prompted = False
                else:
                    # short windows so typed input and sleep requests are noticed quickly
                    dictating = self._dictating()
                    if not hasattr(self, "_stt_silence"):
                        self._stt_silence = self.stt.silence_duration
                    self.stt.silence_duration = DICTATION_SILENCE_S if dictating else self._stt_silence
                    user_input = self.stt.listen(start_timeout=min(remaining, 3))
                    self._heard_timing = dict(getattr(self.stt, "last_timing", {}) or {}) if user_input else None
                    if user_input and not dictating:       # dictation takes it as heard ("scratch that" fixes it)
                        # from when you started talking, not when the transcript was ready
                        started = time.time() - sum((self._heard_timing or {}).get(k, 0) for k in ("audio_s", "transcribe"))
                        why = self._not_for_me(user_input, started - last_interaction, timeout > SLEEP_TIMEOUT)
                        if why:
                            print(f"[Heard] ignored ({why}): {user_input!r}")
                            Diagnostics.problem("ignored_speech", f"{why}: {user_input[:100]}")
                            continue
                        self._learn_voice_level()
                        user_input = self._check_heard(user_input, self.stt.last_confidence)
                        if user_input is None:
                            last_interaction = time.time()
                            continue

                if not user_input:
                    continue

                print(f"You: {user_input}")
                self.ui.message("user", user_input)
                said_anything = True
                if CORRECTION_RE.search(user_input):
                    Diagnostics.problem("corrected", f"{user_input}  (after: {self._last_reply[:100]})")
                timeout = SLEEP_TIMEOUT

                # while dictating, "that's all" / "sleep" / "exit" are words to write down or the end of the
                # dictation; only a clear "go to sleep" / "goodbye" ends the conversation
                dictating = self._dictating()
                if (matches_phrase(["go to sleep", "goodbye"], user_input) if dictating else wants_sleep(user_input)):
                    self._go_to_sleep("Alright, going to sleep.", by_user=True)
                    break

                if not dictating and matches_phrase(SHUTDOWN_PHRASES, user_input):
                    self.speak("Shutting down.")
                    self._remember_session(blocking=True)  # finish before os._exit kills threads
                    self.shutdown()
                    return

                last_interaction = time.time()

                try:
                    response, used, interrupted = self._turn_and_speak(user_input)
                    last_interaction = time.time()
                    if not interrupted:
                        self._maybe_follow_up(user_input, response, used)
                    # she asked something: give Lala time to answer before dozing off
                    timeout = CHAT_TIMEOUT if response.rstrip().endswith("?") else SLEEP_TIMEOUT
                    if self._dictating():
                        timeout = DICTATION_TIMEOUT
                except Exception as e:
                    print(f"[Error] {e}")
                    Diagnostics.problem("crash", f"{type(e).__name__}: {e}")
                    self.speak("Something went wrong.")
                    continue

                if interrupted:
                    print(f"You (interrupted): {interrupted}")
                    pending_input = interrupted
                    last_interaction = time.time()
                    continue

                if any(name in MUSIC_TOOLS for name, _ in used):
                    # Music keeps playing, so end the session after one command
                    self._go_to_sleep(talked=True)
                    break


def already_running(hidden: bool, send=None) -> bool:
    """Is an Aria running already? A normal start then opens her text box ("show"); a hidden start (MyNotion's
    Start) only checks ("ping"), so the orb doesn't pop up."""
    if send is None:
        from ui import instance
        send = instance.send
    return send("ping" if hidden else "show")


def _no_ui_command(aria, cmd):
    """A command for a terminal-only Aria: only quit means anything."""
    if cmd == "quit":
        aria.shutdown()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Aria desk assistant")
    parser.add_argument("--voice", action="store_true", help="wake word + speech input instead of keyboard")
    parser.add_argument("--no-ui", action="store_true", help="terminal only, no floating overlay")
    parser.add_argument("--hidden", action="store_true", help="start without showing the orb (MyNotion's Start)")
    # ARIA_ARGS in Engines/.env applies however she's started (aria.sh, autostart, PyCharm)
    args = parser.parse_args(sys.argv[1:] + os.getenv("ARIA_ARGS", "").split())
    option = 2 if args.voice else 1

    from ui import instance
    if already_running(args.hidden):
        print("Aria is already running." if args.hidden else "Aria is already running — opened her text box instead.")
        sys.exit(0)

    if args.no_ui:
        aria = Aria(option=option)
        instance.listen(lambda cmd: _no_ui_command(aria, cmd))
        aria.run()
    else:
        from ui.overlay import run_with_overlay
        run_with_overlay(lambda bridge: Aria(option=option, ui=bridge), visible=not args.hidden)
