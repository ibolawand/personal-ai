"""
Cooldowned proactive suggestion gate (`ProactiveGate`).

All trigger and suppression decisions are pure Python functions over `DesktopSnapshot` and clock timestamps,
with global + per-rule cooldowns, daily cap, exponential ignore backoff, and strict focus/call/school blocks.
"""

from dataclasses import dataclass
import datetime as dt


@dataclass(frozen=True)
class Suggestion:
    rule: str       # battery_unplugged | work_stretch | late_night | video_with_due | thrash_stuck
    text: str
    gesture: str
    mood: str = ""


WORK_KINDS = frozenset({"code", "terminal", "mynotion", "docs"})


class ProactiveGate:
    """Rate-limited, non-intrusive suggestion gate for companion mode."""

    STARTUP_GRACE_S = 10 * 60
    GLOBAL_COOLDOWN_S = 25 * 60
    MAX_BACKOFF_S = 3 * 3600
    ANSWER_WINDOW_S = 10 * 60
    MAX_PER_DAY = 5
    IDLE_AWAY_S = 180.0
    TYPING_BURST_S = 2.0

    RULE_COOLDOWNS = {
        "battery_unplugged": 90 * 60,
        "work_stretch": 90 * 60,
        "late_night": 120 * 60,
        "video_with_due": 90 * 60,
        "thrash_stuck": 120 * 60,
    }

    def __init__(self):
        self.grace_until: float = 0.0
        self.next_global_at: float = 0.0
        self.rule_last_at: dict[str, float] = {}
        self.day: dt.date | None = None
        self.count_today: int = 0
        self.ignored: int = 0
        self.shown_at: float | None = None

    def woke(self, t: float):
        """Delay proactive suggestions right after startup, self-wake, or an ended conversation."""
        self.grace_until = max(self.grace_until, t + self.STARTUP_GRACE_S)

    def open_since(self, t: float) -> bool:
        return self.shown_at is not None and (t - self.shown_at) <= self.ANSWER_WINDOW_S

    def answered(self):
        """User engaged with Aria after a proactive suggestion: reset ignore backoff."""
        self.ignored = 0
        self.shown_at = None

    def recent_rule(self, rule: str, now: float, within_s: float = 30 * 60) -> bool:
        """True if `rule` was surfaced within the last `within_s` seconds."""
        last = self.rule_last_at.get(rule)
        return last is not None and (now - last) < within_s

    def record_shown(self, suggestion: Suggestion, t: float, day: dt.date):
        if self.shown_at is not None:
            self.ignored += 1
        if day != self.day:
            self.day, self.count_today = day, 0
        self.count_today += 1
        self.shown_at = t
        self.rule_last_at[suggestion.rule] = t
        gap = min(self.MAX_BACKOFF_S, self.GLOBAL_COOLDOWN_S * (2 ** self.ignored))
        self.next_global_at = t + gap

    def _rule_ready(self, rule: str, t: float) -> bool:
        last = self.rule_last_at.get(rule)
        if last is None:
            return True
        return (t - last) >= self.RULE_COOLDOWNS.get(rule, 90 * 60)

    def evaluate(
        self,
        snap,
        *,
        awake: bool = False,
        muted: bool = False,
        dictating: bool = False,
        due_soon: str | None = None,
        t: float,
        day: dt.date,
    ) -> Suggestion | None:
        if day != self.day:
            self.day, self.count_today = day, 0
        if self.count_today >= self.MAX_PER_DAY:
            return None
        if t < self.grace_until or t < self.next_global_at:
            return None
        if (awake or muted or dictating or snap.locked or snap.fullscreen
                or snap.on_call or snap.quiet_hours or not snap.school_over or snap.in_focus_work):
            return None
        if snap.idle_s is None or snap.idle_s > self.IDLE_AWAY_S:
            return None

        # 1) Unplugged battery getting low (16–22%) during active work (allowed even mid-keystroke)
        if (snap.charging is False and snap.battery_pct is not None and 16 <= snap.battery_pct <= 22
                and snap.kind in WORK_KINDS and self._rule_ready("battery_unplugged", t)):
            return Suggestion(
                "battery_unplugged",
                f"Heads up, battery's down to {snap.battery_pct}% while you're working unplugged.",
                "curious",
                "curious",
            )

        # All softer nudges wait for a >= 2s pause between keystrokes so she never interrupts mid-sentence typing
        if snap.idle_s < self.TYPING_BURST_S:
            return None

        # 2) Long uninterrupted coding/study stretch (>= 75 min)
        if snap.kind in WORK_KINDS and snap.stretch_min >= 75 and self._rule_ready("work_stretch", t):
            target = snap.detail or snap.kind
            return Suggestion(
                "work_stretch",
                f"You've been on {target} for {int(snap.stretch_min)} minutes straight — quick water or stretch break?",
                "shoulderRoll",
                "happy",
            )

        # 3) Late-night work stretch (>= 35 min after 23:00 or before 04:00)
        if ((snap.hour >= 23 or snap.hour < 4) and snap.kind in WORK_KINDS
                and snap.stretch_min >= 35 and self._rule_ready("late_night", t)):
            return Suggestion(
                "late_night",
                "Still grinding this late? Might be a good spot to wrap up soon.",
                "sigh",
                "sleepy",
            )

        # 4) Long video stretch (>= 45 min) when an item/test is due soon
        if snap.kind == "video" and snap.stretch_min >= 45 and due_soon and self._rule_ready("video_with_due", t):
            return Suggestion(
                "video_with_due",
                f"45 minutes of video — want to knock out {due_soon} before the next one?",
                "curious",
                "amused",
            )

        # 5) Rapid window/tab thrashing (>= 14 switches in 2 min after 15+ min in work/browser)
        if (snap.kind in ("code", "terminal", "browser") and snap.switch_count >= 14
                and snap.stretch_min >= 15 and self._rule_ready("thrash_stuck", t)):
            return Suggestion(
                "thrash_stuck",
                "Jumping between a lot of windows — stuck on something tricky?",
                "think",
                "curious",
            )

        return None
