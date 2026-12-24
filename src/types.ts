export type AssistantState =
  | 'idle'
  | 'armed'
  | 'listening'
  | 'thinking'
  | 'speaking';

export interface ActionStep {
  label: string;
  command?: string;
  url?: string;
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
  elevenlabsConfigured: boolean;
  geminiConfigured: boolean;
}
