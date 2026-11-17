"""The Index: one SQLite database per notes folder, plus caches for extracted images and versions."""

from __future__ import annotations

import hashlib
import os
import re
import shutil
import sqlite3
import threading
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

from .. import __version__
from ..config import to_portable
from ..embeddings import Embedder
from ..extractors import IMAGE_EXTS, NOTE_TYPES, Context, ExtractedDoc, extract
from ..extractors.cache import ExtractCache
from ..images import ImageText, ocr_bytes
from .build import BuildMixin
from .graph import GraphMixin
from .schema import REBUILT_TABLES, SCHEMA, SCHEMA_VERSION
from .search import SearchMixin

SKIP_DIRS = {"node_modules", "__pycache__", "venv", ".venv"}
_INDEX_FILE_RE = re.compile(r"([0-9a-f]{12})(\.db(-wal|-shm|-journal)?|_images|_versions|_extracted)")


def _key(root: Path) -> str:
    # Portable: the path relative to the app, so the index is kept when a USB stick gets another drive letter.
    return hashlib.sha1(to_portable(str(Path(root).resolve())).encode()).hexdigest()[:12]


def prune_other_indexes(data_dir: Path, root: Path) -> None:
    """Delete the index, caches and versions of every notes folder except `root` (left over from earlier folders).

    A file still open elsewhere (Windows) is skipped and removed on a later start."""
    base, keep = data_dir / "indexes", _key(root)
    if not base.is_dir():
        return
    for p in base.iterdir():
        m = _INDEX_FILE_RE.fullmatch(p.name)
        if not m or m.group(1) == keep:
            continue
        try:
            shutil.rmtree(p) if p.is_dir() else p.unlink()
        except OSError:
            pass



class Index(BuildMixin, SearchMixin, GraphMixin):
    def __init__(self, root: Path, data_dir: Path, embedder: Embedder | None = None, ocr: bool = False):
        self.root = Path(root).resolve()
        key = _key(self.root)
        base = data_dir / "indexes"
        base.mkdir(parents=True, exist_ok=True)
        self.db_path = base / f"{key}.db"
        self.cache_dir = base / f"{key}_images"
        self.versions_dir = base / f"{key}_versions"
        self.extracts = ExtractCache(base / f"{key}_extracted")  # Markdown of PDFs/Office files, for previews
        self.embedder = embedder
        self.embed_error = ""
        # Set by the app: a cross-encoder that re-orders the top results (see recall/rerank.py).
        self.reranker = None
        self.rerank_error = ""
        self.ocr = ocr
        self.images = ImageText(self._conn, ocr_enabled=ocr)
        self.version = 0  # bumped whenever indexed content changes (the UI polls this)
        self.last_changed: list[str] = []
        self.progress = {"running": False, "phase": "", "done": 0, "total": 0, "current": "", "errors": 0,
                         "finished_at": None}
        self._lock = threading.Lock()
        self._vec_cache: tuple | None = None
        self._doc_vec_cache: tuple | None = None
        self._init_schema()

    @contextmanager
    def _conn(self):
        c = sqlite3.connect(self.db_path, timeout=30)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA journal_mode=WAL")
        try:
            yield c
            c.commit()
        finally:
            c.close()

    def _init_schema(self) -> None:
        with self._conn() as c:
            tables = {r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            version = None
            if "meta" in tables:
                row = c.execute("SELECT value FROM meta WHERE key='schema'").fetchone()
                version = row[0] if row else None
            if tables and version != SCHEMA_VERSION:
                for t in REBUILT_TABLES:
                    c.execute(f"DROP TABLE IF EXISTS {t}")
            c.executescript(SCHEMA)
            c.execute("INSERT OR REPLACE INTO meta VALUES('schema', ?)", (SCHEMA_VERSION,))
            # Older versions could store AI image captions: drop them and re-index the notes that used them.
            if "caption" in {r[1] for r in c.execute("PRAGMA table_info(image_meta)")}:
                c.execute("UPDATE docs SET mtime=-1 WHERE id IN (SELECT di.doc_id FROM doc_images di "
                          "JOIN image_meta m ON m.key=di.key WHERE m.caption != '')")
                c.execute("ALTER TABLE image_meta DROP COLUMN caption")
                c.execute("ALTER TABLE image_meta DROP COLUMN caption_model")
            # A new version of Recall may read files the last one failed on: retry them once.
            row = c.execute("SELECT value FROM meta WHERE key='app_version'").fetchone()
            if (row[0] if row else None) != __version__:
                c.execute("UPDATE docs SET mtime=-1 WHERE error IS NOT NULL")
                c.execute("INSERT OR REPLACE INTO meta VALUES('app_version', ?)", (__version__,))
            # Vectors from a different embedding model are not comparable: drop them.
            want = self.embedder.name if self.embedder else ""
            row = c.execute("SELECT value FROM meta WHERE key='embed_model'").fetchone()
            if want and (row[0] if row else None) != want:
                c.execute("DELETE FROM vectors")
                c.execute("INSERT OR REPLACE INTO meta VALUES('embed_model', ?)", (want,))

    # ------------------------------------------------------------------ files

    def iter_files(self, include_images: bool = False):
        exts = set(NOTE_TYPES) | (IMAGE_EXTS if include_images else set())
        for dirpath, dirnames, filenames in os.walk(self.root):
            dirnames[:] = sorted(d for d in dirnames if not d.startswith(".") and d not in SKIP_DIRS)
            for f in sorted(filenames):
                if f.startswith(".") or f.startswith("~$"):  # hidden / Office lock files
                    continue
                p = Path(dirpath) / f
                if p.suffix.lower() in exts:
                    yield p

    def extract(self, p: Path, ctx: Context | None = None) -> ExtractedDoc:
        """A file as Markdown, from the extraction cache when it's unchanged (see extractors/cache.py)."""
        return self.extracts.extract(p, p.relative_to(self.root).as_posix(), ctx or self.context(), extract)

    def context(self) -> Context:
        return Context(root=self.root, cache_dir=self.cache_dir, ocr=ocr_bytes if self.ocr else None)

    def resolve_image(self, url: str) -> Path | None:
        """Map an /api/file or /api/cache-image URL back to a local file (or None)."""
        u = urlparse(url)
        if u.path == "/api/file":
            rel = parse_qs(u.query).get("path", [""])[0]
            p = (self.root / rel).resolve()
            try:
                p.relative_to(self.root)
            except ValueError:
                return None
            return p if p.is_file() else None
        if u.path.startswith("/api/cache-image/"):
            name = unquote(u.path.rsplit("/", 1)[-1])
            if not re.fullmatch(r"[0-9a-f]{20}\.(png|jpg|jpeg|gif|webp)", name):
                return None
            p = self.cache_dir / name
            return p if p.is_file() else None
        return None
