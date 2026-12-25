"""
auctoritas — Local Python Desktop Companion & PC Bridge
Runs on your PC desktop to provide:
  1. Environment-based ElevenLabs voice synthesis (Liam — TX3LPaxmHKxFdv7VOQHJ)
  2. Real clap-to-wake microphone detection (--listen mode)
  3. Webcam frame capture helper
  4. Authenticated local PC bridge (127.0.0.1:8765):
     - /open-url     Open http/https URLs in the default browser
     - /open-app     Launch allowlisted desktop applications cross-platform
     - /system-info  Return OS, CPU, disk, and environment overview
     - /list-files   List files safely within the user's home directory
     - /execute      Run approved PowerShell/bash commands
     - /speak        Play speech locally via ElevenLabs
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import platform
import secrets
import shutil
import subprocess
import sys
import threading
import time
import urllib.parse
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Optional

def _load_env_file(env_path: Path) -> None:
    """Load simple KEY=VALUE entries from .env without requiring python-dotenv."""
    if not env_path.exists():
        return
    try:
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = val
    except OSError:
        pass


try:
    from dotenv import load_dotenv

    load_dotenv()
except ImportError:
    _load_env_file(Path(__file__).resolve().parent / ".env")
    _load_env_file(Path(__file__).resolve().parent.parent / ".env")

DEFAULT_VOICE_ID = "TX3LPaxmHKxFdv7VOQHJ"  # Liam — energetic premade voice
DEFAULT_BRIDGE_HOST = "127.0.0.1"
DEFAULT_BRIDGE_PORT = 8765
SESSION_TOKEN = os.getenv("AUCTORITAS_BRIDGE_TOKEN", "").strip() or secrets.token_urlsafe(24)
ALLOW_SHELL = os.getenv("AUCTORITAS_ALLOW_SHELL", "1").strip().lower() not in ("0", "false", "no", "off")

# Explicit cross-platform allowlist for safe app launching (no shell string concatenation)
WINDOWS_APPS: dict[str, list[str]] = {
    "chrome": ["cmd", "/c", "start", "", "chrome"],
    "edge": ["cmd", "/c", "start", "", "msedge"],
    "firefox": ["cmd", "/c", "start", "", "firefox"],
    "vscode": ["cmd", "/c", "code"],
    "code": ["cmd", "/c", "code"],
    "notepad": ["notepad.exe"],
    "calculator": ["calc.exe"],
    "calc": ["calc.exe"],
    "explorer": ["explorer.exe"],
    "taskmanager": ["taskmgr.exe"],
    "paint": ["mspaint.exe"],
    "terminal": ["cmd", "/c", "start", "wt.exe"],
    "powershell": ["cmd", "/c", "start", "powershell.exe"],
    "cmd": ["cmd", "/c", "start", "cmd.exe"],
    "settings": ["cmd", "/c", "start", "ms-settings:"],
    "spotify": ["cmd", "/c", "start", "spotify:"],
    "discord": ["cmd", "/c", "start", "discord:"],
    "slack": ["cmd", "/c", "start", "slack:"],
}

MACOS_APPS: dict[str, list[str]] = {
    "chrome": ["open", "-a", "Google Chrome"],
    "firefox": ["open", "-a", "Firefox"],
    "safari": ["open", "-a", "Safari"],
    "vscode": ["open", "-a", "Visual Studio Code"],
    "code": ["open", "-a", "Visual Studio Code"],
    "calculator": ["open", "-a", "Calculator"],
    "terminal": ["open", "-a", "Terminal"],
    "settings": ["open", "-a", "System Settings"],
    "spotify": ["open", "-a", "Spotify"],
    "discord": ["open", "-a", "Discord"],
    "slack": ["open", "-a", "Slack"],
    "finder": ["open", str(Path.home())],
    "explorer": ["open", str(Path.home())],
}

LINUX_APPS: dict[str, list[str]] = {
    "chrome": ["google-chrome"],
    "firefox": ["firefox"],
    "vscode": ["code"],
    "code": ["code"],
    "terminal": ["x-terminal-emulator"],
    "calculator": ["gnome-calculator"],
    "explorer": ["xdg-open", str(Path.home())],
    "spotify": ["spotify"],
    "discord": ["discord"],
    "slack": ["slack"],
}

APP_ALIASES: dict[str, str] = {
    "googlechrome": "chrome",
    "microsoftedge": "edge",
    "msedge": "edge",
    "visualstudiocode": "vscode",
    "fileexplorer": "explorer",
    "files": "explorer",
    "thispc": "explorer",
    "windowsterminal": "terminal",
    "commandprompt": "cmd",
    "systemsettings": "settings",
    "taskmgr": "taskmanager",
    "mspaint": "paint",
}


def get_elevenlabs_api_key() -> str:
    """Import the ElevenLabs API key strictly from environment variables."""
    api_key = os.getenv("ELEVENLABS_API_KEY", "").strip()
    if not api_key or api_key == "MY_ELEVENLABS_API_KEY":
        raise RuntimeError(
            "ELEVENLABS_API_KEY is not set. Add it to your .env file or shell environment."
        )
    return api_key


def get_elevenlabs_voice_id() -> str:
    """Return the configured ElevenLabs voice ID."""
    return os.getenv("ELEVENLABS_VOICE_ID", DEFAULT_VOICE_ID).strip() or DEFAULT_VOICE_ID


def speak_with_elevenlabs(text: str, output_path: Optional[str] = None) -> bytes:
    """Synthesize fast, energetic speech using ElevenLabs Python SDK."""
    from elevenlabs.client import ElevenLabs

    client = ElevenLabs(api_key=get_elevenlabs_api_key())
    voice_id = get_elevenlabs_voice_id()
    last_error: Optional[Exception] = None

    for model_id in ("eleven_flash_v2_5", "eleven_multilingual_v2"):
        try:
            audio_stream = client.text_to_speech.stream(
                voice_id=voice_id,
                text=text,
                model_id=model_id,
                output_format="mp3_22050_32",
                voice_settings={
                    "stability": 0.36,
                    "similarity_boost": 0.78,
                    "style": 0.45,
                    "speed": 1.16,
                    "use_speaker_boost": True,
                },
            )
            chunks = [chunk for chunk in audio_stream if chunk]
            audio_bytes = b"".join(chunks)
            if output_path:
                with open(output_path, "wb") as f:
                    f.write(audio_bytes)
            return audio_bytes
        except Exception as exc:
            last_error = exc

    raise RuntimeError(f"ElevenLabs synthesis failed: {last_error}")


def play_audio_bytes(audio_bytes: bytes) -> None:
    """Play MP3 audio bytes using the best available local player."""
    import tempfile

    with tempfile.NamedTemporaryFile(suffix=".mp3", delete=False) as tmp:
        tmp.write(audio_bytes)
        tmp_path = tmp.name

    try:
        system = platform.system().lower()
        if system == "darwin":
            subprocess.run(["afplay", tmp_path], check=False)
        elif system == "windows":
            escaped = tmp_path.replace("'", "''")
            ps_script = (
                "Add-Type -AssemblyName presentationCore;"
                "$p = New-Object System.Windows.Media.MediaPlayer;"
                f"$p.Open([uri]'{escaped}');"
                "$p.Play(); Start-Sleep -Milliseconds 300;"
                "while ($p.Position -lt $p.NaturalDuration.TimeSpan) { Start-Sleep -Milliseconds 120 }"
            )
            subprocess.run(["powershell", "-NoProfile", "-Command", ps_script], check=False)
        else:
            for player in (["mpg123", "-q"], ["ffplay", "-nodisp", "-autoexit", "-loglevel", "quiet"]):
                try:
                    subprocess.run([*player, tmp_path], check=False)
                    break
                except FileNotFoundError:
                    continue
    finally:
        try:
            os.remove(tmp_path)
        except OSError:
            pass


def safe_open_url(url: str) -> dict[str, Any]:
    """Open only http/https URLs in the user's default browser."""
    parsed = urllib.parse.urlparse(url.strip())
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("Only valid http:// or https:// URLs are allowed.")
    opened = webbrowser.open(url.strip(), new=2)
    return {"ok": bool(opened), "url": url.strip()}


def _normalize_app_key(app_name: str) -> str:
    cleaned = "".join(ch for ch in app_name.strip().lower() if ch.isalnum())
    return APP_ALIASES.get(cleaned, cleaned)


def _resolve_safe_folder(subpath: str) -> Path:
    """Resolve a folder strictly inside the user's home directory, supporting OneDrive defaults."""
    home = Path.home().resolve()
    raw = (subpath or "Desktop").strip().lstrip("/\\")
    lower = raw.lower()
    if lower in ("", ".", "home", "~"):
        return home

    special_map = {
        "desktop": "Desktop",
        "documents": "Documents",
        "docs": "Documents",
        "downloads": "Downloads",
        "pictures": "Pictures",
        "music": "Music",
        "videos": "Videos",
    }

    candidates: list[Path] = []
    if lower in special_map:
        folder_name = special_map[lower]
        candidates.append(home / folder_name)
        onedrive_env = os.getenv("OneDrive") or os.getenv("OneDriveConsumer") or os.getenv("OneDriveCommercial")
        if onedrive_env:
            candidates.append(Path(onedrive_env) / folder_name)
        candidates.append(home / "OneDrive" / folder_name)
    else:
        candidates.append(home / raw)

    for candidate in candidates:
        resolved = candidate.resolve()
        if resolved != home and home not in resolved.parents:
            continue
        if resolved.exists() and resolved.is_dir():
            return resolved

    # Validate traversal strictly before reporting not found
    fallback = (home / raw).resolve()
    if fallback != home and home not in fallback.parents:
        raise ValueError("Path must stay inside your home directory.")
    raise ValueError(f"Folder not found: {raw}")


def safe_open_app(app_name: str) -> dict[str, Any]:
    """Launch an allowlisted desktop application without shell injection."""
    key = _normalize_app_key(app_name)
    system = platform.system().lower()
    if system == "windows":
        cmd = WINDOWS_APPS.get(key)
    elif system == "darwin":
        cmd = MACOS_APPS.get(key)
    else:
        cmd = LINUX_APPS.get(key)

    if not cmd:
        supported = sorted(
            (WINDOWS_APPS if system == "windows" else MACOS_APPS if system == "darwin" else LINUX_APPS).keys()
        )
        raise ValueError(f"App '{app_name}' is not in the allowlist. Supported: {', '.join(supported)}")

    subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return {"ok": True, "app": key, "output": f"Launched {key}."}


def get_system_info() -> dict[str, Any]:
    """Return concise local machine info."""
    home = Path.home()
    disk = shutil.disk_usage(home)
    desktop_path: Optional[str] = None
    try:
        desktop_path = str(_resolve_safe_folder("Desktop"))
    except ValueError:
        desktop_path = None
    return {
        "ok": True,
        "system": platform.system(),
        "release": platform.release(),
        "machine": platform.machine(),
        "hostname": platform.node(),
        "python": platform.python_version(),
        "cpuCount": os.cpu_count() or 1,
        "diskFreeGb": round(disk.free / (1024 ** 3), 1),
        "diskTotalGb": round(disk.total / (1024 ** 3), 1),
        "home": str(home),
        "desktopPath": desktop_path,
    }


def list_home_files(subpath: str = "Desktop") -> dict[str, Any]:
    """List files strictly confined inside the user's home directory."""
    target = _resolve_safe_folder(subpath)
    entries = []
    for item in sorted(target.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower()))[:60]:
        try:
            size = item.stat().st_size if item.is_file() else None
        except OSError:
            size = None
        entries.append(
            {
                "name": item.name,
                "type": "dir" if item.is_dir() else "file",
                "sizeBytes": size,
            }
        )
    return {"ok": True, "path": str(target), "entries": entries}


def run_desktop_command(command: str, timeout_seconds: int = 180) -> dict[str, Any]:
    """Execute an approved desktop command using PowerShell (Windows) or default shell."""
    system = platform.system().lower()
    if system == "windows":
        args = ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command]
    else:
        args = ["/bin/bash", "-lc", command]

    started = time.time()
    proc = subprocess.run(
        args,
        capture_output=True,
        text=True,
        timeout=max(5, min(600, timeout_seconds)),
    )
    elapsed_ms = int((time.time() - started) * 1000)
    return {
        "ok": proc.returncode == 0,
        "exitCode": proc.returncode,
        "stdout": proc.stdout[-12000:],
        "stderr": proc.stderr[-6000:],
        "durationMs": elapsed_ms,
        "shell": "powershell" if system == "windows" else "bash",
    }


def capture_webcam_jpeg_b64(camera_index: int = 0) -> str:
    """Capture a single frame from the local webcam and encode as JPEG base64."""
    import cv2

    cap = cv2.VideoCapture(camera_index)
    if not cap.isOpened():
        raise RuntimeError("Could not open webcam.")
    try:
        for _ in range(4):
            cap.read()
        ok, frame = cap.read()
        if not ok or frame is None:
            raise RuntimeError("Failed to read frame from webcam.")
        ok_enc, buf = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 85])
        if not ok_enc:
            raise RuntimeError("Failed to encode webcam frame.")
        return base64.b64encode(buf.tobytes()).decode("ascii")
    finally:
        cap.release()


def _allowed_origin(origin: str) -> Optional[str]:
    if not origin:
        return None
    parsed = urllib.parse.urlparse(origin)
    if parsed.hostname in ("127.0.0.1", "localhost"):
        return origin
    return None


class BridgeHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:
        return

    def _send_json(self, status: int, payload: dict[str, Any]) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        origin = _allowed_origin(self.headers.get("Origin", ""))
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()
        self.wfile.write(body)

    def _check_auth(self) -> bool:
        header = self.headers.get("Authorization", "")
        expected = f"Bearer {SESSION_TOKEN}"
        return secrets.compare_digest(header, expected)

    def _read_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0"))
        if length == 0:
            return {}
        if length < 0 or length > 100_000:
            raise ValueError("Invalid request body size.")
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def do_OPTIONS(self) -> None:
        self._send_json(200, {"ok": True})

    def do_GET(self) -> None:
        if self.path == "/health":
            self._send_json(
                200,
                {
                    "ok": True,
                    "agent": "auctoritas-desktop",
                    "platform": platform.system(),
                    "voiceId": get_elevenlabs_voice_id(),
                    "elevenlabsConfigured": bool(
                        os.getenv("ELEVENLABS_API_KEY", "").strip()
                        not in ("", "MY_ELEVENLABS_API_KEY")
                    ),
                    "allowShell": ALLOW_SHELL,
                    "capabilities": [
                        "open-url",
                        "open-app",
                        "system-info",
                        "list-files",
                        *(["execute"] if ALLOW_SHELL else []),
                        "speak",
                    ],
                },
            )
            return
        self._send_json(404, {"error": "Not found"})

    def do_POST(self) -> None:
        if not self._check_auth():
            self._send_json(401, {"error": "Unauthorized. Supply the session Bearer token."})
            return

        try:
            data = self._read_json()
            if self.path == "/open-url":
                self._send_json(200, safe_open_url(str(data.get("url", ""))))
                return

            if self.path == "/open-app":
                self._send_json(200, safe_open_app(str(data.get("app", ""))))
                return

            if self.path == "/system-info":
                self._send_json(200, get_system_info())
                return

            if self.path == "/list-files":
                subpath = str(data.get("path", "Desktop") or "Desktop")
                self._send_json(200, list_home_files(subpath))
                return

            if self.path == "/execute":
                if not ALLOW_SHELL:
                    self._send_json(
                        403,
                        {"ok": False, "error": "Shell execution is disabled by CLI policy. Run: npm run pc"},
                    )
                    return
                cmd = str(data.get("command", "")).strip()
                if not cmd:
                    self._send_json(400, {"error": "Command is required."})
                    return
                timeout = int(data.get("timeoutSeconds", 180))
                print(f"[auctoritas] Executing: {cmd}")
                self._send_json(200, run_desktop_command(cmd, timeout_seconds=timeout))
                return

            if self.path == "/speak":
                text = str(data.get("text", "")).strip()
                if not text:
                    self._send_json(400, {"error": "Text is required."})
                    return
                audio = speak_with_elevenlabs(text)
                threading.Thread(target=play_audio_bytes, args=(audio,), daemon=True).start()
                self._send_json(200, {"ok": True, "bytes": len(audio)})
                return

            self._send_json(404, {"error": "Not found"})
        except subprocess.TimeoutExpired:
            self._send_json(408, {"error": "Command timed out."})
        except Exception as exc:
            self._send_json(400, {"error": str(exc)})


def listen_for_claps_loop() -> None:
    """Standalone microphone clap-wake listener using sounddevice + numpy."""
    try:
        import numpy as np
        import sounddevice as sd
    except ImportError:
        print("[auctoritas] Optional clap packages not installed — local PC bridge is still active.")
        return

    sample_rate = 16000
    block_size = 1024
    last_clap_at = 0.0
    clap_count = 0

    print("[auctoritas] Clap listener active. Clap twice to wake.")

    def audio_callback(indata: Any, frames: int, time_info: Any, status: Any) -> None:
        nonlocal last_clap_at, clap_count
        energy = float(np.sqrt(np.mean(np.square(indata))))
        peak = float(np.max(np.abs(indata)))
        now = time.time()
        if peak > 0.55 and energy > 0.08 and (now - last_clap_at) > 0.14:
            if (now - last_clap_at) < 0.75:
                clap_count += 1
            else:
                clap_count = 1
            last_clap_at = now
            if clap_count >= 2:
                clap_count = 0
                print("[auctoritas] Double clap detected — waking up.")
                try:
                    audio = speak_with_elevenlabs("Yeah—I'm here! What do you need?")
                    threading.Thread(target=play_audio_bytes, args=(audio,), daemon=True).start()
                except Exception as exc:
                    print(f"[auctoritas] Voice playback error: {exc}")

    with sd.InputStream(
        samplerate=sample_rate,
        channels=1,
        blocksize=block_size,
        callback=audio_callback,
    ):
        while True:
            time.sleep(0.25)


def main() -> None:
    parser = argparse.ArgumentParser(description="auctoritas desktop companion agent")
    parser.add_argument("--port", type=int, default=DEFAULT_BRIDGE_PORT)
    parser.add_argument("--listen", action="store_true", help="Enable standalone clap listener")
    parser.add_argument("--say", type=str, default="", help="Speak a line via ElevenLabs and exit")
    args = parser.parse_args()

    if args.say:
        audio = speak_with_elevenlabs(args.say)
        play_audio_bytes(audio)
        return

    server = ThreadingHTTPServer((DEFAULT_BRIDGE_HOST, args.port), BridgeHandler)
    print("")
    print("auctoritas desktop companion is ready.")
    print(f"Bridge URL   : http://{DEFAULT_BRIDGE_HOST}:{args.port}")
    print(f"Voice ID     : {get_elevenlabs_voice_id()}")
    if not os.getenv("AUCTORITAS_BRIDGE_TOKEN"):
        print(f"Pairing Token: {SESSION_TOKEN}")
        print("Paste the Pairing Token inside the Desktop drawer of the UI.")
    else:
        print("Auto-paired with local auctoritas CLI session.")
    print("")

    if args.listen:
        threading.Thread(target=listen_for_claps_loop, daemon=True).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[auctoritas] Shutting down.")
        server.server_close()


if __name__ == "__main__":
    sys.exit(main() or 0)
