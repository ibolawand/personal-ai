"""
Live app-content context for Aria (MyNotion open note/tables/tasks + front app file/media metadata).
Runs locally and synchronously without taking screenshots or swapping GPU vision models.
"""

import os
from pathlib import Path
import re
import subprocess
from dataclasses import dataclass, field

from Engines.Companion import app_kind
from Engines.DevTools import SECRET_PATTERNS
from Engines.FilesEngine import DEFAULT_ROOTS, SKIP_DIRS
from Engines.NotionEngine import html_to_text

_HEADING_RE = re.compile(r"<h[1-3][^>]*>(.*?)</h[1-3]>", re.I | re.S)
_CHECKED_RE = re.compile(r'<li[^>]*data-checked="true"|<li>\s*\[[xX]\]', re.I)
_UNCHECKED_RE = re.compile(r'<li[^>]*data-checked="false"|<li>\s*\[\s\]', re.I)
_TABLE_RE = re.compile(r"<table\b", re.I)
_ROW_RE = re.compile(r"<tr\b", re.I)
_MATH_RE = re.compile(r'data-type="(?:inline|block)-math"|\$\$', re.I)
_TASK_ITEM_RE = re.compile(r'<li[^>]*(?:data-checked="false"[^>]*>\s*|>\s*\[\s\]\s*)(.*?)</li>', re.I | re.S)

_BOOK_COLORS = (0x8B6CE8, 0xE87FA8, 0x5AA9E6, 0x67C7A0, 0xF2B56B)


@dataclass
class NoteStructure:
    title: str
    folder: str = ""
    has_table: bool = False
    table_count: int = 0
    table_rows: int = 0
    has_math: bool = False
    checked: int = 0
    unchecked: int = 0
    unchecked_items: list = field(default_factory=list)
    headings: list = field(default_factory=list)
    words: int = 0
    excerpt: str = ""


def analyze_note(note: dict, folder: str = "") -> NoteStructure | None:
    """Extracts structured details from a MyNotion note dict (`title`, `content`)."""
    if not isinstance(note, dict):
        return None
    title = (note.get("title") or "Untitled note").strip()
    raw = note.get("content") or note.get("html") or ""
    headings = [html_to_text(h).strip() for h in _HEADING_RE.findall(raw)]
    headings = [h for h in headings if h][:5]
    unchecked_items = [html_to_text(t).strip() for t in _TASK_ITEM_RE.findall(raw)]
    unchecked_items = [t for t in unchecked_items if t][:4]
    text = html_to_text(raw)
    words = len(text.split()) if text else 0
    excerpt = " ".join(text.split())[:220]
    return NoteStructure(
        title=title,
        folder=folder,
        has_table=bool(_TABLE_RE.search(raw)),
        table_count=len(_TABLE_RE.findall(raw)),
        table_rows=len(_ROW_RE.findall(raw)),
        has_math=bool(_MATH_RE.search(raw)),
        checked=len(_CHECKED_RE.findall(raw)),
        unchecked=len(_UNCHECKED_RE.findall(raw)),
        unchecked_items=unchecked_items,
        headings=headings,
        words=words,
        excerpt=excerpt,
    )


def study_books_for_notion(notion, limit: int = 4) -> list:
    """Builds interactive book descriptors from the open note and nearby notes in MyNotion."""
    if not notion:
        return []
    books = []
    seen = set()
    try:
        open_n = notion.open_note()
    except Exception:
        open_n = None
    candidates = []
    if open_n:
        candidates.append(open_n)
        fid = open_n.get("folderID")
        if fid:
            try:
                candidates.extend(notion.notebook_notes(fid))
            except Exception:
                pass
    try:
        if len(candidates) < limit:
            candidates.extend(notion._notes()[: limit * 2])
    except Exception:
        pass
    for n in candidates:
        nid = n.get("id")
        title = (n.get("title") or "").strip()
        if not title or nid in seen:
            continue
        seen.add(nid)
        idx = len(books)
        books.append({
            "id": f"note-{nid}",
            "kind": "book",
            "title": title[:32],
            "color": _BOOK_COLORS[idx % len(_BOOK_COLORS)],
        })
        if len(books) >= limit:
            break
    return books


def _folder_name(notion, folder_id) -> str:
    if not notion or not folder_id:
        return ""
    try:
        for nb in notion.notebooks():
            if nb.get("id") == folder_id:
                return (nb.get("name") or "").strip()
    except Exception:
        pass
    return ""


_LANG_BY_EXT = {
    "py": "Python", "cs": "C#", "java": "Java", "kt": "Kotlin", "kts": "Kotlin",
    "js": "JavaScript", "mjs": "JavaScript", "cjs": "JavaScript",
    "ts": "TypeScript", "tsx": "TypeScript React", "jsx": "React",
    "cpp": "C++", "cc": "C++", "cxx": "C++", "c": "C", "h": "C/C++ Header", "hpp": "C++ Header",
    "rs": "Rust", "go": "Go", "php": "PHP", "rb": "Ruby", "swift": "Swift",
    "html": "HTML", "css": "CSS", "scss": "SCSS", "xaml": "XAML", "xml": "XML",
    "csproj": "C# Project", "sln": ".NET Solution", "gradle": "Gradle",
    "md": "Markdown", "json": "JSON", "yaml": "YAML", "yml": "YAML", "toml": "TOML",
    "sql": "SQL", "sh": "Shell",
}

_IDE_SUFFIXES = (
    "visual studio code", "vscodium", "code - oss", "jetbrains rider", "rider",
    "intellij idea", "intellij", "pycharm", "webstorm", "clion", "datagrip", "android studio",
)
_BRANCH_TAG_RE = re.compile(r"\s*\[[^\]]{1,48}\]\s*$")
_SPECIAL_FILENAMES = frozenset({"makefile", "dockerfile", "cmakelists.txt", "gemfile", "rakefile", "procfile"})
_MAX_CODE_CHARS = 4500
_MAX_DIFF_CHARS = 1000
_MAX_SCAN_DEPTH = 6


def _clean_part(part: str) -> str:
    s = _BRANCH_TAG_RE.sub("", (part or "").strip()).strip()
    return s.lstrip("●•* ").strip()


def _looks_like_file(part: str) -> bool:
    if not part:
        return False
    low = part.lower()
    if low in _SPECIAL_FILENAMES:
        return True
    if "/" in part or "\\" in part:
        return True
    if "." in part:
        ext = part.rsplit(".", 1)[-1].lower()
        return ext in _LANG_BY_EXT or (1 <= len(ext) <= 6 and ext.isalnum() and not ext.isdigit())
    return False


def _parse_code_title(title: str, wm_class: str = "") -> dict:
    """Parse VS Code (`file - project - Visual Studio Code`) and JetBrains (`Project – path/File.cs [branch] – Rider`)
    window titles into `{file, rel_path, project, language, detail}`."""
    raw_parts = [p.strip() for p in re.split(r"\s+[-–—]\s+", title or "") if p.strip()]
    # Strip trailing IDE name if present
    while raw_parts and any(raw_parts[-1].lower() == s or raw_parts[-1].lower().endswith(s) for s in _IDE_SUFFIXES):
        raw_parts.pop()
    parts = [_clean_part(p) for p in raw_parts if _clean_part(p)]
    wm_low = (wm_class or "").lower()
    is_jetbrains = "jetbrains" in wm_low or any(x in (title or "").lower() for x in ("intellij", "rider", "pycharm", "webstorm", "clion"))

    rel_path = ""
    project = ""
    file_idx = next((i for i, p in enumerate(parts) if _looks_like_file(p)), None)
    if file_idx is not None:
        rel_path = parts[file_idx].replace("\\", "/")
        others = [p for i, p in enumerate(parts) if i != file_idx]
        project = others[0] if others else ""
    elif len(parts) >= 2:
        if is_jetbrains:
            project, rel_path = parts[0], parts[1].replace("\\", "/")
        else:
            rel_path, project = parts[0].replace("\\", "/"), parts[1]
    elif parts:
        if is_jetbrains:
            project = parts[0]
        else:
            rel_path = parts[0].replace("\\", "/")

    file_name = os.path.basename(rel_path) if rel_path else ""
    ext = file_name.rsplit(".", 1)[-1].lower() if "." in file_name else ""
    lang = _LANG_BY_EXT.get(ext, "")
    detail = f"{file_name} ({lang})" if file_name and lang else (file_name or project)
    if project and file_name:
        detail = f"{detail} in {project}"
    return {"file": file_name, "rel_path": rel_path, "project": project, "language": lang, "detail": detail}


def _allowed_roots(roots=None) -> list[str]:
    if roots is not None:
        raw = list(roots)
    else:
        env = os.environ.get("ARIA_FILE_ROOTS") or os.environ.get("FILE_ROOTS")
        raw = env.split(":") if env else DEFAULT_ROOTS
    out = []
    for r in raw:
        if r and str(r).strip():
            rp = os.path.realpath(os.path.expanduser(str(r).strip()))
            if os.path.isdir(rp):
                out.append(rp)
    return out


def _is_under_roots(path: str, roots: list[str]) -> bool:
    real = os.path.realpath(path)
    return any(real == r or real.startswith(r + os.sep) for r in roots)


def _find_project_dirs(project: str, roots: list[str]) -> list[str]:
    if not project:
        return []
    want = project.strip().lower()
    exact, partial = [], []
    for root in roots:
        root_depth = root.rstrip(os.sep).count(os.sep)
        for dirpath, dirnames, _ in os.walk(root):
            base = os.path.basename(dirpath).lower()
            if base == want:
                exact.append(dirpath)
            elif want in base or base in want:
                partial.append(dirpath)
            depth = dirpath.rstrip(os.sep).count(os.sep) - root_depth
            if depth >= 4:
                dirnames[:] = []
            else:
                dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".")]
    return exact or partial


def resolve_active_code_file(info: dict, roots=None) -> str | None:
    """Resolve the open IDE file (`info` from `_parse_code_title`) inside allowlisted `FILE_ROOTS`, blocking secrets."""
    if not isinstance(info, dict):
        return None
    file_name = (info.get("file") or "").strip()
    rel_path = (info.get("rel_path") or "").strip().replace("\\", "/")
    project = (info.get("project") or "").strip()
    if not file_name:
        return None
    allowed = _allowed_roots(roots)
    if not allowed:
        return None

    search_dirs = _find_project_dirs(project, allowed) if project else []
    search_sets = [search_dirs, allowed] if search_dirs else [allowed]
    rel_suffix = rel_path.lower() if "/" in rel_path else ""
    want_lower = file_name.lower()

    for dirs in search_sets:
        hits = []
        seen = set()
        for base_dir in dirs:
            base_depth = base_dir.rstrip(os.sep).count(os.sep)
            for dirpath, dirnames, filenames in os.walk(base_dir):
                depth = dirpath.rstrip(os.sep).count(os.sep) - base_depth
                if depth >= _MAX_SCAN_DEPTH:
                    dirnames[:] = []
                else:
                    dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".")]
                for fn in filenames:
                    if fn != file_name and fn.lower() != want_lower:
                        continue
                    full = os.path.realpath(os.path.join(dirpath, fn))
                    if full in seen or not _is_under_roots(full, allowed) or SECRET_PATTERNS.search(full):
                        continue
                    seen.add(full)
                    try:
                        mtime = os.path.getmtime(full)
                    except OSError:
                        continue
                    norm = full.replace("\\", "/").lower()
                    score = 0
                    if rel_suffix and norm.endswith("/" + rel_suffix):
                        score += 10
                    if fn == file_name:
                        score += 2
                    hits.append((score, mtime, full))
        if hits:
            hits.sort(key=lambda x: (-x[0], -x[1]))
            return hits[0][2]
    return None


def excerpt_around(text: str, selection: str = "", max_chars: int = _MAX_CODE_CHARS) -> str:
    """Return numbered lines of `text` capped to `max_chars`, centered around `selection` when present."""
    if not text:
        return ""
    lines = text.splitlines()
    numbered = [f"{i + 1}: {line}" for i, line in enumerate(lines)]
    full = "\n".join(numbered)
    if len(full) <= max_chars:
        return full

    focus_line = 0
    sel = (selection or "").strip()
    if sel:
        first_sel = next((ln.strip() for ln in sel.splitlines() if ln.strip()), "")
        if first_sel:
            idx = text.find(first_sel)
            if idx >= 0:
                focus_line = text[:idx].count("\n")

    # Grow window symmetrically around focus_line until max_chars is reached
    lo = hi = focus_line
    total = len(numbered[focus_line])
    while lo > 0 or hi < len(numbered) - 1:
        grew = False
        if hi < len(numbered) - 1 and total + 1 + len(numbered[hi + 1]) <= max_chars:
            hi += 1
            total += 1 + len(numbered[hi])
            grew = True
        if lo > 0 and total + 1 + len(numbered[lo - 1]) <= max_chars:
            lo -= 1
            total += 1 + len(numbered[lo])
            grew = True
        if not grew:
            break
    head = "…[earlier lines omitted]\n" if lo > 0 else ""
    tail = "\n…[later lines omitted]" if hi < len(numbered) - 1 else ""
    return head + "\n".join(numbered[lo : hi + 1]) + tail


def _find_git_root(path: str, roots: list[str]) -> str | None:
    cur = Path(os.path.realpath(path)).parent
    while True:
        if not _is_under_roots(str(cur), roots):
            return None
        if (cur / ".git").exists():
            return str(cur)
        if cur.parent == cur:
            return None
        cur = cur.parent


def _default_git_diff(repo: str, rel_file: str) -> str:
    try:
        proc = subprocess.run(
            ["git", "-C", repo, "diff", "-U2", "--", rel_file],
            capture_output=True, text=True, timeout=1.5, shell=False,
        )
        return proc.stdout if proc.returncode == 0 else ""
    except Exception:
        return ""


def read_active_code_context(
    wm_class: str,
    title: str,
    *,
    roots=None,
    selection: str = "",
    git_diff_fn=_default_git_diff,
    max_chars: int = _MAX_CODE_CHARS,
    diff_chars: int = _MAX_DIFF_CHARS,
) -> dict | None:
    """Read the real source file + unstaged git diff for an open VS Code / IntelliJ / Rider / PyCharm window."""
    if app_kind(wm_class, title) != "code":
        return None
    info = _parse_code_title(title, wm_class=wm_class)
    allowed = _allowed_roots(roots)
    path = resolve_active_code_file(info, roots=allowed)
    if not path:
        return None
    try:
        raw = Path(path).read_bytes()[:250_000]
        if b"\0" in raw[:2000]:
            return None
        text = raw.decode("utf-8", errors="replace")
    except OSError:
        return None

    excerpt = excerpt_around(text, selection=selection, max_chars=max_chars)
    diff = ""
    repo = _find_git_root(path, allowed)
    if repo and git_diff_fn:
        rel = os.path.relpath(path, repo)
        raw_diff = (git_diff_fn(repo, rel) or "").strip()
        if raw_diff:
            diff = raw_diff[:diff_chars] + (" …[diff truncated]" if len(raw_diff) > diff_chars else "")

    rel_display = os.path.relpath(path, repo) if repo else os.path.basename(path)
    return {
        "path": path,
        "rel_path": rel_display,
        "file": info["file"] or os.path.basename(path),
        "project": info["project"] or (os.path.basename(repo) if repo else ""),
        "language": info["language"],
        "excerpt": excerpt,
        "diff": diff,
        "selection": (selection or "").strip()[:1200],
    }


def format_active_code(ctx: dict | None) -> str:
    """Format `read_active_code_context()` output cleanly for the LLM prompt or `read_active_code` tool."""
    if not ctx:
        return ""
    lang = f" ({ctx['language']})" if ctx.get("language") else ""
    proj = f" in {ctx['project']}" if ctx.get("project") else ""
    parts = [f"Active editor file: {ctx['rel_path']}{lang}{proj}"]
    if ctx.get("selection"):
        parts.append(f"Highlighted selection:\n{ctx['selection']}")
    if ctx.get("diff"):
        parts.append(f"Unstaged git diff:\n{ctx['diff']}")
    if ctx.get("excerpt"):
        parts.append(f"File contents:\n{ctx['excerpt']}")
    return "\n\n".join(parts)


def parse_window_context(wm_class: str, title: str, notion=None, spotify=None) -> dict:
    """Structured content summary for the front window (`kind`, `app`, `title`, `summary`, `note`, `books`)."""
    kind = app_kind(wm_class, title)
    clean_title = " ".join((title or "").split())[:140]
    ctx = {"kind": kind, "app": wm_class or "", "title": clean_title, "summary": "", "note": None, "books": []}
    if kind == "mynotion":
        open_n = None
        if notion:
            try:
                open_n = notion.open_note()
            except Exception:
                open_n = None
        if open_n:
            folder = _folder_name(notion, open_n.get("folderID"))
            ns = analyze_note(open_n, folder=folder)
            ctx["note"] = ns
            ctx["books"] = study_books_for_notion(notion)
            bits = [f'open note "{ns.title}"' + (f' in notebook "{ns.folder}"' if ns.folder else "")]
            if ns.has_table:
                bits.append(f"{ns.table_count} table(s) ({ns.table_rows} rows)")
            if ns.unchecked:
                bits.append(f"{ns.unchecked} unchecked task(s)")
            if ns.has_math:
                bits.append("math formulas")
            if ns.headings:
                bits.append("sections: " + ", ".join(ns.headings[:3]))
            if ns.excerpt:
                bits.append(f'snippet: "{ns.excerpt}"')
            ctx["summary"] = "MyNotion (" + "; ".join(bits) + ")"
        else:
            ctx["summary"] = f'MyNotion ({clean_title or "no note open"})'
        return ctx

    if kind == "code":
        info = _parse_code_title(clean_title, wm_class=wm_class)
        ctx["summary"] = f"Code editor: {info['detail']}" if info["detail"] else f"Code editor ({clean_title})"
        return ctx

    if kind == "video":
        ctx["summary"] = f'Watching video: "{clean_title}"' if clean_title else "Watching a video"
        return ctx

    if kind == "docs":
        ctx["summary"] = f'Reading document: "{clean_title}"' if clean_title else "Reading a document"
        return ctx

    if kind == "music":
        track = ""
        if spotify and hasattr(spotify, "current_track"):
            try:
                track = spotify.current_track() or ""
            except Exception:
                track = ""
        ctx["summary"] = f"Spotify ({track})" if track else f"Spotify ({clean_title})"
        return ctx

    if kind in ("browser", "terminal", "chat"):
        ctx["summary"] = f"{kind.title()}: {clean_title}" if clean_title else kind.title()
        return ctx

    if clean_title:
        ctx["summary"] = f"{wm_class or 'App'}: {clean_title}"
    return ctx


def context_note(ctx: dict) -> str:
    """Short background note for Aria's LLM prompt, or '' when nothing useful is known."""
    if not ctx or not ctx.get("summary"):
        return ""
    return f"Front app right now: {ctx['summary']}"
