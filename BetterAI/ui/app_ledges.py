"""
Where Aria can be inside an app, and how big she is there (FEATURES.md "Inside other apps"). Pure: the elements come
from tools/app_layout.py (kinds and screen rectangles only).

    inside_plan(elements, window, box_h) -> {"scale", "ledges", "hideouts"} or None

She becomes LINES_TALL lines of the app's text tall. A ledge is the top of something wide enough for her to stand on,
inside the window, with room for her above it; side by side pieces at one height (a row of cells, buttons) make one
ledge; in one column ledges are at least her height apart. Tall pictures are hideouts. Fewer than MIN_LEDGES
ledges: no plan (she stays on window tops).
"""
import statistics

LINES_TALL = 10
BODY_OF_BOX = 0.85              # how much of her box's height she is, standing
MIN_SCALE, MAX_SCALE = 0.50, 0.85
DEFAULT_LINE = 22               # px of text, when the app shows none small enough to measure
WIDTH_OF_HEIGHT = 0.35          # her width, standing, for her height
MIN_LEDGE = 1.2                 # a ledge is at least this many of her widths
MIN_LEDGES = 2
LEDGE_KINDS = ("heading", "image", "toolbar", "tab", "table", "paragraph", "cell", "text")
TEXT_KINDS = ("paragraph", "text", "cell", "button")
SAME_Y, TOUCHING = 2, 4         # px


def _line_height(elements):
    small = [e["h"] for e in elements if e.get("kind") in TEXT_KINDS and e.get("h", 0) <= 80]
    return statistics.median(small) if small else DEFAULT_LINE


def _merge(ledges):
    out = []
    for l in sorted(ledges, key=lambda l: (l["y"], l["x0"])):
        last = out[-1] if out else None
        if last and abs(last["y"] - l["y"]) <= SAME_Y and l["x0"] <= last["x1"] + TOUCHING:
            last["x1"] = max(last["x1"], l["x1"])
        else:
            out.append(dict(l))
    return out


def scale_for(elements, box_h):
    """Her box's scale in this app: LINES_TALL of its text lines tall, clamped."""
    elements = [e for e in elements if isinstance(e, dict) and "kind" in e]
    return max(MIN_SCALE, min(MAX_SCALE, LINES_TALL * _line_height(elements) / (box_h * BODY_OF_BOX)))


def _spaced(ledges, her_h, keep_y=None):
    """From the top down, a ledge is kept only if no kept ledge over the same stretch is less than her height above
    it: a list's rows (or close paragraphs) give one every few rows, never a stack she'd stand inside."""
    ordered = sorted(ledges, key=lambda l: l["y"])
    if keep_y is not None:
        ordered = sorted(ordered, key=lambda l: (0 if abs(l["y"] - keep_y) <= SAME_SHIFT else 1, l["y"]))
    kept = []
    for l in ordered:
        if all(k["x1"] <= l["x0"] or k["x0"] >= l["x1"] or abs(l["y"] - k["y"]) >= her_h for k in kept):
            kept.append(l)
    return sorted(kept, key=lambda l: l["y"])


def inside_plan(elements, window, box_h, keep_y=None):
    left, top, right, bottom = window
    elements = [e for e in elements if isinstance(e, dict) and "kind" in e]
    scale = scale_for(elements, box_h)
    her_h = scale * box_h * BODY_OF_BOX
    her_w = her_h * WIDTH_OF_HEIGHT
    raw = []
    for e in elements:
        if e["kind"] not in LEDGE_KINDS:
            continue
        x0, x1, y = e["x"], e["x"] + e["w"], e["y"]
        if x0 < left or x1 > right or not top < y < bottom or y - her_h < top:
            continue
        raw.append({"x0": x0, "x1": x1, "y": y, "kind": e["kind"]})
    ledges = _spaced([l for l in _merge(raw) if l["x1"] - l["x0"] >= MIN_LEDGE * her_w], her_h, keep_y=keep_y)
    if len(ledges) < MIN_LEDGES:
        return None
    hideouts = [{"x0": e["x"], "x1": e["x"] + e["w"], "top": e["y"], "bottom": e["y"] + e["h"]}
                for e in elements if e["kind"] == "image" and e["h"] > her_h / 2]
    return {"scale": scale, "ledges": ledges, "hideouts": hideouts}


MATCH_Y = 150                   # px a single unassisted ledge may move between two scans and still be the same one
SCROLL_MAX_Y = 600              # px a coherent multi-element page scroll may move between two scans
FIRST_ID = -2000                # ledge ids (window ids are positive; the overlay tells them apart by sign)


SAME_SHIFT = 8                  # px: two ledges moved "the same" by a scroll


def _overlap(a, b):
    return a["x0"] < b["x1"] and b["x0"] < a["x1"]


def scroll_shift(before, after):
    """How far the content scrolled between two scans (px, + = down): the offset most elements of the same kind and
    size, at the same x, share (up to SCROLL_MAX_Y; 0 counts too). None when nothing moved together."""
    from collections import Counter
    shape = lambda e: (e.get("kind"), e.get("x"), e.get("w"), e.get("h"))   # noqa: E731
    by_shape = {}
    for e in before:
        if "kind" in e:
            by_shape.setdefault(shape(e), []).append(e["y"])
    votes = Counter()
    for e in after:
        for y in by_shape.get(shape(e), ()):
            if abs(e["y"] - y) <= SCROLL_MAX_Y:
                votes[e["y"] - y] += 1
    if not votes:
        return None
    dy, n = max(votes.items(), key=lambda kv: (kv[1], -abs(kv[0])))
    return dy if n >= 2 else None


def match_ledges(before, after, dy=None):
    """`after`'s ledges with ids. A scroll moves scrolling ledges by the same amount: `dy` when it's known (scroll_shift
    of the elements, up to SCROLL_MAX_Y), else the shift most ledges share (within MATCH_Y; ties: the smallest). When
    `dy` is non-zero, stationary ledges (fixed toolbars/headers at shift 0) also keep their ids."""
    shifts = [-dy] if dy is not None else sorted({b["y"] - l["y"] for l in after for b in before
                                                   if _overlap(b, l) and abs(b["y"] - l["y"]) <= MATCH_Y}, key=abs)

    def pairs(shift, taken_init=None, found_init=None):
        taken = set(taken_init or ())
        found = dict(found_init or {})
        for n, l in enumerate(after):
            if n in found:
                continue
            best = None
            for b in before:
                off = abs(b["y"] - (l["y"] + shift))
                if b["id"] not in taken and _overlap(b, l) and off <= SAME_SHIFT and (best is None or off < best[0]):
                    best = (off, b["id"])
            if best:
                taken.add(best[1])
                found[n] = best[1]
        return found, taken

    if dy is not None:
        found, taken = pairs(-dy)
        if dy != 0:
            # Stationary toolbars/headers stay at y even while the document body scrolls underneath them
            found, _ = pairs(0, taken_init=taken, found_init=found)
    else:
        found = max((pairs(sh)[0] for sh in shifts), key=len, default={})
    next_id = min([l["id"] for l in before] + [FIRST_ID + 1]) - 1
    out = []
    for n, l in enumerate(after):
        if n in found:
            out.append({**l, "id": found[n]})
        else:
            out.append({**l, "id": next_id})
            next_id -= 1
    return out
