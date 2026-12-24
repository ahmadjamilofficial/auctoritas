import { RefreshCw, X } from 'lucide-react';
import { useState } from 'react';
import { PROVIDERS, isLoopbackHttpUrl } from '../data/models';
import type { ModelConfig, ProviderId, ProviderStatus } from '../types';

interface ModelsDrawerProps {
  config: ModelConfig;
  providerStatuses: ProviderStatus[];
  onChange: (next: ModelConfig) => void;
  onClose: () => void;
}

export function ModelsDrawer({
  config,
  providerStatuses,
  onChange,
  onClose,
}: ModelsDrawerProps) {
  const [detectedModels, setDetectedModels] = useState<string[]>([]);
  const [detectState, setDetectState] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [detectMessage, setDetectMessage] = useState<string>('');

  const activeDef =
    PROVIDERS.find((p) => p.id === config.provider) ?? PROVIDERS[0];
  const activeStatus = providerStatuses.find((p) => p.id === activeDef.id);
  const localUrl = config.localBaseUrl || activeDef.defaultBaseUrl || '';

  function handleSelectProvider(id: ProviderId) {
    const def = PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[0];
    setDetectedModels([]);
    setDetectState('idle');
    setDetectMessage('');
    onChange({
      provider: def.id,
      model: def.presets[0]?.id || '',
      localBaseUrl: def.defaultBaseUrl,
    });
  }

  async function handleDetectLocalModels() {
    if (!activeDef.defaultBaseUrl) return;
    const base = localUrl.trim().replace(/\/+$/, '');
    if (!isLoopbackHttpUrl(base)) {
      setDetectState('error');
      setDetectMessage('Use a local address (http://127.0.0.1 or http://localhost).');
      return;
    }

    setDetectState('loading');
    setDetectMessage('Scanning local models...');
    try {
      if (activeDef.id === 'ollama') {
        const res = await fetch(`${base}/api/tags`);
        if (!res.ok) throw new Error('Ollama returned an error.');
        const data = (await res.json()) as { models?: Array<{ name?: string }> };
        const names = (data.models || [])
          .map((m) => m.name || '')
          .filter(Boolean);
        setDetectedModels(names);
        if (names.length > 0) {
          onChange({ ...config, model: names[0], localBaseUrl: base });
          setDetectState('done');
          setDetectMessage(`Found ${names.length} installed model${names.length === 1 ? '' : 's'}.`);
        } else {
          setDetectState('done');
          setDetectMessage('Connected, no models pulled yet. Run: ollama pull llama3.2');
        }
      } else {
        const res = await fetch(`${base}/v1/models`);
        if (!res.ok) throw new Error('LM Studio returned an error.');
        const data = (await res.json()) as { data?: Array<{ id?: string }> };
        const names = (data.data || []).map((m) => m.id || '').filter(Boolean);
        setDetectedModels(names);
        if (names.length > 0) {
          onChange({ ...config, model: names[0], localBaseUrl: base });
          setDetectState('done');
          setDetectMessage(`Found ${names.length} loaded model${names.length === 1 ? '' : 's'}.`);
        } else {
          setDetectState('done');
          setDetectMessage('Connected, load a model inside LM Studio first.');
        }
      }
    } catch {
      setDetectState('error');
      setDetectMessage(
        activeDef.id === 'ollama'
          ? 'Could not reach Ollama. Start it locally and allow browser origin if needed.'
          : 'Could not reach LM Studio local server.'
      );
    }
  }

  return (
    <aside className="fixed inset-y-0 right-0 z-30 flex w-full max-w-md flex-col border-l border-neutral-200 bg-white">
      <div className="flex items-center justify-between border-b border-neutral-100 px-6 py-5">
        <h2 className="text-sm font-semibold text-neutral-900">Models</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close models panel"
          className="inline-flex h-8 w-8 items-center justify-center rounded-full text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5 text-sm">
        <div className="space-y-2">
          <p className="text-xs font-medium text-neutral-400">Provider</p>
          <div className="grid grid-cols-2 gap-2">
            {PROVIDERS.map((p) => {
              const selected = p.id === activeDef.id;
              const status = providerStatuses.find((s) => s.id === p.id);
              const readyLabel =
                p.kind === 'local'
                  ? 'Local'
                  : status?.configured
                    ? 'Ready'
                    : 'Env key';
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleSelectProvider(p.id)}
                  className={`flex min-h-[44px] items-center justify-between rounded-lg border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff5500] ${
                    selected
                      ? 'border-[#ff5500] bg-[#fff5f0] text-neutral-900'
                      : 'border-neutral-200 bg-white text-neutral-700 hover:border-orange-300'
                  }`}
                >
                  <span className="text-xs font-medium">{p.label}</span>
                  <span
                    className={`text-[10px] font-medium ${
                      selected
                        ? 'text-[#ff5500]'
                        : readyLabel === 'Ready' || readyLabel === 'Local'
                          ? 'text-neutral-500'
                          : 'text-neutral-400'
                    }`}
                  >
                    {readyLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2 border-t border-neutral-100 pt-5">
          <p className="text-xs leading-relaxed text-neutral-600">{activeDef.note}</p>
          {activeDef.kind === 'cloud' && activeDef.envVar && !activeStatus?.configured && (
            <p className="text-xs text-[#d64500]">
              Set <code className="font-mono">{activeDef.envVar}</code> in your{' '}
              <code className="font-mono">.env</code> or Secrets to activate {activeDef.label}.
            </p>
          )}
        </div>

        {activeDef.kind === 'local' && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="local-base-url"
                className="text-xs font-medium text-neutral-400"
              >
                Local server URL
              </label>
              <button
                type="button"
                onClick={() => void handleDetectLocalModels()}
                disabled={detectState === 'loading'}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#ff5500] hover:underline disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3 w-3 ${detectState === 'loading' ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                Detect models
              </button>
            </div>
            <input
              id="local-base-url"
              type="text"
              value={localUrl}
              onChange={(e) =>
                onChange({ ...config, localBaseUrl: e.target.value })
              }
              className="w-full rounded-lg border border-neutral-200 px-3 py-2 font-mono text-xs text-neutral-900 focus:border-[#ff5500] focus:outline-none"
            />
            {detectMessage && (
              <p
                className={`text-xs ${
                  detectState === 'error' ? 'text-[#d64500]' : 'text-neutral-500'
                }`}
              >
                {detectMessage}
              </p>
            )}
          </div>
        )}

        <div className="space-y-2.5 border-t border-neutral-100 pt-5">
          <p className="text-xs font-medium text-neutral-400">
            {detectedModels.length > 0 ? 'Detected local models' : 'Preset models'}
          </p>
          <div className="divide-y divide-neutral-100">
            {detectedModels.length > 0
              ? detectedModels.map((modelName) => {
                  const selected = config.model === modelName;
                  return (
                    <button
                      key={modelName}
                      type="button"
                      onClick={() => onChange({ ...config, model: modelName })}
                      className={`flex w-full items-center justify-between py-2.5 text-left text-xs transition-colors ${
                        selected
                          ? 'font-semibold text-[#ff5500]'
                          : 'text-neutral-700 hover:text-neutral-900'
                      }`}
                    >
                      <span className="truncate font-mono">{modelName}</span>
                      <span>{selected ? 'Active' : 'Use'}</span>
                    </button>
                  );
                })
              : activeDef.presets.map((preset) => {
                  const selected = config.model === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => onChange({ ...config, model: preset.id })}
                      className={`flex w-full items-center justify-between gap-3 py-2.5 text-left transition-colors ${
                        selected ? 'text-[#ff5500]' : 'text-neutral-800 hover:text-neutral-950'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium">{preset.label}</p>
                        <p className="truncate text-[11px] text-neutral-400">
                          {preset.note}
                          {preset.vision ? ' · Vision' : ''}
                        </p>
                      </div>
                      <span className="shrink-0 text-[11px] font-medium">
                        {selected ? 'Active' : 'Use'}
                      </span>
                    </button>
                  );
                })}
          </div>
        </div>

        <div className="space-y-2 border-t border-neutral-100 pt-5">
          <label
            htmlFor="custom-model-id"
            className="block text-xs font-medium text-neutral-400"
          >
            Custom model ID
          </label>
          <input
            id="custom-model-id"
            type="text"
            value={config.model}
            onChange={(e) => onChange({ ...config, model: e.target.value })}
            placeholder="e.g. mistral, qwen2.5:14b, openai/o3-mini"
            className="w-full rounded-lg border border-neutral-200 px-3 py-2 font-mono text-xs text-neutral-900 focus:border-[#ff5500] focus:outline-none"
          />
        </div>
      </div>
    </aside>
  );
}
