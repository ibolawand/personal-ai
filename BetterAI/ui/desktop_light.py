"""
Desktop ambient light sampling for Aria's overlay (FEATURES.md "Light matching").

Samples tiny patches of the screen just outside Aria's box (never her own pixels) via X11 `get_image` on a background
thread, computes smoothed average RGB + Rec. 709 luminance, and never stores any screen data. All geometry and colour
decisions are pure functions tested without X11.
"""
import threading
import time

SAMPLE_EVERY_S = 1.5
PATCH_PX = 24
GAP_PX = 8
MAX_SAT = 0.65          # cap colour saturation so a bright neon icon never tints her skin harshly


def _clamp_rect(x, y, w, h, bounds):
    bx0, by0, bx1, by1 = bounds
    x0 = max(bx0, min(bx1 - 1, int(x)))
    y0 = max(by0, min(by1 - 1, int(y)))
    x1 = max(x0 + 1, min(bx1, int(x + w)))
    y1 = max(y0 + 1, min(by1, int(y + h)))
    if x1 - x0 < 4 or y1 - y0 < 4:
        return None
    return (x0, y0, x1 - x0, y1 - y0)


def sample_regions(box, screen, container=None, patch=PATCH_PX, gap=GAP_PX):
    """Up to 3 small `(x, y, w, h)` screen rects just outside `box` (left, right, and top/bottom), clamped inside
    `container` (e.g. the app window she is inside) or `screen`. Never overlaps `box` when space exists."""
    bounds = container if container else screen
    bx0, by0, bx1, by1 = bounds
    x0, y0, x1, y1 = box
    mid_y = (y0 + y1) // 2 - patch // 2
    mid_x = (x0 + x1) // 2 - patch // 2
    out = []
    # Left of her box
    if x0 - gap - patch >= bx0:
        r = _clamp_rect(x0 - gap - patch, mid_y, patch, patch, bounds)
        if r:
            out.append(r)
    # Right of her box
    if x1 + gap + patch <= bx1:
        r = _clamp_rect(x1 + gap, mid_y, patch, patch, bounds)
        if r:
            out.append(r)
    # Above her box (or below if near the top edge)
    if y0 - gap - patch >= by0:
        r = _clamp_rect(mid_x, y0 - gap - patch, patch, patch, bounds)
        if r:
            out.append(r)
    elif y1 + gap + patch <= by1:
        r = _clamp_rect(mid_x, y1 + gap, patch, patch, bounds)
        if r:
            out.append(r)
    return out


def analyze_rgb(samples):
    """Average `(r, g, b)` (0..255) samples into `{r, g, b, luma}` in 0..1 with saturation clamped so extreme
    accent pixels never wash her cel-shaded skin in neon."""
    if not samples:
        return None
    n = len(samples)
    r = sum(p[0] for p in samples) / (255.0 * n)
    g = sum(p[1] for p in samples) / (255.0 * n)
    b = sum(p[2] for p in samples) / (255.0 * n)
    r = max(0.0, min(1.0, r))
    g = max(0.0, min(1.0, g))
    b = max(0.0, min(1.0, b))
    luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
    hi = max(r, g, b)
    lo = min(r, g, b)
    if hi > 1e-4:
        sat = (hi - lo) / hi
        if sat > MAX_SAT:
            denom = (hi - lo) - MAX_SAT * (hi - luma)
            keep = (MAX_SAT * luma / denom) if denom > 1e-6 else 0.0
            r = luma + (r - luma) * keep
            g = luma + (g - luma) * keep
            b = luma + (b - luma) * keep
    return {
        "r": round(max(0.0, min(1.0, r)), 3),
        "g": round(max(0.0, min(1.0, g)), 3),
        "b": round(max(0.0, min(1.0, b)), 3),
        "luma": round(max(0.0, min(1.0, luma)), 3),
    }


def _grab_x11_rgb(regions):
    """Read coarse RGB pixels for `regions` from the X11 root window via python-xlib. Returns a list of `(r, g, b)`."""
    if not regions:
        return []
    from Xlib import X, display as xdisplay
    dpy = xdisplay.Display()
    try:
        root = dpy.screen().root
        samples = []
        for x, y, w, h in regions:
            try:
                raw = root.get_image(x, y, w, h, X.ZPixmap, 0xFFFFFFFF)
                data = raw.data
                if isinstance(data, str):
                    data = data.encode("latin1")
                # 32-bit BGRX (standard Xorg TrueColor layout); stride by 4 pixels to stay sub-millisecond
                if len(data) < w * h * 4:
                    continue
                step = 4 * 4
                for i in range(0, len(data) - 3, step):
                    samples.append((data[i + 2], data[i + 1], data[i]))
            except Exception:
                continue
        return samples
    finally:
        try:
            dpy.close()
        except Exception:
            pass


class LightSampler:
    """Non-blocking background ambient light sampler for the overlay. Call `request(...)` from `_tick` and read
    `latest()` without ever touching X11 on the Qt UI thread."""

    def __init__(self, grab=_grab_x11_rgb, every_s=SAMPLE_EVERY_S, clock=time.monotonic):
        self._grab = grab
        self._every = every_s
        self._clock = clock
        self._lock = threading.Lock()
        self._busy = False
        self._last_at = -1e9
        self._latest = None

    def latest(self):
        with self._lock:
            return dict(self._latest) if self._latest is not None else None

    def request(self, box, screen, container=None):
        now = self._clock()
        with self._lock:
            if self._busy or now - self._last_at < self._every:
                return False
            self._busy = True
            self._last_at = now
        regions = sample_regions(box, screen, container=container)
        if not regions:
            with self._lock:
                self._busy = False
            return False

        def work():
            try:
                got = analyze_rgb(self._grab(regions))
                if got is not None:
                    with self._lock:
                        self._latest = got
            except Exception:
                pass
            finally:
                with self._lock:
                    self._busy = False

        threading.Thread(target=work, daemon=True).start()
        return True
