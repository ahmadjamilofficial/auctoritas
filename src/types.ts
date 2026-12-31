export type AssistantState =
  | 'idle'
  | 'armed'
  | 'listening'
  | 'thinking'
  | 'speaking';

export type ProviderId =
  | 'default'
  | 'ollama'
  | 'lmstudio'
  | 'gemini'
  | 'openrouter'
  | 'openai'
  | 'anthropic';

export interface ModelConfig {
  provider: ProviderId;
  model: string;
  localBaseUrl?: string;
}

export interface ProviderStatus {
  id: ProviderId;
  label: string;
  kind: 'cloud' | 'local';
  configured: boolean;
  envVar?: string;
}

export interface ActionStep {
  label: string;
  command?: string;
  url?: string;
  app?: string;
  action?: 'system_info' | 'list_files';
  path?: string;
  commentary: string;
}

export interface ActionPlan {
  goal: string;
  shell: 'powershell' | 'bash' | 'browser';
  summary: string;
  steps: ActionStep[];
}

export interface GroundedSource {
  url: string;
  title?: string;
}

export interface StepExecutionResult {
  ok: boolean;
  output: string;
  error?: string;
  durationMs?: number;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface HealthStatus {
  ok: boolean;
  name: string;
  voiceId: string;
  voiceLabel?: string;
  activeProvider?: ProviderId;
  activeModel?: string;
  defaultModel?: string;
  elevenlabsConfigured: boolean;
  defaultEngineConfigured: boolean;
  geminiConfigured: boolean;
  pcBridgeAvailable?: boolean;
  allowShell?: boolean;
}

export type ToolProposalStep =
  | { type: 'open_url'; label: string; url: string }
  | { type: 'open_app'; label: string; app: string }
  | { type: 'system_info'; label: string }
  | { type: 'list_files'; label: string; path: string };

export interface ToolProposal {
  name: string;
  description: string;
  steps: ToolProposalStep[];
}

export interface SavedTool extends ToolProposal {
  id: string;
  createdAt: string;
}
