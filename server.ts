import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import { SYSTEM_INSTRUCTION, extractTags } from './src/data/models.ts';
import type { ChatTurn, ProviderId } from './src/types.ts';
import {
  createAuctoritasTool,
  getAuctoritasTool,
  listAuctoritasTools,
  validateAuctoritasToolProposal,
} from './src/agent/tool-factory.ts';

const PORT = Number(process.env.PORT || 3000);
const DEFAULT_MODEL_ID = (process.env.DEFAULT_MODEL || '').trim() || 'openai/gpt-oss-120b';
// Energetic, crisp ElevenLabs premade voice (Liam) — works on free & paid tiers
const DEFAULT_ELEVENLABS_VOICE_ID = 'TX3LPaxmHKxFdv7VOQHJ';
const FALLBACK_VOICE_IDS = ['IKne3meq5aSn9XLyUdCD', 'JBFqnCBsd6RMkjVDRZzb'];
const REMOVED_VOICE_ID = 'mzgws3Unv9H6dssSENOX';

const VALID_PROVIDERS = new Set<ProviderId>([
  'default',
  'ollama',
  'lmstudio',
  'gemini',
  'openrouter',
  'openai',
  'anthropic',
]);

function getActiveProvider(): ProviderId {
  const raw = (process.env.DEFAULT_PROVIDER || 'default').trim().toLowerCase() as ProviderId;
  return VALID_PROVIDERS.has(raw) ? raw : 'default';
}

function getActiveModel(): string {
  const configured = (process.env.DEFAULT_MODEL || '').trim();
  if (configured) return configured;
  return DEFAULT_MODEL_ID;
}

function isLoopbackRequest(req: Request): boolean {
  const address = req.socket.remoteAddress || '';
  return address === '127.0.0.1' || address === '::1' || address.startsWith('::ffff:127.0.0.1');
}

function requireLoopbackToolRequest(req: Request, res: Response, next: () => void): void {
  if (!isLoopbackRequest(req)) {
    res.status(403).json({ ok: false, error: 'Dynamic tool management is available only from the local machine.' });
    return;
  }
  next();
}

function isShellAllowed(): boolean {
  const raw = (process.env.AUCTORITAS_ALLOW_SHELL || '1').trim().toLowerCase();
  return !['0', 'false', 'no', 'off'].includes(raw);
}

function validateLoopbackBaseUrl(raw: string, fallback: string): string {
  const candidate = (raw || fallback).trim().replace(/\/+$/, '');
  try {
    const parsed = new URL(candidate);
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
    ) {
      return candidate;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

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

function getAutoPairedBridgeConfig(): { url: string; token: string } | null {
  const token = (process.env.AUCTORITAS_BRIDGE_TOKEN || '').trim();
  if (!token) return null;
  const fallbackPort = (process.env.AUCTORITAS_BRIDGE_PORT || '8765').trim();
  const rawUrl = (process.env.AUCTORITAS_BRIDGE_URL || `http://127.0.0.1:${fallbackPort}`)
    .trim()
    .replace(/\/+$/, '');
  try {
    const parsed = new URL(rawUrl);
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
    ) {
      return { url: rawUrl, token };
    }
    return null;
  } catch {
    return null;
  }
}

async function probePcBridge(): Promise<{
  available: boolean;
  platform?: string;
  capabilities?: string[];
}> {
  const bridge = getAutoPairedBridgeConfig();
  if (!bridge) return { available: false };
  try {
    const res = await withTimeout(fetch(`${bridge.url}/health`), 900);
    if (!res.ok) return { available: false };
    const data = (await res.json()) as {
      agent?: string;
      platform?: string;
      capabilities?: string[];
    };
    if (data.agent !== 'auctoritas-desktop') return { available: false };
    return {
      available: true,
      platform: data.platform,
      capabilities: Array.isArray(data.capabilities) ? data.capabilities : [],
    };
  } catch {
    return { available: false };
  }
}

async function proxyToPcBridge(
  bridgePath: string,
  payload: Record<string, unknown>,
  timeoutMs = 185000
): Promise<{ status: number; data: Record<string, unknown> }> {
  const bridge = getAutoPairedBridgeConfig();
  if (!bridge) {
    return {
      status: 503,
      data: {
        ok: false,
        error: 'Local PC bridge is not auto-paired. Launch via npm run auctoritas or connect manually in Desktop.',
      },
    };
  }
  const res = await withTimeout(
    fetch(`${bridge.url}${bridgePath}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bridge.token}`,
      },
      body: JSON.stringify(payload),
    }),
    timeoutMs
  );
  const data = (await res.json().catch(() => ({ ok: false, error: 'Invalid bridge response.' }))) as Record<
    string,
    unknown
  >;
  return { status: res.status, data };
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
        max_tokens: 650,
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

async function callGemini(opts: {
  model: string;
  systemText: string;
  history: ChatTurn[];
  message: string;
  imageMime?: string;
  imageBase64?: string;
}): Promise<{ rawText: string; sources: Array<{ url: string; title?: string }> }> {
  const validGeminiModels = new Set([
    'gemini-3.5-flash-lite',
    'gemini-helium',
    'gemini-4-hydrogen',
  ]);
  const geminiModel = validGeminiModels.has(opts.model)
    ? opts.model
    : 'gemini-3.5-flash-lite';

  const contentBlocks: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; mime_type: string; data: string }
  > = [];

  if (opts.imageMime && opts.imageBase64) {
    contentBlocks.push({
      type: 'image',
      mime_type: opts.imageMime,
      data: opts.imageBase64,
    });
  }

  const historySection =
    opts.history.length > 0
      ? `Recent:\n${opts.history
          .map((t) => `${t.role === 'user' ? 'U' : 'A'}: ${t.text.slice(0, 400)}`)
          .join('\n')}\n\n`
      : '';

  contentBlocks.push({
    type: 'text',
    text: `${historySection}${opts.message}`,
  });

  const ai = getGeminiClient();
  let interaction;

  if (shouldUseWebSearch(opts.message)) {
    try {
      interaction = await withTimeout(
        ai.interactions.create({
          model: geminiModel,
          input: contentBlocks,
          system_instruction: opts.systemText,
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
        system_instruction: opts.systemText,
        generation_config: {
          thinking_level: geminiModel === 'gemini-3.5-flash-lite' ? 'minimal' : 'low',
        },
        store: false,
      }),
      18000
    );
  }

  const rawText = interaction.output_text ?? '';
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

  return { rawText, sources };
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

  app.get('/api/health', async (_req: Request, res: Response) => {
    const bridge = await probePcBridge();
    const defaultKeySet = Boolean(readEnvKey('GROQ_API_KEY', 'MY_GROQ_API_KEY'));
    const geminiKeySet = Boolean(readEnvKey('GEMINI_API_KEY', 'MY_GEMINI_API_KEY'));
    res.json({
      ok: true,
      name: 'auctoritas',
      voiceId: getElevenLabsVoiceId(),
      voiceLabel: 'Liam (Energetic)',
      elevenlabsConfigured: Boolean(getElevenLabsApiKey()),
      defaultEngineConfigured: defaultKeySet || geminiKeySet,
      geminiConfigured: geminiKeySet,
      pcBridgeAvailable: bridge.available,
      allowShell: isShellAllowed(),
    });
  });

  app.get('/api/providers', (_req: Request, res: Response) => {
    const defaultConfigured = Boolean(
      readEnvKey('GROQ_API_KEY', 'MY_GROQ_API_KEY') ||
        readEnvKey('GEMINI_API_KEY', 'MY_GEMINI_API_KEY')
    );
    res.json({
      providers: [
        {
          id: 'default',
          label: 'Default',
          kind: 'cloud',
          configured: defaultConfigured,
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
          id: 'gemini',
          label: 'Gemini',
          kind: 'cloud',
          envVar: 'GEMINI_API_KEY',
          configured: Boolean(readEnvKey('GEMINI_API_KEY', 'MY_GEMINI_API_KEY')),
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
          id: 'anthropic',
          label: 'Claude',
          kind: 'cloud',
          envVar: 'ANTHROPIC_API_KEY',
          configured: Boolean(readEnvKey('ANTHROPIC_API_KEY', 'MY_ANTHROPIC_API_KEY')),
        },
      ],
    });
  });

  // Dynamic tools are declarative workflows built only from reviewed primitives.
  // Creation is explicit; execution is a separate user-initiated request.
  app.get('/api/tools/capabilities', requireLoopbackToolRequest, async (_req: Request, res: Response) => {
    const bridge = await probePcBridge();
    const bridgeCapabilities = bridge.capabilities ?? [];
    const capabilities = [
      { id: 'open_url', label: 'Open validated HTTP(S) links', available: bridge.available && bridgeCapabilities.includes('open-url') },
      { id: 'open_app', label: 'Launch approved desktop applications', available: bridge.available && bridgeCapabilities.includes('open-app') },
      { id: 'system_info', label: 'Read basic system information', available: bridge.available && bridgeCapabilities.includes('system-info') },
      { id: 'list_files', label: 'List folders inside the home directory', available: bridge.available && bridgeCapabilities.includes('list-files') },
    ];
    res.json({ bridgeAvailable: bridge.available, platform: bridge.platform || null, capabilities });
  });

  app.get('/api/tools', requireLoopbackToolRequest, async (_req: Request, res: Response) => {
    try {
      res.json({ tools: await listAuctoritasTools() });
    } catch {
      res.status(500).json({ error: 'Could not read the local tool registry.' });
    }
  });

  app.post('/api/tools/validate', requireLoopbackToolRequest, (req: Request, res: Response) => {
    try {
      const proposal = validateAuctoritasToolProposal(req.body);
      res.json({ ok: true, proposal });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Invalid tool proposal.' });
    }
  });

  app.post('/api/tools', requireLoopbackToolRequest, async (req: Request, res: Response) => {
    try {
      const tool = await createAuctoritasTool(req.body);
      res.status(201).json({ ok: true, tool });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Invalid tool definition.' });
    }
  });

  app.post('/api/tools/:id/run', requireLoopbackToolRequest, async (req: Request, res: Response) => {
    try {
      const tool = await getAuctoritasTool(String(req.params.id || ''));
      if (!tool) {
        res.status(404).json({ ok: false, error: 'Tool not found.' });
        return;
      }
      const results: Array<{ label: string; ok: boolean; data?: Record<string, unknown>; error?: string }> = [];
      for (const step of tool.steps) {
        try {
          if (step.type === 'open_url') {
            const { status, data } = await proxyToPcBridge('/open-url', { url: step.url }, 10000);
            results.push({ label: step.label, ok: status >= 200 && status < 300, data });
            if (status < 200 || status >= 300) break;
          } else if (step.type === 'open_app') {
            const { status, data } = await proxyToPcBridge('/open-app', { app: step.app }, 10000);
            results.push({ label: step.label, ok: status >= 200 && status < 300, data });
            if (status < 200 || status >= 300) break;
          } else if (step.type === 'system_info') {
            const { status, data } = await proxyToPcBridge('/system-info', {}, 10000);
            results.push({ label: step.label, ok: status >= 200 && status < 300, data });
            if (status < 200 || status >= 300) break;
          } else {
            const { status, data } = await proxyToPcBridge('/list-files', { path: step.path }, 10000);
            results.push({ label: step.label, ok: status >= 200 && status < 300, data });
            if (status < 200 || status >= 300) break;
          }
        } catch {
          results.push({ label: step.label, ok: false, error: 'Local PC bridge unavailable.' });
          break;
        }
      }
      res.json({ ok: results.length === tool.steps.length && results.every((item) => item.ok), results });
    } catch {
      res.status(500).json({ ok: false, error: 'Tool execution failed.' });
    }
  });

  app.get('/api/pc/status', async (_req: Request, res: Response) => {
    const status = await probePcBridge();
    res.json(status);
  });

  app.post('/api/pc/open-url', async (req: Request, res: Response) => {
    try {
      const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      if (!/^https?:\/\//i.test(url)) {
        res.status(400).json({ ok: false, error: 'Only http:// or https:// URLs are allowed.' });
        return;
      }
      const { status, data } = await proxyToPcBridge('/open-url', { url }, 10000);
      res.status(status).json(data);
    } catch {
      res.status(502).json({ ok: false, error: 'Could not reach local PC bridge.' });
    }
  });

  app.post('/api/pc/open-app', async (req: Request, res: Response) => {
    try {
      const appName = typeof req.body?.app === 'string' ? req.body.app.trim().toLowerCase() : '';
      if (!appName) {
        res.status(400).json({ ok: false, error: 'App name is required.' });
        return;
      }
      const { status, data } = await proxyToPcBridge('/open-app', { app: appName }, 10000);
      res.status(status).json(data);
    } catch {
      res.status(502).json({ ok: false, error: 'Could not reach local PC bridge.' });
    }
  });

  app.post('/api/pc/system-info', async (_req: Request, res: Response) => {
    try {
      const { status, data } = await proxyToPcBridge('/system-info', {}, 10000);
      res.status(status).json(data);
    } catch {
      res.status(502).json({ ok: false, error: 'Could not reach local PC bridge.' });
    }
  });

  app.post('/api/pc/list-files', async (req: Request, res: Response) => {
    try {
      const targetPath = typeof req.body?.path === 'string' ? req.body.path.trim() : 'Desktop';
      const { status, data } = await proxyToPcBridge('/list-files', { path: targetPath || 'Desktop' }, 10000);
      res.status(status).json(data);
    } catch {
      res.status(502).json({ ok: false, error: 'Could not reach local PC bridge.' });
    }
  });

  app.post('/api/pc/execute', async (req: Request, res: Response) => {
    try {
      if (!isShellAllowed()) {
        res.status(403).json({
          ok: false,
          error: 'Shell execution is disabled by CLI policy. Run: npm run pc',
        });
        return;
      }
      const command = typeof req.body?.command === 'string' ? req.body.command.trim() : '';
      if (!command) {
        res.status(400).json({ ok: false, error: 'Command is required.' });
        return;
      }
      const timeoutSeconds =
        typeof req.body?.timeoutSeconds === 'number' ? req.body.timeoutSeconds : 180;
      const { status, data } = await proxyToPcBridge(
        '/execute',
        { command, timeoutSeconds },
        Math.max(10000, Math.min(600000, timeoutSeconds * 1000 + 5000))
      );
      res.status(status).json(data);
    } catch {
      res.status(502).json({ ok: false, error: 'Could not reach local PC bridge.' });
    }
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

      const requestedProvider =
        typeof body.provider === 'string' && VALID_PROVIDERS.has(body.provider as ProviderId)
          ? (body.provider as ProviderId)
          : getActiveProvider();
      const provider: ProviderId = requestedProvider;

      const requestedModel =
        typeof body.model === 'string' && body.model.trim()
          ? body.model.trim().slice(0, 120)
          : getActiveModel();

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
      let sources: Array<{ url: string; title?: string }> = [];

      if (provider === 'ollama') {
        const baseUrl = validateLoopbackBaseUrl(
          process.env.OLLAMA_BASE_URL || '',
          'http://127.0.0.1:11434'
        );
        const messages: Array<Record<string, unknown>> = [
          { role: 'system', content: systemWithMemory },
          ...safeHistory.map((t) => ({ role: t.role, content: t.text.slice(0, 800) })),
        ];
        if (imageBase64) {
          messages.push({ role: 'user', content: message, images: [imageBase64] });
        } else {
          messages.push({ role: 'user', content: message });
        }
        const ollamaRes = await withTimeout(
          fetch(`${baseUrl}/api/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: requestedModel || 'llama3.2',
              messages,
              stream: false,
            }),
          }),
          30000
        );
        if (!ollamaRes.ok) {
          throw new Error(`Ollama HTTP ${ollamaRes.status}`);
        }
        const data = (await ollamaRes.json()) as { message?: { content?: string } };
        rawText = String(data.message?.content || '');
      } else if (provider === 'lmstudio') {
        const baseUrl = validateLoopbackBaseUrl(
          process.env.LMSTUDIO_BASE_URL || '',
          'http://127.0.0.1:1234'
        );
        rawText = await callOpenAICompatible({
          url: `${baseUrl}/v1/chat/completions`,
          apiKey: 'local',
          model: requestedModel || 'local-model',
          systemText: systemWithMemory,
          history: safeHistory,
          message,
          imageDataUrl: cleanImageDataUrl,
        });
      } else if (provider === 'openai') {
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
      } else if (provider === 'gemini') {
        const result = await callGemini({
          model: requestedModel || 'gemini-3.5-flash-lite',
          systemText: systemWithMemory,
          history: safeHistory,
          message,
          imageMime,
          imageBase64,
        });
        rawText = result.rawText;
        sources = result.sources;
      } else {
        // Default provider: openai/gpt-oss-120b via server-side fast inference endpoint.
        // Uses Gemini seamlessly when a camera frame is attached or when only the preview key is present.
        const defaultApiKey = readEnvKey('GROQ_API_KEY', 'MY_GROQ_API_KEY');
        const geminiFallbackAvailable = Boolean(readEnvKey('GEMINI_API_KEY', 'MY_GEMINI_API_KEY'));

        if (defaultApiKey && !(imageMime && imageBase64 && geminiFallbackAvailable)) {
          rawText = await callOpenAICompatible({
            url: 'https://api.groq.com/openai/v1/chat/completions',
            apiKey: defaultApiKey,
            model: requestedModel || DEFAULT_MODEL_ID,
            systemText: systemWithMemory,
            history: safeHistory,
            message,
          });
        } else if (geminiFallbackAvailable) {
          const result = await callGemini({
            model: 'gemini-3.5-flash-lite',
            systemText: systemWithMemory,
            history: safeHistory,
            message,
            imageMime,
            imageBase64,
          });
          rawText = result.rawText;
          sources = result.sources;
        } else {
          res.status(400).json({
            error: 'Default engine is not configured. Run npm run setup or configure your server secret.',
          });
          return;
        }
      }

      const { reply, actionPlan, memoryToSave, toolProposal } = extractTags(rawText);

      res.json({
        reply: reply || 'Right here—say that again?',
        actionPlan,
        memoryToSave,
        toolProposal,
        sources: sources.slice(0, 6),
        assistant: 'auctoritas',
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
