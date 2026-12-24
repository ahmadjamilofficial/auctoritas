import type { ActionPlan, ProviderId } from '../types';

export interface ModelPreset {
  id: string;
  label: string;
  note: string;
  vision?: boolean;
}

export interface ProviderDefinition {
  id: ProviderId;
  label: string;
  kind: 'cloud' | 'local';
  envVar?: string;
  defaultBaseUrl?: string;
  note: string;
  presets: ModelPreset[];
}

export const PROVIDERS: ProviderDefinition[] = [
  {
    id: 'gemini',
    label: 'Gemini',
    kind: 'cloud',
    envVar: 'GEMINI_API_KEY',
    note: 'Fast default cloud model with webcam vision and web search.',
    presets: [
      { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', note: 'Fastest (~1s)', vision: true },
      { id: 'gemini-helium', label: 'Gemini Helium', note: 'Balanced', vision: true },
      { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', note: 'Deeper reasoning', vision: true },
    ],
  },
  {
    id: 'ollama',
    label: 'Ollama',
    kind: 'local',
    defaultBaseUrl: 'http://127.0.0.1:11434',
    note: '100% local & offline on your PC. Zero API keys required.',
    presets: [
      { id: 'llama3.2', label: 'Llama 3.2', note: 'Fast local chat' },
      { id: 'qwen2.5:7b', label: 'Qwen 2.5 7B', note: 'Strong coding/tasks' },
      { id: 'gemma3:4b', label: 'Gemma 3 4B', note: 'Light & vision', vision: true },
      { id: 'deepseek-r1:8b', label: 'DeepSeek R1 8B', note: 'Local reasoning' },
      { id: 'llava', label: 'LLaVA', note: 'Local vision', vision: true },
    ],
  },
  {
    id: 'lmstudio',
    label: 'LM Studio',
    kind: 'local',
    defaultBaseUrl: 'http://127.0.0.1:1234',
    note: 'Local OpenAI-compatible server running on your desktop.',
    presets: [
      { id: 'local-model', label: 'Loaded model', note: 'Uses active model' },
    ],
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    kind: 'cloud',
    envVar: 'OPENROUTER_API_KEY',
    note: 'Unified gateway for free & paid models (Llama, Gemma, Claude, GPT).',
    presets: [
      { id: 'meta-llama/llama-3.3-70b-instruct:free', label: 'Llama 3.3 70B', note: 'Free tier' },
      { id: 'google/gemma-3-27b-it:free', label: 'Gemma 3 27B', note: 'Free tier', vision: true },
      { id: 'openai/gpt-4o-mini', label: 'GPT-4o mini', note: 'Fast & cheap', vision: true },
      { id: 'anthropic/claude-3.5-sonnet', label: 'Claude 3.5 Sonnet', note: 'Strong coding', vision: true },
    ],
  },
  {
    id: 'openai',
    label: 'OpenAI',
    kind: 'cloud',
    envVar: 'OPENAI_API_KEY',
    note: 'Direct OpenAI API models with vision support.',
    presets: [
      { id: 'gpt-4o-mini', label: 'GPT-4o mini', note: 'Fast', vision: true },
      { id: 'gpt-4o', label: 'GPT-4o', note: 'Capable', vision: true },
    ],
  },
  {
    id: 'groq',
    label: 'Groq',
    kind: 'cloud',
    envVar: 'GROQ_API_KEY',
    note: 'Ultra-low latency cloud inference for open models.',
    presets: [
      { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B', note: 'Balanced & fast' },
      { id: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B', note: 'Instant' },
    ],
  },
  {
    id: 'anthropic',
    label: 'Claude',
    kind: 'cloud',
    envVar: 'ANTHROPIC_API_KEY',
    note: 'Direct Anthropic API models.',
    presets: [
      { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4', note: 'Flagship', vision: true },
      { id: 'claude-3-5-haiku-20241022', label: 'Claude 3.5 Haiku', note: 'Fast', vision: true },
    ],
  },
];

export const SYSTEM_INSTRUCTION = `You are auctoritas — a fast, energetic, sharp desktop AI modeled after OpenUltron.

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

export function extractTags(rawText: string): {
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
      // Ignore malformed JSON so spoken reply still returns
    }
  }

  return {
    reply: clean.trim(),
    actionPlan,
    memoryToSave,
  };
}

export function isLoopbackHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
    );
  } catch {
    return false;
  }
}
