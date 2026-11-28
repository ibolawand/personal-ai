"""Where Aria can sit inside an app, and how big she is there (ui/app_ledges.py)."""
import pytest

from ui.app_ledges import BODY_OF_BOX, LINES_TALL, MAX_SCALE, MIN_SCALE, inside_plan, scale_for

WINDOW = (100, 100, 1100, 900)          # left, top, right, bottom
BOX_H = 400


def el(kind, x, y, w, h):
    return {"kind": kind, "x": x, "y": y, "w": w, "h": h}


def page(*extra):
    """A page with text 20 px tall and two wide headings well below the window's top."""
    return [el("paragraph", 150, 500, 600, 20), el("paragraph", 150, 530, 600, 20), el("paragraph", 150, 560, 600, 20),
            el("heading", 150, 400, 500, 30), el("heading", 150, 700, 500, 30), *extra]


def test_her_size_follows_the_text():
    plan = inside_plan(page(), WINDOW, BOX_H)
    assert plan["scale"] * BOX_H * BODY_OF_BOX == pytest.approx(LINES_TALL * 20, abs=1)


def test_scale_is_clamped():
    tiny = [el("paragraph", 150, 500 + i * 6, 600, 4) for i in range(5)] + page()[3:]
    huge = [el("paragraph", 150, 500 + i * 70, 600, 60) for i in range(3)] + page()[3:]
    assert scale_for(tiny, BOX_H) == MIN_SCALE
    assert scale_for(huge, BOX_H) == MAX_SCALE


def test_a_heading_wide_enough_is_a_ledge():
    ledges = inside_plan(page(), WINDOW, BOX_H)["ledges"]
    assert {"x0": 150, "x1": 650, "y": 400, "kind": "heading"} in ledges


def test_a_narrow_thing_is_no_ledge():
    plan = inside_plan(page(el("heading", 800, 300, 10, 30)), WINDOW, BOX_H)
    assert all(l["y"] != 300 for l in plan["ledges"])


def test_a_ledge_with_no_room_above_inside_the_window_is_not():
    plan = inside_plan(page(el("toolbar", 100, 110, 1000, 40)), WINDOW, BOX_H)
    assert all(l["y"] != 110 for l in plan["ledges"])


def test_ledges_outside_the_window_are_dropped():
    plan = inside_plan(page(el("heading", 150, 950, 500, 30)), WINDOW, BOX_H)
    assert all(l["y"] != 950 for l in plan["ledges"])


def test_same_height_neighbours_merge():
    cells = [el("cell", 150 + i * 100, 850, 100, 20) for i in range(5)]
    base = [e for e in page() if e["kind"] != "heading"] + [el("heading", 150, 400, 500, 30)]
    plan = inside_plan(base + cells, WINDOW, BOX_H)
    assert {"x0": 150, "x1": 650, "y": 850, "kind": "cell"} in plan["ledges"]


def test_tall_images_are_hideouts():
    plan = inside_plan(page(el("image", 700, 450, 200, 200), el("image", 700, 800, 40, 10)), WINDOW, BOX_H)
    assert plan["hideouts"] == [{"x0": 700, "x1": 900, "top": 450, "bottom": 650}]


def test_too_few_ledges_is_no_plan():
    assert inside_plan([el("heading", 150, 400, 500, 30)], WINDOW, BOX_H) is None
    assert inside_plan([], WINDOW, BOX_H) is None


def test_a_cut_scan_still_counts_what_it_found():
    plan = inside_plan(page({"cut": True}), WINDOW, BOX_H)
    assert plan is not None and len(plan["ledges"]) >= 2


def test_without_small_text_she_has_a_middling_size():
    plan = inside_plan([el("image", 150, 400, 600, 200), el("heading", 150, 750, 600, 40)], WINDOW, BOX_H)
    assert MIN_SCALE < plan["scale"] < MAX_SCALE


from ui.app_ledges import match_ledges  # noqa: E402


def test_a_ledge_keeps_its_id_when_the_page_scrolls():
    before = [{"id": -2000, "x0": 150, "x1": 650, "y": 400, "kind": "heading"},
              {"id": -2001, "x0": 150, "x1": 750, "y": 500, "kind": "paragraph"}]
    after = [{"x0": 150, "x1": 750, "y": 455, "kind": "paragraph"}, {"x0": 150, "x1": 650, "y": 355, "kind": "heading"}]
    got = {l["kind"]: l["id"] for l in match_ledges(before, after)}
    assert got == {"heading": -2000, "paragraph": -2001}


def test_a_new_ledge_gets_a_new_id():
    before = [{"id": -2000, "x0": 150, "x1": 650, "y": 400, "kind": "heading"}]
    after = [{"x0": 150, "x1": 650, "y": 400, "kind": "heading"}, {"x0": 150, "x1": 650, "y": 800, "kind": "image"}]
    ids = [l["id"] for l in match_ledges(before, after)]
    assert -2000 in ids and len(set(ids)) == 2 and all(i <= -2000 for i in ids)


def test_a_ledge_too_far_away_is_a_different_one():
    before = [{"id": -2000, "x0": 150, "x1": 650, "y": 400, "kind": "heading"}]
    after = [{"x0": 150, "x1": 650, "y": 600, "kind": "heading"}]
    assert match_ledges(before, after)[0]["id"] != -2000


def test_stacked_rows_give_ledges_at_least_her_height_apart():
    """A list's rows 27 px apart: every row a ledge would have her standing inside the list.
    Picked from the top, the next ledge in the column is at least her height lower."""
    rows = [el("cell", 150, 400 + i * 27, 300, 20) for i in range(12)]
    plan = inside_plan(rows + [el("heading", 600, 600, 400, 30), el("heading", 600, 800, 400, 30)], WINDOW, BOX_H)
    ys = [l["y"] for l in plan["ledges"] if l["kind"] == "cell"]
    her_h = plan["scale"] * BOX_H * BODY_OF_BOX
    assert ys[0] == 400 and len(ys) >= 2 and ys[1] - ys[0] >= her_h


def test_an_article_of_close_paragraphs_still_has_ledges():
    """Paragraphs 10 px apart (a web page): she stands on every few of them."""
    paras = [el("paragraph", 150, 250 + i * 70, 700, 60) for i in range(8)] + [el("text", 150, 260, 600, 18)]
    plan = inside_plan(paras, WINDOW, BOX_H)
    assert plan is not None and len(plan["ledges"]) >= 2


def test_a_ledge_keeps_its_id_when_its_kind_flips():
    """Merged pieces: the kind is the first piece's, which can change between scans; it's still the same ledge."""
    before = [{"id": -2000, "x0": 150, "x1": 650, "y": 400, "kind": "cell"}]
    after = [{"x0": 150, "x1": 650, "y": 402, "kind": "text"}]
    assert match_ledges(before, after)[0]["id"] == -2000


def test_a_scroll_moves_every_ledge_the_same_way_even_when_one_drops_out():
    """Scrolled up 120 px, the top ledge left: the others are found by the shift they share, not by nearness."""
    before = [{"id": -2000, "x0": 350, "x1": 850, "y": 450, "kind": "heading"},
              {"id": -2001, "x0": 350, "x1": 950, "y": 610, "kind": "paragraph"},
              {"id": -2002, "x0": 350, "x1": 850, "y": 750, "kind": "heading"}]
    after = [{"x0": 350, "x1": 950, "y": 490, "kind": "paragraph"}, {"x0": 350, "x1": 850, "y": 630, "kind": "heading"}]
    got = {l["y"]: l["id"] for l in match_ledges(before, after)}
    assert got == {490: -2001, 630: -2002}


from ui.app_ledges import scroll_shift  # noqa: E402


def test_the_scroll_is_read_from_the_elements_that_moved_together():
    before = [el("paragraph", 150, 400 + i * 30, 600, 20) for i in range(6)] + [el("toolbar", 100, 110, 1000, 40)]
    after = [dict(e, y=e["y"] - 120) for e in before[:-1]] + [before[-1]]     # (the toolbar doesn't scroll)
    assert scroll_shift(before, after) == -120


def test_no_shared_movement_is_no_scroll():
    assert scroll_shift([el("heading", 150, 400, 500, 30)], [el("image", 700, 300, 200, 200)]) is None
    assert scroll_shift([], []) is None


def test_with_the_scroll_known_her_ledge_keeps_its_id():
    before = [{"id": -2000, "x0": 350, "x1": 850, "y": 450, "kind": "heading"},
              {"id": -2001, "x0": 350, "x1": 950, "y": 610, "kind": "paragraph"},
              {"id": -2002, "x0": 350, "x1": 850, "y": 750, "kind": "heading"}]
    after = [{"x0": 350, "x1": 950, "y": 440, "kind": "paragraph"}, {"x0": 350, "x1": 850, "y": 630, "kind": "heading"}]
    assert {l["y"]: l["id"] for l in match_ledges(before, after, dy=-120)}[630] == -2002


def test_keep_y_preserves_perched_ledge_when_element_appears_above_it():
    """A tooltip or video bar appearing < her_h above the heading she sits on must not evict her heading."""
    # Without keep_y, y=610 evicts y=750 because 750 - 610 = 140 < her_h (~200)
    elems = page(el("toolbar", 150, 610, 500, 28), el("heading", 150, 750, 500, 30))
    dropped = inside_plan(elems, WINDOW, BOX_H)
    assert all(l["y"] != 750 for l in dropped["ledges"])

    kept = inside_plan(elems, WINDOW, BOX_H, keep_y=750)
    ys = {l["y"] for l in kept["ledges"]}
    assert 750 in ys and 610 not in ys

    # When the perched heading itself really disappeared, keep_y does not invent a phantom ledge
    gone = inside_plan(page(el("toolbar", 150, 610, 500, 28)), WINDOW, BOX_H, keep_y=750)
    assert all(l["y"] != 750 for l in gone["ledges"])


def test_fast_scroll_beyond_150px_preserves_scrolled_and_fixed_toolbar_ledge_ids():
    """A 320 px wheel scroll is still tracked via scroll_shift, and a stationary toolbar keeps its id too."""
    before_els = [el("paragraph", 150, 500 + i * 35, 600, 20) for i in range(6)] + [el("toolbar", 100, 140, 1000, 40)]
    after_els = [dict(e, y=e["y"] - 320) for e in before_els[:-1]] + [before_els[-1]]
    dy = scroll_shift(before_els, after_els)
    assert dy == -320

    before = [{"id": -2000, "x0": 100, "x1": 1100, "y": 140, "kind": "toolbar"},
              {"id": -2001, "x0": 150, "x1": 750, "y": 640, "kind": "paragraph"}]
    after = [{"x0": 100, "x1": 1100, "y": 140, "kind": "toolbar"},
             {"x0": 150, "x1": 750, "y": 320, "kind": "paragraph"}]
    got = {l["kind"]: l["id"] for l in match_ledges(before, after, dy=dy)}
    assert got == {"toolbar": -2000, "paragraph": -2001}

