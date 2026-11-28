from Engines.Battery import BatteryWatch, read_battery


def watch(states):
    said, it = [], iter(states)
    return BatteryWatch(said.append, read=lambda: next(it)), said


def test_warns_once_per_level_while_discharging():
    w, said = watch([(40, "Discharging"), (15, "Discharging"), (14, "Discharging"), (7, "Discharging"), (5, "Discharging")])
    for _ in range(5):
        w.check()
    assert said == ["Battery's at 15 percent, you might want to plug me in.",
                    "Battery's almost empty, 7 percent. Plug in soon or save your work."]


def test_no_warning_while_charging_and_reset_after():
    w, said = watch([(10, "Charging"), (14, "Discharging"), (60, "Charging"), (12, "Discharging")])
    for _ in range(4):
        w.check()
    assert len(said) == 2                     # warned again after being plugged in


def test_dropping_straight_to_critical_warns_once():
    w, said = watch([(6, "Discharging"), (5, "Discharging")])
    w.check(); w.check()
    assert said == ["Battery's almost empty, 6 percent. Plug in soon or save your work."]


def test_skips_15_percent_repeat_after_proactive_nudge_but_still_warns_at_7_percent():
    import datetime as dt
    from Engines.ProactiveEngine import ProactiveGate, Suggestion

    gate = ProactiveGate()
    gate.record_shown(Suggestion("battery_unplugged", "Heads up, 18%", "curious", "curious"), 1000.0, dt.date(2026, 11, 28))
    now = [1300.0]   # 5 min later
    said = []
    states = iter([(15, "Discharging"), (7, "Discharging")])
    w = BatteryWatch(
        said.append,
        read=lambda: next(states),
        recently_warned=lambda: gate.recent_rule("battery_unplugged", now[0]),
    )
    assert w.check() is None
    assert said == []
    assert w.check() == "Battery's almost empty, 7 percent. Plug in soon or save your work."
    assert len(said) == 1


def test_read_battery(tmp_path):
    (tmp_path / "BAT1").mkdir()
    (tmp_path / "BAT1" / "capacity").write_text("38\n")
    (tmp_path / "BAT1" / "status").write_text("Charging\n")
    assert read_battery(str(tmp_path)) == (38, "Charging")
    assert read_battery(str(tmp_path / "none")) is None
