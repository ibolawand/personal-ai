"""Tests for real OS desktop element interactions (DesktopInteraction + desktop_windows)."""

from pathlib import Path
import sys
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from ui.desktop_windows import Shown, Win, visible_icons
from Engines.DesktopInteraction import DesktopController


def test_visible_icons_filters_occluded_icons():
    wins = [Shown(Win(1, 50, 200, 300, 500), "Terminal", "Terminal")]
    icons = [
        {"id": "covered", "name": "school", "x": 91, "y": 328},
        {"id": "free", "name": "steam.desktop", "x": 91, "y": 728},
    ]
    out = visible_icons(icons, wins)
    assert out[0]["covered"] is True
    assert out[1]["covered"] is False


def test_desktop_controller_nudge_and_undo_windows_and_icons(tmp_path):
    class DummyUI:
        def __init__(self):
            self.acts = []
            self.visits = []
        def avatar_act(self, a): self.acts.append(a)
        def avatar_visit(self, w): self.visits.append(w)

    ui = DummyUI()
    dc = DesktopController(ui=ui, own_pid=99999, desktop_dir=str(tmp_path), undo_file=str(tmp_path / "undo.json"))

    fake_win = Shown(Win(42, 300, 200, 800, 600), "MyNotion", "MyNotion")
    fake_icon = {"id": "school", "name": "school", "path": str(tmp_path / "school"), "kind": "dir", "x": 91, "y": 328}
    (tmp_path / "school").mkdir()

    with patch("Engines.DesktopInteraction.dw.shown_windows", return_value=[fake_win]), \
         patch("Engines.DesktopInteraction.dw.open_windows", return_value=[fake_win.rect]), \
         patch("Engines.DesktopInteraction.dw.window_rect", return_value=fake_win.rect), \
         patch("Engines.DesktopInteraction.dw.monitors", return_value=[(0, 0, 2560, 1440)]), \
         patch("Engines.DesktopInteraction.dw.read_desktop_icons", return_value=[fake_icon]), \
         patch("Engines.DesktopInteraction.dw.nudge_window", return_value=(300, 200, 348, 200)) as nudge_w, \
         patch("Engines.DesktopInteraction.dw.move_desktop_icon", return_value=(151, 328)) as move_i:

        out = dc.do("move_window", target="MyNotion", dx=48)
        assert "348, 200" in out
        assert "pushWindow" in ui.acts
        assert nudge_w.called

        out_ic = dc.do("nudge_icon", target="school", dx=60)
        assert "151, 328" in out_ic
        assert "pokeIcon" in ui.acts
        assert move_i.called

        undo_out = dc.do("tidy")
        assert "Put 2 desktop elements back" in undo_out

    note_res = dc.do("leave_note", target="Reminder", text="Don't forget 1WMC!")
    assert (tmp_path / "Reminder.txt").read_text().strip() == "Don't forget 1WMC!"
    assert "Reminder.txt" in note_res


def _ctrl(tmp_path, **kw):
    return DesktopController(ui=None, own_pid=99999, desktop_dir=str(tmp_path / "Desktop"),
                             undo_file=str(tmp_path / "undo.json"), **kw)


def test_leave_note_never_overwrites_an_existing_file(tmp_path):
    dc = _ctrl(tmp_path)
    desk = tmp_path / "Desktop"
    desk.mkdir()
    (desk / "todo.txt").write_text("my own list")
    out = dc.leave_note("todo", "from Aria")
    assert (desk / "todo.txt").read_text() == "my own list"
    assert (desk / "todo (2).txt").read_text().strip() == "from Aria"
    assert "todo (2).txt" in out


def test_her_own_pushes_stay_near_home_and_turn_back(tmp_path):
    from ui.desktop_windows import Win
    dc = _ctrl(tmp_path)
    pos = {"x": 300}
    sent = []

    def fake_nudge(wid, dx, dy, screen=None, own=None):
        sent.append(dx)
        old = pos["x"]
        pos["x"] += dx
        return (old, 200, pos["x"], 200)

    with patch("Engines.DesktopInteraction.dw.window_rect", side_effect=lambda wid: Win(wid, pos["x"], 200, pos["x"] + 400, 600)), \
         patch("Engines.DesktopInteraction.dw.monitors", return_value=[(0, 0, 1920, 1080)]), \
         patch("Engines.DesktopInteraction.dw.nudge_window", side_effect=fake_nudge):
        for _ in range(10):
            dc.handle_avatar_event({"type": "nudgeWindow", "id": 7, "dxPx": 32})
    assert all(abs(x) <= 64 for x in [sum(sent[:i + 1]) for i in range(len(sent))])
    assert any(d < 0 for d in sent)          # she pushed it back toward where it started
    assert abs(pos["x"] - 300) <= 64


def test_tidy_still_works_after_a_restart(tmp_path):
    from ui.desktop_windows import Win
    dc = _ctrl(tmp_path)
    with patch("Engines.DesktopInteraction.dw.window_rect", return_value=Win(7, 300, 200, 700, 600)), \
         patch("Engines.DesktopInteraction.dw.monitors", return_value=[]), \
         patch("Engines.DesktopInteraction.dw.nudge_window", return_value=(300, 200, 332, 200)):
        dc.handle_avatar_event({"type": "nudgeWindow", "id": 7, "dxPx": 32})
    again = _ctrl(tmp_path)                    # a new Aria reads where things started from disk
    assert again._window_undo == {7: (300, 200)}
    with patch("Engines.DesktopInteraction.dw.open_windows", return_value=[Win(7, 332, 200, 732, 600)]), \
         patch("Engines.DesktopInteraction.dw.monitors", return_value=[]), \
         patch("Engines.DesktopInteraction.dw.nudge_window", return_value=(332, 200, 300, 200)) as back:
        assert "Put 1 desktop element back" in again.tidy_back()
    assert back.call_args[0][:3] == (7, -32, 0)
    assert _ctrl(tmp_path)._window_undo == {}


def test_open_icon_asks_first(tmp_path):
    from Engines.Confirm import Confirmer
    confirm = Confirmer()
    dc = _ctrl(tmp_path, confirm=confirm)
    icon = {"id": "steam", "name": "steam.desktop", "path": str(tmp_path / "steam.desktop"), "kind": "file", "x": 91, "y": 28}
    with patch("Engines.DesktopInteraction.dw.read_desktop_icons", return_value=[icon]), \
         patch("Engines.DesktopInteraction.subprocess.Popen") as popen:
        out = dc.do("open_icon", target="steam")
        assert out.startswith("NEEDS CONFIRMATION")
        assert not popen.called
        assert "Opened" in confirm.resolve("yes")
        assert popen.called
