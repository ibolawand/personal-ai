"""When Aria's avatar steps from the desktop into MyNotion's room and back (ui/room_handover.py)."""
from ui.room_handover import ENTER_AFTER_S, ARRIVE_WITHIN_S, decide


def d(where="desktop", front="mynotion", visible=True, subscribed=True, state="idle", now=10.0, since=0.0, arrived=False):
    return decide(where, front, visible, subscribed, state, now, since, arrived)


def test_mynotion_in_front_long_enough_walks_her_to_its_window():
    assert d(now=ENTER_AFTER_S + 0.1) == ("entering", "walk_to_window")


def test_short_glance_at_mynotion_does_not_enter():
    assert d(now=1.0) == ("desktop", None)


def test_needs_the_room_shown_and_subscribed():
    assert d(visible=False) == ("desktop", None)
    assert d(subscribed=False) == ("desktop", None)


def test_hidden_never_enters():
    assert d(state="hidden") == ("desktop", None)


def test_other_app_keeps_her_on_the_desktop():
    assert d(front="browser") == ("desktop", None)


def test_arriving_at_the_window_steps_her_in():
    assert d(where="entering", arrived=True) == ("in_room", "fade_out_enter")


def test_a_slow_walk_steps_her_in_anyway():
    assert d(where="entering", now=ARRIVE_WITHIN_S + 0.1, since=0.0) == ("in_room", "fade_out_enter")
    assert d(where="entering", now=1.0, since=0.0) == ("entering", None)


def test_own_overlay_in_front_keeps_her_in_room():
    assert d(where="in_room", front="aria") == ("in_room", None)
    assert d(where="in_room", front=None) == ("in_room", None)


def test_another_app_takes_her_out():
    assert d(where="in_room", front="browser") == ("desktop", "leave_fade_in")


def test_subscriber_lost_brings_her_back_now():
    assert d(where="in_room", subscribed=False) == ("desktop", "leave_fade_in")


def test_room_hidden_brings_her_back():
    assert d(where="in_room", visible=False) == ("desktop", "leave_fade_in")


def test_hidden_state_takes_her_out_of_the_room():
    assert d(where="in_room", state="hidden") == ("desktop", "leave_fade_in")


def test_leaving_while_still_walking_there_cancels_quietly():
    assert d(where="entering", front="browser") == ("desktop", "cancel")


def test_asleep_stays_in_the_room():
    assert d(where="in_room", state="sleeping") == ("in_room", None)


from ui.room_handover import front_kind  # noqa: E402


def test_front_kind_of_her_own_window_is_aria():
    assert front_kind((5, "python3", "Aria", 42), own_pid=42) == "aria"


def test_front_kind_of_mynotion():
    assert front_kind((7, "mynotion", "MyNotion — Notes", 9), own_pid=42) == "mynotion"


def test_an_app_aria_has_no_kind_for_is_still_another_app():
    assert front_kind((8, "nemo", "Home", 11), own_pid=42) == "other"


def test_nothing_known_is_none():
    assert front_kind(None, own_pid=42) is None


def test_without_x_there_is_no_active_window(monkeypatch):
    from ui import desktop_windows as D
    monkeypatch.setattr(D, "_x", lambda: (_ for _ in ()).throw(RuntimeError("no X")))
    assert D.active_window_info() is None
