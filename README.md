# auctoritas

A minimal, pure white-and-orange desktop AI assistant combining a **React + Vite + Express** voice interface with a **Python** local desktop companion.

- **Dynamic speaking orb** — physics-driven organic orange orb synced live to audio frequencies and clap transients
- **Clap-to-wake** — detects sharp claps via microphone with a pre-warmed ElevenLabs wake clip for instant response
- **Fast natural voice** — powered by **ElevenLabs** (`eleven_flash_v2_5`, energetic premade voice **Liam** `TX3LPaxmHKxFdv7VOQHJ` at `1.16x` speed)
- **Continuous conversation** — OpenUltron-style hands-free dialogue loop, Spacebar/click barge-in interruption, and persistent browser memory (`"Remember that..."`)
- **Webcam vision** — toggle the camera and ask what is placed in front of it
- **Pilot Mode** — structured step plans (open docs/tabs, install libraries in PowerShell/bash, validate installs) with spoken commentary executed safely through the local Python bridge

---

## Prerequisites

- **Node.js** 18+ and **npm**
- **Python** 3.10+ (for the local desktop companion, clap listener, and PC task execution)
- A **Gemini API key** (`GEMINI_API_KEY`)
- An **ElevenLabs API key** (`ELEVENLABS_API_KEY`) with the **`text_to_speech`** permission enabled
- A Chromium-based browser (Chrome / Edge) recommended for `SpeechRecognition` voice input

---

## 1. Clone the repository

```bash
git clone https://github.com/Ahmadjamilofficial/auctoritas.git
cd auctoritas
```

---

## 2. Configure environment variables

Copy `.env.example` to `.env` in the project root:

**macOS / Linux:**
```bash
cp .env.example .env
```

**Windows (PowerShell):**
```powershell
Copy-Item .env.example .env
```

Edit `.env` and fill in your real keys (never commit `.env`):

```env
GEMINI_API_KEY="your_gemini_api_key"
ELEVENLABS_API_KEY="your_elevenlabs_api_key"
ELEVENLABS_VOICE_ID="TX3LPaxmHKxFdv7VOQHJ"
APP_URL="http://localhost:3000"
```

> **ElevenLabs note:** Make sure your API key has the **`text_to_speech`** permission enabled in the ElevenLabs dashboard. The default voice is **Liam** (`TX3LPaxmHKxFdv7VOQHJ`), which works on both free and paid plans. If you upgrade to a paid plan and want a community/library voice, set `ELEVENLABS_VOICE_ID` to that voice ID.

---

## 3. Install & start the web app (`Node.js` + `Express` + `Vite`)

```bash
npm install
npm run dev
```

Open **http://localhost:3000** in your browser.

To run a production build instead:

```bash
npm run build
NODE_ENV=production npm start
```

Type-check at any time:

```bash
npm run lint
```

---

## 4. Activate the Python desktop companion (PC control, tabs & clap wake on boot)

Open a **second terminal** in the `desktop/` folder:

```bash
cd desktop
python -m venv .venv
```

Activate the virtual environment:

- **Windows (PowerShell):** `.\.venv\Scripts\Activate.ps1`
- **macOS / Linux:** `source .venv/bin/activate`

Install dependencies:

```bash
pip install -r requirements.txt
```

Create `desktop/.env` (or reuse your root `.env` values):

```env
ELEVENLABS_API_KEY="your_elevenlabs_api_key"
ELEVENLABS_VOICE_ID="TX3LPaxmHKxFdv7VOQHJ"
GEMINI_API_KEY="your_gemini_api_key"
```

Start the desktop bridge (with standalone microphone clap wake enabled):

```bash
python auctoritas_agent.py --listen
```

You will see output similar to:

```text
auctoritas desktop companion is ready.
Bridge URL   : http://127.0.0.1:8765
Voice ID     : TX3LPaxmHKxFdv7VOQHJ
Pairing Token: <random-session-token>
```

Test ElevenLabs voice playback directly from Python:

```bash
python auctoritas_agent.py --say "Yo, auctoritas is online and ready!"
```

---

## 5. Connect the UI to your desktop bridge

1. Open **http://localhost:3000**.
2. Click **Desktop** in the top-right corner.
3. Confirm the bridge URL is `http://127.0.0.1:8765`.
4. Paste the **Pairing Token** printed by `auctoritas_agent.py` into the token field.
5. Click **Connect bridge**.

The pairing token is held only in memory for your open tab, and every desktop command still waits for your explicit **Run** / **Open** click inside the **Pilot** drawer.

---

## 6. Auto-start on Windows boot (open PC → clap → talk)

From PowerShell inside the `desktop/` folder:

```powershell
powershell -ExecutionPolicy Bypass -File .\install_autostart.ps1
```

This adds a shortcut (`auctoritas.lnk`) to your Windows Startup folder that runs `auctoritas_agent.py --listen` automatically when you sign in.

To remove auto-start later, delete `auctoritas.lnk` from `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup`.

---

## Quick usage guide

| Action | How to trigger |
| --- | --- |
| Start / interrupt voice | Click the orange orb or press **Space** |
| Hands-free clap wake | Click **Clap wake** (remembered across reloads) |
| Exit voice loop | Say *"stop"*, *"sleep"*, or *"stand down"* |
| Inspect an object | Toggle **Camera**, hold it up, and ask *"what is placed here?"* |
| Save memory | Say *"Remember that..."* (view/delete inside **Pilot**) |
| Run a PC task | Say *"Pilot mode: search and install PyTorch"*, then open **Pilot** |

---

## Project structure

```text
.
├── .env.example                 # Environment variable placeholders
├── server.ts                    # Express + Vite server (/api/assistant, /api/tts, /api/health, /api/desktop-files)
├── src/
│   ├── App.tsx                  # Minimal UI, clap detector, voice loop, Pilot & Desktop drawers
│   ├── components/JigglyOrb.tsx # Physics-driven Canvas 2D spring-mass orb synced to live audio
│   ├── types.ts                 # Shared TypeScript interfaces
│   └── index.css                # Pure white & orange Tailwind v4 theme
└── desktop/
    ├── auctoritas_agent.py      # Python companion & authenticated localhost PC bridge
    ├── install_autostart.ps1    # Windows Startup shortcut installer
    ├── requirements.txt         # Python dependencies
    └── README.md                # Standalone desktop setup notes
```

---

## API endpoints

| Method & Path | Purpose |
| --- | --- |
| `GET /api/health` | Returns configuration flags and active voice ID (never returns keys) |
| `POST /api/assistant` | Sends prompt, optional webcam frame, history, and memories to Gemini (`gemini-3.5-flash-lite` with fast `google_search` fallback) |
| `POST /api/tts` | Server-side ElevenLabs TTS proxy returning `audio/mpeg` (`mp3_22050_32`) |
| `GET /api/desktop-files` | Lists downloadable Python companion files |
| `GET /api/desktop-files/:filename` | Downloads an allowlisted file from `desktop/` |

---

## Troubleshooting

- **Voice falls back to browser speech:** Verify `ELEVENLABS_API_KEY` is set in `.env`, has the `text_to_speech` permission enabled, and restart `npm run dev`.
- **Microphone / Camera blocked:** Use `http://localhost:3000` (not `0.0.0.0` or plain HTTP on a remote host) and allow browser mic/camera permissions.
- **Voice input button doesn't transcribe:** Use Chrome or Edge; Firefox does not enable the Web Speech API by default. You can always type in the bottom prompt bar.
- **Bridge says "Not reachable":** Make sure `python auctoritas_agent.py --listen` is running in a local terminal and that you copied the latest **Pairing Token** after restarting the script.
- **Slow first clap response:** Click **Clap wake** (or tap the orb once) so the wake audio clip pre-warms in memory and the browser unlocks audio playback.

---

## Security notes

- All API keys (`GEMINI_API_KEY`, `ELEVENLABS_API_KEY`) stay exclusively on the server and in your local Python `.env` — never in browser code.
- The local Python bridge binds strictly to `127.0.0.1`, restricts CORS to localhost origins, and requires a per-session random `Bearer` pairing token before executing commands or opening URLs.
- Keep `.env` out of Git (it should remain ignored via `.gitignore`).
