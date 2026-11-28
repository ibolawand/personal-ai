"""Her body's files are shared with MyNotion (its room draws her with the same code): which files, and are the
copies in MyNotion up to date (tools/sync_mynotion_body.py)."""
from pathlib import Path

import pytest

from tools.sync_mynotion_body import AVATAR_DIR, MYNOTION_FRONTEND, body_files, sync

MYNOTION_BODY = MYNOTION_FRONTEND / "src" / "aria-body"


def test_body_files_follow_the_imports(tmp_path):
    (tmp_path / "avatar.js").write_text("import { a } from './a.mjs';\nimport('./vrmrig.mjs');\nimport * as THREE from 'three';")
    (tmp_path / "a.mjs").write_text("import { b } from './b.mjs';")
    (tmp_path / "b.mjs").write_text("")
    (tmp_path / "vrmrig.mjs").write_text("import x from '@pixiv/three-vrm';\nimport y from 'three/addons/z.js';")
    assert body_files(tmp_path) == ["a.mjs", "avatar.js", "b.mjs", "vrmrig.mjs"]


def test_multiline_imports_are_followed(tmp_path):
    (tmp_path / "avatar.js").write_text("import {\n  a,\n  b,\n} from './a.mjs';")
    (tmp_path / "a.mjs").write_text("")
    assert body_files(tmp_path) == ["a.mjs", "avatar.js"]


def test_real_avatar_has_no_missing_import():
    names = body_files(AVATAR_DIR)
    assert {"avatar.js", "vrmrig.mjs", "host.mjs", "motions.mjs"} <= set(names)
    assert not any(n.endswith(".test.mjs") or n.startswith("vendor/") for n in names)
    assert all((AVATAR_DIR / n).exists() for n in names)


def test_sync_copies_body_and_assets(tmp_path):
    src, front = tmp_path / "avatar", tmp_path / "front"
    (src / "motions").mkdir(parents=True)
    (src / "avatar.js").write_text("import './a.mjs';")
    (src / "a.mjs").write_text("export const a = 1;")
    (src / "aria_new.vrm").write_bytes(b"vrm")
    (src / "motions" / "walk.fbx").write_bytes(b"fbx")
    (src / "motions" / "README.md").write_text("credits")
    changed = sync(src, front)
    assert (front / "src/aria-body/a.mjs").read_text() == "export const a = 1;"
    assert (front / "public/aria/aria_new.vrm").read_bytes() == b"vrm"
    assert (front / "public/aria/motions/walk.fbx").read_bytes() == b"fbx"
    assert "do not edit" in (front / "src/aria-body/README.md").read_text().lower()
    assert "src/aria-body/a.mjs" in changed
    assert sync(src, front) == []                       # nothing changed the second time


@pytest.mark.skipif(not MYNOTION_BODY.exists(), reason="MyNotion not checked out next to BetterAI")
def test_mynotion_copies_match():
    for n in body_files(AVATAR_DIR):
        assert (MYNOTION_BODY / n).read_bytes() == (AVATAR_DIR / n).read_bytes(), f"{n}: run tools/sync_mynotion_body.py"
