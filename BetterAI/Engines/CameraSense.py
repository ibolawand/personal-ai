"""
What the camera tells Aria, decided in code (no vision model, nothing saved, nothing leaves the laptop).

The camera runs only after school with the Camera setting on (main.py `_camera_allowed`). From where your face is
in its picture this module decides two small things:

  - `camera_note`: a short background note for her next reply, only when something is worth knowing: you just
    came back after a while, you're not in front of the camera (talking from across the room), or you've been
    sitting very close / slouching for a while. Being at the desk is normal and says nothing, so she doesn't keep
    remarking "I can see you".
  - `reaction`: a gesture for her avatar: a little wave when you come back, a curious look when you lean right
    into the screen, a quiet glance when you walk off. Only while she shows and isn't speaking.
"""

BACK_AFTER_S = 5 * 60        # away at least this long counts as "coming back"
BACK_NOTE_S = 2 * 60         # the "just came back" note lasts this long
OUT_OF_VIEW_S = 20           # no face for this long while the camera runs: not in front of it
LEAN_IN_FACTOR = 1.45        # face this much wider than your usual: leaning right into the screen
LEAN_EVERY_S = 10 * 60       # the curious look at most this often


def _minutes(seconds: float) -> str:
    m = max(1, round(seconds / 60))
    if m >= 90:
        h = round(m / 60)
        return f"{h} hour{'s' if h != 1 else ''}"
    return f"{m} minute{'s' if m != 1 else ''}"


def camera_note(*, running: bool, face_age, back_after=None, back_age=None, posture=None) -> str:
    """The background note for this reply ("" for nothing).
    running: the camera is on now; face_age: seconds since it last saw a face (None: not since it started);
    back_after / back_age: how long you were away before coming back, and how long ago that was;
    posture: Posture.problem() ('close', 'slouch' or None)."""
    if not running:
        return ""
    parts = []
    in_view = face_age is not None and face_age <= OUT_OF_VIEW_S
    if in_view and back_after is not None and back_age is not None and back_after >= BACK_AFTER_S and back_age <= BACK_NOTE_S:
        parts.append(f"Lala just came back to the desk after about {_minutes(back_after)} away")
    if not in_view:
        parts.append("Lala isn't in front of the camera right now (maybe across the room)")
    elif posture == "close":
        parts.append("Lala has been sitting very close to the screen for a while")
    elif posture == "slouch":
        parts.append("Lala has been slouching in the chair for a while")
    return "; ".join(parts)


def reaction(event: str, *, showing: bool, speaking: bool, away_s=None, w=None, ref_w=None,
             last_lean=None, now=0.0):
    """Her avatar's gesture for a camera event, or None. event: 'back' (a face again after being gone),
    'left' (gone), 'face' (a face sample: w = its width share, ref_w = your usual width)."""
    if not showing or speaking:
        return None
    if event == "back":
        return "wave" if away_s is not None and away_s >= BACK_AFTER_S else None
    if event == "left":
        return "quietGlance"
    if event == "face":
        if not w or not ref_w or w < ref_w * LEAN_IN_FACTOR:
            return None
        if last_lean is not None and now - last_lean < LEAN_EVERY_S:
            return None
        return "curious"
    return None
