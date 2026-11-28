"""
Copy Aria's body (the avatar page and everything it imports, her model and her motion clips) into MyNotion, whose
3D room draws her with the very same code (hosted mode, ui/avatar/host.mjs). BetterAI/ui/avatar/ is the one source:
run this after changing anything there, and tests/test_mynotion_body.py fails until the copies match.

    .venv/bin/python tools/sync_mynotion_body.py [PATH/TO/MyNotion/note-frontend]

Goes to note-frontend/src/aria-body/ (code; three and three-vrm come from MyNotion's npm packages) and
note-frontend/public/aria/ (aria_new.vrm, motions/; served at aria/).
"""
import re
import shutil
import sys
from pathlib import Path

AVATAR_DIR = Path(__file__).resolve().parent.parent / "ui" / "avatar"
MYNOTION_FRONTEND = Path(__file__).resolve().parents[3] / "MyNotion" / "note-frontend"
MODEL = "aria_new.vrm"
ASSET_DIRS = ("motions",)
README = ("# Aria's body — do not edit\n\nCopied from BetterAI/ui/avatar by BetterAI/tools/sync_mynotion_body.py.\n"
          "Change the files there and run the script again.\n")

# import … from './x.mjs'   import './x.mjs'   import('./x.mjs')   export … from './x.mjs'
_LOCAL = re.compile(r"""(?:\bfrom\s*|\bimport\s*\(?\s*)['"](\./[^'"]+)['"]""")


def body_files(avatar_dir: Path) -> list:
    """avatar.js and every local module it reaches, as names relative to avatar_dir, sorted."""
    avatar_dir = Path(avatar_dir)
    seen, todo = set(), ["avatar.js"]
    while todo:
        name = todo.pop()
        if name in seen:
            continue
        seen.add(name)
        text = (avatar_dir / name).read_text(encoding="utf-8")
        for spec in _LOCAL.findall(text):
            target = (Path(name).parent / spec).as_posix()
            target = target[2:] if target.startswith("./") else target
            if target.startswith("vendor/") or target.endswith(".test.mjs"):
                continue
            todo.append(target)
    return sorted(seen)


def _copy(src: Path, dst: Path, changed: list, label: str):
    if dst.exists() and dst.read_bytes() == src.read_bytes():
        return
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, dst)
    changed.append(label)


def sync(avatar_dir: Path, mynotion_frontend: Path) -> list:
    """Copy what differs; returns the changed files relative to mynotion_frontend."""
    avatar_dir, front = Path(avatar_dir), Path(mynotion_frontend)
    changed = []
    body = front / "src" / "aria-body"
    for name in body_files(avatar_dir):
        _copy(avatar_dir / name, body / name, changed, f"src/aria-body/{name}")
    readme = body / "README.md"
    if not readme.exists() or readme.read_text() != README:
        body.mkdir(parents=True, exist_ok=True)
        readme.write_text(README)
        changed.append("src/aria-body/README.md")
    assets = front / "public" / "aria"
    _copy(avatar_dir / MODEL, assets / MODEL, changed, f"public/aria/{MODEL}")
    for d in ASSET_DIRS:
        for f in sorted((avatar_dir / d).rglob("*")):
            if f.is_file():
                rel = f.relative_to(avatar_dir).as_posix()
                _copy(f, assets / rel, changed, f"public/aria/{rel}")
    return changed


if __name__ == "__main__":
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else MYNOTION_FRONTEND
    if not target.exists():
        sys.exit(f"no MyNotion frontend at {target}")
    for line in sync(AVATAR_DIR, target) or ["(already up to date)"]:
        print(line)
