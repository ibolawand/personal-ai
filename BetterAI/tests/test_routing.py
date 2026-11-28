import pytest

from Engines.Tool_Engine import ToolEngine


class Any:
    menu = None

    def __getattr__(self, name):
        return lambda *a, **k: None


@pytest.fixture(scope="module")
def tools():
    a = Any()
    return ToolEngine(spotify=a, arduino=a, vision=a, ha=a, reminders=a, focus=a, screen=a, laptop=a, files=a,
                      notion=a, memory_note=a, activity=a, weather=a, undo=a, recall=a, health=a, posture=a, quiz=a, face_learner=lambda name='': 'ok', mail=a, untis=a, dev=a)


def names(tools, text, recent=()):
    return {s["function"]["name"] for s in tools.schemas_for(text, recent)}


@pytest.mark.parametrize("text,needed", [
    ("play no excuses by NF", "play_song"), ("pause the music", "pause_music"), ("open packet tracer", "open_app"),
    ("turn the volume up a bit", "change_laptop_volume"), ("find the pdf about gear trains", "search_file_contents"),
    ("what's this error on my screen?", "look_at_screen"), ("start a pomodoro on c#", "start_focus"),
    ("add eggs to my shopping list", "add_to_list"), ("move the dentist to friday", "move_event"),
    ("I bought the eggs", "check_off"), ("what did we talk about yesterday?", "recall_conversation"),
    ("forget that I'm bored", "forget_about_me"), ("this is my good posture", "remember_good_posture"), ("quiz me on my c# note", "start_quiz"), ("learn my face", "learn_my_face"), ("restore my c# note from yesterday", "restore_note"), ("how many miles is 42 km", "convert_units"), ("what homework do I have?", "school_homework"), ("any tests next week?", "school_exams"), ("when does school end tomorrow", "school_day"), ("is english cancelled today", "school_day"), ("what lessons do I have on friday", "school_day"),
    ("split the bill between 3", "split_bill"), ("are your systems okay?", "system_check"),
    ("remind me at 6 to call mum", "set_reminder"), ("do I need a jacket tomorrow?", "get_weather"),
    ("dim the lights", "set_led_brightness"), ("I live in Vienna", "set_home_city"),
    ("any new emails?", "check_mail"), ("read the one from Mr Huber", "read_mail"),
    ("what did Sara write about friday", "search_mail"), ("reply that I'll be there at 3", "draft_reply"),
    ("write an email to Mr Huber saying I'm sick", "draft_mail"), ("archive that email", "archive_mail"),
    ("mark the mail from Sara as read", "mark_mail_read"), ("remind me to answer that email tomorrow", "mail_todo"),
    ("turn that email into an event", "mail_to_event"), ("always tell me when Sara emails", "mark_sender_important"),
    ("turn on your desk lamp", "mynotion_room"),
    ("play a little tune on the piano", "mynotion_room"),
    ("pet the cat in your room", "mynotion_room"),
    ("what's the git status of this repo?", "git_status"),
    ("show me the git diff", "git_diff"),
    ("commit my changes with message fix typo", "git_commit"),
    ("stash my uncommitted changes", "git_stash"),
    ("is anything running on port 5173?", "dev_status"),
    ("what video is playing in firefox?", "media_status"),
])
def test_the_needed_tool_is_offered(tools, text, needed):
    assert needed in names(tools, text)


def test_small_talk_gets_only_the_core(tools):
    got = names(tools, "how are you?")
    assert got <= ToolEngine.CORE and len(got) < 15


def test_follow_ups_keep_the_recent_group(tools):
    assert "open_file" in names(tools, "the second one", recent={"find_files"})


def test_routing_saves_most_of_the_context(tools):
    import json
    full = len(json.dumps(tools.schemas))
    small = len(json.dumps(tools.schemas_for("add eggs to my shopping list")))
    assert small < full * 0.4


def test_missing_tool_reply_retries_with_everything(aria):
    calls = []

    def fake(prompt, history, system, tools, execute, **_):
        calls.append(len(tools))
        return ("Sorry, I can't do that.", []) if len(calls) == 1 else ("Opened it.", [("open_app", "Opening x.")])
    full = [{"function": {"name": f"t{i}"}} for i in range(20)]
    aria.tools = type("T", (), {"schemas": full, "execute": lambda self, n, a: "",
                                "schemas_for": lambda self, text, recent: full[:5]})()
    aria.llm.chat_with_tools = fake
    reply, used = aria.handle_turn("open the thing", check_state=False)
    assert calls == [5, 20] and reply == "Opened it."


def test_claimed_action_without_tool_is_retried(aria):
    calls = []

    def fake(prompt, history, system, tools, execute, **_):
        calls.append(prompt)
        if len(calls) == 1:
            return "I'll turn the volume down a bit.", []
        return "Turned it down.", [("change_laptop_volume", "Volume 40%.")]
    aria.llm.chat_with_tools = fake
    reply, used = aria.handle_turn("turn the volume down", check_state=False)
    assert len(calls) == 2 and "must call the right tool" in calls[1] and used[0][0] == "change_laptop_volume"


def test_small_talk_is_not_retried(aria):
    aria.llm.replies = [("Pretty good! How are you?", [])]
    aria.handle_turn("how are you", check_state=False)
    assert len(aria.llm.prompts) == 1


def test_led_tools_only_while_the_strip_is_plugged_in():
    """The Arduino controller always exists (it keeps retrying in the background), so Aria offered to change
    the desk lights with nothing plugged in."""
    import types
    strip = types.SimpleNamespace(is_connected=False)
    t = ToolEngine(arduino=strip)
    assert "set_led_color" not in names(t, "make the lights blue")
    strip.is_connected = True                      # plugged in later
    assert "set_led_color" in names(t, "make the lights blue")


def test_arguments_a_tool_does_not_have_are_dropped():
    """The model said "undo that" as undo_last(list_name='shopping'); the made-up argument must not make it fail."""
    from Engines.Tool_Engine import ToolEngine
    calls = []
    t = ToolEngine(undo=type("U", (), {"undo": lambda self: calls.append(1) or "Put it back."})())
    assert t.execute("undo_last", {"list_name": "shopping"}) == "Put it back."
    assert calls == [1]
    assert "32" in t.execute("calculate", {"expression": "16 * 2", "precision": 2})     # real arguments still arrive


def test_dropped_arguments_are_logged(monkeypatch):
    from Engines import Diagnostics
    from Engines.Tool_Engine import ToolEngine
    problems = []
    monkeypatch.setattr(Diagnostics, "problem", lambda kind, detail="", **k: problems.append((kind, detail)))
    t = ToolEngine(undo=type("U", (), {"undo": lambda self: "Put it back."})())
    t.execute("undo_last", {"list_name": "shopping"})
    t.execute("calculate", {"expression": "1 + 1"})
    assert problems == [("dropped_arg", "undo_last: list_name")]


def test_parse_piano_notes_and_mynotion_room_tool():
    from Engines.Tool_Engine import ToolEngine, parse_piano_notes

    assert parse_piano_notes("C4, E4, G4") == [0, 4, 7]
    assert parse_piano_notes("0, 23, 99, -2") == [0, 23, 23, 0]
    assert parse_piano_notes("") == [0, 4, 7, 11]

    calls = []
    t = ToolEngine(notion=Any(), on_room=lambda action, keys=None: calls.append((action, keys)) or f"Done {action}.")
    assert t.execute("mynotion_room", {"action": "lamp_on"}) == "Done lamp_on."
    assert t.execute("mynotion_room", {"action": "piano", "keys": "C4,E4,G4"}) == "Done piano."
    assert calls == [("lamp_on", None), ("piano", "C4,E4,G4")]


def test_weather_is_routed_only_on_weather_queries_not_banter_or_exams(tools):
    assert "get_weather" not in names(tools, "wow really? on sunday no exam?")
    assert "get_weather" not in names(tools, "yh true")
    assert "get_weather" in names(tools, "do I need a jacket tomorrow?")
    assert "get_weather" in names(tools, "is it raining outside?")


def test_gibberish_after_tool_turn_stays_tool_free_while_real_follow_up_keeps_tools(aria):
    aria._recent.append([
        {"role": "user", "content": "any events tomorrow?"},
        {"role": "assistant", "content": "", "tool_calls": [{"function": {"name": "get_events", "arguments": {}}}]},
        {"role": "tool", "tool_name": "get_events", "content": "Nothing tomorrow."},
        {"role": "assistant", "content": "Nothing tomorrow."},
    ])
    # Gibberish / casual agreement right after a tool turn must NOT run spurious tools (e.g. list_reminders)
    ran = []
    aria.tools.execute = lambda name, args: ran.append(name) or "should not run"
    aria.llm.replies = [("Haha what was that?", [("list_reminders", "Not needed: Lala is just chatting. Answer in words.")])]

    def fake_chat_with_tools(prompt, history, system_prompt, schemas, execute, **kw):
        res = execute("list_reminders", {})
        return ("Haha what was that?", [("list_reminders", res)])

    aria.llm.chat_with_tools = fake_chat_with_tools
    reply, used = aria.handle_turn("please sdsadasd", check_state=False)
    assert ran == []
    assert used == []

    # A real follow-up ("what about friday?") still runs tools
    reply2, used2 = aria.handle_turn("what about friday?", check_state=False)
    assert ran == ["list_reminders"]


def test_long_chat_history_keeps_12_turns_compacts_old_tools_and_folds_follow_ups(aria):
    for i in range(8):
        aria._recent.append([
            {"role": "user", "content": f"q{i}"},
            {"role": "assistant", "content": "", "tool_calls": [{"function": {"name": "read_active_code", "arguments": {}}}]},
            {"role": "tool", "tool_name": "read_active_code", "content": f"code {i}"},
            {"role": "assistant", "content": f"a{i}"},
        ])
    # Follow-up bubble folds into the last turn instead of evicting q0
    aria.remember_said("also one more thought")
    assert len(aria._recent) == 8
    assert aria._recent[-1][-1] == {"role": "assistant", "content": "also one more thought"}

    hist = aria._history()
    # Early turn (q0) keeps user/assistant text but strips bulky tool traces; recent turn (q7) keeps tool traces
    assert {"role": "user", "content": "q0"} in hist
    assert {"role": "assistant", "content": "a0"} in hist
    assert not any(m.get("role") == "tool" and m.get("content") == "code 0" for m in hist)
    assert any(m.get("role") == "tool" and m.get("content") == "code 7" for m in hist)


def test_active_code_note_triggers_on_camelcase_identifier(aria, tmp_path, monkeypatch):
    import Engines.Activity as Act
    import Engines.AppContext as AC

    proj = tmp_path / "GardenApp"
    proj.mkdir()
    f = proj / "Plot.java"
    f.write_text("public class Plot { public void removePlot() { this.garden = null; } }\n")
    monkeypatch.setattr(Act, "active_window", lambda: ("jetbrains-idea", "GardenApp – Plot.java"))
    monkeypatch.setenv("FILE_ROOTS", str(tmp_path))

    note = aria._active_code_note("the removePlot why does just set it to null?")
    assert "Plot.java (Java)" in note
    assert "this.garden = null;" in note
