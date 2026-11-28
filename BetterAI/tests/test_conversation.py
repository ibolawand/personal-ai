"""How Aria talks: filters, rewrites of repeated/stock replies, quiet hours."""

import datetime as dt
import time
import types

import pytest

import main
from main import SentenceStreamer, matches_phrase, tidy_reply


# ── text filters ──

def test_tidy_reply_drops_stock_lines_and_emojis():
    assert tidy_reply("I'm here and ready to help. The meeting is at 3. 😊") == "The meeting is at 3."
    assert tidy_reply("Done! Let me know if you need anything else.") == "Done!"
    assert tidy_reply("I’m just a desk AI. Sure thing.") == "Sure thing."     # curly apostrophe


@pytest.mark.parametrize("text,match", [("go to sleep", True), ("Aria, please go to sleep", True),
                                        ("remind me to sleep at 11", False), ("quit spotify", False)])
def test_sleep_phrases_need_the_whole_message(text, match):
    assert matches_phrase(main.SLEEP_PHRASES + main.SHUTDOWN_PHRASES, text) is match


def test_regexes():
    assert main.CONFUSED_RE.match("what?") and main.CONFUSED_RE.match("huh") and not main.CONFUSED_RE.match("what time is it")


def stream(text, previous=()):
    out = []
    s = SentenceStreamer(out.append, previous=previous)
    for i in range(0, len(text), 7):      # arrives in small chunks, like from the model
        s.feed(text[i:i + 7])
    s.flush()
    return out, s


def test_streamer_splits_sentences_and_skips_code():
    out, s = stream("First one. Here's code:\n```py\nprint(1)\n```\nAnd done.")
    assert out == ["First one.", "Here's code:", "And done."] and s.saw_code


def test_streamer_never_speaks_a_repeat():
    out, s = stream("I see. Have a great evening!", previous=["I see. Have a great evening!"])
    assert out == [] and s.count == 0


def test_streamer_releases_held_sentences_once_the_reply_differs():
    out, _ = stream("I see. That's actually great news!", previous=["I see. Have a great evening!"])
    assert out == ["I see.", "That's actually great news!"]


def test_streamer_holds_everything_after_a_stock_opener():
    out, s = stream("I'm here and ready to help. How are you?")
    assert out == [] and s.robotic_start


@pytest.mark.parametrize("text,expected", [
    ("Done, milk's on the list. Want me to add anything else?", "Done, milk's on the list."),
    ("Volume's at 40. Do you want me to turn it down more?", "Volume's at 40."),
    ("Oh nice, carbonara! Should I put on some cooking music?", "Oh nice, carbonara!"),
    ("That sounds rough. Would you like me to set a timer for a break?", "That sounds rough."),
    ("It's 14 degrees. I can also check tomorrow if you want.", "It's 14 degrees."),
    ("Haha fair. If you want, I can remind you later.", "Haha fair."),
    ("Ugh, exams. Would you like some music to focus?", "Ugh, exams."),
    # kept: real questions, feelings, and a reply that is only an offer
    ("Aw, I'm sorry. Want to tell me what happened, or should I just keep you company?",
     "Aw, I'm sorry. Want to tell me what happened, or should I just keep you company?"),
    ("Nice! How did the exam go?", "Nice! How did the exam go?"),
    ("Want me to open Spotify?", "Want me to open Spotify?"),
])
def test_trailing_offers_are_dropped(text, expected):
    assert tidy_reply(text) == expected


def test_offers_are_kept_while_a_confirmation_is_pending():
    assert tidy_reply("Found two events. Should I delete both?", keep_offers=True) == \
        "Found two events. Should I delete both?"


def test_streamer_drops_offers_unless_confirming():
    out, _ = stream("Done, it's on the list. Want me to add bread too?")
    assert out == ["Done, it's on the list."]
    out = []
    s = SentenceStreamer(out.append, keep_offers=lambda: True)
    s.feed("Found it. Should I delete it? ")
    s.flush()
    assert out == ["Found it.", "Should I delete it?"]


def test_handle_turn_drops_the_offer(aria):
    aria.llm.replies = [("Pretty good, just glowing here. Want me to play some music?", [])]
    reply, _ = aria.handle_turn("how are you", check_state=False)
    assert reply == "Pretty good, just glowing here."


# ── handle_turn rewrites ──

def test_repeated_reply_is_rewritten(aria):
    aria._recent.append([{"role": "user", "content": "i see"},
                         {"role": "assistant", "content": "I see. Have a great evening!"}])
    aria.llm.replies = [("I see. Have a great evening!", [])]
    aria.llm.chats = ["Haha, okay. Anything fun planned tonight?"]
    reply, _ = aria.handle_turn("no", check_state=False)
    assert reply == "Haha, okay. Anything fun planned tonight?"


def test_stock_reply_is_rewritten(aria):
    aria.llm.replies = [("I'm here and ready to help.", [])]
    aria.llm.chats = ["Pretty good! Quiet evening so far. How are you?"]
    reply, _ = aria.handle_turn("how are u", check_state=False)
    assert reply == "Pretty good! Quiet evening so far. How are you?"


def test_failed_rewrites_fall_back_to_a_line_from_code(aria):
    aria._recent.append([{"role": "user", "content": "x"}, {"role": "assistant", "content": "I'm here to help."}])
    aria.llm.replies = [("I'm here to help.", [])]
    aria.llm.chats = ["I'm here to help.", "I'm here to help."]
    reply, _ = aria.handle_turn("hate u", check_state=False)
    assert reply == "Ouch. Alright, what did I do?"


def test_repeat_after_a_tool_call_is_fine(aria):
    aria._recent.append([{"role": "user", "content": "volume up"},
                         {"role": "assistant", "content": "Volume is at 60%."}])
    aria.llm.replies = [("Volume is at 60%.", [("change_laptop_volume", "Volume is at 60%.")])]
    reply, _ = aria.handle_turn("turn it up a bit", check_state=False)
    assert reply == "Volume is at 60%." and aria.llm.chats == []


def test_open_my_calendar_goes_to_mynotion_in_code(aria, _never_launch_anything, monkeypatch):
    import Engines.NotionEngine as N
    monkeypatch.setattr(N.os.path, "exists", lambda p: True)
    reply, used = aria.handle_turn("open my calendar", check_state=False)
    assert used[0][0] == "open_mynotion" and aria.llm.prompts == []
    assert _never_launch_anything[-1][1] == "--open=calendar"


def test_confused_gets_a_rephrase_instruction(aria):
    aria._recent.append([{"role": "user", "content": "hi"}, {"role": "assistant", "content": "Long day?"}])
    aria.llm.replies = [("I asked whether your day was long.", [])]
    aria.handle_turn("what?", check_state=False)
    assert "didn't get what you just said" in aria.llm.prompts[0]


def test_confirmation_is_decided_in_code(aria):
    done = []
    aria.confirm.request("delete the event", lambda: done.append(1) or "Deleted.")
    reply, used = aria.handle_turn("yes", check_state=False)
    assert reply == "Deleted." and done == [1] and aria.llm.prompts == []


def test_quiet_hours_wrap_midnight():
    import Engines.Desk as D
    assert D.in_quiet_hours(dt.datetime(2026, 1, 1, 23, 0))
    assert D.in_quiet_hours(dt.datetime(2026, 1, 1, 7, 0))
    assert not D.in_quiet_hours(dt.datetime(2026, 1, 1, 12, 0))


# ── voice input she isn't sure about ──

def test_unsure_voice_input_is_asked_back(aria):
    said = []
    aria.speak = said.append
    assert aria._check_heard("no pitch", 0.3) is None
    assert said == ["Sorry, did you say: no pitch?"]
    assert aria._check_heard("yes", 0.9) == "no pitch"          # confirmed: act on it


def test_unsure_then_no_asks_to_repeat(aria):
    said = []
    aria.speak = said.append
    aria._check_heard("open packed racer", 0.2)
    assert aria._check_heard("no", 0.9) is None and said[-1] == "Okay, say it again?"
    assert aria._check_heard("open packet tracer", 0.9) == "open packet tracer"


def test_confident_input_passes_and_sleep_is_never_questioned(aria):
    aria.speak = lambda t: None
    assert aria._check_heard("what's the time", 0.8) == "what's the time"
    assert aria._check_heard("go to sleep", 0.2) == "go to sleep"


def test_whisper_hallucinations_are_recognised():
    from speech_to_text import HALLUCINATIONS
    for t in ["Thanks for watching!", "Thank you.", "you", "Please subscribe", "Alright, have a great week."]:
        assert HALLUCINATIONS.match(t), t
    for t in ["thank you, that helped", "open youtube", "subscribe me to the newsletter please"]:
        assert not HALLUCINATIONS.match(t), t


# voice tone per sentence: tests/test_voice_style.py


def test_due_reminder_shows_a_card_and_snooze_works(aria, memory):
    import queue, threading
    from Engines.Reminders import Reminders
    cards, msgs = [], []
    aria.ui.show_card = cards.append
    aria.ui.message = lambda role, text: msgs.append(text)
    aria.ui.set_state = lambda s: None
    aria.reminders = Reminders(memory, on_due=lambda r: None)
    aria.focus = types.SimpleNamespace(finish=lambda: "", end_break=lambda: "")
    aria.ha = None
    aria.vision = types.SimpleNamespace(is_present=True)
    aria.announcements, aria._wake_event = queue.Queue(), threading.Event()
    r = {"id": 1, "text": "call mum", "kind": "reminder", "due": time.time(), "created": time.time()}
    aria.reminders.last_fired = r
    aria._on_reminder_due(r)
    assert cards == [{"type": "reminder", "title": "Reminder", "text": "Call mum."}]
    aria.snooze_from_card(10)
    assert msgs == ["Snoozed 'call mum' for 10 min."] or msgs[0].startswith("Snoozed 'call mum'")
    assert len(aria.reminders.pending()) == 1


# ── quick capture ──

def test_capture_falls_back_to_the_inbox(aria):
    msgs = []
    aria.ui.message = lambda role, text: msgs.append(text)
    aria.llm.replies = [("", [])]                       # the model filed nothing
    aria.quick_capture("idea: a plant-watering robot")
    assert msgs == ["✓ Saved to your Inbox."]
    assert "plant-watering robot" in aria.notion.read_note("Inbox")


def test_capture_only_offers_filing_tools(aria):
    seen = {}

    def fake(prompt, history, system, tools, execute, **_):
        seen["tools"] = [t["function"]["name"] for t in tools]
        return "Added.", [("add_to_list", "Added batteries to your Shopping list.")]
    aria.tools = types.SimpleNamespace(schemas=[{"function": {"name": n}} for n in
                                                ("add_to_list", "add_event", "play_song", "close_app")],
                                       execute=lambda n, a: "")
    aria.llm.chat_with_tools = fake
    aria.ui.message = lambda role, text: None
    assert aria.quick_capture("buy batteries") == "Added batteries to your Shopping list."
    assert seen["tools"] == ["add_to_list", "add_event"]


def test_capture_ideas_and_links_go_to_the_inbox_directly(aria):
    aria.ui.message = lambda role, text: None
    assert aria.quick_capture("idea: aria could water my plants") == "Saved to your Inbox."
    assert aria.quick_capture("https://example.com/recipe") == "Saved to your Inbox."
    inbox = aria.notion.read_note("Inbox")
    assert "water my plants" in inbox and "example.com/recipe" in inbox and aria.llm.prompts == []


@pytest.mark.parametrize("text,spoken", [
    ("I study C# and SQL.", "I study C sharp and SQL."), ("It's in MyNotion.", "It's in My Notion."),
    ("Open VS Code.", "Open V S Code."), ("It's 3°C, 42 km away.", "It's 3 degrees Celsius, 42 kilometers away."),
    ("e.g. eggs", "for example eggs"), ("That's 12,50 €.", "That's 12,50 euros."), ("1 h 20 min", "1 hour 20 minutes"), ("2 h", "2 hours"),
    ("school's done! Maths test Thursday, btw", "school's done! Maths test Thursday, by the way"),
    ("BTW idk, tbh.", "by the way I don't know, to be honest."), ("coffee w/ milk, w/o sugar", "coffee with milk, without sugar"),
    ("the subtweet and burn stay", "the subtweet and burn stay"),
])
def test_pronunciation(text, spoken):
    from Engines.voice_engine import normalize_for_tts
    assert normalize_for_tts(text) == spoken


@pytest.mark.parametrize("text,expected", [
    ("Oh, I can! Let me find a calm song to help you relax.", "Oh, I can!"),
    ("Aww, boredom is tricky. I'll put on something chill.", "Aww, boredom is tricky."),
    ("Got it, I'll remind you at 6.", "Got it, I'll remind you at 6."),          # a done action, kept
    ("Let me find a calm song.", "Let me find a calm song."),                    # nothing else to say: kept
])
def test_promises_without_action_are_dropped(text, expected):
    assert tidy_reply(text) == expected


def test_a_stale_mood_flag_is_not_used(aria, monkeypatch):
    import types as t
    monkeypatch.setattr(main, "MOOD_CHECK", True)
    aria.state_engine = t.SimpleNamespace(check=lambda text: t.SimpleNamespace(should_ask=False))
    aria._pending_state = t.SimpleNamespace(should_ask=True, reason="down", suggested_question="you okay?",
                                            at=time.time() - 3600)
    aria.llm.replies = [("Ha, rude.", [])]
    aria.handle_turn("pitch")
    assert "seems down" not in aria.llm.prompts[0]


def test_mood_check_is_off_by_default(aria):
    called = []
    aria.state_engine = types.SimpleNamespace(check=lambda text: called.append(text))
    aria.llm.replies = [("Hey!", [])]
    aria.handle_turn("hi")
    time.sleep(0.05)
    assert called == [] and main.MOOD_CHECK is False


def test_open_todays_note_goes_to_mynotion(aria, _never_launch_anything, monkeypatch):
    import Engines.NotionEngine as N
    monkeypatch.setattr(N.os.path, "exists", lambda p: True)
    reply, used = aria.handle_turn("open today's note", check_state=False)
    assert reply == "Opening today's note in MyNotion." and used[0][0] == "open_mynotion"
    assert aria.notion._daily_note(create=False) is not None


@pytest.mark.parametrize("text,expected", [   # replies from the real log
    ("VS Code is open. Need help with anything specific?", "VS Code is open."),
    ("Aww, boredom is a tricky one. Want to try something new? Maybe a calm song to help you relax?",
     "Aww, boredom is a tricky one. Want to try something new?"),
    ("Aww, you're too quick! But don't worry, I'm here if you change your mind. Or maybe I can find a cool song for "
     "you later?", "Aww, you're too quick!"),
    ("Aww, that's a bit of a bummer. Let me try something different — maybe I can find a cool song or a fun fact to "
     "keep things interesting. What do you think?", "Aww, that's a bit of a bummer."),
    ("Oh nice! A new job?", "Oh nice! A new job?"),                                   # a real question stays
    ("Wait, really? What do you think?", "Wait, really? What do you think?"),
])
def test_real_log_offers(text, expected):
    assert tidy_reply(text) == expected


def test_streamer_drops_the_dangling_question_too():
    out, _ = stream("Bummer. Maybe I can find a cool song for you. What do you think?")
    assert out == ["Bummer."]


def test_prompt_lists_only_connected_things(aria):
    aria.arduino, aria.spotify = None, object()
    aria.vision = types.SimpleNamespace(_camera_index=0)
    p = aria._base_prompt()
    assert "desk LEDs" not in p and "music, " in p
    assert p.endswith("Not connected right now, so never offer or mention them as something you can do: "
                      "desk lights / LEDs.")
    aria.arduino = object()
    assert aria._base_prompt() == main.BASE_PROMPT


@pytest.mark.parametrize("text", ["this is my good posture", "remember how I'm sitting", "that's my correct posture",
                                  "remember my posture"])
def test_good_posture_is_handled_in_code(aria, text):
    aria.posture = types.SimpleNamespace(set_reference=lambda: "Got it, that's your good posture.")
    reply, used = aria.handle_turn(text, check_state=False)
    assert used == [("remember_good_posture", reply)] and aria.llm.prompts == []


def test_copied_speaker_label_is_never_spoken():
    out = []
    s = main.SentenceStreamer(out.append)
    for chunk in ["Ar", "ia: Pretty", " good! How ", "was school?"]:
        s.feed(chunk)
    s.flush()
    assert out == ["Pretty good!", "How was school?"]
    assert main.tidy_reply("**Aria:** Done, milk's on the list.") == "Done, milk's on the list."
    assert main.tidy_reply("Aria said hi.") == "Aria said hi."


def test_no_clingy_lines():
    assert tidy_reply("Hey Lawand! It's been a while, I missed you! How was your day?") == "Hey Lawand! How was your day?"
    assert tidy_reply("I've been waiting for you. What's up?") == "What's up?"
    assert tidy_reply("Did you miss the bus?") == "Did you miss the bus?"


@pytest.mark.parametrize("text", ["Just go to sleep.", "I said shut up.", "good night aria", "okay bye",
                                  "you can go to sleep now", "be quiet", "stop listening", "that's all, thanks",
                                  "go to sleep", "goodbye"])
def test_short_goodbyes_put_her_to_sleep(text):
    assert main.wants_sleep(text)


@pytest.mark.parametrize("text", ["remind me to go to sleep at 11", "how much sleep do I need",
                                  "set a timer so I go to sleep in 20 minutes", "I couldn't sleep last night at all",
                                  "my friend said shut up to me today and I was really annoyed by it"])
def test_other_sleep_words_dont(text):
    assert not main.wants_sleep(text)


def test_did_you_miss_me_is_dropped():
    assert tidy_reply("Hey there! Did you miss me? How was your day?") == "Hey there! How was your day?"


def test_unplugged_led_strip_is_not_offered(aria):
    aria.spotify = object()
    aria.vision = types.SimpleNamespace(_camera_index=0)
    aria.arduino = types.SimpleNamespace(is_connected=False)
    assert "desk LEDs" not in aria._base_prompt()
    aria.arduino.is_connected = True
    assert aria._base_prompt() == main.BASE_PROMPT


# ── small talk like a person: short, plain, no theatre ──
# From the real log (2026-11-15): replies of 15 lines, one fragment per line, each ending "(Also — it's 4:03. Your
# timer's still running. You're still here. And I'm still… just here.)". Lala: "your answers feel like a robot".

POEM = ("Ohhh, 4 PM?  \n\nThat's the *perfect* time for a break.  \n\nYou've been studying a while.  \n\n"
        "Your brain's running on fumes.  \n\nGo stretch.  \n\n"
        "(Also — it's 4:03. Your timer's still running. You're still here. And I'm still… just here. With you.)")


def test_small_talk_is_cut_to_a_short_plain_paragraph():
    said = main.humanize(POEM, "it is 4pm here")
    assert said == "That's the perfect time for a break. You've been studying a while. Your brain's running on fumes."


@pytest.mark.parametrize("line", [
    "And I'm still… just here.", "I'm right here with you.", "You're still here.", "Just you and me and the quiet.",
    "Your screen's still on.", "The music's still playing.", "You haven't moved much.",
    "I've been listening to your music in the background.", "I want you to feel seen.", "And that… matters.",
    "I'm just glowing on your desk.", "You're not nothing.",
    # the made-up "glow effect" she kept offering (2026-11-22)
    "I was just thinking about that glow effect we were gonna try.", "I'm already glowing for you, silly.",
    "I'll just glow a little.", "Let me turn on the glow.", "Do you think I look better with a glow or without?"])
def test_theatre_lines_are_dropped_from_small_talk(line):
    assert main.humanize(f"Fair enough. {line} What are you studying?", "idk") == "Fair enough. What are you studying?"


def test_the_clock_stays_when_lala_asks_for_it():
    assert main.humanize("It's 4:03 already. Nearly done.", "omg please") == "Nearly done."
    assert main.humanize("It's 4:03 already. Nearly done.", "what time is it") == "It's 4:03 already. Nearly done."
    assert main.humanize("I'm right here.", "are you there") == "I'm right here."      # all she said: kept


def test_her_own_words_are_not_echoed_back():
    assert main.humanize("Ohhh — annoying? Ha, what did I do?", "never thought an ai can be annoying") == \
        "Ha, what did I do?"
    assert main.humanize("Wait, you play piano? What kind of stuff?", "i make music") == \
        "Wait, you play piano? What kind of stuff?"


def test_the_voice_says_what_the_bubble_shows():
    out = []
    s = SentenceStreamer(out.append, chat_about="it is 4pm here")
    for i in range(0, len(POEM), 7):
        s.feed(POEM[i:i + 7])
    s.flush()
    assert out == ["That's the perfect time for a break.", "You've been studying a while.",
                   "Your brain's running on fumes."]


def test_a_chat_reply_is_humanized_and_a_long_answer_is_not(aria):
    aria.llm.replies = [(POEM, []), ("One. Two. Three. Four. Five.", [])]
    reply, _ = aria.handle_turn("it is 4pm here", check_state=False)
    assert reply.count(".") == 3 and "*" not in reply and "\n" not in reply and "still" not in reply
    reply, _ = aria.handle_turn("explain how a transformer works", check_state=False)
    assert reply == "One. Two. Three. Four. Five."


def test_the_clock_is_not_repeated_on_every_chat_turn(aria):
    aria.context.moment = lambda: "It is evening on Saturday, 19:42."
    aria.handle_turn("hey", check_state=False)
    assert "19:42" in aria.llm.prompts[-1]                    # a conversation starts with it
    aria.handle_turn("idk just thinking", check_state=False)
    assert "19:42" not in aria.llm.prompts[-1]                # chatting: she recited it otherwise
    aria.handle_turn("what time is it", check_state=False)
    assert "19:42" in aria.llm.prompts[-1]


def test_old_long_replies_come_back_short_after_a_restart(aria):
    aria.memory.load_history = lambda limit=6, within_hours=None: [{"role": "user", "content": "hi"}, {"role": "assistant", "content": POEM}]
    assert aria._history()[1]["content"].count(".") <= 2 and aria._history()[0]["content"] == "hi"


def test_plain_chat_runs_no_tools_but_keeps_the_start_of_the_prompt(aria):
    """From real use: "don't wait" made her list every note, an insult made her read one. And with no tools at all in
    chat, the next command made the model read every tool again (40-100 s): chat keeps the tools every message
    gets, and a call she makes anyway is turned down and forgotten."""
    import main
    seen, ran = [], []

    def chat(prompt, history, system, schemas, execute, **_):
        seen.append([s["n"] for s in schemas])
        result = execute("search_notes", {"query": "x"})
        aria.llm.last_trace = [{"role": "assistant", "content": "", "tool_calls": [1]},
                               {"role": "tool", "content": result}, {"role": "assistant", "content": "Same here."}]
        return "Same here.", [("search_notes", result)]
    aria.llm.chat_with_tools = chat
    aria.tools.schemas_for = lambda text, recent=(): [{"n": "core"}] + ([{"n": "group"}] if text else [])
    aria.tools.schemas = [{"n": "core"}, {"n": "group"}]
    aria.tools.execute = lambda name, args: ran.append(name) or "3 notes."
    reply, used = aria.handle_turn("nothing i am bored", check_state=False)
    assert seen == [["core"]] and not ran and not used
    assert aria.llm.last_trace == [{"role": "assistant", "content": "Same here."}]
    aria.handle_turn("add milk to my list", check_state=False)
    assert seen[-1] == ["core", "group"] and ran == ["search_notes"], "a command gets its tools and they run"


def test_saying_cant_in_plain_chat_is_not_a_missing_tool(aria):
    """Every "missing tool" retry in a week of real use was chat ("I can't get pregnant", "I can't wander"), and the
    retry sends all ~110 tools: the slowest thing she does."""
    seen = []

    def chat(prompt, history, system, schemas, execute, **_):
        seen.append(len(schemas))
        return "I can't wander, I'm stuck on your laptop.", []
    aria.llm.chat_with_tools = chat
    aria.tools.schemas_for = lambda text, recent=(): [{"n": 1}]
    aria.tools.schemas = [{"n": i} for i in range(20)]
    reply, _ = aria.handle_turn("wander", check_state=False)
    assert seen == [1] and "wander" in reply
    aria.handle_turn("open the thing", check_state=False)          # a command: there the retry stays
    assert seen == [1, 1, 20]



def test_a_summary_is_not_a_reorganised_note(aria):
    """Asked for "a short summary at the top of this note" the model called organize_note, which rearranges the
    whole note. Which tool a summary needs is decided in code."""
    ran = []
    aria.tools.execute = lambda name, args: ran.append((name, args)) or "Done."

    def chat(prompt, history, system, schemas, execute, **_):
        return "Done.", [("organize_note", execute("organize_note", {"title": "Biology"}))]
    aria.llm.chat_with_tools = chat
    aria.handle_turn("put a short summary at the top of this note", check_state=False)
    assert ran == [("edit_note", {"change": "summary", "title": "Biology"})]
    ran.clear()
    aria.handle_turn("tidy up my biology note", check_state=False)
    aria.handle_turn("organise this note and put a summary on top", check_state=False)
    assert [n for n, _ in ran] == ["organize_note", "organize_note"], "asked to organise, she organises"


def test_steered_summary_records_edit_note_in_used_and_trace(aria, monkeypatch):
    from types import SimpleNamespace
    import llm_engine as LE
    ran = []
    aria.llm = LE.LLMEngine(model="fake")
    aria.tools.execute = lambda name, args: ran.append((name, args)) or "Done."
    turns = iter([
        SimpleNamespace(message=SimpleNamespace(
            content="",
            tool_calls=[SimpleNamespace(function=SimpleNamespace(name="organize_note", arguments={"title": "Biology"}))],
        )),
        SimpleNamespace(message=SimpleNamespace(content="Added a summary at the top.", tool_calls=None)),
    ])
    monkeypatch.setattr(LE.ollama, "chat", lambda **kw: next(turns))
    reply, used = aria.handle_turn("put a short summary at the top of this note", check_state=False)
    assert ran == [("edit_note", {"change": "summary", "title": "Biology"})]
    assert used == [("edit_note", "Done.")]
    assert aria.llm.last_trace[0]["tool_calls"][0]["function"]["name"] == "edit_note"
    assert aria.llm.last_trace[1]["tool_name"] == "edit_note"
    assert "summary" in reply.lower()


def test_humanize_strips_stray_asterisks_but_keeps_multiplication():
    assert main.humanize("i see oki :(*", "i see oki :(") == "i see oki :("
    assert main.humanize("*sigh* well okay then *", "hello") == "sigh well okay then"
    assert main.humanize("that is 2 * 3", "hello") == "that is 2 * 3"


def test_glow_sticks_are_still_fine():
    assert main.humanize("Glow sticks need a chemical reaction. Cool, right?", "how do glow sticks work") == \
        "Glow sticks need a chemical reaction. Cool, right?"


def test_after_a_restart_only_recent_talk_comes_back(memory):
    import sqlite3, database
    memory.save_message("user", "try the glow effect")
    memory.save_message("assistant", "ok")
    with sqlite3.connect(database.DB_FILE) as conn:
        conn.execute("UPDATE messages SET ts = datetime('now', '-5 hours')")
    memory.save_message("user", "going to gym soon")
    memory.save_message("assistant", "Nice!")
    assert [m["content"] for m in memory.load_history(limit=6, within_hours=3)] == ["going to gym soon", "Nice!"]
    assert len(memory.load_history(limit=6)) == 4


def test_a_note_named_in_the_message_wins_over_this(aria):
    ran = []
    aria.tools.execute = lambda name, args: ran.append((name, args)) or "Done."
    execute = aria._steered("fix the spelling in my biology note")
    execute("edit_note", {"change": "fix_spelling", "title": "this"})
    assert ran == [("edit_note", {"change": "fix_spelling", "title": "biology"})]
    ran.clear()
    aria._steered("translate this note into English")("edit_note", {"change": "translate", "title": "this"})
    assert ran[0][1]["title"] == "this"                  # no note named: the open one
    assert main._named_note("organise my notes on the war") is None
    assert main._named_note("fix my world war two note") == "world war two"


def test_cold_or_pushy_small_talk_lines_are_dropped():
    assert main.humanize("I'm not waiting. What do you want to do?", "don't wait") == "I'm not waiting."
    assert "dramatic" not in main.humanize("Me being dramatic again. Wanna hear a weird fact?", "lol")
    # only a cold line: it is kept rather than saying nothing
    assert main.humanize("What do you want?", "hi") == "What do you want?"


def test_tidy_reply_drops_star_emphasis_but_keeps_maths():
    assert main.tidy_reply("But I *can* pretend.") == "But I can pretend."
    assert main.tidy_reply("That's 2 * 3 = 6.") == "That's 2 * 3 = 6."
