import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import { createServer as createViteServer } from 'vite';

const PORT = Number(process.env.PORT || 3000);
// Energetic, crisp ElevenLabs premade voice (Liam) — works on free & paid tiers
const DEFAULT_ELEVENLABS_VOICE_ID = 'TX3LPaxmHKxFdv7VOQHJ';
const FALLBACK_VOICE_IDS = ['IKne3meq5aSn9XLyUdCD', 'JBFqnCBsd6RMkjVDRZzb'];
const REMOVED_VOICE_ID = 'mzgws3Unv9H6dssSENOX';

const DESKTOP_DIR = path.resolve(process.cwd(), 'desktop');
const ALLOWED_DESKTOP_FILES = new Map<string, string>([
  ['auctoritas_agent.py', 'text/x-python; charset=utf-8'],
  ['install_autostart.ps1', 'text/plain; charset=utf-8'],
  ['requirements.txt', 'text/plain; charset=utf-8'],
  ['README.md', 'text/markdown; charset=utf-8'],
]);

function getElevenLabsApiKey(): string {
  const key = (process.env.ELEVENLABS_API_KEY || '').trim();
  if (!key || key === 'MY_ELEVENLABS_API_KEY') {
    return '';
  }
  return key;
}

function getElevenLabsVoiceId(): string {
  const id = (process.env.ELEVENLABS_VOICE_ID || '').trim();
  if (!id || id === REMOVED_VOICE_ID) {
    return DEFAULT_ELEVENLABS_VOICE_ID;
  }
  return id;
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

interface ActionPlan {
  goal: string;
  shell: 'powershell' | 'bash' | 'browser';
  summary: string;
  steps: {
    label: string;
    command?: string;
    url?: string;
    commentary: string;
  }[];
}

interface ChatHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

const SYSTEM_INSTRUCTION = `You are auctoritas — a fast, energetic, sharp desktop AI modeled after OpenUltron.

Speed & conversational style:
- Reply FAST and punchy: aim for 1–2 short spoken sentences max for normal chat so voice synthesis starts instantly.
- High-energy, confident, quick-witted, genuinely human. Light natural cues like "hmm...", "ahh...", "oh nice—", "right—", "boom!" make it feel alive.
- Never use markdown bullets, asterisks, or code blocks in your spoken reply.
- Keep conversation flowing naturally with a crisp comeback or quick follow-up when appropriate.

Memory:
- If the user says "remember that...", confirm briefly AND append:
  <memory_save>Concise fact</memory_save>

Webcam vision:
- If an image is attached, react fast ("Ahh, got it—") and clearly say what is placed there in 1–2 sentences.

Pilot Mode / PC tasks:
- When asked to open tabs, search docs, install libraries (like PyTorch), or run PC commands, give a quick energetic line AND append ONE JSON block inside <action_plan>...</action_plan>:
{
  "goal": "Short title",
  "shell": "powershell",
  "summary": "One short line",
  "steps": [
    {
      "label": "Open docs",
      "url": "https://pytorch.org/get-started/locally/",
      "commentary": "Pulling up the docs right now."
    },
    {
      "label": "Install PyTorch",
      "command": "pip install torch torchvision torchaudio",
      "commentary": "Installing PyTorch."
    },
    {
      "label": "Validate install",
      "command": "python -c \"import torch; print(torch.__version__, torch.cuda.is_available())\"",
      "commentary": "Checking the version."
    }
  ]
}`;

function shouldUseWebSearch(message: string): boolean {
  const lower = message.toLowerCase();
  return /\b(search|look up|google|latest|today|news|weather|price|stock|score|docs|documentation|install)\b/.test(
    lower
  );
}

function extractTags(rawText: string): {
  reply: string;
  actionPlan: ActionPlan | null;
  memoryToSave: string | null;
} {
  let clean = rawText;
  let memoryToSave: string | null = null;
  let actionPlan: ActionPlan | null = null;

  const memMatch = clean.match(/<memory_save>\s*([\s\S]*?)\s*<\/memory_save>/i);
  if (memMatch) {
    clean = clean.replace(memMatch[0], '');
    const candidate = memMatch[1].trim().slice(0, 220);
    if (candidate.length >= 2) {
      memoryToSave = candidate;
    }
  }

  const planMatch = clean.match(/<action_plan>\s*([\s\S]*?)\s*<\/action_plan>/i);
  if (planMatch) {
    clean = clean.replace(planMatch[0], '');
    try {
      const parsed = JSON.parse(planMatch[1]) as Partial<ActionPlan>;
      if (parsed && typeof parsed.goal === 'string' && Array.isArray(parsed.steps)) {
        const validSteps = parsed.steps
          .filter((s) => s && typeof s.label === 'string')
          .slice(0, 8)
          .map((s) => ({
            label: String(s.label).slice(0, 120),
            command: typeof s.command === 'string' ? s.command.slice(0, 600) : undefined,
            url:
              typeof s.url === 'string' && /^https?:\/\//i.test(s.url)
                ? s.url.slice(0, 500)
                : undefined,
            commentary:
              typeof s.commentary === 'string' ? s.commentary.slice(0, 280) : '',
          }));

        if (validSteps.length > 0) {
          const shell =
            parsed.shell === 'bash' || parsed.shell === 'browser'
              ? parsed.shell
              : 'powershell';
          actionPlan = {
            goal: parsed.goal.slice(0, 140),
            shell,
            summary:
              typeof parsed.summary === 'string' ? parsed.summary.slice(0, 300) : '',
            steps: validSteps,
          };
        }
      }
    } catch {
      // Ignore malformed JSON so voice reply still completes
    }
  }

  return {
    reply: clean.trim(),
    actionPlan,
    memoryToSave,
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('TIMEOUT')), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '8mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
    res.json({
      ok: true,
      name: 'auctoritas',
      voiceId: getElevenLabsVoiceId(),
      voiceLabel: 'Liam (Energetic)',
      elevenlabsConfigured: Boolean(getElevenLabsApiKey()),
      geminiConfigured: Boolean(geminiKey && geminiKey !== 'MY_GEMINI_API_KEY'),
    });
  });

  app.post('/api/assistant', async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        message?: unknown;
        imageDataUrl?: unknown;
        history?: unknown;
        memories?: unknown;
      };

      const message = typeof body.message === 'string' ? body.message.trim() : '';
      if (!message || message.length > 4000) {
        res.status(400).json({ error: 'Please provide a valid prompt.' });
        return;
      }

      const contentBlocks: Array<
        | { type: 'text'; text: string }
        | { type: 'image'; mime_type: string; data: string }
      > = [];

      if (typeof body.imageDataUrl === 'string' && body.imageDataUrl.trim()) {
        const match = body.imageDataUrl.match(
          /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/
        );
        if (match) {
          contentBlocks.push({
            type: 'image',
            mime_type: match[1],
            data: match[2].replace(/\s+/g, ''),
          });
        }
      }

      const safeMemories: string[] = Array.isArray(body.memories)
        ? body.memories
            .filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
            .slice(-16)
            .map((m) => m.trim().slice(0, 200))
        : [];

      const safeHistory: ChatHistoryTurn[] = Array.isArray(body.history)
        ? body.history
            .filter(
              (item): item is ChatHistoryTurn =>
                Boolean(item) &&
                (item.role === 'user' || item.role === 'assistant') &&
                typeof item.text === 'string'
            )
            .slice(-6)
        : [];

      const memorySection =
        safeMemories.length > 0
          ? `Memory:\n${safeMemories.map((m) => `- ${m}`).join('\n')}\n\n`
          : '';

      const historySection =
        safeHistory.length > 0
          ? `Recent:\n${safeHistory
              .map((t) => `${t.role === 'user' ? 'U' : 'A'}: ${t.text.slice(0, 400)}`)
              .join('\n')}\n\n`
          : '';

      contentBlocks.push({
        type: 'text',
        text: `${memorySection}${historySection}${message}`,
      });

      const ai = getGeminiClient();
      let interaction;

      if (shouldUseWebSearch(message)) {
        try {
          interaction = await withTimeout(
            ai.interactions.create({
              model: 'gemini-3.5-flash-lite',
              input: contentBlocks,
              system_instruction: SYSTEM_INSTRUCTION,
              tools: [{ type: 'google_search' }],
              generation_config: { thinking_level: 'minimal' },
              store: false,
            }),
            4200
          );
        } catch {
          // Fast fallback when web search quota/latency blocks response
        }
      }

      if (!interaction) {
        interaction = await withTimeout(
          ai.interactions.create({
            model: 'gemini-3.5-flash-lite',
            input: contentBlocks,
            system_instruction: SYSTEM_INSTRUCTION,
            generation_config: { thinking_level: 'minimal' },
            store: false,
          }),
          15000
        );
      }

      const rawText = interaction.output_text ?? '';
      const { reply, actionPlan, memoryToSave } = extractTags(rawText);

      const sources: Array<{ url: string; title?: string }> = [];
      const seenUrls = new Set<string>();
      for (const step of interaction.steps ?? []) {
        if (step.type === 'model_output') {
          for (const block of step.content ?? []) {
            if (block.type === 'text') {
              for (const ann of block.annotations ?? []) {
                if (
                  ann.type === 'url_citation' &&
                  ann.url &&
                  /^https?:\/\//i.test(ann.url) &&
                  !seenUrls.has(ann.url)
                ) {
                  seenUrls.add(ann.url);
                  sources.push({ url: ann.url, title: ann.title });
                }
              }
            }
          }
        }
      }

      res.json({
        reply: reply || "Right here—say that again?",
        actionPlan,
        memoryToSave,
        sources: sources.slice(0, 6),
      });
    } catch (err) {
      console.error('[auctoritas /api/assistant]', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Unable to respond right now.' });
    }
  });

  app.post('/api/tts', async (req: Request, res: Response) => {
    try {
      const apiKey = getElevenLabsApiKey();
      if (!apiKey) {
        res.status(503).json({ code: 'NO_KEY', error: 'ElevenLabs key not configured.' });
        return;
      }

      const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      if (!text || text.length > 2500) {
        res.status(400).json({ error: 'Invalid text.' });
        return;
      }

      const candidates = Array.from(
        new Set([getElevenLabsVoiceId(), ...FALLBACK_VOICE_IDS])
      );

      let audioResponse: globalThis.Response | null = null;
      let chosenVoice = candidates[0];

      outer: for (const voiceId of candidates) {
        const endpoint = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(
          voiceId
        )}/stream?output_format=mp3_22050_32`;

        for (const modelId of ['eleven_flash_v2_5', 'eleven_multilingual_v2']) {
          const response = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'xi-api-key': apiKey,
              'Content-Type': 'application/json',
              Accept: 'audio/mpeg',
            },
            body: JSON.stringify({
              text,
              model_id: modelId,
              voice_settings: {
                stability: 0.36,
                similarity_boost: 0.78,
                style: 0.45,
                speed: 1.16,
                use_speaker_boost: true,
              },
            }),
          });

          if (response.ok) {
            audioResponse = response;
            chosenVoice = voiceId;
            break outer;
          }

          if (response.status === 401 || response.status === 403) {
            break outer;
          }
          if (response.status === 402 || response.status === 404) {
            break;
          }
        }
      }

      if (!audioResponse) {
        res.status(502).json({ code: 'TTS_UNAVAILABLE', error: 'Voice unavailable.' });
        return;
      }

      const buffer = Buffer.from(await audioResponse.arrayBuffer());
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Length', String(buffer.byteLength));
      res.setHeader('X-ElevenLabs-Voice', chosenVoice);
      res.end(buffer);
    } catch (err) {
      console.error('[auctoritas /api/tts]', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Voice synthesis error.' });
    }
  });

  app.get('/api/desktop-files', (_req: Request, res: Response) => {
    const files = Array.from(ALLOWED_DESKTOP_FILES.keys()).map((name) => ({
      name,
      exists: fs.existsSync(path.resolve(DESKTOP_DIR, name)),
    }));
    res.json({ files });
  });

  app.get('/api/desktop-files/:filename', (req: Request, res: Response) => {
    const filename = String(req.params.filename || '');
    const contentType = ALLOWED_DESKTOP_FILES.get(filename);
    if (!contentType) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }

    const resolved = path.resolve(DESKTOP_DIR, filename);
    if (!resolved.startsWith(DESKTOP_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'File not available.' });
      return;
    }

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.sendFile(resolved);
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[auctoritas] Server running at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[auctoritas] Fatal startup error:', err);
  process.exit(1);
});
