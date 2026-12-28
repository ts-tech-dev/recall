"""Desktop launcher: runs the server on this machine and opens Recall in your web browser.

Used as the entry point of the Windows app (see packaging/). While it runs, a tray icon offers
"Open Recall" and "Quit". Without a system tray (or with RECALL_NO_WINDOW set) it keeps serving until
"Shut down" in the web UI. The port is a setting; changing it in the web UI restarts the server there.
"""

from __future__ import annotations

import json
import os
import socket
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

HOST = "127.0.0.1"
DEFAULT_PORT = 9999  # a stable port keeps the browser's saved questions (they are per-origin)


PORTABLE_MARKER = "portable.txt"  # next to the app: keep everything in the app's folder (see config.portable_dir)


def _app_dir() -> Path:
    """The folder the app runs from: the one holding Recall.exe, or the project folder when run from source."""
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent.parent


def _detect_portable() -> None:
    if not os.environ.get("RECALL_PORTABLE_DIR") and (_app_dir() / PORTABLE_MARKER).is_file():
        os.environ["RECALL_PORTABLE_DIR"] = str(_app_dir())


def _default_data_dir() -> Path:
    if os.environ.get("RECALL_PORTABLE_DIR"):
        return Path(os.environ["RECALL_PORTABLE_DIR"]) / "data"
    if sys.platform == "win32":
        return Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "Recall"
    return Path.home() / ".recall"


LOG_MAX_BYTES = 1_000_000  # recall.log is cut back to its last LOG_KEEP_BYTES when it grows past this
LOG_KEEP_BYTES = 200_000


def _trim_log(path: Path) -> None:
    """Keep only the end of a log that has grown too big (it's appended to on every run)."""
    try:
        if path.stat().st_size <= LOG_MAX_BYTES:
            return
        with open(path, "rb") as f:
            f.seek(-LOG_KEEP_BYTES, os.SEEK_END)
            tail = f.read()
        tail = tail[tail.find(b"\n") + 1:]  # start on a whole line
        path.write_bytes(b"[earlier log lines removed]\n" + tail)
    except OSError:
        pass


def _redirect_output(data: Path) -> None:
    # A windowed (no console) build has no stdout/stderr, and uvicorn's logging would crash on them.
    if sys.stdout is None or sys.stderr is None:
        _trim_log(data / "recall.log")
        log = open(data / "recall.log", "a", buffering=1, encoding="utf-8")
        sys.stdout = sys.stdout or log
        sys.stderr = sys.stderr or log


def _running_recall(port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://{HOST}:{port}/healthz", timeout=1) as r:
            return json.load(r).get("app") == "recall"
    except Exception:
        return False


def _ask(port: int, path: str, key: str = "", post: bool = False) -> dict | None:
    """Call the API of the Recall running on `port`; None if it refuses (another copy's key) or doesn't answer."""
    req = urllib.request.Request(f"http://{HOST}:{port}{path}", method="POST" if post else "GET",
                                 headers={"X-Recall": "1", **({"X-Recall-Key": key} if key else {})})
    try:
        with urllib.request.urlopen(req, timeout=5) as r:
            return json.load(r)
    except (OSError, ValueError):
        return None


def _use_running(port: int) -> bool:
    """Whether the Recall already running on `port` is this one, so it only has to be opened.

    Another copy (say, an installed Recall while this is the portable one) has its own notes, settings and key: it is
    left alone, and this one starts next to it. An older version working on this same data is shut down first, so
    that starting a new version doesn't just show the old one.
    """
    from . import __version__
    from .access import access_key

    status = _ask(port, "/api/status", access_key())
    if status is None:
        return False
    # Before 0.13 there was no key, so an answer doesn't prove it's the same data. A portable copy's never is.
    if os.environ.get("RECALL_PORTABLE_DIR") and _ask(port, "/api/status") is not None:
        return False
    if status.get("version") == __version__:
        return True
    if _ask(port, "/api/app/shutdown", access_key(), post=True) is None:
        return True  # started from the command line: not ours to stop
    deadline = time.monotonic() + 20
    while not port_free(port) and time.monotonic() < deadline:
        time.sleep(0.2)
    return False


def _probe(port: int) -> int | None:
    """Bind `port` (0 = any) the way uvicorn will and return it, or None if another program holds it."""
    with socket.socket() as s:
        if sys.platform != "win32":
            # Like uvicorn: a port Recall just let go of (TIME_WAIT) can be used again straight away.
            # (On Windows this option would allow sharing a port that is in use, so it's left off there.)
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.bind((HOST, port))
            return s.getsockname()[1]
        except OSError:
            return None


def port_free(port: int) -> bool:
    return _probe(port) is not None


def _free_port(preferred: int) -> int:
    """`preferred`, or one of the next few (the same one each time, so bookmarks keep working), or any."""
    port = next((p for p in range(preferred, min(preferred + 10, 65535) + 1) if _probe(p)), None) or _probe(0)
    if port is None:
        raise RuntimeError("no free port")
    return port


def _open_browser(url: str) -> None:
    if not os.environ.get("RECALL_NO_WINDOW"):  # set for headless runs, e.g. the CI smoke test
        webbrowser.open(url)


def _tray_image():
    """A small Recall logo for the tray, drawn at runtime so no image file has to be bundled."""
    from PIL import Image, ImageDraw

    img = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((0, 0, 63, 63), radius=14, fill=(47, 111, 223))
    d.line((18, 16, 18, 48), fill="white", width=6)
    d.arc((14, 16, 46, 36), start=-90, end=90, fill="white", width=6)
    d.line((18, 16, 30, 16), fill="white", width=6)
    d.line((18, 36, 30, 36), fill="white", width=6)
    d.line((30, 36, 44, 48), fill="white", width=6)
    return img


class Launcher:
    """Runs the server and lets the web UI restart it on another port or shut the app down.

    The same FastAPI app (and so the same open index and folder watcher) is served across restarts.
    """

    def __init__(self, app):
        self.app = app
        self.server = None
        self.thread: threading.Thread | None = None
        self.port = 0
        self.icon = None  # the tray icon, while it runs
        self.port_locked = bool(os.environ.get("RECALL_PORT"))  # the environment wins over the setting
        self.done = threading.Event()  # set by shutdown()
        self._lock = threading.Lock()

    @property
    def url(self) -> str:
        return f"http://localhost:{self.port}/"

    @property
    def open_url(self) -> str:
        """`url` with the access key, which lets the browser in (see recall/access.py)."""
        from .access import open_url

        return open_url(self.url)

    def serve(self, port: int) -> None:
        """Start serving on `port`, then stop the previous server (so the app is never unreachable)."""
        import uvicorn

        server = uvicorn.Server(uvicorn.Config(self.app, host=HOST, port=port, log_level="warning"))
        thread = threading.Thread(target=server.run, daemon=True)
        thread.start()
        deadline = time.monotonic() + 60
        while not server.started:
            if not thread.is_alive() or time.monotonic() > deadline:
                server.should_exit = True
                raise RuntimeError(f"Recall could not start on port {port}")
            time.sleep(0.05)
        old, old_thread = self.server, self.thread
        self.server, self.thread, self.port = server, thread, port
        if self.icon is not None:
            self.icon.title = f"Recall — {self.url}"
        if old is not None:
            old.should_exit = True
            old_thread.join(timeout=5)

    def restart(self, port: int) -> None:
        """Move to `port` shortly after the current request has been answered."""
        def later():
            time.sleep(0.3)
            with self._lock:
                try:
                    self.serve(port)
                except Exception:
                    import traceback

                    traceback.print_exc()  # stays on the old port; see recall.log

        threading.Thread(target=later, daemon=True).start()

    def shutdown(self) -> None:
        def later():
            time.sleep(0.3)
            self.done.set()
            if self.icon is not None:
                self.icon.stop()

        threading.Thread(target=later, daemon=True).start()

    def stop(self) -> None:
        if self.server is not None:
            self.server.should_exit = True
            self.thread.join(timeout=5)


def _run_tray(launcher: Launcher) -> bool:
    """Show the tray icon until Quit (or Shut down in the app); returns False if no tray is available here."""
    if os.environ.get("RECALL_NO_WINDOW"):
        return False
    try:
        import pystray

        icon = pystray.Icon("Recall", _tray_image(), f"Recall — {launcher.url}", menu=pystray.Menu(
            pystray.MenuItem("Open Recall", lambda *_: webbrowser.open(launcher.open_url), default=True),
            pystray.MenuItem("Quit", lambda icon, _item: icon.stop()),
        ))
        launcher.icon = icon
        icon.run()
    except Exception:
        import traceback

        traceback.print_exc()  # goes to recall.log; keep serving without a tray
        launcher.icon = None
        return False
    launcher.icon = None
    return True


def main() -> None:
    _detect_portable()
    data = Path(os.environ.setdefault("RECALL_DATA_DIR", str(_default_data_dir())))
    data.mkdir(parents=True, exist_ok=True)
    _redirect_output(data)

    from .config import load_settings

    preferred = int(os.environ.get("RECALL_PORT") or load_settings().port or DEFAULT_PORT)

    # Already running (e.g. launched twice): just open it. It may have started on one of the ports after the preferred
    # one, next to another copy, so those are looked at too.
    for port in range(preferred, min(preferred + 10, 65535) + 1):
        if port_free(port) or not _running_recall(port):  # free ports first: on Windows a refused connection is slow
            continue
        if _use_running(port):
            from .access import open_url

            _open_browser(open_url(f"http://localhost:{port}/"))
            return

    from .app import create_app

    app = create_app()
    launcher = Launcher(app)
    app.state.launcher = launcher
    try:
        launcher.serve(_free_port(preferred))
    except RuntimeError as e:
        raise SystemExit(f"{e}; see recall.log in {data}")

    print(f"Recall running at {launcher.url}")
    _open_browser(launcher.open_url)

    if not _run_tray(launcher):
        launcher.done.wait()
    launcher.stop()


if __name__ == "__main__":
    main()
