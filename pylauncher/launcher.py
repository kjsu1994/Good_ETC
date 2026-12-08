#!/usr/bin/env python3
"""Good ETC single-executable launcher."""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import shutil
import socket
import sys
import tempfile
import threading
import time
import webbrowser
from pathlib import Path
from urllib.parse import urlencode


def resource_root() -> Path:
    bundled = getattr(sys, "_MEIPASS", None)
    if bundled:
        return Path(bundled).resolve()
    return Path(__file__).resolve().parents[1]


APP_ROOT = resource_root()
if str(APP_ROOT) not in sys.path:
    sys.path.insert(0, str(APP_ROOT))

from game.server import ArenaServer, get_primary_lan_ip


APP_TITLE = "Good ETC Studio Browser"
APP_WIDTH = 1360
APP_HEIGHT = 900


def safe_print(message: str, *, error: bool = False) -> None:
    stream = sys.stderr if error else sys.stdout
    if stream:
        print(message, file=stream)


def local_ip() -> str:
    return get_primary_lan_ip()


class LauncherServer:
    def __init__(self, host: str, port: int) -> None:
        self.host = host
        self.preferred_port = port
        self.port = port
        self.root = APP_ROOT
        self.home_path = self.root / "index.html"
        self.game_root = self.root / "game"
        self.runtime_home_path: Path | None = None
        self.ready = threading.Event()
        self.error: BaseException | None = None
        self.loop: asyncio.AbstractEventLoop | None = None
        self.stop_event: asyncio.Event | None = None
        self.thread = threading.Thread(target=self._thread_main, daemon=True)

    @property
    def game_url(self) -> str:
        return f"http://127.0.0.1:{self.port}/game/index.html"

    @property
    def lan_url(self) -> str:
        return f"http://{local_ip()}:{self.port}/game/"

    @property
    def home_view_url(self) -> str:
        if self.runtime_home_path:
            params = urlencode(
                {
                    "launcher": "exe",
                    "gameHost": local_ip(),
                    "gamePort": str(self.port),
                    "gameUrl": self.game_url,
                }
            )
            return f"http://127.0.0.1:{self.port}/index.html?{params}"
        return str(self.home_path)

    def start(self) -> None:
        self.thread.start()
        if not self.ready.wait(15):
            raise TimeoutError("Launcher server did not start in time.")
        if self.error:
            raise self.error

    def stop(self) -> None:
        if self.loop and self.stop_event:
            self.loop.call_soon_threadsafe(self.stop_event.set)
        self.thread.join(timeout=5)
        self.cleanup_home_view()

    def _thread_main(self) -> None:
        try:
            asyncio.run(self._run())
        except BaseException as exc:
            self.error = exc
            self.ready.set()

    def prepare_home_view(self) -> None:
        launcher_config = {
            "gameHost": local_ip(),
            "gamePort": str(self.port),
            "gameUrl": self.game_url,
            "launcher": "exe",
        }
        config = (
            "<script>"
            "window.GOOD_ETC_LAUNCHER_CONFIG="
            f"{json.dumps(launcher_config, separators=(',', ':'))};"
            "</script>"
        )
        html = self.home_path.read_text(encoding="utf-8")
        if "window.GOOD_ETC_LAUNCHER_CONFIG=" not in html:
            if "<head>" in html:
                html = html.replace("<head>", "<head>" + config, 1)
            else:
                html = html.replace("<html lang=\"ko\">", "<html lang=\"ko\">" + config, 1)

        runtime_dir = Path(tempfile.mkdtemp(prefix="good_etc_launcher_"))
        self.runtime_home_path = runtime_dir / "index.html"
        self.runtime_home_path.write_text(html, encoding="utf-8")

    def cleanup_home_view(self) -> None:
        if not self.runtime_home_path:
            return
        runtime_dir = self.runtime_home_path.parent
        if runtime_dir.name.startswith("good_etc_launcher_"):
            shutil.rmtree(runtime_dir, ignore_errors=True)
        self.runtime_home_path = None

    async def _run(self) -> None:
        if not self.home_path.is_file():
            raise FileNotFoundError(f"index.html not found: {self.home_path}")
        if not (self.game_root / "index.html").is_file():
            raise FileNotFoundError(f"game/index.html not found: {self.game_root}")

        self.loop = asyncio.get_running_loop()
        self.stop_event = asyncio.Event()
        arena = ArenaServer(game_root=self.game_root, home_path=self.home_path)
        server = await self._start_http_server(arena)
        await arena.start_lan_discovery(self.port)
        self.prepare_home_view()
        arena.home_path = self.runtime_home_path or self.home_path
        loop_task = asyncio.create_task(arena.game_loop())

        self.ready.set()
        try:
            await self.stop_event.wait()
        finally:
            server.close()
            await server.wait_closed()
            arena.running = False
            await arena.stop_lan_discovery()
            loop_task.cancel()
            try:
                await loop_task
            except asyncio.CancelledError:
                pass

    async def _start_http_server(self, arena: ArenaServer) -> asyncio.Server:
        last_error: OSError | None = None
        for port in range(self.preferred_port, self.preferred_port + 20):
            try:
                server = await asyncio.start_server(
                    arena.handle_connection,
                    self.host,
                    port,
                )
                self.port = port
                return server
            except OSError as exc:
                last_error = exc
                if getattr(exc, "errno", None) not in {48, 98, 10048}:
                    raise
        raise OSError(
            f"No available port from {self.preferred_port} to {self.preferred_port + 19}."
        ) from last_error


def run_pywebview(server: LauncherServer) -> None:
    import webview

    webview.create_window(
        APP_TITLE,
        server.home_view_url,
        width=APP_WIDTH,
        height=APP_HEIGHT,
        resizable=True,
        confirm_close=True,
    )
    webview.start()


def resolve_icon_path() -> str | None:
    candidates = [
        resource_root() / "pylauncher" / "assets" / "good_etc_icon.ico",
        Path(__file__).resolve().parent / "assets" / "good_etc_icon.ico",
    ]
    for path in candidates:
        if path.is_file():
            return str(path)
    return None


def run_native_browser(server: LauncherServer) -> None:
    if os.name != "nt":
        run_pywebview(server)
        return
    try:
        from pylauncher.browser_host import run_browser_host

        run_browser_host(
            server.home_view_url,
            app_title=APP_TITLE,
            width=APP_WIDTH,
            height=APP_HEIGHT,
            icon_path=resolve_icon_path(),
        )
    except Exception as exc:
        safe_print(
            f"[Good ETC] Native browser host fallback to classic window: {exc}",
            error=True,
        )
        run_pywebview(server)


def run_until_stopped() -> None:
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        pass


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Run Good ETC as a local app server.")
    parser.add_argument(
        "--host",
        default=os.environ.get("GOOD_ETC_HOST", "0.0.0.0"),
        help="Bind address. Use 0.0.0.0 for LAN access.",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=int(os.environ.get("GOOD_ETC_PORT", "7000")),
        help="HTTP/WebSocket port.",
    )
    parser.add_argument(
        "--browser",
        action="store_true",
        help="Open in the default browser instead of the built-in browser.",
    )
    parser.add_argument(
        "--classic",
        action="store_true",
        help="Use classic single-window pywebview instead of multi-tab browser host.",
    )
    parser.add_argument(
        "--no-window",
        "--no-browser",
        dest="no_window",
        action="store_true",
        help="Start only the background server.",
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    server = LauncherServer(args.host, args.port)
    try:
        server.start()
        safe_print("Good ETC launcher is running.")
        safe_print(f"Home:  {server.home_view_url}")
        safe_print(f"Game:  {server.game_url}")
        safe_print(f"LAN:   {server.lan_url}")

        if args.no_window:
            run_until_stopped()
        elif args.browser:
            webbrowser.open(server.home_view_url)
            run_until_stopped()
        elif args.classic:
            run_pywebview(server)
        else:
            run_native_browser(server)
    except OSError as exc:
        safe_print(f"Failed to start launcher: {exc}", error=True)
        raise SystemExit(1)
    finally:
        server.stop()


if __name__ == "__main__":
    main()
