"""Settings persisted to a JSON file in the data directory, with env-var fallbacks."""

from __future__ import annotations

import json
import os
from dataclasses import asdict, dataclass, fields
from pathlib import Path

INT_LIMITS = {"top_k": (1, 50), "port": (1024, 65535)}


# The models that ship with Recall (Windows app, Docker image; `python -m recall.fetch_models` for a source checkout).
BUNDLED_MODELS = Path(__file__).resolve().parent.parent / "models"


def downloads_allowed() -> bool:
    """Recall is offline unless RECALL_ALLOW_DOWNLOADS is set: models are only read from disk, never downloaded."""
    return os.environ.get("RECALL_ALLOW_DOWNLOADS", "").strip().lower() in ("1", "true", "yes", "on")


def model_dir() -> Path:
    """Where the local models (embeddings, re-ranking) are: RECALL_MODEL_DIR, the bundled ones, or the data folder."""
    if not os.environ.get("RECALL_MODEL_DIR") and BUNDLED_MODELS.is_dir():
        return BUNDLED_MODELS
    d = Path(os.environ.get("RECALL_MODEL_DIR", data_dir() / "models")).expanduser()
    d.mkdir(parents=True, exist_ok=True)
    return d


def portable_dir() -> Path | None:
    """The app's own folder when Recall runs portable, or None.

    Set (as RECALL_PORTABLE_DIR) by the desktop launcher when a `portable.txt` file sits next to the app. Recall then
    keeps all its data in `<app>/data` and saves the notes folder relative to the app, so it can run from a USB
    stick that gets a different drive letter on each computer."""
    v = os.environ.get("RECALL_PORTABLE_DIR")
    return Path(v).expanduser().resolve() if v else None


def to_portable(path: str) -> str:
    """`path` relative to the portable app folder when it's on the same drive (else unchanged)."""
    base = portable_dir()
    if not base or not path:
        return path
    try:
        return os.path.relpath(Path(path).expanduser().resolve(), base)
    except ValueError:  # another drive (Windows): only an absolute path can name it
        return path


def from_portable(path: str) -> str:
    """The absolute path of a notes folder saved by `to_portable`."""
    base = portable_dir()
    if base and path and not Path(path).expanduser().is_absolute():
        return str((base / path).resolve())
    return path


def private(p: Path) -> None:
    """Make a file readable by its owner only. Drives that have no permissions (a FAT/exFAT USB stick on Linux)
    refuse chmod; in portable mode that's expected, and the stick itself is what has to be kept safe."""
    try:
        os.chmod(p, 0o600)
    except OSError:
        if not portable_dir():
            raise


def data_dir() -> Path:
    default = portable_dir() / "data" if portable_dir() else Path.home() / ".recall"
    d = Path(os.environ.get("RECALL_DATA_DIR", default)).expanduser()
    d.mkdir(parents=True, exist_ok=True)
    return d


@dataclass
class Settings:
    notes_dir: str = ""
    top_k: int = 12  # passages Ask retrieves
    semantic_search: bool = True  # local embeddings combined with keyword search
    embed_model: str = "BAAI/bge-base-en-v1.5"  # ~210 MB; bge-small-en-v1.5 (~70 MB) is faster, less accurate
    rerank: bool = True  # re-order the best results with a local cross-encoder (better ranking, ~0.5 s per search)
    rerank_model: str = "Xenova/ms-marco-MiniLM-L-6-v2"  # ~80 MB
    ocr: bool = True  # read text from images and scanned PDF pages
    watch: bool = True  # re-index automatically when files change
    port: int = 9999  # where the Windows app serves (RECALL_PORT overrides; the command line uses --port)
    remote_images: bool = False  # let notes show images from the internet (otherwise the page's CSP blocks them)

    def public(self) -> dict:
        """Settings as sent to the browser."""
        return asdict(self)


def config_path() -> Path:
    return data_dir() / "config.json"


def load_settings() -> Settings:
    s = Settings()
    p = config_path()
    if p.exists():
        try:
            raw = json.loads(p.read_text())
        except (OSError, json.JSONDecodeError):
            raw = {}
        names = {f.name for f in fields(Settings)}
        for k, v in raw.items():
            if k in names:
                setattr(s, k, v)
    s.notes_dir = from_portable(s.notes_dir)
    if not s.notes_dir and os.environ.get("RECALL_NOTES_DIR"):
        s.notes_dir = os.environ["RECALL_NOTES_DIR"]
    base = portable_dir()
    if not s.notes_dir and base and (base / "Notes").is_dir():
        s.notes_dir = str(base / "Notes")  # the portable zip comes with a Notes folder beside the app
    return s


def save_settings(s: Settings) -> None:
    p = config_path()
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps({**asdict(s), "notes_dir": to_portable(s.notes_dir)}, indent=2))
    private(tmp)
    tmp.replace(p)


def apply_update(s: Settings, update: dict) -> Settings:
    """Validate and apply a partial update from the UI."""
    if update.get("notes_dir"):
        nd = Path(update["notes_dir"]).expanduser()
        if not nd.is_dir():
            raise ValueError(f"Not a directory: {nd}")
        update["notes_dir"] = str(nd.resolve())
    for f in fields(Settings):
        if f.name not in update:
            continue
        v = update[f.name]
        if f.type in ("int", int):
            lo, hi = INT_LIMITS.get(f.name, (1, 50))
            v = max(lo, min(int(v), hi))
        elif f.type in ("bool", bool):
            v = bool(v)
        else:
            v = str(v).strip()
        setattr(s, f.name, v)
    return s
