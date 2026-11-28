"""
When Aria's avatar steps from the desktop into MyNotion's 3D room and back. The room draws her with her own code
(ui/avatar/host.mjs); while she's in there the overlay hides her and pauses her page.

`decide(...)` is the whole rule and needs no Qt: the overlay calls it a few times a second and does what it says.
    where      desktop | entering (walking to MyNotion's window) | in_room
    front      what kind of app is active (Engines.Companion.app_kind): "mynotion", "aria" (her own overlay or text
               box: talking to her keeps her where she is), None (nothing known), or any other kind
Returns (new where, action):
    walk_to_window   she walks over to MyNotion's window (the overlay's window visit)
    fade_out_enter   she's there: the overlay fades her out, pauses her page and tells the room she enters
    leave_fade_in    she leaves the room: the room lets her go, the overlay shows her again at once
    cancel           she was only on her way: stop going there
"""

ENTER_AFTER_S = 1.5      # MyNotion has been in front (its room shown) this long before she goes over
ARRIVE_WITHIN_S = 4.0    # she steps in after this long even if her walk over hasn't finished
OWN = ("aria", None)     # her own window, or nothing known: neither takes her out
HIDDEN = ("hidden",)     # states in which she's in neither place


def decide(where: str, front, room_visible: bool, subscribed: bool, state: str,
           now: float, since: float, arrived: bool = False):
    """`since`: when the current `where` began (desktop: when MyNotion came to the front; entering: when she set off)."""
    room_ok = bool(room_visible and subscribed and state not in HIDDEN)
    if where == "in_room":
        if not room_ok or front not in OWN + ("mynotion",):
            return "desktop", "leave_fade_in"
        return "in_room", None
    if where == "entering":
        if not room_ok or front not in OWN + ("mynotion",):
            return "desktop", "cancel"
        if arrived or now - since >= ARRIVE_WITHIN_S:
            return "in_room", "fade_out_enter"
        return "entering", None
    if front == "mynotion" and room_ok and now - since >= ENTER_AFTER_S:
        return "entering", "walk_to_window"
    return "desktop", None


def front_kind(info, own_pid: int):
    """What `decide` needs to know about the active window: info is (window id, wm_class, title, pid) or None.
    Her own windows are "aria"; an app Aria has no kind for is still another app ("other")."""
    if not info:
        return None
    _wid, wm_class, title, pid = info
    if pid and pid == own_pid:
        return "aria"
    from Engines.Companion import app_kind
    return app_kind(wm_class, title) or "other"
