# auctoritas — Desktop Companion Setup

Run this on your PC so **auctoritas** wakes up the moment you open your computer and clap.

## 1. Install dependencies

```bash
pip install -r requirements.txt
```

## 2. Configure `.env`

Create a `.env` file in this folder:

```env
ELEVENLABS_API_KEY=your_elevenlabs_key_here
ELEVENLABS_VOICE_ID=TX3LPaxmHKxFdv7VOQHJ
GEMINI_API_KEY=your_gemini_key_here
```

`auctoritas_agent.py` uses **Liam** (`TX3LPaxmHKxFdv7VOQHJ`) at fast energetic speed (`1.16x`) and reads your key strictly via `get_elevenlabs_api_key()`.

## 3. Auto-start on Windows boot (open PC → clap → talk)

```powershell
powershell -ExecutionPolicy Bypass -File .\install_autostart.ps1
```

This adds `auctoritas_agent.py --listen` to your Windows Startup folder so it launches automatically when you sign in.

## 4. Run manually

```bash
python auctoritas_agent.py --listen
```

Copy the **Pairing Token** printed in the terminal and paste it in the **Desktop** drawer of the UI to run PowerShell/bash commands and open tabs.
