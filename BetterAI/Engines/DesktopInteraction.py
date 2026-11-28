"""Real OS desktop-element interaction for Aria: live windows, desktop icons, bounds, undo stack & actions."""

from __future__ import annotations

import json
import os
import subprocess
import time

from ui import desktop_windows as dw

UNDO_FILE = os.path.join(os.environ.get("XDG_CACHE_HOME", os.path.expanduser("~/.cache")), "aria", "desktop_undo.json")
OWN_DRIFT_PX = 64          # her own idle pushes never take a window or icon further than this from where it started
FALLBACK_SCREEN = (0, 0, 1920, 1080)


class DesktopController:
    """Bridges Aria's avatar & LLM commands to real Linux desktop windows, Cinnamon icons, and Desktop files."""

    def __init__(self, ui=None, own_pid: int | None = None, desktop_dir: str | None = None, confirm=None,
                 undo_file: str | None = None):
        self.ui = ui
        self.confirm = confirm
        self.undo_file = undo_file or UNDO_FILE
        self.own_pid = own_pid if own_pid is not None else os.getpid()
        self.desktop_dir = os.path.expanduser(desktop_dir or "~/Desktop")
        self._icons_cache: list[dict] = []
        self._icons_at: float = 0.0
        self._window_undo: dict[int, tuple[int, int]] = {}
        self._icon_undo: dict[str, tuple[int, int]] = {}
        self._created_notes: list[str] = []
        self._load_undo()

    # ---- where things started (kept on disk so "tidy" still works after a restart) ----
    def _load_undo(self):
        try:
            with open(self.undo_file, encoding="utf-8") as f:
                got = json.load(f)
            self._window_undo = {int(k): tuple(v) for k, v in (got.get("windows") or {}).items()}
            self._icon_undo = {str(k): tuple(v) for k, v in (got.get("icons") or {}).items()}
        except (OSError, ValueError, TypeError, AttributeError):
            pass

    def _save_undo(self):
        try:
            os.makedirs(os.path.dirname(self.undo_file), exist_ok=True)
            with open(self.undo_file, "w", encoding="utf-8") as f:
                json.dump({"windows": {str(k): list(v) for k, v in self._window_undo.items()},
                           "icons": {k: list(v) for k, v in self._icon_undo.items()}}, f)
        except OSError:
            pass

    @staticmethod
    def _screen_for(x: int, y: int):
        """The monitor holding (x, y), so moves are clamped to the real screen, not an assumed 1920x1080."""
        mons = dw.monitors()
        for m in mons:
            if m[0] <= x < m[2] and m[1] <= y < m[3]:
                return m
        return mons[0] if mons else FALLBACK_SCREEN

    @staticmethod
    def _capped(dx: int, cur: int, orig: int) -> int:
        """Her own pushes stay within OWN_DRIFT_PX of the start: past it she pushes the other way, back home."""
        if abs(cur + dx - orig) > OWN_DRIFT_PX:
            return -dx if abs(cur - dx - orig) <= OWN_DRIFT_PX else orig - cur
        return dx

    def icons(self, force: bool = False) -> list[dict]:
        now = time.monotonic()
        if force or now - self._icons_at >= 2.5:
            self._icons_cache = dw.read_desktop_icons(self.desktop_dir)
            self._icons_at = now
        return list(self._icons_cache)

    def windows(self, own_wid: int | None = None, limit: int = 8) -> list:
        wins = dw.shown_windows(own_pid=self.own_pid, limit=limit)
        if own_wid is not None:
            wins = [w for w in wins if w.rect.id != own_wid]
        return wins

    def visible_snapshot(self, screen=(0, 0, 1920, 1080), own_wid: int | None = None) -> dict:
        """Return `{windows, icons}` of current OS desktop elements for overlay/avatar rendering logic."""
        shown = self.windows(own_wid=own_wid)
        open_set = {w.id for w in dw.open_windows(own=own_wid)}
        win_list = []
        for s in shown:
            r = s.rect
            win_list.append({
                "id": r.id,
                "title": s.title,
                "app": s.app,
                "left": r.left,
                "top": r.top,
                "right": r.right,
                "bottom": r.bottom,
                "movable": r.id in open_set,
            })
        icons = dw.visible_icons(self.icons(), shown)
        return {"windows": win_list, "icons": icons}

    def nudge_win(self, wid: int, dx: int, dy: int = 0, screen=None, own_wid: int | None = None,
                  capped: bool = False):
        wid = int(wid)
        if capped or screen is None:
            rect = dw.window_rect(wid)
            if rect is None:
                return None
            if screen is None:
                screen = self._screen_for(rect.left, rect.top)
            if capped:
                ox, oy = self._window_undo.get(wid, (rect.left, rect.top))
                dx, dy = self._capped(dx, rect.left, ox), self._capped(dy, rect.top, oy)
                if not dx and not dy:
                    return None
        res = dw.nudge_window(wid, dx, dy, screen=screen, own=own_wid)
        if res is None:
            return None
        old_x, old_y, nx, ny = res
        self._window_undo.setdefault(wid, (old_x, old_y))
        self._save_undo()
        return res

    def nudge_icon(self, path: str, dx: int, dy: int = 0, screen=None, capped: bool = False):
        cur = next((ic for ic in self.icons(force=True) if ic.get("path") == path), None)
        if not cur or "x" not in cur or "y" not in cur:
            return None
        old_x, old_y = int(cur["x"]), int(cur["y"])
        if capped:
            ox, oy = self._icon_undo.get(str(path), (old_x, old_y))
            dx, dy = self._capped(int(dx), old_x, ox), self._capped(int(dy), old_y, oy)
            if not dx and not dy:
                return None
        if screen is None:
            screen = self._screen_for(old_x, old_y)
        moved = dw.move_desktop_icon(path, old_x + int(dx), old_y + int(dy), screen=screen)
        if not moved:
            return None
        self._icon_undo.setdefault(str(path), (old_x, old_y))
        self._save_undo()
        self._icons_at = 0.0
        return (old_x, old_y, moved[0], moved[1])

    def handle_avatar_event(self, ev: dict | None, screen=(0, 0, 1920, 1080), own_wid: int | None = None):
        """Execute a real OS nudge triggered when Aria shoves a window edge or pokes a desktop icon."""
        if not isinstance(ev, dict):
            return False
        kind = ev.get("type")
        dx = int(round(max(-60, min(60, float(ev.get("dxPx") or 0)))))
        dy = int(round(max(-60, min(60, float(ev.get("dyPx") or 0)))))
        if kind == "nudgeWindow" and ev.get("id"):
            return bool(self.nudge_win(int(ev["id"]), dx, dy, screen=screen, own_wid=own_wid, capped=True))
        if kind == "pokeIcon" and ev.get("path"):
            return bool(self.nudge_icon(str(ev["path"]), dx, dy, screen=screen, capped=True))
        return False

    def _find_window(self, query: str):
        q = (query or "").strip().lower()
        wins = self.windows()
        if not wins:
            return None
        if not q:
            return wins[0]
        return next((w for w in wins if q in (w.title or "").lower() or q in (w.app or "").lower()), None)

    def _find_icon(self, query: str):
        q = (query or "").strip().lower()
        ics = self.icons(force=True)
        if not ics:
            return None
        if not q:
            return ics[0]
        return next((ic for ic in ics if q in (ic.get("name") or "").lower()), None)

    def tidy_back(self, screen=None) -> str:
        """Restore windows and desktop icons that Aria previously nudged back to their original places."""
        restored = 0
        for wid, (ox, oy) in list(self._window_undo.items()):
            win = next((w for w in dw.open_windows() if w.id == wid), None)
            if win and dw.nudge_window(wid, ox - win.left, oy - win.top, screen=screen or self._screen_for(ox, oy)):
                restored += 1
        self._window_undo.clear()
        for path, (ox, oy) in list(self._icon_undo.items()):
            if os.path.exists(path) and dw.move_desktop_icon(path, ox, oy, screen=screen or self._screen_for(ox, oy)):
                restored += 1
        self._icon_undo.clear()
        self._save_undo()
        self._icons_at = 0.0
        return f"Put {restored} desktop element{'s' if restored != 1 else ''} back where they started." if restored else "Everything is already in its original spot."

    def leave_note(self, title: str = "Aria Note", text: str = "") -> str:
        os.makedirs(self.desktop_dir, exist_ok=True)
        safe = "".join(c for c in (title or "Aria Note") if c.isalnum() or c in " -_").strip() or "Aria Note"
        base = os.path.join(self.desktop_dir, safe[:40])
        path, n = f"{base}.txt", 2
        while os.path.exists(path):          # never overwrite a file that is already there
            path, n = f"{base} ({n}).txt", n + 1
        content = (text or title or "").strip() + "\n"
        with open(path, "x", encoding="utf-8") as f:
            f.write(content)
        if path not in self._created_notes:
            self._created_notes.append(path)
        self._icons_at = 0.0
        return f"Left '{os.path.basename(path)}' on your Desktop."

    def do(self, action: str = "list", target: str = "", dx: int = 0, dy: int = 0, text: str = "") -> str:
        act = (action or "list").strip().lower()
        if act == "list":
            wins = self.windows()
            ics = self.icons(force=True)
            w_desc = ", ".join(f"{w.app or 'Window'} ('{w.title[:28]}' at {w.rect.left},{w.rect.top})" for w in wins[:6]) or "none"
            i_desc = ", ".join(f"{ic['name']} ({ic['x']},{ic['y']})" for ic in ics[:12]) or "none"
            return f"Open windows: {w_desc}. Desktop icons: {i_desc}."

        if act in ("focus", "sit_on"):
            win = self._find_window(target)
            if not win:
                return f"I couldn't find an open window matching '{target}'."
            dw.focus_window(win.rect.id)
            if self.ui and hasattr(self.ui, "avatar_visit"):
                self.ui.avatar_visit(win.rect.id)
            return f"Focused '{win.title}' and heading over to it."

        if act in ("push", "move_window"):
            win = self._find_window(target)
            if not win:
                return f"I couldn't find a movable window matching '{target}'."
            step_x = int(dx) if dx else 48
            step_y = int(dy) if dy else 0
            moved = self.nudge_win(win.rect.id, step_x, step_y)
            if not moved:
                return f"'{win.title}' can't move further that way (maximized or at edge)."
            if self.ui and hasattr(self.ui, "avatar_act"):
                self.ui.avatar_act("pushWindow")
            return f"Shoved '{win.title}' to ({moved[2]}, {moved[3]})."

        if act == "nudge_icon":
            ic = self._find_icon(target)
            if not ic:
                return f"I couldn't find a desktop icon matching '{target}'."
            step_x = int(dx) if dx else 60
            step_y = int(dy) if dy else 0
            moved = self.nudge_icon(ic["path"], step_x, step_y)
            if not moved:
                return f"Couldn't move '{ic['name']}' right now."
            if self.ui and hasattr(self.ui, "avatar_act"):
                self.ui.avatar_act("pokeIcon")
            return f"Nudged desktop icon '{ic['name']}' to ({moved[2]}, {moved[3]})."

        if act == "open_icon":
            ic = self._find_icon(target)
            if not ic:
                return f"I couldn't find '{target}' on your Desktop."

            def launch():
                if self.ui and hasattr(self.ui, "avatar_act"):
                    self.ui.avatar_act("pokeIcon")
                try:
                    cmd = ["gio", "launch", ic["path"]] if ic["path"].endswith(".desktop") else ["xdg-open", ic["path"]]
                    subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
                    return f"Opened '{ic['name']}' from your Desktop."
                except Exception as e:
                    return f"Failed to open '{ic['name']}': {e}"
            return self.confirm.request(f"open '{ic['name']}' from your Desktop", launch) if self.confirm else launch()

        if act == "leave_note":
            return self.leave_note(title=target or "Aria Note", text=text)

        if act in ("undo", "tidy"):
            return self.tidy_back()

        return f"Unknown desktop action '{action}'."
