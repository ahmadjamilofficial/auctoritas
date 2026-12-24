# auctoritas

A minimal, voice-first desktop AI assistant combining a **React + Vite + Express** interface with a **Python** local companion for hands-free clap activation, real-time speech synthesis, webcam vision, multi-provider model routing, and authenticated PC task execution.

[Quickstart](#quickstart) · [Architecture](#architecture) · [Model Providers](#model-providers) · [Desktop Companion](#desktop-companion) · [API Reference](#api-reference) · [Security](#security)

---

## Overview

`auctoritas` is built around a quiet, pure white-and-orange interface anchored by a physics-driven speaking orb. It listens for sharp claps or voice triggers, holds continuous back-and-forth conversations with persistent browser memory, inspects webcam frames on demand, and plans structured desktop tasks (**Pilot Mode**) that execute locally through an authenticated Python bridge.

The assistant is **provider-agnostic**: run it with cloud models (Gemini, OpenRouter, OpenAI, Groq, Claude) or 100% locally with **Ollama** or **LM Studio** — no single AI vendor is required.

### Key Capabilities

| Capability | Description |
| :--- | :--- |
| **Dynamic speaking orb** | High-DPI Canvas 2D spring-mass ring driven by live Web Audio FFT bins and clap impulse waves |
| **Clap-to-wake & continuous dialogue** | Microphone transient detector with a pre-warmed wake clip, automatic re-listening, and Spacebar/tap interruption |
| **Fast natural voice** | Server-side ElevenLabs proxy (`eleven_flash_v2_5`, `mp3_22050_32`, `1.16x` pacing) defaulting to premade voice **Liam** (`TX3LPaxmHKxFdv7VOQHJ`) |
| **Multi-provider model engine** | Switch seamlessly across cloud APIs and local loopback servers with custom model IDs and live local model detection |
| **Webcam vision** | Captures on-demand snapshots when the camera is toggled on and routes them to vision-capable models |
| **Pilot Mode & memory** | Generates step-by-step PowerShell/bash/browser plans with spoken commentary and retains `"Remember that..."` facts in `localStorage` |
| **Local desktop bridge** | Standalone Python agent (`127.0.0.1:8765`) for opening URLs, executing user-confirmed commands, and running on Windows startup |

---

## Architecture

```text
┌──────────────────────────────────────────────────────────────────────┐
│  Browser UI  (React 19 · Vite · Tailwind CSS v4)                     │
│  ├── JigglyOrb (Web Audio AnalyserNode -> coupled radial springs)    │
│  ├── Clap detector & Web Speech API continuous conversation loop     │
│  ├── Webcam capture & localStorage memory / model preferences        │
│  └── Drawers: Models · Pilot & Memory · Desktop                      │
└───────────┬──────────────────────────┬───────────────────┬───────────┘
            │                          │                   │
            │ HTTP (/api/*)            │ Loopback only     │ Bearer token
            ▼                          ▼                   ▼
┌───────────────────────────┐  ┌────────────────┐  ┌───────────────────┐
│  Express Server (port 3000)  │ Local Models   │  │ Python Companion  │
│  ├── POST /api/assistant  │  │ (Ollama /      │  │ (127.0.0.1:8765)  │
│  ├── POST /api/tts        │  │  LM Studio)    │  │ ├── /health       │
│  ├── GET  /api/providers  │  │ No API key     │  │ ├── /open-url     │
│  ├── GET  /api/health     │  └────────────────┘  │ ├── /execute      │
│  └── GET  /api/desktop-   │                      │ └── /speak        │
│           files/:name     │                      └───────────────────┘
└─────┬─────────────────┬───┘
      │                 │
      ▼                 ▼
Cloud LLM APIs     ElevenLabs TTS API
(Gemini, OpenAI,   (xi-api-key header,
 OpenRouter, Groq,  mp3_22050_32 stream)
 Anthropic)
```

---

## Model Providers

Select any provider inside the **Models** drawer. Selection persists across reloads in `localStorage`.

| Provider | Mode | Environment Variable | Preset Models | Vision |
| :--- | :--- | :--- | :--- | :--- |
| **Gemini** | Cloud | `GEMINI_API_KEY` | `gemini-3.5-flash-lite` (default), `gemini-helium`, `gemini-4-hydrogen` | Yes |
| **Ollama** | Local | None (`http://127.0.0.1:11434`) | `llama3.2`, `qwen2.5:7b`, `gemma3:4b`, `deepseek-r1:8b`, `llava` + auto-detect | Model-dependent |
| **LM Studio** | Local | None (`http://127.0.0.1:1234`) | Loaded local model + auto-detect | Model-dependent |
| **OpenRouter** | Cloud | `OPENROUTER_API_KEY` | `meta-llama/llama-3.3-70b-instruct:free`, `google/gemma-3-27b-it:free`, `openai/gpt-4o-mini`, `anthropic/claude-3.5-sonnet` | Model-dependent |
| **OpenAI** | Cloud | `OPENAI_API_KEY` | `gpt-4o-mini`, `gpt-4o` | Yes |
| **Groq** | Cloud | `GROQ_API_KEY` | `llama-3.3-70b-versatile`, `llama-3.1-8b-instant` | No |
| **Claude** | Cloud | `ANTHROPIC_API_KEY` | `claude-sonnet-4-20250514`, `claude-3-5-haiku-20241022` | Yes |

Custom model IDs can be entered for any provider directly in the **Models** drawer.

---

## Quickstart

### Prerequisites

- **Node.js** 18+ and **npm**
- **Python** 3.10+ *(optional — required only for the desktop companion and PC task execution)*
- **Chromium browser** (Chrome or Edge) recommended for Web Speech API voice recognition
- An **ElevenLabs API key** with the **`text_to_speech`** permission enabled *(optional — browser speech synthesis is used if omitted)*
- Either a cloud LLM key **or** a local **Ollama** / **LM Studio** server

### 1. Clone and install dependencies

```bash
git clone https://github.com/Ahmadjamilofficial/auctoritas.git
cd auctoritas
npm install
```

### 2. Configure environment variables

```bash
# macOS / Linux
cp .env.example .env

# Windows (PowerShell)
Copy-Item .env.example .env
```

Set only the variables for the services you use:

```env
ELEVENLABS_API_KEY="your_elevenlabs_api_key"
ELEVENLABS_VOICE_ID="TX3LPaxmHKxFdv7VOQHJ"
APP_URL="http://localhost:3000"

# Configure one or more cloud providers (not required for Ollama / LM Studio):
GEMINI_API_KEY="your_gemini_api_key"
OPENAI_API_KEY="your_openai_api_key"
OPENROUTER_API_KEY="your_openrouter_api_key"
GROQ_API_KEY="your_groq_api_key"
ANTHROPIC_API_KEY="your_anthropic_api_key"
```

### 3. Start the development server

```bash
npm run dev
```

Open **`http://localhost:3000`**.

### Using local models (zero AI API keys)

```bash
# Example with Ollama
ollama pull llama3.2
ollama serve
```

Then open **Models** in the UI, select **Ollama** (or **LM Studio**), and click **Detect models**.

---

## Desktop Companion

The Python companion (`desktop/auctoritas_agent.py`) runs on your PC to enable authenticated URL opening, PowerShell/bash command execution from **Pilot Mode**, standalone microphone clap detection, and optional auto-start on Windows sign-in.

### Setup and run

```bash
cd desktop
python -m venv .venv

# Windows (PowerShell)
.\.venv\Scripts\Activate.ps1

# macOS / Linux
source .venv/bin/activate

pip install -r requirements.txt
```

Create `desktop/.env` (only ElevenLabs credentials are used by the Python companion):

```env
ELEVENLABS_API_KEY="your_elevenlabs_api_key"
ELEVENLABS_VOICE_ID="TX3LPaxmHKxFdv7VOQHJ"
```

Launch the bridge with clap-to-wake enabled:

```bash
python auctoritas_agent.py --listen
```

The terminal outputs a fresh session pairing token:

```text
auctoritas desktop companion is ready.
Bridge URL   : http://127.0.0.1:8765
Voice ID     : TX3LPaxmHKxFdv7VOQHJ
Pairing Token: <session-token>
```

Open the **Desktop** drawer in the web UI, confirm `http://127.0.0.1:8765`, paste the **Pairing Token**, and click **Connect bridge**.

### Test standalone voice playback

```bash
python auctoritas_agent.py --say "auctoritas is online and ready."
```

### Auto-start on Windows boot

From PowerShell inside `desktop/`:

```powershell
powershell -ExecutionPolicy Bypass -File .\install_autostart.ps1
```

This creates `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\auctoritas.lnk` launching `auctoritas_agent.py --listen` at sign-in. Delete that shortcut to disable auto-start.

---

## Usage

| Interaction | Trigger |
| :--- | :--- |
| Talk or interrupt speech | Click the orb or press **Space** |
| Hands-free clap activation | Enable **Clap wake** (persisted across reloads) |
| Pause continuous conversation | Say *"stop"*, *"sleep"*, *"stand down"*, or *"quiet"* |
| Visual inspection | Enable **Camera**, show an object, and ask what is placed there |
| Persistent memory | Say *"Remember that..."* (manage entries in **Pilot**) |
| Autonomous task plan | Say *"Pilot mode: search and install PyTorch"*, then review and run steps in **Pilot** |
| Switch AI model | Open **Models**, select a cloud or local provider, and pick or enter a model ID |

---

## Configuration Reference

| Variable | Scope | Default | Description |
| :--- | :--- | :--- | :--- |
| `ELEVENLABS_API_KEY` | Server & `desktop/` | — | ElevenLabs API key (requires `text_to_speech` permission) |
| `ELEVENLABS_VOICE_ID` | Server & `desktop/` | `TX3LPaxmHKxFdv7VOQHJ` | Voice ID used for synthesis (defaults to premade **Liam**) |
| `GEMINI_API_KEY` | Server | — | Gemini API key for `@google/genai` Interactions API |
| `OPENAI_API_KEY` | Server | — | Optional OpenAI API key |
| `OPENROUTER_API_KEY` | Server | — | Optional OpenRouter API key |
| `GROQ_API_KEY` | Server | — | Optional Groq API key |
| `ANTHROPIC_API_KEY` | Server | — | Optional Anthropic API key |
| `OLLAMA_BASE_URL` | Server (optional) | `http://127.0.0.1:11434` | Reference Ollama endpoint for local development |
| `PORT` | Server | `3000` | HTTP server listening port |
| `APP_URL` | Server | `http://localhost:3000` | Public or local application URL |

---

## API Reference

| Endpoint | Method | Description |
| :--- | :--- | :--- |
| `/api/health` | `GET` | Returns server status, active voice metadata, and boolean configuration flags |
| `/api/providers` | `GET` | Lists supported cloud and local providers with configuration status (no key values) |
| `/api/assistant` | `POST` | Dispatches `{ message, imageDataUrl?, history?, memories?, provider?, model? }` to the selected cloud provider and returns `{ reply, actionPlan, memoryToSave, sources, provider }` |
| `/api/tts` | `POST` | Proxies `{ text }` to ElevenLabs streaming TTS (`output_format=mp3_22050_32`) and returns `audio/mpeg` |
| `/api/desktop-files` | `GET` | Lists downloadable files inside `desktop/` |
| `/api/desktop-files/:filename` | `GET` | Serves an allowlisted file from `desktop/` as an attachment |

---

## Scripts

```bash
npm run dev      # Start Express + Vite dev server on http://localhost:3000
npm run build    # Build production client bundle into dist/
npm start        # Run server.ts (set NODE_ENV=production to serve dist/)
npm run lint     # Type-check with tsc --noEmit
npm run clean    # Remove dist/ and compiled server artifacts
```

---

## Project Structure

```text
.
├── .env.example                 # Environment variable template (no secrets)
├── index.html                   # HTML entry point and web font imports
├── metadata.json                # Application metadata and camera/mic permissions
├── package.json                 # Node scripts and dependencies
├── server.ts                    # Express + Vite server and multi-provider API routes
├── vite.config.ts               # Vite + React + Tailwind v4 configuration
├── src/
│   ├── App.tsx                  # Main canvas, clap detector, voice loop, drawers
│   ├── index.css                # Pure white & orange Tailwind v4 theme
│   ├── main.tsx                 # React root bootstrap
│   ├── types.ts                 # Shared TypeScript interfaces
│   ├── components/
│   │   ├── JigglyOrb.tsx        # Physics-driven Canvas 2D speaking orb
│   │   └── ModelsDrawer.tsx     # Cloud/local provider selector & model detector
│   └── data/
│       └── models.ts            # Provider catalog, system prompt, tag parser, URL validator
└── desktop/
    ├── auctoritas_agent.py      # Local Python desktop bridge & standalone clap listener
    ├── install_autostart.ps1    # Windows Startup shortcut installer
    ├── requirements.txt         # Python dependencies
    └── README.md                # Companion-specific quick notes
```

---

## Security

- **Server-side secret isolation:** Cloud API keys (`GEMINI_API_KEY`, `ELEVENLABS_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `GROQ_API_KEY`, `ANTHROPIC_API_KEY`) are read exclusively from environment variables on the server and never bundled into client assets or exposed in UI inputs.
- **Loopback-only local model calls:** Browser requests to Ollama and LM Studio enforce `http://` or `https://` URLs targeting `127.0.0.1` or `localhost` only.
- **Authenticated PC execution:** `auctoritas_agent.py` binds exclusively to `127.0.0.1`, restricts CORS to localhost origins, and requires a per-session random `Bearer` pairing token held only in browser memory. Every command requires explicit user confirmation in the **Pilot** drawer.
- **Validated file & URL handling:** `/api/desktop-files/:filename` serves strictly from an explicit allowlist, and `/open-url` permits only `http:` and `https:` schemes.

---

## Troubleshooting

| Symptom | Resolution |
| :--- | :--- |
| Browser speech plays instead of ElevenLabs | Confirm `ELEVENLABS_API_KEY` is set in `.env` with the `text_to_speech` permission enabled, then restart the server |
| `402` error on a custom ElevenLabs voice ID | Free ElevenLabs plans restrict community/library voices via API; use premade voice `TX3LPaxmHKxFdv7VOQHJ` (Liam) or upgrade the ElevenLabs plan |
| Ollama **Detect models** fails | Ensure `ollama serve` is running locally; if calling from a non-localhost origin, set `OLLAMA_ORIGINS` before starting Ollama |
| Microphone or camera permission denied | Open the app via `http://localhost:3000` (secure context) and grant browser media permissions |
| Voice transcription does not trigger | Use Chrome or Edge for Web Speech API support, or use the bottom text input bar |
| Local bridge shows *Not reachable* | Confirm `python auctoritas_agent.py --listen` is running and paste the latest **Pairing Token** after each restart |

---

## License

Licensed under the Apache License, Version 2.0. See source file SPDX headers for details.
