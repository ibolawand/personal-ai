"""
Safe local developer, git, and process inspection tools (`DevTools`).

All commands run with `shell=False` and fixed argv inside allowlisted project folders (`FILE_ROOTS`).
Write or process-stopping actions always show a preview and require explicit yes/no confirmation via `Confirmer`.
"""

import difflib
import os
from pathlib import Path
import re
import signal
import subprocess
import time
from typing import Callable

from Engines.FilesEngine import DEFAULT_ROOTS, SKIP_DIRS

MAX_OUTPUT_CHARS = 1200
REPO_SCAN_TTL_S = 60.0
MAX_REPO_DEPTH = 4

SECRET_PATTERNS = re.compile(
    r"(?:^|/)(?:\.env(?:\..+)?|.*\.pem|.*\.key|id_rsa.*|id_ed25519.*|credentials\.json|secrets?\..*|.*\.db(?:-wal|-shm)?)$",
    re.I,
)

PROTECTED_PROCESSES = frozenset({
    "systemd", "init", "xorg", "xwayland", "wayland", "cinnamon", "cinnamon-session",
    "muffin", "gnome-shell", "gnome-session", "kwin", "plasmashell", "pipewire", "wireplumber",
    "pulseaudio", "dbus-daemon", "dbus-broker", "networkmanager", "sshd", "ssh-agent",
    "gnome-keyring-daemon", "polkitd", "udev", "ollama",
})


def _default_run(cmd: list[str], timeout: float = 4.0) -> tuple[int, str, str]:
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, shell=False)
        return proc.returncode, proc.stdout or "", proc.stderr or ""
    except subprocess.TimeoutExpired:
        return 124, "", "Command timed out."
    except Exception as e:
        return 1, "", str(e)


def _default_active_window():
    try:
        from Engines.Activity import active_window
        return active_window()
    except Exception:
        return None


def _cap(text: str, limit: int = MAX_OUTPUT_CHARS) -> str:
    s = (text or "").strip()
    if len(s) <= limit:
        return s
    return s[:limit].rstrip() + " …[truncated]"


class DevTools:
    """Allowlisted local git and dev-server/process tools."""

    def __init__(
        self,
        confirm,
        roots: list[str] | None = None,
        run: Callable = _default_run,
        active_window: Callable = _default_active_window,
    ):
        self.confirm = confirm
        env_roots = os.environ.get("ARIA_FILE_ROOTS") or os.environ.get("FILE_ROOTS")
        raw_roots = roots if roots is not None else (env_roots.split(":") if env_roots else DEFAULT_ROOTS)
        self.roots = [os.path.realpath(os.path.expanduser(r.strip())) for r in raw_roots if r and r.strip()]
        self._run = run
        self._active_window = active_window
        self._repo_cache: tuple[float, dict[str, str]] | None = None

    def _is_allowed(self, path: str) -> bool:
        if not self.roots:
            return False
        real = os.path.realpath(path)
        for root in self.roots:
            if real == root or real.startswith(root + os.sep):
                return True
        return False

    def _discover_repos(self) -> dict[str, str]:
        now = time.monotonic()
        if self._repo_cache is not None and now - self._repo_cache[0] < REPO_SCAN_TTL_S:
            return self._repo_cache[1]
        found: dict[str, str] = {}
        for root in self.roots:
            if not os.path.isdir(root):
                continue
            root_depth = root.rstrip(os.sep).count(os.sep)
            for dirpath, dirnames, _ in os.walk(root):
                if ".git" in dirnames:
                    real = os.path.realpath(dirpath)
                    found[os.path.basename(real).lower()] = real
                depth = dirpath.rstrip(os.sep).count(os.sep) - root_depth
                if depth >= MAX_REPO_DEPTH:
                    dirnames[:] = []
                else:
                    dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        self._repo_cache = (now, found)
        return found

    def _hint_from_window(self) -> str:
        win = self._active_window()
        if not win:
            return ""
        _, title = win
        if not title:
            return ""
        # VS Code / JetBrains titles: "file.py - RepoName - Visual Studio Code"
        parts = [p.strip() for p in re.split(r"\s+(?:—|-)\s+", title) if p.strip()]
        if len(parts) >= 3:
            return parts[-2]
        if len(parts) == 2:
            return parts[0]
        return title.strip()

    def _resolve_repo(self, repo: str = "current") -> tuple[str | None, str | None]:
        """Return `(repo_realpath, error_message)`."""
        target = (repo or "current").strip()
        if not self.roots:
            return None, "No allowed project folders are configured."

        # Explicit path supplied: verify containment before anything else
        if os.sep in target or target.startswith(("~", ".")):
            expanded = os.path.expanduser(target)
            cand = os.path.realpath(expanded if os.path.isabs(expanded) else os.path.join(self.roots[0], expanded))
            if not self._is_allowed(cand):
                return None, f"Refused: '{target}' is outside your allowed project folders."
            if os.path.isdir(os.path.join(cand, ".git")):
                return cand, None
            return None, f"Couldn't find a git repository at '{target}'."

        repos = self._discover_repos()
        if not repos:
            return None, "Couldn't find any git repositories in your project folders."

        query = self._hint_from_window() if target.lower() in ("", "current", "this", "here") else target
        q = query.strip().lower()
        if q in repos:
            return repos[q], None
        for name, path in repos.items():
            if q and (q in name or name in q):
                return path, None
        if q:
            close = difflib.get_close_matches(q, list(repos.keys()), n=1, cutoff=0.5)
            if close:
                return repos[close[0]], None
        if target.lower() in ("", "current", "this", "here") and len(repos) == 1:
            return next(iter(repos.values())), None
        names = ", ".join(sorted(os.path.basename(p) for p in repos.values())[:8])
        return None, f"Couldn't match repository '{target}'. Available repos: {names}."

    @staticmethod
    def _parse_porcelain(out: str) -> tuple[str, str, list[str], list[str], list[str]]:
        branch = "HEAD"
        ahead_behind = ""
        staged, modified, untracked = [], [], []
        for line in (out or "").splitlines():
            if line.startswith("## "):
                head = line[3:].strip()
                m = re.match(r"([^\s.]+)(?:\.\.\.[^\s\[]+)?(?:\s*\[([^\]]+)\])?", head)
                if m:
                    branch = m.group(1)
                    ahead_behind = m.group(2) or ""
                continue
            if len(line) < 4:
                continue
            xy, path = line[:2], line[3:].strip()
            if xy == "??":
                untracked.append(path)
            else:
                if xy[0] not in (" ", "?"):
                    staged.append(path)
                if xy[1] not in (" ", "?"):
                    modified.append(path)
        return branch, ahead_behind, staged, modified, untracked

    def git_status(self, repo: str = "current") -> str:
        path, err = self._resolve_repo(repo)
        if err:
            return err
        code, out, stderr = self._run(["git", "-C", path, "status", "--porcelain=v1", "--branch"])
        if code != 0:
            return f"Git status failed: {_cap(stderr or out, 240)}"
        name = os.path.basename(path)
        branch, ab, staged, modified, untracked = self._parse_porcelain(out)
        head = f"{name} (branch {branch}" + (f", {ab}" if ab else "") + ")"
        if not (staged or modified or untracked):
            return f"{head}: working tree is clean."
        parts = []
        if staged:
            parts.append(f"{len(staged)} staged ({', '.join(staged[:5])})")
        if modified:
            parts.append(f"{len(modified)} modified ({', '.join(modified[:5])})")
        if untracked:
            parts.append(f"{len(untracked)} untracked ({', '.join(untracked[:4])})")
        return _cap(f"{head}: " + "; ".join(parts) + ".")

    def git_diff(self, repo: str = "current", file: str = "") -> str:
        path, err = self._resolve_repo(repo)
        if err:
            return err
        clean_file = (file or "").strip()
        if clean_file:
            if clean_file.startswith("-") or ".." in Path(clean_file).parts or os.path.isabs(clean_file):
                return f"Refused: invalid relative file path '{clean_file}'."
            cmd = ["git", "-C", path, "diff", "--stat", "-p", "-U1", "--", clean_file]
        else:
            cmd = ["git", "-C", path, "diff", "--stat"]
        code, out, stderr = self._run(cmd)
        if code != 0:
            return f"Git diff failed: {_cap(stderr or out, 240)}"
        if not out.strip():
            return f"No unstaged diff in {os.path.basename(path)}" + (f" for {clean_file}." if clean_file else ".")
        return _cap(out)

    def git_log(self, repo: str = "current", count: int = 5) -> str:
        path, err = self._resolve_repo(repo)
        if err:
            return err
        try:
            n = max(1, min(15, int(count)))
        except (TypeError, ValueError):
            n = 5
        code, out, stderr = self._run(["git", "-C", path, "log", f"-n{n}", "--oneline", "--no-decorate"])
        if code != 0:
            return f"Git log failed: {_cap(stderr or out, 240)}"
        return _cap(out) if out.strip() else f"No commits yet in {os.path.basename(path)}."

    def git_commit(self, message: str, repo: str = "current", stage_modified: bool = True) -> str:
        msg = " ".join((message or "").splitlines()).strip()
        if not msg:
            return "Give me a short commit message first."
        if len(msg) > 140:
            return "Keep the commit message under 140 characters."
        path, err = self._resolve_repo(repo)
        if err:
            return err
        code, out, stderr = self._run(["git", "-C", path, "status", "--porcelain=v1", "--branch"])
        if code != 0:
            return f"Git status failed: {_cap(stderr or out, 240)}"
        branch, _, staged, modified, _ = self._parse_porcelain(out)
        files = sorted(set(staged + (modified if stage_modified else [])))
        if not files:
            return f"Nothing tracked to commit in {os.path.basename(path)}."
        secrets = [f for f in files if SECRET_PATTERNS.search(f)]
        if secrets:
            return f"Refused: won't commit secret or database file(s): {', '.join(secrets)}."
        repo_name = os.path.basename(path)
        preview = ", ".join(files[:4]) + (f" +{len(files) - 4} more" if len(files) > 4 else "")

        def do():
            if stage_modified and modified:
                c1, _, e1 = self._run(["git", "-C", path, "add", "-u"])
                if c1 != 0:
                    return f"Git add failed: {_cap(e1, 240)}"
            c2, o2, e2 = self._run(["git", "-C", path, "commit", "-m", msg])
            if c2 != 0:
                return f"Git commit failed: {_cap(e2 or o2, 240)}"
            first = (o2.strip().splitlines() or ["Committed."])[0]
            return f"Committed in {repo_name}: {first}"

        return self.confirm.request(
            f"commit {len(files)} file(s) ({preview}) on '{branch}' in {repo_name} with message \"{msg}\"",
            do,
            strict=True,
        )

    def git_stash(self, action: str = "push", message: str = "", repo: str = "current") -> str:
        act = (action or "push").strip().lower()
        if act not in ("list", "push", "pop"):
            return "Stash action must be 'list', 'push', or 'pop'."
        path, err = self._resolve_repo(repo)
        if err:
            return err
        repo_name = os.path.basename(path)
        if act == "list":
            code, out, stderr = self._run(["git", "-C", path, "stash", "list"])
            if code != 0:
                return f"Git stash list failed: {_cap(stderr or out, 240)}"
            return _cap(out) if out.strip() else f"No stashes in {repo_name}."

        if act == "push":
            code, out, _ = self._run(["git", "-C", path, "status", "--porcelain=v1"])
            _, _, staged, modified, _ = self._parse_porcelain(out)
            if code == 0 and not (staged or modified):
                return f"Nothing modified to stash in {repo_name}."
            clean_msg = " ".join((message or "").splitlines()).strip()[:80]

            def do_push():
                cmd = ["git", "-C", path, "stash", "push"] + (["-m", clean_msg] if clean_msg else [])
                c, o, e = self._run(cmd)
                return _cap(o or "Stashed.", 240) if c == 0 else f"Git stash failed: {_cap(e or o, 240)}"

            desc = f"stash tracked changes in {repo_name}" + (f" ('{clean_msg}')" if clean_msg else "")
            return self.confirm.request(desc, do_push)

        def do_pop():
            c, o, e = self._run(["git", "-C", path, "stash", "pop"])
            return _cap(o.splitlines()[0] if o.strip() else "Applied top stash.", 240) if c == 0 else f"Git stash pop failed: {_cap(e or o, 240)}"

        return self.confirm.request(f"pop the latest git stash in {repo_name}", do_pop)

    def _listening_ports(self) -> list[dict]:
        _, out, _ = self._run(["ss", "-ltnp"])
        ports = []
        for line in (out or "").splitlines()[1:]:
            addr_m = re.search(r"(\S+):(\d+)\s+\S+", line)
            if not addr_m:
                continue
            port = int(addr_m.group(2))
            proc_m = re.search(r'\("([^"]+)",pid=(\d+)', line)
            ports.append({
                "port": port,
                "name": proc_m.group(1) if proc_m else "unknown",
                "pid": int(proc_m.group(2)) if proc_m else None,
            })
        return ports

    def _user_processes(self) -> list[dict]:
        _, out, _ = self._run(["ps", "-u", str(os.getuid()), "-o", "pid=,pcpu=,pmem=,comm=,args=", "--sort=-pcpu"])
        procs = []
        for line in (out or "").splitlines():
            s = line.strip()
            if not s or s.upper().startswith("PID"):
                continue
            parts = s.split(None, 4)
            if len(parts) < 4 or not parts[0].isdigit():
                continue
            procs.append({
                "pid": int(parts[0]),
                "cpu": parts[1],
                "mem": parts[2],
                "name": parts[3],
                "args": parts[4] if len(parts) > 4 else parts[3],
            })
        return procs

    def dev_status(self, query: str = "") -> str:
        q = re.sub(r"^port\s+", "", (query or "").strip().lower())
        ports = self._listening_ports()
        procs = self._user_processes()
        if q:
            hit_ports = [p for p in ports if q == str(p["port"]) or q in p["name"].lower()]
            hit_procs = [p for p in procs if q == str(p["pid"]) or q in p["name"].lower() or q in p["args"].lower()]
            lines = []
            if hit_ports:
                lines.append("Ports: " + ", ".join(
                    f":{p['port']} ({p['name']}" + (f" PID {p['pid']}" if p["pid"] else "") + ")" for p in hit_ports[:6]
                ))
            if hit_procs:
                lines.append("Processes: " + "; ".join(
                    f"{p['name']} (PID {p['pid']}, CPU {p['cpu']}%)" for p in hit_procs[:5]
                ))
            return _cap(" | ".join(lines)) if lines else f"Nothing matching '{query}' is running right now."

        lines = []
        if ports:
            lines.append("Listening ports: " + ", ".join(
                f":{p['port']} ({p['name']})" for p in ports[:8]
            ))
        if procs:
            lines.append("Top processes: " + "; ".join(
                f"{p['name']} (PID {p['pid']}, {p['cpu']}% CPU)" for p in procs[:5]
            ))
        return _cap(" | ".join(lines)) if lines else "No active user dev servers or processes found."

    def stop_process(self, target: str) -> str:
        q = re.sub(r"^port\s+", "", (target or "").strip().lower())
        if not q:
            return "Tell me which local dev server, port, or process name to stop."

        ports = self._listening_ports()
        procs = self._user_processes()
        cand = None
        if q.isdigit():
            num = int(q)
            port_hit = next((p for p in ports if p["port"] == num and p["pid"]), None)
            if port_hit:
                cand = next((pr for pr in procs if pr["pid"] == port_hit["pid"]),
                            {"pid": port_hit["pid"], "name": port_hit["name"], "args": f"port {num}"})
            else:
                cand = next((pr for pr in procs if pr["pid"] == num), None)
        if cand is None:
            cand = next((pr for pr in procs if q == pr["name"].lower() or q in pr["args"].lower()), None)

        if cand is None:
            return f"Couldn't find a user process matching '{target}'."

        pid = cand["pid"]
        name = cand["name"]
        low = name.lower()
        if pid <= 1 or pid == os.getpid() or low in PROTECTED_PROCESSES or "main.py" in cand.get("args", ""):
            return f"Refused: won't stop protected desktop or Aria process '{name}' (PID {pid})."

        def do():
            try:
                os.kill(pid, signal.SIGTERM)
                return f"Sent stop signal (SIGTERM) to {name} (PID {pid})."
            except ProcessLookupError:
                return f"{name} (PID {pid}) already exited."
            except PermissionError:
                return f"Permission denied stopping {name} (PID {pid})."

        return self.confirm.request(f"stop {name} (PID {pid})", do)
