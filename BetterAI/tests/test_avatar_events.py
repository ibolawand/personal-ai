import pytest

from Engines.AvatarEvents import action_for, focus_scene
from Engines.Tool_Engine import ToolEngine, _tool
from ui.avatar_view import AvatarLink


@pytest.mark.parametrize("name,result,expected", [
    ("set_timer", "Timer set for 5 minutes.", "timerSaved"),
    ("set_reminder", "I'll remind you to call mum at 18:00.", "timerSaved"),
    ("add_note", "Created the note 'Biology'.", "noteSaved"),
    ("check_off", "Ticked off eggs.", "taskDone"),
    ("git_commit", "Committed in BetterAI: [main 1234abc] Fix bug", "taskDone"),
    ("git_stash", "Saved working directory and index state WIP", "taskDone"),
    ("tidy_downloads", "Moved 4 files into folders.", "taskDone"),
    ("confirmation", "Committed in BetterAI: [main 1234abc] Fix bug", "taskDone"),
    ("confirmation", "Okay, cancelled.", None),
    ("confirmation", "That failed: permission denied", None),
    ("check_off", "Unticked eggs.", None),
    ("set_timer", "Timer length has to be more than zero.", None),
    ("add_note", "NEEDS CONFIRMATION: overwrite it?", None),
    ("add_note", "Couldn't open the database.", None),
    ("read_note", "Created the note 'this is quoted text'.", None),
])
def test_only_known_completed_actions_are_acknowledged(name, result, expected):
    assert action_for(name, result) == expected


def test_tool_callback_follows_success_and_cannot_turn_success_into_failure():
    events = []
    tools = ToolEngine(on_action=events.append)
    tools._registry["set_timer"] = _tool("set_timer", "test", lambda: "Timer set for 5 minutes.")
    assert tools.execute("set_timer", {}) == "Timer set for 5 minutes."
    assert events == ["timerSaved"]
    with tools.phone():
        tools.execute("set_timer", {})
    assert events == ["timerSaved"]
    tools.on_action = lambda action: (_ for _ in ()).throw(RuntimeError("page gone"))
    assert tools.execute("set_timer", {}) == "Timer set for 5 minutes."
    tools._registry["set_timer"]["handler"] = lambda: "Timer length has to be more than zero."
    tools.on_action = events.append
    tools.execute("set_timer", {})
    assert events == ["timerSaved"]


def test_focus_scene_tracks_live_blocks_and_clears_expired_or_paused_ones():
    assert focus_scene([], 100) == "off"
    assert focus_scene([{"kind": "focus", "due": 100}], 100) == "off"
    assert focus_scene([{"kind": "focus", "due": "bad"}], 100) == "off"
    assert focus_scene([{"kind": "focusbreak", "due": 200}], 100) == "break"
    assert focus_scene([{"kind": "focusbreak", "due": 200}, {"kind": "focus", "due": 300}], 100) == "work"


def test_focus_replay_latest_state_without_replaying_successes():
    sent = []
    link = AvatarLink(sent.append)
    link.set_focus("work")
    link.set_focus("break")
    link.act("taskDone")
    link.mark_ready()
    assert sent == ['window.aria.setFocus("break")']
    link.set_focus("break")
    assert len(sent) == 1
    link.set_focus("off")
    assert sent[-1] == 'window.aria.setFocus("off")'


def test_confirmation_cues_curious_pose_and_confirmed_commit_triggers_task_done(aria):
    moods, gestures, acts, cards = [], [], [], []
    aria.ui.show_card = cards.append
    aria.ui.clear_card = lambda kind=None: cards.append(("clear", kind))
    aria.ui.set_body_mood = lambda n, s, d, b=False: moods.append((n, s, b))
    aria.ui.speech_gesture = gestures.append
    aria.ui.avatar_act = acts.append
    aria.confirm.on_change = aria._on_confirm_change

    aria.confirm.request("commit 1 file", lambda: "Committed in BetterAI: [main abc1234] Polish")
    assert cards[-1] == {"type": "confirm", "text": "commit 1 file"}
    assert moods[-1] == ("curious", 0.55, False)
    assert gestures[-1] == "curious"

    reply, used = aria._handle_turn("yes")
    assert reply.startswith("Committed in BetterAI:")
    assert used == [("confirmation", reply)]
    assert moods[-1] == ("", 0.0, False)
    assert acts[-1] == "taskDone"
