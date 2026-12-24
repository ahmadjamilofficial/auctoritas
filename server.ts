import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import { SYSTEM_INSTRUCTION, extractTags } from './src/data/models.ts';
import type { ChatTurn, ProviderId } from './src/types.ts';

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

function readEnvKey(name: string, placeholder: string): string {
  const val = (process.env[name] || '').trim();
  if (!val || val === placeholder) return '';
  return val;
}

function getElevenLabsApiKey(): string {
  return readEnvKey('ELEVENLABS_API_KEY', 'MY_ELEVENLABS_API_KEY');
}

function getElevenLabsVoiceId(): string {
  const id = (process.env.ELEVENLABS_VOICE_ID || '').trim();
  if (!id || id === REMOVED_VOICE_ID) {
    return DEFAULT_ELEVENLABS_VOICE_ID;
  }
  return id;
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = readEnvKey('GEMINI_API_KEY', 'MY_GEMINI_API_KEY');
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function shouldUseWebSearch(message: string): boolean {
  const lower = message.toLowerCase();
  return /\b(search|look up|google|latest|today|news|weather|price|stock|score|docs|documentation|install)\b/.test(
    lower
  );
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

async function callOpenAICompatible(opts: {
  url: string;
  apiKey: string;
  model: string;
  systemText: string;
  history: ChatTurn[];
  message: string;
  imageDataUrl?: string;
  extraHeaders?: Record<string, string>;
}): Promise<string> {
  const messages: Array<Record<string, unknown>> = [
    { role: 'system', content: opts.systemText },
  ];

  for (const turn of opts.history) {
    messages.push({ role: turn.role, content: turn.text.slice(0, 800) });
  }

  if (opts.imageDataUrl) {
    messages.push({
      role: 'user',
      content: [
        { type: 'text', text: opts.message },
        { type: 'image_url', image_url: { url: opts.imageDataUrl } },
      ],
    });
  } else {
    messages.push({ role: 'user', content: opts.message });
  }

  const response = await withTimeout(
    fetch(opts.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${opts.apiKey}`,
        ...(opts.extraHeaders || {}),
      },
      body: JSON.stringify({
        model: opts.model,
        messages,
        max_tokens: 450,
      }),
    }),
    20000
  );

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Provider HTTP ${response.status}: ${text.slice(0, 200)}`);
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return String(data.choices?.[0]?.message?.content || '');
}

async function callAnthropic(opts: {
  apiKey: string;
  model: string;
  systemText: string;
  history: ChatTurn[];
  message: string;
  imageMime?: string;
  imageBase64?: string;
}): Promise<string> {
  const messages: Array<Record<string, unknown>> = opts.history.map((turn) => ({
    role: turn.role,
    content: turn.text.slice(0, 800),
  }));

  if (opts.imageMime && opts.imageBase64) {
    messages.push({
      role: 'user',
      content: [
        {
          type: 'image',
          source: {
            type: 'base64',
            media_type: opts.imageMime,
            data: opts.imageBase64,
          },
        },
        { type: 'text', text: opts.message },
      ],
    });
  } else {
    messages.push({ role: 'user', content: opts.message });
  }

  const response = await withTimeout(
    fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': opts.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: opts.model,
        system: opts.systemText,
        max_tokens: 450,
        messages,
      }),
    }),
    20000
  );

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Anthropic HTTP ${response.status}: ${text.slice(0, 200)}`);
  }

  const data = (await response.json()) as {
    content?: Array<{ type?: string; text?: string }>;
  };
  return (data.content || [])
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n');
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '8mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      name: 'auctoritas',
      voiceId: getElevenLabsVoiceId(),
      voiceLabel: 'Liam (Energetic)',
      elevenlabsConfigured: Boolean(getElevenLabsApiKey()),
      geminiConfigured: Boolean(readEnvKey('GEMINI_API_KEY', 'MY_GEMINI_API_KEY')),
    });
  });

  app.get('/api/providers', (_req: Request, res: Response) => {
    res.json({
      providers: [
        {
          id: 'gemini',
          label: 'Gemini',
          kind: 'cloud',
          envVar: 'GEMINI_API_KEY',
          configured: Boolean(readEnvKey('GEMINI_API_KEY', 'MY_GEMINI_API_KEY')),
        },
        {
          id: 'ollama',
          label: 'Ollama',
          kind: 'local',
          configured: true,
        },
        {
          id: 'lmstudio',
          label: 'LM Studio',
          kind: 'local',
          configured: true,
        },
        {
          id: 'openrouter',
          label: 'OpenRouter',
          kind: 'cloud',
          envVar: 'OPENROUTER_API_KEY',
          configured: Boolean(readEnvKey('OPENROUTER_API_KEY', 'MY_OPENROUTER_API_KEY')),
        },
        {
          id: 'openai',
          label: 'OpenAI',
          kind: 'cloud',
          envVar: 'OPENAI_API_KEY',
          configured: Boolean(readEnvKey('OPENAI_API_KEY', 'MY_OPENAI_API_KEY')),
        },
        {
          id: 'groq',
          label: 'Groq',
          kind: 'cloud',
          envVar: 'GROQ_API_KEY',
          configured: Boolean(readEnvKey('GROQ_API_KEY', 'MY_GROQ_API_KEY')),
        },
        {
          id: 'anthropic',
          label: 'Claude',
          kind: 'cloud',
          envVar: 'ANTHROPIC_API_KEY',
          configured: Boolean(readEnvKey('ANTHROPIC_API_KEY', 'MY_ANTHROPIC_API_KEY')),
        },
      ],
    });
  });

  app.post('/api/assistant', async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        message?: unknown;
        imageDataUrl?: unknown;
        history?: unknown;
        memories?: unknown;
        provider?: unknown;
        model?: unknown;
      };

      const message = typeof body.message === 'string' ? body.message.trim() : '';
      if (!message || message.length > 4000) {
        res.status(400).json({ error: 'Please provide a valid prompt.' });
        return;
      }

      const provider: ProviderId =
        body.provider === 'openai' ||
        body.provider === 'openrouter' ||
        body.provider === 'groq' ||
        body.provider === 'anthropic' ||
        body.provider === 'gemini'
          ? body.provider
          : 'gemini';

      const requestedModel =
        typeof body.model === 'string' ? body.model.trim().slice(0, 120) : '';

      let imageMime: string | undefined;
      let imageBase64: string | undefined;
      let cleanImageDataUrl: string | undefined;
      if (typeof body.imageDataUrl === 'string' && body.imageDataUrl.trim()) {
        const match = body.imageDataUrl.match(
          /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/
        );
        if (match) {
          imageMime = match[1];
          imageBase64 = match[2].replace(/\s+/g, '');
          cleanImageDataUrl = `data:${imageMime};base64,${imageBase64}`;
        }
      }

      const safeMemories: string[] = Array.isArray(body.memories)
        ? body.memories
            .filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
            .slice(-16)
            .map((m) => m.trim().slice(0, 200))
        : [];

      const safeHistory: ChatTurn[] = Array.isArray(body.history)
        ? body.history
            .filter(
              (item): item is ChatTurn =>
                Boolean(item) &&
                (item.role === 'user' || item.role === 'assistant') &&
                typeof item.text === 'string'
            )
            .slice(-6)
        : [];

      const memorySection =
        safeMemories.length > 0
          ? `\n\nSaved user memory:\n${safeMemories.map((m) => `- ${m}`).join('\n')}`
          : '';
      const systemWithMemory = `${SYSTEM_INSTRUCTION}${memorySection}`;

      let rawText = '';
      const sources: Array<{ url: string; title?: string }> = [];

      if (provider === 'openai') {
        const apiKey = readEnvKey('OPENAI_API_KEY', 'MY_OPENAI_API_KEY');
        if (!apiKey) {
          res.status(400).json({ error: 'OPENAI_API_KEY is not set in .env / Secrets.' });
          return;
        }
        rawText = await callOpenAICompatible({
          url: 'https://api.openai.com/v1/chat/completions',
          apiKey,
          model: requestedModel || 'gpt-4o-mini',
          systemText: systemWithMemory,
          history: safeHistory,
          message,
          imageDataUrl: cleanImageDataUrl,
        });
      } else if (provider === 'openrouter') {
        const apiKey = readEnvKey('OPENROUTER_API_KEY', 'MY_OPENROUTER_API_KEY');
        if (!apiKey) {
          res.status(400).json({ error: 'OPENROUTER_API_KEY is not set in .env / Secrets.' });
          return;
        }
        rawText = await callOpenAICompatible({
          url: 'https://openrouter.ai/api/v1/chat/completions',
          apiKey,
          model: requestedModel || 'meta-llama/llama-3.3-70b-instruct:free',
          systemText: systemWithMemory,
          history: safeHistory,
          message,
          imageDataUrl: cleanImageDataUrl,
          extraHeaders: { 'X-Title': 'auctoritas' },
        });
      } else if (provider === 'groq') {
        const apiKey = readEnvKey('GROQ_API_KEY', 'MY_GROQ_API_KEY');
        if (!apiKey) {
          res.status(400).json({ error: 'GROQ_API_KEY is not set in .env / Secrets.' });
          return;
        }
        rawText = await callOpenAICompatible({
          url: 'https://api.groq.com/openai/v1/chat/completions',
          apiKey,
          model: requestedModel || 'llama-3.3-70b-versatile',
          systemText: systemWithMemory,
          history: safeHistory,
          message,
        });
      } else if (provider === 'anthropic') {
        const apiKey = readEnvKey('ANTHROPIC_API_KEY', 'MY_ANTHROPIC_API_KEY');
        if (!apiKey) {
          res.status(400).json({ error: 'ANTHROPIC_API_KEY is not set in .env / Secrets.' });
          return;
        }
        rawText = await callAnthropic({
          apiKey,
          model: requestedModel || 'claude-3-5-haiku-20241022',
          systemText: systemWithMemory,
          history: safeHistory,
          message,
          imageMime,
          imageBase64,
        });
      } else {
        const validGeminiModels = new Set([
          'gemini-3.5-flash-lite',
          'gemini-helium',
          'gemini-4-hydrogen',
        ]);
        const geminiModel = validGeminiModels.has(requestedModel)
          ? requestedModel
          : 'gemini-3.5-flash-lite';

        const contentBlocks: Array<
          | { type: 'text'; text: string }
          | { type: 'image'; mime_type: string; data: string }
        > = [];

        if (imageMime && imageBase64) {
          contentBlocks.push({
            type: 'image',
            mime_type: imageMime,
            data: imageBase64,
          });
        }

        const historySection =
          safeHistory.length > 0
            ? `Recent:\n${safeHistory
                .map((t) => `${t.role === 'user' ? 'U' : 'A'}: ${t.text.slice(0, 400)}`)
                .join('\n')}\n\n`
            : '';

        contentBlocks.push({
          type: 'text',
          text: `${historySection}${message}`,
        });

        const ai = getGeminiClient();
        let interaction;

        if (shouldUseWebSearch(message)) {
          try {
            interaction = await withTimeout(
              ai.interactions.create({
                model: geminiModel,
                input: contentBlocks,
                system_instruction: systemWithMemory,
                tools: [{ type: 'google_search' }],
                generation_config: {
                  thinking_level: geminiModel === 'gemini-3.5-flash-lite' ? 'minimal' : 'low',
                },
                store: false,
              }),
              4200
            );
          } catch {
            // Fast fallback when search quota/latency blocks response
          }
        }

        if (!interaction) {
          interaction = await withTimeout(
            ai.interactions.create({
              model: geminiModel,
              input: contentBlocks,
              system_instruction: systemWithMemory,
              generation_config: {
                thinking_level: geminiModel === 'gemini-3.5-flash-lite' ? 'minimal' : 'low',
              },
              store: false,
            }),
            18000
          );
        }

        rawText = interaction.output_text ?? '';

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
      }

      const { reply, actionPlan, memoryToSave } = extractTags(rawText);

      res.json({
        reply: reply || 'Right here—say that again?',
        actionPlan,
        memoryToSave,
        sources: sources.slice(0, 6),
        provider,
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

          if (response.status === 401 || response.status === 402 || response.status === 403 || response.status === 404) {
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
