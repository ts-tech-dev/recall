"""Portable mode: a `portable.txt` next to the app keeps all data in the app's folder, and the notes folder
is saved relative to it, so Recall runs from a USB stick whatever drive letter it gets."""

import json
import os
import shutil
from pathlib import Path

import pytest

from recall import config, desktop
from recall.config import Settings, apply_update, config_path, data_dir, load_settings, private, save_settings


@pytest.fixture()
def stick(tmp_path, monkeypatch):
    """An unpacked portable zip: <stick>/Recall with portable.txt and a Notes folder."""
    app = tmp_path / "E" / "Recall"
    (app / "Notes").mkdir(parents=True)
    (app / "Notes" / "ups.md").write_text("# UPS\n\nThe UPS keeps the NAS alive during blackouts.\n")
    (app / desktop.PORTABLE_MARKER).write_text("portable\n")
    for k in ("RECALL_DATA_DIR", "RECALL_NOTES_DIR", "RECALL_PORTABLE_DIR"):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setenv("RECALL_MODEL_DIR", str(Path.home() / ".cache" / "recall-test-models"))
    monkeypatch.setattr(desktop, "_app_dir", lambda: app)
    return app


def test_marker_turns_portable_on(stick):
    desktop._detect_portable()
    assert os.environ["RECALL_PORTABLE_DIR"] == str(stick)
    assert desktop._default_data_dir() == stick / "data"
    assert data_dir() == (stick / "data").resolve() and data_dir().is_dir()


def test_no_marker_no_portable(stick):
    (stick / desktop.PORTABLE_MARKER).unlink()
    desktop._detect_portable()
    assert "RECALL_PORTABLE_DIR" not in os.environ and config.portable_dir() is None


def test_notes_folder_beside_the_app_is_the_default(stick):
    desktop._detect_portable()
    assert load_settings().notes_dir == str((stick / "Notes").resolve())


def test_notes_folder_saved_relative_and_follows_the_stick(stick, tmp_path, monkeypatch):
    other = stick.parent / "Work notes"
    other.mkdir()
    desktop._detect_portable()
    save_settings(apply_update(Settings(), {"notes_dir": str(other)}))
    assert json.loads(config_path().read_text())["notes_dir"] == os.path.join("..", "Work notes")

    # The stick shows up as another drive: everything moved, nothing on it changed.
    moved = tmp_path / "F"
    shutil.move(str(stick.parent), moved)
    monkeypatch.setenv("RECALL_PORTABLE_DIR", str(moved / "Recall"))
    assert load_settings().notes_dir == str((moved / "Work notes").resolve())


def test_notes_on_another_drive_stay_absolute(stick, monkeypatch):
    desktop._detect_portable()

    def other_drive(*_a, **_k):
        raise ValueError("path is on mount 'C:', start on mount 'E:'")  # what Windows says

    monkeypatch.setattr(os.path, "relpath", other_drive)
    assert config.to_portable("/c/Users/me/Notes") == "/c/Users/me/Notes"


def test_index_kept_when_the_drive_letter_changes(stick, tmp_path, monkeypatch):
    from recall.index import Index

    desktop._detect_portable()
    idx = Index(stick / "Notes", data_dir())
    idx.build()
    assert idx.stats()["docs"] == 1
    db = idx.db_path.name

    moved = tmp_path / "F"
    shutil.copytree(stick.parent, moved)
    monkeypatch.setenv("RECALL_PORTABLE_DIR", str(moved / "Recall"))
    again = Index(moved / "Recall" / "Notes", data_dir())
    assert again.db_path.name == db
    assert again.stats()["docs"] == 1  # found without indexing again


def test_private_tolerates_drives_without_permissions(stick, monkeypatch, tmp_path):
    f = tmp_path / "f"
    f.write_text("x")

    def refuse(*_a, **_k):
        raise PermissionError(1, "Operation not permitted")  # chmod on a FAT/exFAT stick on Linux

    monkeypatch.setattr(os, "chmod", refuse)
    with pytest.raises(PermissionError):
        private(f)  # not portable: a failure to protect the file must not pass silently
    desktop._detect_portable()
    private(f)


def test_status_says_portable(stick):
    from recall.app import create_app
    from tests.conftest import keyed

    desktop._detect_portable()
    from recall import access

    if hasattr(access.access_key, "cache_clear"):
        access.access_key.cache_clear()
    st = keyed(create_app()).get("/api/status").json()
    assert st["portable"] == {"dir": str(stick.resolve()), "data": str((stick / "data").resolve())}
    assert st["notes_dir"] == str((stick / "Notes").resolve())
    assert (stick / "data" / "key").is_file()  # the access key travels with the stick too
