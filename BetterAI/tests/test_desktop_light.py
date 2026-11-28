"""Desktop ambient light sampling (ui/desktop_light.py) and AvatarLink forwarding."""
import threading
import pytest

from ui.desktop_light import LightSampler, MAX_SAT, analyze_rgb, sample_regions
from ui.avatar_view import AvatarLink


def test_sample_regions_stay_outside_box_and_inside_container():
    screen = (0, 0, 1920, 1080)
    box = (600, 300, 900, 750)
    regs = sample_regions(box, screen)
    assert len(regs) == 3
    for x, y, w, h in regs:
        assert 0 <= x and x + w <= 1920 and 0 <= y and y + h <= 1080
        # Never overlaps Aria's own box
        assert (x + w <= box[0]) or (x >= box[2]) or (y + h <= box[1]) or (y >= box[3])

    # Clamped inside an app window when inside an app
    container = (580, 290, 960, 800)
    in_regs = sample_regions(box, screen, container=container)
    assert in_regs
    for x, y, w, h in in_regs:
        assert container[0] <= x and x + w <= container[2]
        assert container[1] <= y and y + h <= container[3]


def test_analyze_rgb_computes_luma_and_clamps_extreme_saturation():
    dark = analyze_rgb([(24, 28, 36)] * 16)
    bright = analyze_rgb([(245, 245, 240)] * 16)
    assert dark["luma"] < 0.15 and bright["luma"] > 0.9

    neon = analyze_rgb([(255, 0, 0)] * 16)
    hi = max(neon["r"], neon["g"], neon["b"])
    lo = min(neon["r"], neon["g"], neon["b"])
    assert (hi - lo) / hi <= MAX_SAT + 0.02
    assert analyze_rgb([]) is None


def test_light_sampler_runs_in_background_and_respects_interval():
    done = threading.Event()
    calls = []

    def fake_grab(regions):
        calls.append(regions)
        done.set()
        return [(30, 34, 48)] * 8

    now = [100.0]
    sampler = LightSampler(grab=fake_grab, every_s=1.5, clock=lambda: now[0])
    assert sampler.request((400, 200, 700, 600), (0, 0, 1920, 1080)) is True
    assert done.wait(2.0)
    # Within 1.5 s interval, skipped
    now[0] += 0.5
    assert sampler.request((400, 200, 700, 600), (0, 0, 1920, 1080)) is False
    assert len(calls) == 1
    got = sampler.latest()
    assert got is not None and got["b"] > got["r"] and got["luma"] < 0.25


def test_avatar_link_replays_and_dedups_ambient_light_without_sharing_to_mynotion():
    ran, shared = [], []
    link = AvatarLink(ran.append, share=lambda m, a: shared.append((m, a)))
    link.set_ambient_light({"r": 0.123, "g": 0.144, "b": 0.201, "luma": 0.146})
    link.mark_ready()
    assert ran == ['window.aria.setAmbientLight({"r": 0.12, "g": 0.14, "b": 0.2, "luma": 0.15})']
    assert shared == []
    # Quantized duplicate is skipped
    link.set_ambient_light({"r": 0.121, "g": 0.142, "b": 0.204, "luma": 0.149})
    assert len(ran) == 1
    link.set_ambient_light(None)
    assert ran[-1] == "window.aria.setAmbientLight(null)"
