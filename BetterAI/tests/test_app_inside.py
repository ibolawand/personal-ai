"""When Aria goes into the app in front and when she comes out (ui/app_inside.py)."""
from ui.app_inside import ARRIVE_WITHIN_S, GO_IN_AFTER_S, LOST_FOR_S, MOVE_OUT_PX, decide_inside


def d(where="out", front="browser", wid=5, plan_ok=True, state="idle", now=100.0, since=0.0, moved=0.0,
      arrived=False, lost_since=None, inside_wid=5):
    return decide_inside(where, front, wid, plan_ok, state, now, since, moved, arrived, lost_since, inside_wid)


def test_an_app_in_front_long_enough_she_walks_over():
    assert d(now=GO_IN_AFTER_S + 0.1) == ("going", "walk_to_window")


def test_not_yet_after_a_short_while():
    assert d(now=GO_IN_AFTER_S - 1) == ("out", None)


def test_without_a_plan_she_stays_out():
    assert d(plan_ok=False) == ("out", None)


def test_only_when_idle_or_on_her_own():
    assert d(state="companion") == ("going", "walk_to_window")
    assert d(state="listening") == ("out", None)


def test_a_call_app_is_never_entered():
    assert d(front="call") == ("out", None)


def test_mynotion_is_left_to_the_room():
    assert d(front="mynotion") == ("out", None)


def test_her_own_window_or_nothing_known_is_not_an_app():
    assert d(front="aria") == ("out", None)
    assert d(front=None) == ("out", None)


def test_arriving_she_steps_in():
    assert d(where="going", now=1.0, arrived=True) == ("in", "step_in")


def test_a_slow_walk_steps_in_anyway():
    assert d(where="going", now=ARRIVE_WITHIN_S + 0.1, since=0.0) == ("in", "step_in")
    assert d(where="going", now=1.0, since=0.0) == ("going", None)


def test_another_app_in_front_while_walking_cancels():
    assert d(where="going", front="code", wid=9) == ("out", "cancel")


def test_another_app_in_front_brings_her_out():
    assert d(where="in", front="code", wid=9) == ("out", "step_out")


def test_her_own_window_in_front_keeps_her_in():
    assert d(where="in", front="aria", wid=77) == ("in", None)


def test_layout_lost_for_a_while_brings_her_out():
    assert d(where="in", plan_ok=False, lost_since=100.0 - LOST_FOR_S - 0.1) == ("out", "step_out")
    assert d(where="in", plan_ok=False, lost_since=100.0 - 1.0) == ("in", None)


def test_a_big_jump_of_the_window_brings_her_out():
    assert d(where="in", moved=MOVE_OUT_PX + 1) == ("out", "step_out")
    assert d(where="in", moved=40) == ("in", None)


def test_talking_brings_her_out():
    for state in ("listening", "thinking", "speaking"):
        assert d(where="in", state=state) == ("out", "step_out")


def test_hidden_or_asleep_is_always_out():
    assert d(where="in", state="hidden") == ("out", "step_out")
    assert d(where="in", state="sleeping") == ("out", "step_out")
    assert d(where="out", state="sleeping", now=999) == ("out", None)
