"""
When Aria goes into the app in front and when she comes back out (FEATURES.md "Inside other apps"). Pure: the overlay
calls decide_inside a few times a second and does what it says.

    where   out | going (walking over to its window) | in
    front   ui.room_handover.front_kind: "aria" (her own windows in front don't take her out; talking to her
            does: she comes out to you, see TALKING), None,
            "mynotion" (her room, Part 1: never this), "call" (never), or any other app kind
Actions: walk_to_window, step_in, step_out, cancel, None.
"""

GO_IN_AFTER_S = 20.0        # the same app in front this long, with somewhere to sit: she goes in
ARRIVE_WITHIN_S = 5.0       # she steps in after this long even if her walk over hasn't finished
LOST_FOR_S = 3.0            # its layout gone (unreadable, nothing to sit on) this long: she comes out
MOVE_OUT_PX = 400           # the window jumped further than this at once: she comes out
NEVER = (None, "aria", "mynotion", "call")
GO_IN_STATES = ("idle", "companion")
TALKING = ("listening", "thinking", "speaking")
OUT_STATES = ("hidden", "sleeping")


def decide_inside(where, front, wid, plan_ok, state, now, since, moved=0.0, arrived=False, lost_since=None,
                  inside_wid=None):
    """`since`: when `where` began (out: when this app came to the front; going: when she set off). `lost_since`:
    when the layout of the window she's in stopped being usable (None: it is). `inside_wid`: the window she's
    going to or in."""
    if where in ("going", "in"):
        other_app = front not in (None, "aria") and wid != inside_wid
        if state in OUT_STATES or state in TALKING or other_app or front in ("mynotion", "call"):
            return "out", "step_out" if where == "in" else "cancel"
        if where == "going":
            if not plan_ok:
                return "out", "cancel"
            if arrived or now - since >= ARRIVE_WITHIN_S:
                return "in", "step_in"
            return "going", None
        if moved > MOVE_OUT_PX or (not plan_ok and lost_since is not None and now - lost_since >= LOST_FOR_S):
            return "out", "step_out"
        return "in", None
    if front in NEVER or state not in GO_IN_STATES or not plan_ok:
        return "out", None
    if now - since >= GO_IN_AFTER_S:
        return "going", "walk_to_window"
    return "out", None
