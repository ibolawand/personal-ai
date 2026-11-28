"""
A screenshot for an AI helper (Gemini's `agy`, Codex, Claude) to look at: the whole screen, or one window found by
its title or app name. It saves a PNG and prints its path, which the helper then opens.

    .venv/bin/python tools/shot.py                 # the whole screen
    .venv/bin/python tools/shot.py mynotion        # the first window whose title or app contains "mynotion"
    .venv/bin/python tools/shot.py --aria          # just Aria's overlay (her box, bubbles and cards)
    .venv/bin/python tools/shot.py --list          # the windows it can find, front first
    .venv/bin/python tools/shot.py firefox -d 3 -o /tmp/x.png    # wait 3 s first; save somewhere else

A window is taken as it shows on the screen right now (what covers it is in the picture too); nothing is raised or
moved. X11 only. The picture stays on the laptop until a helper reads it: then it goes to that helper's servers, so
pick one window rather than the whole screen when chats, mail or notifications are up.
"""
import argparse
import os
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

OUT = Path(__file__).resolve().parent.parent / "shots" / "shot.png"


def _windows():
    from ui.desktop_windows import shown_windows
    return shown_windows(limit=50)


def _aria_rect():
    """Aria's overlay window (it skips the taskbar, so it isn't in the list): the window of her main.py process."""
    from ui.desktop_windows import _x, _where
    try:
        pids = {int(p) for p in subprocess.run(["pgrep", "-f", "python -u main.py"], capture_output=True,
                                                 text=True).stdout.split()}
    except (OSError, ValueError):
        return None
    d, root, prop = _x()
    best = None
    for wid in prop(root, "_NET_CLIENT_LIST_STACKING") or []:
        win = d.create_resource_object("window", wid)
        try:
            if (prop(win, "_NET_WM_PID") or [0])[0] in pids:
                r = _where(win, root, prop)
                if best is None or (r.right - r.left) * (r.bottom - r.top) > (best.right - best.left) * (best.bottom - best.top):
                    best = r            # her overlay, not a small settings dialog
        except Exception:
            continue
    if best is None:                    # not in the client list: look through the root's children
        for win in root.query_tree().children:
            try:
                if (prop(win, "_NET_WM_PID") or [0])[0] in pids and win.get_attributes().map_state:
                    best = _where(win, root, prop)
            except Exception:
                continue
    return best


def main():
    ap = argparse.ArgumentParser(description="Save a screenshot of the screen or one window for an AI helper.")
    ap.add_argument("name", nargs="?", help="part of the window's title or app name (case doesn't matter)")
    ap.add_argument("--aria", action="store_true", help="just Aria's overlay")
    ap.add_argument("--list", action="store_true", help="list the windows instead")
    ap.add_argument("-d", "--delay", type=float, default=0, help="seconds to wait first")
    ap.add_argument("-o", "--out", default=str(OUT), help=f"where to save it (default {OUT})")
    a = ap.parse_args()

    if a.list:
        for w in _windows():
            r = w.rect
            print(f"{w.app or '?':<20} {r.right - r.left}x{r.bottom - r.top}+{r.left}+{r.top}  {w.title}")
        return 0
    if a.delay:
        time.sleep(a.delay)

    rect = None
    if a.aria:
        rect = _aria_rect()
        if rect is None:
            print("Aria's window isn't showing (is she running and awake?)", file=sys.stderr)
            return 1
    elif a.name:
        want = a.name.lower()
        found = [w for w in _windows() if want in w.title.lower() or want in w.app.lower()]
        if not found:
            print(f"No window with '{a.name}' in its title or app name. Try --list.", file=sys.stderr)
            return 1
        rect = found[0].rect
        print(f"window: {found[0].app} — {found[0].title}")

    os.environ.setdefault("QT_QPA_PLATFORM", "xcb")
    from PySide6.QtCore import QRect
    from PySide6.QtGui import QGuiApplication
    app = QGuiApplication.instance() or QGuiApplication(sys.argv)
    if rect is None:
        screens = QGuiApplication.screens()
        area = QRect()
        for s in screens:
            area = area.united(s.geometry())
    else:
        area = QRect(rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top)
    screen = QGuiApplication.screenAt(area.center()) or QGuiApplication.primaryScreen()
    at = area.topLeft() - screen.geometry().topLeft()
    pic = screen.grabWindow(0, at.x(), at.y(), area.width(), area.height())
    if pic.isNull():
        print("The screen couldn't be grabbed (X11 only).", file=sys.stderr)
        return 1
    out = Path(a.out).expanduser()
    out.parent.mkdir(parents=True, exist_ok=True)
    pic.save(str(out), "PNG")
    print(out)
    del app
    return 0


if __name__ == "__main__":
    sys.exit(main())
