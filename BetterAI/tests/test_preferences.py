import types

import pytest

from Engines.Preferences import Preferences


def test_saved_preferences_override_defaults_and_apply_live(tmp_path, monkeypatch):
    from Engines import Desk
    monkeypatch.setattr(Desk, "QUIET", "")
    path = tmp_path / "settings.json"
    prefs = Preferences(option=2, path=path)
    values = {**prefs.values, "muted": True,
              "quiet_hours": "23:00-07:00", "microphone": "typing"}
    prefs.save(values)
    loaded = Preferences(option=2, path=path)
    assert loaded.values == values
    aria = types.SimpleNamespace()
    loaded.apply(aria)
    assert aria.muted and aria.camera_wanted is False
    assert Desk.QUIET == "23:00-07:00"


@pytest.mark.parametrize("quiet", ["25:00-08:00", "08:65-12:00", "08:00-08:00", "nonsense"])
def test_invalid_settings_leave_saved_preferences_unchanged(tmp_path, quiet):
    prefs = Preferences(path=tmp_path / "settings.json")
    prefs.save(prefs.values)
    before = prefs.path.read_text()
    with pytest.raises(ValueError):
        prefs.save({**prefs.values, "quiet_hours": quiet})
    assert prefs.path.read_text() == before


def test_corrupt_file_falls_back_to_environment(tmp_path, monkeypatch):
    path = tmp_path / "settings.json"
    path.write_text('{"muted": "false"}')
    monkeypatch.setenv("ARIA_CAMERA", "1")
    assert Preferences(path=path).values["muted"] is False
    assert Preferences(path=path).values["camera"] is True


def test_legacy_removed_keys_in_settings_file_do_not_break_load(tmp_path):
    path = tmp_path / "settings.json"
    path.write_text('{"claude": true, "autonomous_chats": true, "muted": true}')
    loaded = Preferences(path=path)
    assert loaded.values["muted"] is True
    assert "claude" not in loaded.values and "autonomous_chats" not in loaded.values


def test_avatar_size_defaults_and_is_validated(tmp_path):
    prefs = Preferences(path=tmp_path / "settings.json")
    assert prefs.values["avatar_size"] == 1.0
    prefs.save({**prefs.values, "avatar_size": 2.5})
    assert Preferences(path=prefs.path).values["avatar_size"] == 2.5
    with pytest.raises(ValueError):
        prefs.save({**prefs.values, "avatar_size": 0.7})
    with pytest.raises(ValueError):
        prefs.save({**prefs.values, "avatar_size": "big"})


def test_proactive_preference_defaults_validates_and_applies_live(tmp_path, monkeypatch):
    monkeypatch.setenv("ARIA_PROACTIVE", "0")
    prefs = Preferences(path=tmp_path / "settings.json")
    assert prefs.values["proactive"] is False

    monkeypatch.delenv("ARIA_PROACTIVE", raising=False)
    prefs2 = Preferences(path=tmp_path / "settings2.json")
    assert prefs2.values["proactive"] is True
    prefs2.save({**prefs2.values, "proactive": False})
    loaded = Preferences(path=prefs2.path)
    assert loaded.values["proactive"] is False
    aria = types.SimpleNamespace()
    loaded.apply(aria)
    assert aria.proactive_enabled is False

    with pytest.raises(ValueError):
        prefs2.save({**prefs2.values, "proactive": "no"})
