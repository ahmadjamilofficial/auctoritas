# auctoritas

A minimal, voice-first desktop AI assistant combining a **React + Vite + Express** orb interface with a **Python** local companion and a **unified interactive CLI** that manages model selection, model IDs, voice IDs, API keys, and local PC access permissions.

**Repository:** [github.com/ahmadjamilofficial/auctoritas](https://github.com/ahmadjamilofficial/auctoritas)

[Quickstart](#quickstart) · [CLI Reference](#cli-reference) · [Architecture](#architecture) · [Models & Providers](#models--providers) · [PC Access](#pc-access) · [Voice & Vision](#voice--vision) · [API Reference](#api-reference) · [Security](#security) · [Troubleshooting](#troubleshooting)

---

## Overview

`auctoritas` separates **control** from **presence**:

- **The CLI (`bin/auctoritas.mjs`)** handles everything configurable — AI provider, preset or custom model ID, ElevenLabs voice ID, API keys, local server URLs, PC bridge enable/disable toggle, port, shell execution permission, Python environment installation, and startup launch.
- **The web interface** stays ultra-minimal — a pure white-and-orange canvas featuring a physics-driven speaking orb, clap-to-wake detection, continuous hands-free dialogue, webcam vision, and a single **Pilot & Memory** drawer to review and confirm desktop actions.
- **The Python companion (`desktop/auctoritas_agent.py`)** runs locally on `127.0.0.1` and pairs automatically with the Express server using a fresh per-run token so there are no browser config panels or manual tokens to copy-paste.

The default model is **`openai/gpt-oss-120b`**. You can also run **100% locally** with **Ollama** or **LM Studio** or switch to **Gemini**, **OpenRouter**, **OpenAI**, or **Claude** directly from the CLI.

---

## Quickstart

### Prerequisites

- **Node.js** 18+ and **npm**
- **Python** 3.10+ *(required for local PC actions, app launching, and standalone clap wake)*
- **Chromium browser** (Chrome or Edge) recommended for Web Speech API voice transcription
- Optional: an **ElevenLabs API key** with **`text_to_speech`** enabled *(browser speech synthesis is used automatically if omitted)*

### 1. Clone the repository

```bash
git clone https://github.com/ahmadjamilofficial/auctoritas.git
cd auctoritas
npm install
```

### 2. Run the interactive CLI setup

```bash
npm run setup
```

The setup wizard walks you through:

1. **AI Provider** — pick **Default** (`openai/gpt-oss-120b`), Ollama, LM Studio, Gemini, OpenRouter, OpenAI, or Claude.
2. **Model ID** — choose a preset model or enter **any custom model ID**.
3. **Credentials / local URL** — enter the provider API key (cloud) or confirm the loopback URL (Ollama / LM Studio).
4. **Voice ID & key** — optionally enter your ElevenLabs API key and voice ID (defaults to premade **Liam** — `TX3LPaxmHKxFdv7VOQHJ`).
5. **PC Access** — enable or disable the local Python bridge, choose the bridge port (default `8765`), allow or block user-confirmed shell commands, install `desktop/.venv` + `requirements.txt`, and (on Windows) optionally enable sign-in auto-start.
6. **Launch** — saves `.env` and `desktop/.env` with owner-only permissions (`0600`) and immediately turns **auctoritas** on at `http://localhost:3000`.

### 3. Launch anytime after setup

```bash
npm run auctoritas
```

---

## CLI Reference

Every configuration option lives in the CLI (`bin/auctoritas.mjs`). All npm scripts wrap it directly, or you can invoke `node bin/auctoritas.mjs <command>` (or install globally via `npm link` to run `auctoritas <command>`).

| Command | npm Script | Description |
| :--- | :--- | :--- |
| `auctoritas setup` | `npm run setup` | Full interactive wizard: provider, model ID, voice ID, API keys, PC access, venv setup, and launch |
| `auctoritas start` | `npm run auctoritas` | Starts the auto-paired Python companion (if enabled) and the Express/Vite interface, then opens the browser |
| `auctoritas model` | `npm run model` | Switch AI provider, choose a preset model, or enter a custom model ID and update credentials / local URL |
| `auctoritas voice` | `npm run voice` | Change the ElevenLabs voice ID and optional API key (syncs both `.env` and `desktop/.env`) |
| `auctoritas pc` | `npm run pc` | Reconfigure PC access interactively (enable/disable bridge, port, shell permission, Python venv, Windows auto-start) |
| `auctoritas pc status` | `npm run pc -- status` | Display PC bridge enabled flag, port, shell policy, and Python `.venv` status |
| `auctoritas pc sysinfo` | `npm run pc -- sysinfo` | Print OS, hostname, CPU cores, free/total memory, and home path directly in the terminal |
| `auctoritas pc files [folder]` | `npm run pc -- files Desktop` | List entries inside a folder under your home directory (default: `Desktop`) |
| `auctoritas pc open <app>` | `npm run pc -- open vscode` | Launch an allowlisted desktop application from the terminal |
| `auctoritas config` | `npm run config` | Print active non-secret configuration (provider, model ID, voice ID, PC policy, key-configured booleans) |
| `auctoritas help` | `node bin/auctoritas.mjs help` | Print complete CLI usage and command list |

### Common CLI workflows

**Switch to a custom model ID:**
```bash
npm run model
# Select provider -> choose "c" -> enter e.g. qwen2.5:14b or openai/gpt-oss-120b
```

**Change the speaking voice ID:**
```bash
npm run voice
# Enter a new voice ID (or press Enter to keep TX3LPaxmHKxFdv7VOQHJ)
```

**Disable shell command execution while keeping app/tab/file tools active:**
```bash
npm run pc
# Enable bridge? Y -> Allow user-confirmed shell commands? n
```

**Inspect active config without revealing any keys:**
```bash
npm run config
```

**Optional global `auctoritas` command:**
```bash
npm link
auctoritas start
auctoritas model
auctoritas pc sysinfo
```

---

## Architecture

```text
┌──────────────────────────────────────────────────────────────────────┐
│  Unified CLI  (bin/auctoritas.mjs)                                   │
│  ├── setup / model / voice / pc / config                             │
│  ├── Writes .env + desktop/.env (mode 0600)                          │
│  └── Generates fresh AUCTORITAS_BRIDGE_TOKEN per run                 │
└──────────────┬────────────────────────────────────────┬──────────────┘
               │                                        │
               ▼                                        ▼
┌─────────────────────────────────┐      ┌─────────────────────────────┐
│  Minimal Web UI (React + Vite)  │      │  Python Companion           │
│  ├── JigglyOrb (Web Audio FFT)  │      │  (127.0.0.1:<port>)         │
│  ├── Clap-to-wake detector      │      │  ├── GET  /health           │
│  ├── Continuous voice loop      │      │  ├── POST /open-app         │
│  ├── Webcam snapshot capture    │      │  ├── POST /open-url         │
│  └── Pilot & Memory drawer      │      │  ├── POST /system-info      │
└──────────────┬──────────────────┘      │  ├── POST /list-files       │
               │ /api/* (no keys,        │  ├── POST /execute*         │
               │ no config overrides)    │  └── POST /speak            │
               ▼                         └──────────────▲──────────────┘
┌─────────────────────────────────┐                     │
│  Express Server (port 3000)     │─────────────────────┘
│  ├── Reads DEFAULT_PROVIDER &   │  Auto-paired /api/pc/* proxy
│  │   DEFAULT_MODEL from .env    │  (Bearer token server-side only;
│  ├── POST /api/assistant        │   *enforces AUCTORITAS_ALLOW_SHELL)
│  ├── POST /api/tts              │
│  └── GET  /api/health           │
└──────────────┬──────────────────┘
               ▼
Default engine (openai/gpt-oss-120b), Ollama / LM Studio (loopback),
Gemini, OpenRouter, OpenAI, Claude, and ElevenLabs TTS API
```

---

## Models & Providers

Configure any provider and model ID via `npm run setup` or `npm run model`. Custom model IDs are supported for every provider.

| Provider ID | Label | Mode | Preset Model IDs | Vision |
| :--- | :--- | :--- | :--- | :--- |
| `default` | **Default** | Cloud | `openai/gpt-oss-120b` *(default)*, `llama-3.3-70b-versatile`, `llama-3.1-8b-instant` | Automatic fallback when camera is active & configured |
| `ollama` | **Ollama** | Local (`http://127.0.0.1:11434`) | `llama3.2`, `qwen2.5:7b`, `gemma3:4b`, `deepseek-r1:8b`, `llava` | Model-dependent |
| `lmstudio` | **LM Studio** | Local (`http://127.0.0.1:1234`) | `local-model` *(uses active loaded model)* | Model-dependent |
| `gemini` | **Gemini** | Cloud | `gemini-3.5-flash-lite`, `gemini-helium`, `gemini-4-hydrogen` | Yes |
| `openrouter` | **OpenRouter** | Cloud | `openai/gpt-oss-120b`, `meta-llama/llama-3.3-70b-instruct:free`, `google/gemma-3-27b-it:free`, `openai/gpt-4o-mini` | Model-dependent |
| `openai` | **OpenAI** | Cloud | `gpt-4o-mini`, `gpt-4o` | Yes |
| `anthropic` | **Claude** | Cloud | `claude-sonnet-4-20250514`, `claude-3-5-haiku-20241022` | Yes |

### Running 100% locally (zero API keys)

```bash
# Example with Ollama
ollama pull llama3.2
ollama serve

# Select Ollama in the CLI and start
npm run model
npm run auctoritas
```

All local model calls are routed through Express strictly to loopback addresses (`127.0.0.1` / `localhost`).

---

## PC Access

PC access is completely controlled from the CLI (`npm run pc`) and executed by `desktop/auctoritas_agent.py`.

### Capabilities & safety boundaries

| Action | Trigger / Route | Security Enforcement |
| :--- | :--- | :--- |
| **Open desktop app** | `POST /api/pc/open-app` or `npm run pc -- open <app>` | Allowlisted cross-platform apps (`chrome`, `edge`, `firefox`, `safari`, `vscode`, `notepad`, `calculator`, `explorer`, `finder`, `terminal`, `powershell`, `cmd`, `settings`, `spotify`, `discord`) launched via argv arrays — no shell string concatenation |
| **Open web tab** | `POST /api/pc/open-url` | Permits only `http://` and `https://` URLs |
| **System overview** | `POST /api/pc/system-info` or `npm run pc -- sysinfo` | Read-only OS, release, architecture, hostname, CPU cores, disk space, and Python version |
| **List files** | `POST /api/pc/list-files` or `npm run pc -- files [folder]` | Strictly confined inside `Path.home().resolve()`; path traversal outside home is rejected |
| **Execute shell command** | `POST /api/pc/execute` | Enforces CLI `AUCTORITAS_ALLOW_SHELL=1` policy on **both** Express and Python, requires user click confirmation in **Pilot**, and applies timeout limits |
| **Standalone voice playback** | `POST /speak` (bridge local) | Synthesizes audio via ElevenLabs using `ELEVENLABS_API_KEY` from `desktop/.env` |

### Standalone desktop agent (optional)

If you want the Python companion running independently (e.g., on Windows boot before opening a browser):

```bash
cd desktop
python -m venv .venv
source .venv/bin/activate     # Windows PowerShell: .\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python auctoritas_agent.py --listen --port 8765
```

Test standalone ElevenLabs voice playback:

```bash
python auctoritas_agent.py --say "auctoritas is online and ready."
```

### Windows sign-in auto-start

From PowerShell in the repo root (or selected automatically during `npm run setup`):

```powershell
powershell -ExecutionPolicy Bypass -File .\desktop\install_autostart.ps1
```

Creates `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\auctoritas.lnk` launching `auctoritas_agent.py --listen`. Delete that shortcut to disable auto-start.

---

## Voice & Vision

### Hands-free interaction

| Action | Trigger |
| :--- | :--- |
| Talk or interrupt speech | Click the orb or press **Space** |
| Clap-to-wake | Toggle **Clap wake** (persisted in browser `localStorage`) |
| Pause continuous conversation | Say *"stop"*, *"sleep"*, *"stand down"*, or *"quiet"* |
| Visual inspection | Toggle **Camera**, show an object, and ask what is placed there |
| Persistent memory | Say *"Remember that..."* (view/remove entries in **Pilot**) |
| Execute PC tasks | Ask to open apps, open tabs, inspect system info, list files, or install packages — then review and click **Launch / Open / Inspect / List / Run / Run all** in **Pilot** |

### Voice defaults

- **Voice ID:** `TX3LPaxmHKxFdv7VOQHJ` (premade **Liam** — energetic, works on both free and paid ElevenLabs plans)
- **Model & format:** `eleven_flash_v2_5`, `mp3_22050_32` query parameter, `speed: 1.16`
- **Fallback:** If `ELEVENLABS_API_KEY` is omitted or temporarily unavailable, playback falls back silently to browser speech synthesis with orb animation intact.

---

## Environment Reference

`.env` and `desktop/.env` are generated automatically by `npm run setup` with mode `0600`. See `.env.example` for the full template.

| Variable | Managed By | Default | Description |
| :--- | :--- | :--- | :--- |
| `DEFAULT_PROVIDER` | `npm run model` | `default` | Active provider ID (`default`, `ollama`, `lmstudio`, `gemini`, `openrouter`, `openai`, `anthropic`) |
| `DEFAULT_MODEL` | `npm run model` | `openai/gpt-oss-120b` | Active model ID (preset or custom) |
| `ELEVENLABS_API_KEY` | `npm run voice` | — | ElevenLabs API key (`text_to_speech` permission) |
| `ELEVENLABS_VOICE_ID` | `npm run voice` | `TX3LPaxmHKxFdv7VOQHJ` | Active ElevenLabs voice ID |
| `AUCTORITAS_PC_ENABLED` | `npm run pc` | `1` | `1` launches and auto-pairs the Python PC companion; `0` disables it |
| `AUCTORITAS_BRIDGE_PORT` | `npm run pc` | `8765` | Loopback port for `auctoritas_agent.py` |
| `AUCTORITAS_ALLOW_SHELL` | `npm run pc` | `1` | `1` allows user-confirmed `/execute` commands; `0` blocks shell execution while keeping safe actions active |
| `OLLAMA_BASE_URL` | `npm run model` | `http://127.0.0.1:11434` | Loopback Ollama endpoint |
| `LMSTUDIO_BASE_URL` | `npm run model` | `http://127.0.0.1:1234` | Loopback LM Studio endpoint |
| `GEMINI_API_KEY` | `npm run model` | — | Optional Gemini API key |
| `OPENAI_API_KEY` | `npm run model` | — | Optional OpenAI API key |
| `OPENROUTER_API_KEY` | `npm run model` | — | Optional OpenRouter API key |
| `ANTHROPIC_API_KEY` | `npm run model` | — | Optional Anthropic API key |
| `PORT` | Server | `3000` | Express/Vite listening port |
| `APP_URL` | Server | `http://localhost:3000` | Application URL |

*Note: `AUCTORITAS_BRIDGE_TOKEN` is generated freshly in memory by `bin/auctoritas.mjs` on every `start` and is never written to disk or sent to the browser.*

---

## Dynamic Tool Factory

Auctoritas can propose reusable tools from natural-language requests. The assistant returns a declarative tool proposal; the user reviews the name, purpose and steps in **Pilot**, then explicitly approves saving it. Saved tools are stored locally in `~/.auctoritas/tools.json` with owner-only file permissions.

The initial tool runtime composes a growing library of fixed, typed primitives:
- `open_url` — open a validated HTTP(S) URL in the paired desktop.
- `open_app` — launch an explicitly allowlisted desktop application.
- `system_info` — inspect basic local system information.
- `list_files` — list a relative folder under the user's home directory.

Pilot discovers the capabilities exposed by the paired desktop bridge and displays their live availability. Proposed workflows are checked through `POST /api/tools/validate` against the same server-side schema used for saving. This is structural validation, not a claim that external applications or websites have been integration-tested. Saving still requires an explicit user action, and execution remains a separate **Run** action.

Each tool is limited to 8 steps and the local registry currently supports up to 250 saved tools. Tools never contain generated executable code. Saving a tool does not run it; each invocation requires a separate click in Pilot. Tool management endpoints are restricted to loopback requests. The runtime does not grant arbitrary shell access, unrestricted network access, credential access, destructive file operations, or permission escalation.

To create one, ask Auctoritas something like: "Create a reusable tool that opens the official Python documentation and lists my Documents folder." Review the proposed steps in Pilot and choose **Approve & save tool**. Later, choose **Run** beside the saved tool.

New primitives should be added as reviewed, typed adapters with explicit permission checks, input validation, timeouts, output limits and tests. Do not turn the tool factory into an unrestricted code-execution system.

## API Reference

| Endpoint | Method | Description |
| :--- | :--- | :--- |
| `/api/health` | `GET` | Non-secret status including `activeProvider`, `activeModel`, `voiceId`, `pcBridgeAvailable`, and `allowShell` |
| `/api/providers` | `GET` | Catalog of supported providers with boolean `configured` status |
| `/api/tools/capabilities` | `GET` | Discover typed capabilities available from the paired local bridge (loopback only) |
| `/api/tools/validate` | `POST` | Validate a declarative proposal without saving or executing it (loopback only) |
| `/api/tools` | `GET/POST` | List locally saved tools or explicitly save a validated declarative tool proposal (loopback only) |\n| `/api/tools/:id/run` | `POST` | Run a saved tool after an explicit user action in Pilot (loopback only) |\n| `/api/assistant` | `POST` | Sends `{ message, imageDataUrl?, history?, memories? }` using the CLI-configured server model and returns `{ reply, actionPlan, memoryToSave, sources, provider }` |
| `/api/tts` | `POST` | Proxies `{ text }` to ElevenLabs streaming TTS (`output_format=mp3_22050_32`) and returns `audio/mpeg` |
| `/api/pc/status` | `GET` | Probes the auto-paired local Python companion bridge |
| `/api/pc/open-url` | `POST` | Opens a validated `http://` or `https://` URL |
| `/api/pc/open-app` | `POST` | Launches an allowlisted desktop application |
| `/api/pc/system-info` | `POST` | Returns local OS, CPU, disk, and Python summary |
| `/api/pc/list-files` | `POST` | Lists entries confined to the user's home directory |
| `/api/pc/execute` | `POST` | Executes a user-confirmed PowerShell/bash command (blocked with `403` when `AUCTORITAS_ALLOW_SHELL=0`) |
| `/api/desktop-files` | `GET` | Lists downloadable companion files in `desktop/` |
| `/api/desktop-files/:filename` | `GET` | Serves an allowlisted file from `desktop/` |

---

## Project Structure

```text
auctoritas/
├── .env.example                 # Environment template (no secrets)
├── bin/
│   └── auctoritas.mjs           # Unified interactive CLI (setup, start, model, voice, pc, config)
├── desktop/
│   ├── auctoritas_agent.py      # Local Python PC companion & standalone clap listener
│   ├── install_autostart.ps1    # Windows Startup shortcut installer
│   ├── requirements.txt         # Python dependencies
│   └── README.md                # Companion-specific quick notes
├── src/
│   ├── App.tsx                  # Minimal orb canvas, clap wake, voice loop, Pilot & Memory drawer
│   ├── index.css                # Pure white & orange Tailwind v4 theme
│   ├── main.tsx                 # React entry point
│   ├── types.ts                 # Shared TypeScript interfaces
│   ├── components/
│   │   └── JigglyOrb.tsx        # Physics-driven Canvas 2D speaking orb
│   └── data/
│       └── models.ts            # System prompt, provider metadata, tag parser, URL validator
├── index.html                   # HTML entry point and web fonts
├── metadata.json                # App metadata and camera/mic permissions
├── package.json                 # npm scripts and bin entry
├── server.ts                    # Express + Vite server, model routing, /api/pc/* proxy
└── vite.config.ts               # Vite + React + Tailwind v4 config
```

---

## Security

- **Zero browser secrets or config exposure:** Model credentials, custom local URLs, voice keys, and PC pairing tokens stay strictly server-side or in owner-only (`0600`) local `.env` files managed by the CLI.
- **Per-session auto-pairing:** `bin/auctoritas.mjs` creates a cryptographically random `AUCTORITAS_BRIDGE_TOKEN` shared strictly between Express and `auctoritas_agent.py` over `127.0.0.1`.
- **Loopback enforcement:** Local model calls (Ollama / LM Studio), the PC bridge server, and `/api/pc/*` proxy calls validate `127.0.0.1` / `localhost` URLs exclusively.
- **Explicit policy & allowlists:** Shell execution is gated by `AUCTORITAS_ALLOW_SHELL` on both Express and Python plus explicit user confirmation in **Pilot**. App launching uses argv allowlists, file listing stays inside `Path.home().resolve()`, and URLs allow only `http://` / `https://`.

---

## Troubleshooting

| Symptom | Resolution |
| :--- | :--- |
| Browser speech plays instead of ElevenLabs | Run `npm run voice`, verify your key has `text_to_speech` enabled, and restart with `npm run auctoritas` |
| `402` error on a custom ElevenLabs voice ID | Free ElevenLabs tiers restrict community/library voices via API; use premade voice `TX3LPaxmHKxFdv7VOQHJ` (Liam) |
| Shell command returns `403` disabled | Enable shell execution via `npm run pc` and restart with `npm run auctoritas` |
| PC actions say bridge unavailable | Make sure PC bridge is enabled (`npm run pc -- status`), Python 3.10+ is installed, and launch using `npm run auctoritas` |
| Local Ollama model not responding | Ensure `ollama serve` is running, the model is pulled (`ollama pull <id>`), and `OLLAMA_BASE_URL` matches via `npm run model` |
| Microphone or camera denied | Access the UI via `http://localhost:3000` (secure context) and grant browser media permissions |
| Voice recognition does not trigger | Use Chrome or Edge for Web Speech API support, or type in the bottom prompt bar |

---

## License

Licensed under the Apache License, Version 2.0. See source file SPDX headers for details.
