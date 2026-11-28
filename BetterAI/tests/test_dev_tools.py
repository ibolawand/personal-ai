"""Safe local developer/git tools (Engines/DevTools.py), MPRIS media status, confirmation gates, and path sandboxing."""
import os
import signal
import pytest

import main  # noqa: F401  (imported at collection, before conftest's subprocess guard)

from Engines.Confirm import Confirmer
from Engines.DevTools import DevTools
from Engines.Tool_Engine import ToolEngine
from Engines.Telegram import PHONE_TOOLS


def _make_repo(tmp_path, name="demo-app"):
    repo = tmp_path / name
    (repo / ".git").mkdir(parents=True)
    return repo


def test_resolve_repo_blocks_paths_outside_allowed_roots(tmp_path):
    allowed = tmp_path / "projects"
    allowed.mkdir()
    outside = tmp_path / "secret-outside"
    (outside / ".git").mkdir(parents=True)

    dev = DevTools(Confirmer(), roots=[str(allowed)], run=lambda cmd, **k: (0, "", ""))
    res = dev.git_status(repo=str(outside))
    assert "outside" in res.lower() or "refused" in res.lower()
    res_traversal = dev.git_status(repo="../secret-outside")
    assert "outside" in res_traversal.lower() or "couldn't find" in res_traversal.lower()


def test_git_status_diff_and_log_use_fixed_argv_and_prevent_flag_injection(tmp_path):
    repo = _make_repo(tmp_path, "BetterAI")
    calls = []

    def fake_run(cmd, timeout=4.0):
        calls.append(list(cmd))
        if "status" in cmd:
            return 0, "## main...origin/main [ahead 1]\n M main.py\n?? Engines/SpeechTags.py\n", ""
        if "diff" in cmd:
            return 0, " main.py | 4 +++-\n 1 file changed, 3 insertions(+), 1 deletion(-)\n", ""
        if "log" in cmd:
            return 0, "a1b2c3d Add inline speech tags\nf4e5d6c Fix ledge jump\n", ""
        return 0, "", ""

    dev = DevTools(
        Confirmer(),
        roots=[str(tmp_path)],
        run=fake_run,
        active_window=lambda: ("code", "main.py - BetterAI - Visual Studio Code"),
    )

    st = dev.git_status("current")
    assert "BetterAI" in st and "main" in st and "ahead 1" in st
    assert "main.py" in st and "SpeechTags.py" in st

    # Flag-like file argument is separated with `--` or rejected so git flags can never be injected
    diff = dev.git_diff("BetterAI", file="--output=/tmp/pwn")
    assert "invalid" in diff.lower() or "refused" in diff.lower()

    diff_ok = dev.git_diff("BetterAI", file="main.py")
    assert "main.py" in diff_ok
    assert "--" in calls[-1]

    log = dev.git_log("BetterAI", count=2)
    assert "a1b2c3d" in log and "-n2" in calls[-1]


def test_git_commit_refuses_secrets_and_requires_strict_confirmation(tmp_path):
    repo = _make_repo(tmp_path, "webapp")
    status_out = [" M src/index.js\n"]
    committed = []

    def fake_run(cmd, timeout=4.0):
        if "status" in cmd:
            return 0, "## feat/ui\n" + status_out[0], ""
        if "add" in cmd:
            committed.append(("add", list(cmd)))
            return 0, "", ""
        if "commit" in cmd:
            committed.append(("commit", list(cmd)))
            return 0, "[feat/ui 998877a] Polish header\n 1 file changed\n", ""
        return 0, "", ""

    confirm = Confirmer()
    dev = DevTools(confirm, roots=[str(tmp_path)], run=fake_run)

    # 1) Secret file in modified set is refused before even asking confirmation
    status_out[0] = " M Engines/.env\n M src/index.js\n"
    refused = dev.git_commit("Update config", repo="webapp")
    assert ".env" in refused and confirm.pending is None

    # 2) Clean tracked file asks strict confirmation and does NOT commit until confirmed
    status_out[0] = " M src/index.js\n"
    prompt = dev.git_commit("Polish header", repo="webapp")
    assert prompt.startswith("NEEDS CONFIRMATION:")
    assert committed == []

    # "yes, and push it too" is rejected by strict confirmation so modified intent doesn't fire blindly
    assert confirm.resolve("yes, and push it too") is None
    assert committed == []

    # Re-request and answer plain "yes" -> stages tracked changes and commits
    dev.git_commit("Polish header", repo="webapp")
    done = confirm.resolve("yes")
    assert "998877a" in done or "committed" in done.lower()
    assert [k for k, _ in committed] == ["add", "commit"]


def test_git_stash_list_is_read_only_while_push_and_pop_require_confirmation(tmp_path):
    _make_repo(tmp_path, "notes-app")
    ran = []

    def fake_run(cmd, timeout=4.0):
        ran.append(list(cmd))
        if cmd[-2:] == ["stash", "list"]:
            return 0, "stash@{0}: WIP on main: wip\n", ""
        if "status" in cmd:
            return 0, "## main\n M app.py\n", ""
        return 0, "Saved working directory\n", ""

    confirm = Confirmer()
    dev = DevTools(confirm, roots=[str(tmp_path)], run=fake_run)

    lst = dev.git_stash(action="list", repo="notes-app")
    assert "stash@{0}" in lst and confirm.pending is None

    req = dev.git_stash(action="push", message="wip", repo="notes-app")
    assert req.startswith("NEEDS CONFIRMATION:")
    assert confirm.resolve("no") == "Okay, cancelled."
    assert not any("push" in c for c in ran)


def test_dev_status_and_stop_process_guard_protected_daemons_and_confirm_sigterm(monkeypatch):
    ps_table = (
        "  PID %CPU %MEM COMMAND         ARGS\n"
        f" {os.getpid()}  2.0  1.5 python          python main.py\n"
        " 4100  0.5  0.8 cinnamon        cinnamon --replace\n"
        " 8421 14.2  2.1 node            node vite --port 5173\n"
    )
    ss_table = (
        'State  Recv-Q Send-Q Local Address:Port Peer Address:Port Process\n'
        'LISTEN 0      511    127.0.0.1:5173     0.0.0.0:*         users:(("node",pid=8421,fd=21))\n'
    )

    def fake_run(cmd, timeout=4.0):
        if cmd[0] == "ss":
            return 0, ss_table, ""
        if cmd[0] == "ps":
            return 0, ps_table, ""
        return 0, "", ""

    killed = []
    monkeypatch.setattr(os, "kill", lambda pid, sig: killed.append((pid, sig)))

    confirm = Confirmer()
    dev = DevTools(confirm, roots=[], run=fake_run)

    info = dev.dev_status("5173")
    assert "5173" in info and "8421" in info and "node" in info

    # Protected desktop/Aria processes cannot be stopped
    assert "refused" in dev.stop_process("cinnamon").lower()
    assert confirm.pending is None

    # User dev server asks confirmation, then sends SIGTERM (never SIGKILL)
    ask = dev.stop_process("5173")
    assert ask.startswith("NEEDS CONFIRMATION:") and "8421" in ask
    assert killed == []
    out = confirm.resolve("yes")
    assert "8421" in out
    assert killed == [(8421, signal.SIGTERM)]


def test_dev_tools_are_protected_and_excluded_from_phone_tools(tmp_path):
    dev = DevTools(Confirmer(), roots=[str(tmp_path)], run=lambda cmd, **k: (0, "## main\n", ""))
    te = ToolEngine(dev=dev, owner_check=lambda: False)

    for name in ("git_status", "git_diff", "git_log", "git_commit", "git_stash", "dev_status", "stop_process"):
        assert name in ToolEngine.PROTECTED
        assert name not in PHONE_TOOLS
        assert "only Lala" in te.execute(name, {})
        with te.phone():
            assert "only works at the desk" in te.execute(name, {})
