"""The 'What Aria knows about me' note and follow-ups."""

import datetime as dt
import time

import pytest

from Engines.MemoryNote import NOTE_TITLE, MemoryNote, parse, render


@pytest.fixture
def mn(memory, notion, monkeypatch, tmp_path):
    import Engines.MemoryNote as M
    monkeypatch.setattr(M, "STATE_FILE", str(tmp_path / "memory_note.json"))
    return MemoryNote(memory, notion, notion.confirm)


def note_facts(mn):
    return parse(mn._note()["content"])


def test_first_sync_creates_the_note(mn, memory):
    memory.save_memory("Plays guitar")
    mn.sync()
    assert note_facts(mn) == ["Plays guitar"]


def test_edits_in_the_note_reach_aria(mn, memory, notion):
    memory.save_memory("Plays guitar")
    memory.save_memory("Is bored")
    mn.sync()
    notion._set_content(mn._note()["id"], render(["Plays guitar", "Is vegetarian"]))
    mn.sync()
    assert sorted(memory.get_memories()) == ["Is vegetarian", "Plays guitar"]


def test_new_facts_reach_the_note(mn, memory):
    mn.sync()
    memory.save_memory("Sister Lina loves climbing")
    mn.sync()
    assert "Sister Lina loves climbing" in note_facts(mn)


def test_both_changed_user_edits_win_and_new_facts_are_added(mn, memory, notion):
    memory.save_memory("A")
    memory.save_memory("B")
    mn.sync()
    notion._set_content(mn._note()["id"], render(["A"]))         # Lala deletes B
    memory.save_memory("C")                                       # Aria learns C meanwhile
    mn.sync()
    assert sorted(memory.get_memories()) == ["A", "C"]
    assert sorted(note_facts(mn)) == ["A", "C"]


def test_deleted_note_is_recreated_without_losing_memory(mn, memory, notion):
    memory.save_memory("Plays guitar")
    mn.sync()
    conn = notion._conn
    with conn() as c:
        c.execute("DELETE FROM notes WHERE title = ?", (NOTE_TITLE,))
    mn.sync()
    assert memory.get_memories() == ["Plays guitar"] and note_facts(mn) == ["Plays guitar"]


def test_forget_matches_loose_wording(mn, memory):
    memory.save_memory("User is bored")
    memory.save_memory("Plays guitar")
    assert mn.forget("that I'm bored") == "Forgotten: User is bored."
    assert memory.get_memories() == ["Plays guitar"]


def test_forget_everything_asks_first(mn, memory):
    memory.save_memory("Plays guitar")
    assert mn.forget("everything").startswith("NEEDS CONFIRMATION")
    assert memory.get_memories() == ["Plays guitar"]


def test_clean_up_asks_then_forgets_only_the_junk(mn, memory):
    for f in ["Plays guitar", "User asked to play a song", "User is bored"]:
        memory.save_memory(f)
    facts = memory.get_memories()
    junk = {"User asked to play a song", "User is bored"}
    mn.llm = type("L", (), {"find_junk_facts": lambda self, fs: [i for i, f in enumerate(fs) if f in junk]})()
    out = mn.clean_up()
    assert out.startswith("NEEDS CONFIRMATION: forget 2 saved things")
    assert sorted(memory.get_memories()) == sorted(facts)            # nothing gone before "yes"
    assert mn.confirm.resolve("yes").startswith("Done, I forgot those 2")
    assert memory.get_memories() == ["Plays guitar"]
    assert note_facts(mn) == ["Plays guitar"]


def test_clean_up_with_nothing_to_remove(mn, memory):
    memory.save_memory("Plays guitar")
    mn.llm = type("L", (), {"find_junk_facts": lambda self, fs: []})()
    assert mn.clean_up().startswith("I went through everything")


def test_save_memory_deduplicates_normalized_variants_and_relevant_recall_finds_deep_facts(memory):
    memory.save_memory("Plays guitar")
    memory.save_memory("lala plays guitar.")
    memory.save_memory("User plays guitar!")
    facts = memory.get_memories(50)
    assert facts == ["Plays guitar"]

    # Fill 22 other facts with higher hits so "Friend Sara likes bouldering" falls outside top-20
    for i in range(22):
        memory.save_memory(f"General preference number {i}")
        memory.save_memory(f"General preference number {i}")
    memory.save_memory("Friend Sara likes bouldering")

    top20 = memory.get_memories(20)
    assert "Friend Sara likes bouldering" not in top20
    extra = memory.relevant_memories("Are we going bouldering with Sara?", limit=5, exclude=top20)
    assert extra == ["Friend Sara likes bouldering"]

    from ContextBuilder import ContextBuilder
    cb = ContextBuilder(memory)
    assert "Friend Sara likes bouldering" in cb.relevant_memories_block("bouldering with Sara")


def test_search_messages_falls_back_to_partial_word_matches(memory):
    memory.save_message("user", "My biology project is due Friday")
    memory.save_message("user", "Just finished listening to music")
    # Strict AND has 0 matches because 'exam' is absent, so partial fallback returns the biology project message
    rows = memory.search_messages(["biology", "project", "exam"])
    assert len(rows) == 1
    assert "biology project" in rows[0][3]


def test_sqlite_uses_wal_and_indexes_and_tool_engine_coerces_scalar_args(memory):
    with memory._connect() as conn:
        mode = conn.execute("PRAGMA journal_mode").fetchone()[0].lower()
        assert mode in ("wal", "memory")
        idxs = {r[1] for r in conn.execute("PRAGMA index_list(messages)")}
        assert "idx_messages_ts" in idxs

    from Engines.Tool_Engine import ToolEngine
    te = ToolEngine.__new__(ToolEngine)
    te._phone = False
    te.PROTECTED = set()
    te.UNDOABLE = set()
    te.undo = None
    te.on_action = None
    seen = {}
    te._registry = {
        "demo": {
            "handler": lambda count, ratio, flag: (seen.update(count=count, ratio=ratio, flag=flag) or "ok"),
            "schema": {
                "function": {
                    "name": "demo",
                    "parameters": {
                        "properties": {
                            "count": {"type": "integer"},
                            "ratio": {"type": "number"},
                            "flag": {"type": "boolean"},
                        }
                    },
                }
            },
        }
    }
    assert te.execute("demo", {"count": "15", "ratio": "0.5", "flag": "true", "bogus": 1}) == "ok"
    assert seen == {"count": 15, "ratio": 0.5, "flag": True}

    from Engines.Companion import BODY
    assert "lean" not in BODY.values() and "rock" not in BODY.values()
