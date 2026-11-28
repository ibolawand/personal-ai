import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from Engines.AppContext import analyze_note, context_note, parse_window_context, study_books_for_notion


def test_analyze_note_extracts_structure_tables_tasks_and_math():
    note = {
        "id": 7,
        "title": "Linear Algebra",
        "folder": "Math",
        "html": (
            "<h1>Eigenvalues</h1>"
            "<table><tr><th>Matrix</th><th>Trace</th></tr><tr><td>A</td><td>4</td></tr></table>"
            "<ul><li>[ ] Solve exercise 3</li><li>[x] Read section 2</li></ul>"
            "<p>$$A v = \\lambda v$$</p>"
        ),
    }
    struct = analyze_note(note, folder="Math")
    assert struct is not None
    assert struct.title == "Linear Algebra"
    assert struct.folder == "Math"
    assert struct.has_table is True
    assert struct.has_math is True
    assert struct.unchecked == 1
    assert "Eigenvalues" in struct.headings


def test_study_books_for_notion_prioritizes_open_note_and_adds_neighbors():
    open_note = {"id": 10, "title": "Stoichiometry", "html": "<table><tr><td>Mol</td></tr></table>"}
    class FakeNotion:
        def open_note(self):
            return open_note
        def _notes(self):
            return [
                open_note,
                {"id": 11, "title": "Thermodynamics", "html": "<p>Enthalpy</p>"},
                {"id": 12, "title": "Kinetics", "html": "<p>Rates</p>"},
            ]

    books = study_books_for_notion(FakeNotion(), limit=3)
    assert len(books) == 3
    assert books[0]["id"] == "note-10"
    assert books[0]["title"] == "Stoichiometry"
    assert books[0]["kind"] == "book"


def test_parse_window_context_and_context_note_for_mynotion_and_code():
    class FakeNotion:
        def open_note(self):
            return {"id": 4, "title": "Physics Lab", "html": "<h1>Pendulum</h1><table><tr><td>t</td></tr></table>"}
        def _notes(self):
            return [{"id": 4, "title": "Physics Lab", "html": ""}]

    ctx = parse_window_context("mynotion", "MyNotion — Physics Lab", notion=FakeNotion())
    assert ctx["kind"] == "mynotion"
    assert len(ctx["books"]) == 1
    rendered = context_note(ctx)
    assert "Physics Lab" in rendered
    assert "table" in rendered

    code_ctx = parse_window_context("code", "overlay.py - Visual Studio Code")
    assert code_ctx["kind"] == "code"
    assert "overlay.py" in context_note(code_ctx)


def test_parse_code_title_handles_intellij_rider_pycharm_and_vscode():
    from Engines.AppContext import _parse_code_title

    rider = _parse_code_title("GameServer – Services/AuthService.cs [dev] – JetBrains Rider", "jetbrains-rider")
    assert rider["file"] == "AuthService.cs"
    assert rider["rel_path"] == "Services/AuthService.cs"
    assert rider["project"] == "GameServer"
    assert rider["language"] == "C#"

    idea = _parse_code_title("SchoolApp – Main.java", "jetbrains-idea")
    assert idea["file"] == "Main.java"
    assert idea["project"] == "SchoolApp"
    assert idea["language"] == "Java"

    vsc = _parse_code_title("● avatar.js - personal-ai - Visual Studio Code", "code")
    assert vsc["file"] == "avatar.js"
    assert vsc["project"] == "personal-ai"
    assert vsc["language"] == "JavaScript"


def test_read_active_code_context_resolves_rider_file_centers_selection_adds_diff_and_blocks_secrets(tmp_path):
    from Engines.AppContext import format_active_code, read_active_code_context

    proj = tmp_path / "GameServer"
    (proj / ".git").mkdir(parents=True)
    svc = proj / "Services" / "AuthService.cs"
    svc.parent.mkdir(parents=True)
    # Build a long file so centering around selection is exercised
    lines = [f"public void Helper{i}() {{ /* filler line {i} padding padding */ }}" for i in range(120)]
    lines[80] = "public User? Login(string token) => token == null ? null : FindUser(token);"
    svc.write_text("\n".join(lines), encoding="utf-8")

    # Secret file inside same project must never be read
    (proj / ".env").write_text("SECRET_KEY=topsecret\n", encoding="utf-8")

    ctx = read_active_code_context(
        "jetbrains-rider",
        "GameServer – Services/AuthService.cs [main] – JetBrains Rider",
        roots=[str(tmp_path)],
        selection="Login(string token)",
        git_diff_fn=lambda repo, rel: f"@@ -80 +80 @@\n+public User? Login(string token)",
        max_chars=900,
    )
    assert ctx is not None
    assert ctx["language"] == "C#"
    assert "81: public User? Login(string token)" in ctx["excerpt"]
    assert "Unstaged git diff:" in format_active_code(ctx)
    assert "Highlighted selection:" in format_active_code(ctx)

    # Secret refusal
    secret_ctx = read_active_code_context(
        "code",
        ".env - GameServer - Visual Studio Code",
        roots=[str(tmp_path)],
    )
    assert secret_ctx is None
