"""
Lightweight Linux desktop context sensor: active window/app, continuous stretch, window-switch rate,
idle time, battery state, and D-Bus MPRIS media metadata, with short TTL caches and zero disk writes.
"""

from collections import deque
from dataclasses import dataclass
import datetime as dt
import re
import subprocess
import time
from typing import Callable

from Engines.Battery import read_battery


@dataclass(frozen=True)
class MediaInfo:
    player: str     # e.g. "spotify", "firefox", "vlc"
    status: str     # "Playing" | "Paused" | "Stopped"
    title: str
    artist: str = ""


@dataclass(frozen=True)
class DesktopSnapshot:
    wm_class: str | None
    title: str
    kind: str | None
    detail: str
    stretch_min: float
    switch_count: int
    idle_s: float | None
    battery_pct: int | None
    charging: bool | None
    media: MediaInfo | None
    fullscreen: bool
    locked: bool
    on_call: bool
    quiet_hours: bool
    school_over: bool
    in_focus_work: bool
    hour: int


_MPRIS_BUS_RE = re.compile(r'string "(org\.mpris\.MediaPlayer2\.[^"]+)"')
_STATUS_RE = re.compile(r"'PlaybackStatus':\s*<'([^']+)'>")
_TITLE_RE = re.compile(r"'xesam:title':\s*<(?:'([^']*)'|\"([^\"]*)\")>")
_ARTIST_LIST_RE = re.compile(r"'xesam:artist':\s*<\[([^\]]*)\]>")
_QUOTED_RE = re.compile(r"'([^']+)'|\"([^\"]+)\"")

CONTEXT_QUERY_RE = re.compile(
    r"\b(?:what(?:'s| is) playing|song|track|music|listening to|battery|charge|charging|plugged|"
    r"what am i (?:doing|working on|looking at)|how long have i been|active window|current app)\b",
    re.I,
)


def _default_run(cmd: list[str], timeout: float = 1.5) -> str:
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, shell=False).stdout
    except Exception:
        return ""


def _short_player_name(bus_name: str) -> str:
    tail = bus_name.removeprefix("org.mpris.MediaPlayer2.")
    return tail.split(".")[0].lower() if tail else "player"


def parse_mpris_properties(player_bus: str, raw_gdbus: str) -> MediaInfo | None:
    """Parse `gdbus call ... Properties.GetAll org.mpris.MediaPlayer2.Player` output into `MediaInfo`."""
    if not raw_gdbus:
        return None
    sm = _STATUS_RE.search(raw_gdbus)
    status = sm.group(1) if sm else "Stopped"
    tm = _TITLE_RE.search(raw_gdbus)
    title = ((tm.group(1) if tm.group(1) is not None else tm.group(2)) if tm else "").strip()
    artist = ""
    am = _ARTIST_LIST_RE.search(raw_gdbus)
    if am:
        artists = [(a or b).strip() for a, b in _QUOTED_RE.findall(am.group(1)) if (a or b).strip()]
        artist = ", ".join(artists)
    if not title and status != "Playing":
        return None
    return MediaInfo(player=_short_player_name(player_bus), status=status, title=title, artist=artist)


def read_mpris_media(run: Callable = _default_run) -> MediaInfo | None:
    """Read active MPRIS media metadata over D-Bus (`Playing` preferred over `Paused`)."""
    names_out = run([
        "dbus-send", "--session", "--dest=org.freedesktop.DBus", "--type=method_call",
        "--print-reply", "/org/freedesktop/DBus", "org.freedesktop.DBus.ListNames",
    ], timeout=1.5)
    buses = _MPRIS_BUS_RE.findall(names_out or "")
    if not buses:
        return None
    fallback = None
    for bus in buses[:6]:
        raw = run([
            "gdbus", "call", "--session", "--dest", bus,
            "--object-path", "/org/mpris/MediaPlayer2",
            "--method", "org.freedesktop.DBus.Properties.GetAll",
            "org.mpris.MediaPlayer2.Player",
        ], timeout=1.5)
        info = parse_mpris_properties(bus, raw)
        if info is None:
            continue
        if info.status == "Playing":
            return info
        if fallback is None and info.title:
            fallback = info
    return fallback


def _extract_detail(wm_class: str | None, title: str) -> str:
    t = (title or "").strip()
    if not t:
        return wm_class or ""
    for sep in (" — ", " - "):
        if sep in t:
            head = t.split(sep)[0].strip()
            if head:
                return head[:48]
    return t[:48]


def _classify_kind(wm_class: str | None, title: str) -> str | None:
    from Engines.Companion import app_kind
    return app_kind(wm_class, title)


def turn_note(snap: DesktopSnapshot | None, user_input: str) -> str:
    """Compact per-turn context note appended after `user_input` ONLY when the message asks about live desktop state."""
    if snap is None or not user_input or not CONTEXT_QUERY_RE.search(user_input):
        return ""
    parts = []
    if snap.kind:
        label = f"{snap.kind} ({snap.detail})" if snap.detail else snap.kind
        if snap.stretch_min >= 2:
            label += f", {int(snap.stretch_min)}m"
        parts.append(f"Active app: {label}")
    if snap.media and snap.media.title:
        by = f" by {snap.media.artist}" if snap.media.artist else ""
        parts.append(f"Media: {snap.media.status} '{snap.media.title}'{by} ({snap.media.player})")
    if snap.battery_pct is not None:
        st = "charging" if snap.charging else "discharging"
        parts.append(f"Battery: {snap.battery_pct}% ({st})")
    return "; ".join(parts)


class DesktopSensor:
    """TTL-cached desktop sensor tracking continuous app stretches and rapid window-switching."""

    ARIA_GRACE_S = 15.0
    SWITCH_WINDOW_S = 120.0

    def __init__(
        self,
        *,
        active_window: Callable,
        idle_s: Callable,
        battery: Callable = read_battery,
        media: Callable = read_mpris_media,
        fullscreen: Callable = lambda: False,
        locked: Callable = lambda: False,
        on_call: Callable = lambda: False,
        quiet: Callable = lambda: False,
        clock: Callable = time.monotonic,
    ):
        self._active_window = active_window
        self._idle_s = idle_s
        self._battery = battery
        self._media = media
        self._fullscreen = fullscreen
        self._locked = locked
        self._on_call = on_call
        self._quiet = quiet
        self.clock = clock

        self._cache: dict[str, tuple[float, object]] = {}
        self._stretch_kind: str | None = None
        self._stretch_since: float | None = None
        self._aria_since: float | None = None
        self._last_sig: tuple[str | None, str] | None = None
        self._switches: deque[float] = deque()

    @classmethod
    def from_aria(cls, aria):
        from Engines import Desk
        from Engines.Activity import active_window
        return cls(
            active_window=active_window,
            idle_s=Desk.idle_seconds,
            battery=read_battery,
            media=read_mpris_media,
            fullscreen=Desk.fullscreen_app,
            locked=Desk.screen_locked,
            on_call=Desk.mic_in_use_by_others,
            quiet=Desk.in_quiet_hours,
        )

    def _get(self, key: str, fn: Callable, ttl: float, default=None):
        now = self.clock()
        hit = self._cache.get(key)
        if hit is not None and now - hit[0] < ttl:
            return hit[1]
        try:
            val = fn()
        except Exception:
            val = default
        self._cache[key] = (now, val)
        return val

    def snapshot(self, *, hour: int | None = None, school_over: bool = True, in_focus_work: bool = False) -> DesktopSnapshot:
        t = self.clock()
        wm, title = self._get("win", self._active_window, 0.0, (None, "")) or (None, "")
        kind = _classify_kind(wm, title)
        detail = _extract_detail(wm, title) if kind else ""

        # Track window switches over 2 minutes (ignoring Aria's own overlay)
        sig = (wm, title[:40]) if kind is not None else None
        if sig is not None and self._last_sig is not None and sig != self._last_sig:
            self._switches.append(t)
        if sig is not None:
            self._last_sig = sig
        while self._switches and t - self._switches[0] > self.SWITCH_WINDOW_S:
            self._switches.popleft()

        # Continuous stretch in the same app kind (brief < 15s focus on Aria herself preserves the active stretch)
        if kind is None:
            if self._stretch_kind is not None:
                if self._aria_since is None:
                    self._aria_since = t
                elif t - self._aria_since > self.ARIA_GRACE_S:
                    self._stretch_kind = None
                    self._stretch_since = None
        else:
            self._aria_since = None
            if kind != self._stretch_kind:
                self._stretch_kind = kind
                self._stretch_since = t

        effective_kind = kind or self._stretch_kind
        stretch_min = (t - self._stretch_since) / 60.0 if (effective_kind and self._stretch_since is not None) else 0.0

        idle = self._get("idle", self._idle_s, 1.0, None)
        bat = self._get("battery", self._battery, 15.0, None)
        bat_pct, charging = None, None
        if isinstance(bat, tuple) and len(bat) == 2:
            bat_pct = bat[0]
            charging = str(bat[1]).strip().lower() != "discharging"

        media = self._get("media", self._media, 5.0, None)
        fs = bool(self._get("fullscreen", self._fullscreen, 2.0, False))
        lk = bool(self._get("locked", self._locked, 2.0, False))
        call = bool(self._get("on_call", self._on_call, 2.0, False))
        qh = bool(self._get("quiet", self._quiet, 5.0, False))
        hr = dt.datetime.now().hour if hour is None else int(hour)

        return DesktopSnapshot(
            wm_class=wm,
            title=title or "",
            kind=effective_kind,
            detail=detail,
            stretch_min=max(0.0, stretch_min),
            switch_count=len(self._switches),
            idle_s=idle,
            battery_pct=bat_pct,
            charging=charging,
            media=media,
            fullscreen=fs,
            locked=lk,
            on_call=call,
            quiet_hours=qh,
            school_over=bool(school_over),
            in_focus_work=bool(in_focus_work),
            hour=hr,
        )
