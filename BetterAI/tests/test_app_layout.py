"""Reading the front app's layout (tools/app_layout.py, ui/app_layout.py): kinds and rectangles only."""
import subprocess
import sys
import time

REAL_POPEN = subprocess.Popen      # (the sandbox records launches; these tests run a fake helper for real)

from tools.app_layout import collect
from ui.app_layout import AppLayout


class Node:
    def __init__(self, role, rect, showing=True, kids=()):
        self._role, self._rect, self._showing, self._kids = role, rect, showing, list(kids)

    def role(self):
        return self._role

    def showing(self):
        return self._showing

    def extents(self):
        return self._rect

    def children(self):
        return self._kids


WINDOW = (100, 100, 800, 600)
BUDGET = {"nodes": 2000, "seconds": 0.25, "depth": 60}


def test_collect_keeps_showing_kinds_inside_the_window():
    root = Node("frame", WINDOW, kids=[
        Node("heading", (150, 200, 300, 30)),
        Node("image", (1200, 200, 100, 100)),               # outside the window
        Node("paragraph", (150, 300, 300, 60), showing=False),
        Node("label", (150, 400, 100, 20)),                 # a kind she has no use for
    ])
    assert collect(root, WINDOW, BUDGET) == [{"kind": "heading", "x": 150, "y": 200, "w": 300, "h": 30}]


def test_collect_maps_roles_to_kinds():
    root = Node("frame", WINDOW, kids=[Node("tool bar", (110, 110, 500, 40)), Node("section", (110, 200, 400, 80)),
                                       Node("table cell", (110, 300, 100, 20))])
    assert [e["kind"] for e in collect(root, WINDOW, BUDGET)] == ["toolbar", "paragraph", "cell"]


def test_collect_never_carries_text():
    root = Node("frame", WINDOW, kids=[Node("heading", (150, 200, 300, 30))])
    assert set(collect(root, WINDOW, BUDGET)[0]) == {"kind", "x", "y", "w", "h"}


def test_collect_stops_at_its_budget():
    root = Node("frame", WINDOW, kids=[Node("push button", (110 + i % 50, 110, 20, 20)) for i in range(5000)])
    out = collect(root, WINDOW, {"nodes": 100, "seconds": 5, "depth": 60})
    assert out[-1] == {"cut": True}
    assert len(out) <= 101


def test_collect_skips_nodes_without_a_place():
    root = Node("frame", WINDOW, kids=[Node("page tab", (-1, -1, -1, -1))])
    assert collect(root, WINDOW, BUDGET) == []


def _helper(tmp_path, body):
    path = tmp_path / "fake_helper.py"
    path.write_text("import sys, json\n" + body)
    return str(path)


def _until(cond, seconds=3.0):
    end = time.monotonic() + seconds
    while time.monotonic() < end and not cond():
        time.sleep(0.02)
    return cond()


def test_client_returns_the_helpers_answer(tmp_path):
    helper = _helper(tmp_path, "for line in sys.stdin:\n"
                               "    print(json.dumps({'ok': True, 'elements': [{'kind': 'heading', 'x': 1, 'y': 2, 'w': 3, 'h': 4}]}), flush=True)\n")
    layout = AppLayout(python=sys.executable, helper=helper, spawn=REAL_POPEN)
    try:
        layout.request(42, (0, 0, 100, 100))
        assert _until(lambda: layout.latest() is not None)
        pid, rect, elements, at = layout.latest()
        assert (pid, rect) == (42, (0, 0, 100, 100))
        assert elements == [{"kind": "heading", "x": 1, "y": 2, "w": 3, "h": 4}]
    finally:
        layout.close()


def test_client_survives_a_helper_that_dies(tmp_path):
    layout = AppLayout(python=sys.executable, helper=_helper(tmp_path, "sys.exit(1)\n"), spawn=REAL_POPEN)
    try:
        layout.request(42, (0, 0, 100, 100))
        time.sleep(0.5)
        assert layout.latest() is None
    finally:
        layout.close()


def test_client_without_python_is_quiet():
    layout = AppLayout(python="/nonexistent/python3", spawn=REAL_POPEN)
    try:
        layout.request(42, (0, 0, 100, 100))
        time.sleep(0.2)
        assert layout.latest() is None
    finally:
        layout.close()


def test_a_failed_scan_is_no_layout(tmp_path):
    helper = _helper(tmp_path, "for line in sys.stdin:\n    print(json.dumps({'ok': False}), flush=True)\n")
    layout = AppLayout(python=sys.executable, helper=helper, spawn=REAL_POPEN)
    try:
        layout.request(42, (0, 0, 100, 100))
        time.sleep(0.5)
        assert layout.latest() is None
    finally:
        layout.close()


def test_collect_does_not_walk_into_hidden_or_far_away_parts():
    """A hidden tab or another window: its children are never visited (the budget goes to what she can see)."""
    visited = []

    class Spy(Node):
        def children(self):
            visited.append(self._role)
            return super().children()
    hidden_tab = Spy("panel", (150, 150, 600, 600), showing=False, kids=[Node("heading", (150, 200, 300, 30))])
    other_window = Spy("frame", (3000, 0, 800, 600), kids=[Node("heading", (3100, 100, 300, 30))])
    root = Node("application", (0, 0, 0, 0), kids=[hidden_tab, other_window,
                                                    Node("frame", WINDOW, kids=[Node("heading", (150, 200, 300, 30))])])
    assert collect(root, WINDOW, BUDGET) == [{"kind": "heading", "x": 150, "y": 200, "w": 300, "h": 30}]
    assert visited == []


def test_web_pages_sections_and_list_items_count():
    root = Node("frame", WINDOW, kids=[Node("list item", (150, 300, 400, 40)), Node("section", (150, 400, 400, 80)),
                                       Node("link", (150, 500, 400, 20))])
    assert [e["kind"] for e in collect(root, WINDOW, BUDGET)] == ["paragraph", "paragraph", "text"]


def test_a_hung_helper_is_stopped_and_counts_as_no_layout(tmp_path, monkeypatch):
    import ui.app_layout as A
    monkeypatch.setattr(A, "ANSWER_WITHIN_S", 0.3)
    helper = _helper(tmp_path, "import time\nfor line in sys.stdin:\n    time.sleep(30)\n")
    layout = AppLayout(python=sys.executable, helper=helper, spawn=REAL_POPEN)
    try:
        layout.request(42, (0, 0, 100, 100))
        assert _until(lambda: layout._proc is None, 3)
        assert layout.latest() is None
    finally:
        layout.close()


def test_a_dead_helper_is_started_again_at_most_once_a_minute(tmp_path):
    starts = []

    def spawn(cmd, **kw):
        starts.append(cmd)
        return REAL_POPEN(cmd, **kw)
    layout = AppLayout(python=sys.executable, helper=_helper(tmp_path, "sys.exit(1)\n"), spawn=spawn)
    try:
        for _ in range(5):
            layout.request(42, (0, 0, 100, 100))
            time.sleep(0.15)
        assert len(starts) == 1
    finally:
        layout.close()
