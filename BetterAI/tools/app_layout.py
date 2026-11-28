"""
Where things are in the app in front, for Aria to go into it (ui/app_layout.py runs this; FEATURES.md "Inside other
apps"). Runs under the SYSTEM Python, which has gi + AT-SPI (the venv doesn't):

    /usr/bin/python3 -I tools/app_layout.py

One request per line on stdin, {"pid": 1234, "rect": [x, y, w, h]} (the window, screen pixels); one answer per line
on stdout, {"ok": true, "elements": [{"kind", "x", "y", "w", "h"}, ...]} or {"ok": false}. Only kinds and rectangles
ever leave this process: never names, text or anything an app shows. Nothing is stored.

`collect` is the walk itself and needs no AT-SPI (tests give it plain objects).
"""
import json
import sys
import time

ROLE_KIND = {
    "heading": "heading", "image": "image", "paragraph": "paragraph", "section": "paragraph",
    "tool bar": "toolbar", "page tab": "tab", "push button": "button", "toggle button": "button",
    "text": "text", "table": "table", "table cell": "cell",
    "list item": "paragraph", "link": "text", "static": "text",          # (web pages: Chrome, Electron apps)
}
BUDGET = {"nodes": 2000, "seconds": 0.25, "depth": 60}


def _overlaps(r, rect):
    x, y, w, h = r
    rx, ry, rw, rh = rect
    return x < rx + rw and x + w > rx and y < ry + rh and y + h > ry


def collect(root, rect, budget=BUDGET):
    """Showing nodes of the kinds above whose box overlaps `rect`, as {"kind", "x", "y", "w", "h"}; the walk stops at
    the budget (nodes, seconds, depth) and then ends with {"cut": True}. Nodes are duck-typed: role(), showing(),
    extents() -> (x, y, w, h), children()."""
    out, seen = [], [0]
    end = time.monotonic() + budget["seconds"]
    cut = [False]

    def walk(node, depth):
        if cut[0]:
            return
        if seen[0] >= budget["nodes"] or depth > budget["depth"] or time.monotonic() > end:
            cut[0] = True
            return
        seen[0] += 1
        try:
            if not node.showing() and depth > 0:
                return                          # a hidden tab or window: nothing in it shows either
            x, y, w, h = node.extents()
            placed = w > 0 and h > 0 and x >= 0 and y >= 0
            if placed and not _overlaps((x, y, w, h), rect):
                return                          # another window, or scrolled far out of this one
            kind = ROLE_KIND.get(node.role())
            if kind and placed:
                out.append({"kind": kind, "x": int(x), "y": int(y), "w": int(w), "h": int(h)})
            kids = node.children()
        except Exception:
            return
        for kid in kids:
            walk(kid, depth + 1)

    walk(root, 0)
    if cut[0]:
        out.append({"cut": True})
    return out


class _Node:
    """An AT-SPI accessible, as `collect` wants it."""

    def __init__(self, acc, Atspi):
        self.acc, self.A = acc, Atspi

    def role(self):
        return self.acc.get_role_name()

    def showing(self):
        return self.acc.get_state_set().contains(self.A.StateType.SHOWING)

    def extents(self):
        e = self.acc.get_extents(self.A.CoordType.SCREEN)
        return e.x, e.y, e.width, e.height

    def children(self):
        out = []
        for i in range(self.acc.get_child_count()):
            c = self.acc.get_child_at_index(i)
            if c is not None:
                out.append(_Node(c, self.A))
        return out


def _app_for(pid, Atspi):
    desk = Atspi.get_desktop(0)
    for i in range(desk.get_child_count()):
        app = desk.get_child_at_index(i)
        try:
            if app is not None and app.get_process_id() == pid:
                return app
        except Exception:
            continue
    return None


def main():
    import gi
    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi
    for line in sys.stdin:
        try:
            req = json.loads(line)
            app = _app_for(int(req["pid"]), Atspi)
            rect = tuple(int(v) for v in req["rect"])
            answer = {"ok": True, "elements": collect(_Node(app, Atspi), rect)} if app else {"ok": False}
        except Exception:
            answer = {"ok": False}
        sys.stdout.write(json.dumps(answer) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
