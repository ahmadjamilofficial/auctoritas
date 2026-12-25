# auctoritas — Desktop Companion

Repository: [github.com/ahmadjamilofficial/auctoritas](https://github.com/ahmadjamilofficial/auctoritas)

The Python companion (`auctoritas_agent.py`) runs on `127.0.0.1` to execute local PC actions safely and listen for standalone claps. Everything is configured and launched from the root CLI.

## Recommended Setup (via CLI)

From the repository root:

```bash
npm run setup      # Configures model, voice ID, PC access, .venv & auto-start
npm run auctoritas # Launches web UI + auto-paired Python companion
npm run pc         # Reconfigure bridge enabled/port/shell permissions anytime
npm run pc -- status
npm run pc -- sysinfo
npm run pc -- open vscode
npm run pc -- files Desktop
```

## Standalone Manual Launch

```bash
pip install -r requirements.txt
python auctoritas_agent.py --listen --port 8765
```

Set `AUCTORITAS_ALLOW_SHELL=0` to disable `/execute` while keeping app launching, URL tabs, system info, and home-directory file listing active.

## Bridge Endpoints (`127.0.0.1:<port>`)

- `GET  /health` — Bridge status, `allowShell`, and active capabilities
- `POST /open-url` — Open validated `http://` or `https://` URLs
- `POST /open-app` — Launch allowlisted desktop apps (argv-only, no shell string concatenation)
- `POST /system-info` — Return OS, CPU, disk, and Python overview
- `POST /list-files` — List folders/files confined inside `Path.home().resolve()`
- `POST /execute` — Run user-confirmed PowerShell/bash commands (honors `AUCTORITAS_ALLOW_SHELL`)
- `POST /speak` — Play speech locally via ElevenLabs (`ELEVENLABS_API_KEY` from `desktop/.env`)

## Windows Auto-Start

```powershell
powershell -ExecutionPolicy Bypass -File .\install_autostart.ps1
```

Creates `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\auctoritas.lnk` launching `auctoritas_agent.py --listen`.
