import {
  ArrowUp,
  Camera,
  CameraOff,
  Check,
  Copy,
  ExternalLink,
  Hand,
  Mic,
  MicOff,
  Play,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { JigglyOrb } from './components/JigglyOrb';
import type {
  ActionPlan,
  ActionStep,
  AssistantState,
  ChatTurn,
  GroundedSource,
  HealthStatus,
  StepExecutionResult,
  SavedTool,
  ToolProposal,
} from './types';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const STORAGE_KEY_MEMORY = 'auctoritas_memories_v1';
const STORAGE_KEY_CLAP = 'auctoritas_clap_pref_v1';
const WAKE_PHRASE = "Yeah—I'm here!";

function getSpeechRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function isSleepPhrase(text: string): boolean {
  const normalized = text.trim().toLowerCase().replace(/[.,!?]+$/g, '');
  return (
    normalized === 'stop' ||
    normalized === 'sleep' ||
    normalized === 'go to sleep' ||
    normalized === 'stand down' ||
    normalized === 'quiet' ||
    normalized === 'never mind'
  );
}

function formatStepOutput(
  step: ActionStep,
  data: {
    ok?: boolean;
    stdout?: string;
    stderr?: string;
    error?: string;
    output?: string;
    url?: string;
    app?: string;
    system?: string;
    release?: string;
    machine?: string;
    hostname?: string;
    python?: string;
    cpuCount?: number;
    diskFreeGb?: number;
    diskTotalGb?: number;
    path?: string;
    entries?: Array<{ name: string; type: string; sizeBytes?: number | null }>;
  }
): string {
  if (!data.ok && data.error) return data.error;
  if (step.url) {
    return data.ok ? `Opened ${data.url || step.url}` : data.error || 'Could not open URL.';
  }
  if (step.app) {
    return data.output || (data.ok ? `Launched ${data.app || step.app}.` : 'Could not open app.');
  }
  if (step.action === 'system_info') {
    return [
      `OS: ${data.system || 'Unknown'} ${data.release || ''} (${data.machine || ''})`,
      `Host: ${data.hostname || 'local'}`,
      `CPU cores: ${data.cpuCount ?? '?'}`,
      `Disk free: ${data.diskFreeGb ?? '?'} GB / ${data.diskTotalGb ?? '?'} GB`,
      `Python: ${data.python || '?'}`,
    ].join('\n');
  }
  if (step.action === 'list_files') {
    const list = (data.entries || [])
      .map((e) => (e.type === 'dir' ? `[dir] ${e.name}` : `${e.name}`))
      .join('\n');
    return `${data.path || step.path || 'Desktop'}\n${list || '(empty folder)'}`;
  }
  return (
    [data.stdout, data.stderr, data.output, data.error].filter(Boolean).join('\n').trim() ||
    (data.ok ? 'Completed with no output.' : 'Command failed.')
  );
}

export default function App() {
  const [state, setState] = useState<AssistantState>('idle');
  const [subtitle, setSubtitle] = useState<string>(
    'Tap the orb, press Space, or clap to start.'
  );
  const [inputText, setInputText] = useState<string>('');
  const [history, setHistory] = useState<ChatTurn[]>([]);
  const [memories, setMemories] = useState<string[]>(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY_MEMORY);
      if (!saved) return [];
      const parsed = JSON.parse(saved);
      return Array.isArray(parsed)
        ? parsed.filter((v): v is string => typeof v === 'string').slice(0, 30)
        : [];
    } catch {
      return [];
    }
  });

  const [actionPlan, setActionPlan] = useState<ActionPlan | null>(null);
  const [toolProposal, setToolProposal] = useState<ToolProposal | null>(null);
  const [savedTools, setSavedTools] = useState<SavedTool[]>([]);
  const [toolCapabilities, setToolCapabilities] = useState<Array<{ id: string; label: string; available: boolean }>>([]);
  const [toolRunStatus, setToolRunStatus] = useState<string>('');
  const [sources, setSources] = useState<GroundedSource[]>([]);
  const [stepResults, setStepResults] = useState<Record<number, StepExecutionResult>>({});
  const [runningStepIdx, setRunningStepIdx] = useState<number | null>(null);
  const [runningAllSteps, setRunningAllSteps] = useState<boolean>(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [conversationMode, setConversationMode] = useState<boolean>(false);
  const [clapEnabled, setClapEnabled] = useState<boolean>(false);
  const [cameraEnabled, setCameraEnabled] = useState<boolean>(false);
  const [pilotOpen, setPilotOpen] = useState<boolean>(false);
  const [health, setHealth] = useState<HealthStatus | null>(null);

  const audioLevelRef = useRef<number>(0);
  const frequencyBinsRef = useRef<Uint8Array | null>(null);
  const clapPulseRef = useRef<number>(0);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const playbackSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const playbackRafRef = useRef<number>(0);
  const fallbackWaveRef = useRef<number>(0);
  const relistenTimerRef = useRef<number>(0);
  const wakeAudioBufferRef = useRef<AudioBuffer | null>(null);

  const clapStreamRef = useRef<MediaStream | null>(null);
  const clapRafRef = useRef<number>(0);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const requestAbortRef = useRef<AbortController | null>(null);

  const stateRef = useRef<AssistantState>(state);
  const cameraEnabledRef = useRef<boolean>(cameraEnabled);
  const clapEnabledRef = useRef<boolean>(clapEnabled);
  const conversationModeRef = useRef<boolean>(conversationMode);
  const historyRef = useRef<ChatTurn[]>(history);
  const memoriesRef = useRef<string[]>(memories);
  const healthRef = useRef<HealthStatus | null>(health);
  const startVoiceListenRef = useRef<() => void>(() => undefined);
  const runStepRef = useRef<(idx: number, step: ActionStep) => Promise<boolean>>(
    async () => false
  );

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    cameraEnabledRef.current = cameraEnabled;
  }, [cameraEnabled]);

  useEffect(() => {
    clapEnabledRef.current = clapEnabled;
  }, [clapEnabled]);

  useEffect(() => {
    conversationModeRef.current = conversationMode;
  }, [conversationMode]);

  useEffect(() => {
    historyRef.current = history;
  }, [history]);

  useEffect(() => {
    healthRef.current = health;
  }, [health]);

  useEffect(() => {
    memoriesRef.current = memories;
    try {
      window.localStorage.setItem(STORAGE_KEY_MEMORY, JSON.stringify(memories));
    } catch {
      // Ignore storage errors
    }
  }, [memories]);

  useEffect(() => {
    fetch('/api/tools')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { tools?: SavedTool[] } | null) => setSavedTools(Array.isArray(data?.tools) ? data!.tools! : []))
      .catch(() => undefined);
    fetch('/api/tools/capabilities')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { capabilities?: Array<{ id: string; label: string; available: boolean }> } | null) =>
        setToolCapabilities(Array.isArray(data?.capabilities) ? data.capabilities : []))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    fetch('/api/health')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: HealthStatus | null) => {
        if (data) setHealth(data);
      })
      .catch(() => undefined);
  }, []);

  const ensureAudioContext = useCallback(() => {
    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      audioCtxRef.current = new AudioCtx();
    }
    if (audioCtxRef.current.state === 'suspended') {
      void audioCtxRef.current.resume();
    }
    return audioCtxRef.current;
  }, []);

  const playAudioBuffer = useCallback(
    async (audioBuffer: AudioBuffer) => {
      const ctx = ensureAudioContext();
      const source = ctx.createBufferSource();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.6;
      const bins = new Uint8Array(analyser.frequencyBinCount);
      frequencyBinsRef.current = bins;

      source.buffer = audioBuffer;
      source.connect(analyser);
      analyser.connect(ctx.destination);
      playbackSourceRef.current = source;

      const updateMeter = () => {
        analyser.getByteFrequencyData(bins);
        let sum = 0;
        for (let i = 0; i < 48 && i < bins.length; i++) {
          sum += bins[i];
        }
        audioLevelRef.current = Math.min(1, sum / (48 * 155));
        playbackRafRef.current = requestAnimationFrame(updateMeter);
      };
      playbackRafRef.current = requestAnimationFrame(updateMeter);

      await new Promise<void>((resolve) => {
        source.onended = () => {
          cancelAnimationFrame(playbackRafRef.current);
          audioLevelRef.current = 0;
          frequencyBinsRef.current = null;
          playbackSourceRef.current = null;
          setState(clapEnabledRef.current ? 'armed' : 'idle');
          resolve();
        };
        source.start(0);
      });
    },
    [ensureAudioContext]
  );

  const warmWakeClip = useCallback(async () => {
    if (wakeAudioBufferRef.current) return;
    try {
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: WAKE_PHRASE }),
      });
      if (!res.ok) return;
      const arrayBuffer = await res.arrayBuffer();
      const ctx = ensureAudioContext();
      wakeAudioBufferRef.current = await ctx.decodeAudioData(arrayBuffer);
    } catch {
      // Silent warmup failure
    }
  }, [ensureAudioContext]);

  const playWakeTone = useCallback(() => {
    try {
      const ctx = ensureAudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(560, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(860, ctx.currentTime + 0.08);
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.06, ctx.currentTime + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.17);
    } catch {
      // Ignore
    }
  }, [ensureAudioContext]);

  const stopSpeaking = useCallback(() => {
    clearTimeout(relistenTimerRef.current);
    cancelAnimationFrame(playbackRafRef.current);
    clearInterval(fallbackWaveRef.current);
    if (playbackSourceRef.current) {
      try {
        playbackSourceRef.current.stop();
      } catch {
        // Already stopped
      }
      playbackSourceRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    audioLevelRef.current = 0;
    frequencyBinsRef.current = null;
    setState(clapEnabledRef.current ? 'armed' : 'idle');
  }, []);

  const speakWithFallbackBrowserVoice = useCallback((text: string): Promise<void> => {
    return new Promise((resolve) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        resolve();
        return;
      }
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = 1.15;
      utterance.pitch = 1.04;

      setState('speaking');
      let tick = 0;
      fallbackWaveRef.current = window.setInterval(() => {
        tick += 0.4;
        audioLevelRef.current = 0.3 + Math.abs(Math.sin(tick * 2.3)) * 0.45;
      }, 45);

      const done = () => {
        clearInterval(fallbackWaveRef.current);
        audioLevelRef.current = 0;
        frequencyBinsRef.current = null;
        setState(clapEnabledRef.current ? 'armed' : 'idle');
        resolve();
      };

      utterance.onend = done;
      utterance.onerror = done;
      window.speechSynthesis.speak(utterance);
    });
  }, []);

  const speakText = useCallback(
    async (text: string, continueListening = false) => {
      const cleaned = text.trim();
      if (!cleaned) return;
      stopSpeaking();
      setState('speaking');

      const maybeRelisten = () => {
        if (continueListening && conversationModeRef.current) {
          clearTimeout(relistenTimerRef.current);
          relistenTimerRef.current = window.setTimeout(() => {
            if (
              conversationModeRef.current &&
              (stateRef.current === 'idle' || stateRef.current === 'armed')
            ) {
              startVoiceListenRef.current();
            }
          }, 220);
        }
      };

      try {
        const res = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: cleaned }),
        });

        if (!res.ok) {
          await speakWithFallbackBrowserVoice(cleaned);
          maybeRelisten();
          return;
        }

        const arrayBuffer = await res.arrayBuffer();
        const ctx = ensureAudioContext();
        const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
        await playAudioBuffer(audioBuffer);
        maybeRelisten();
      } catch {
        await speakWithFallbackBrowserVoice(cleaned);
        maybeRelisten();
      }
    },
    [ensureAudioContext, playAudioBuffer, speakWithFallbackBrowserVoice, stopSpeaking]
  );

  const captureWebcamFrame = useCallback(async (): Promise<string | null> => {
    const video = videoRef.current;
    if (!cameraEnabledRef.current || !video) {
      return null;
    }

    // Ensure the stream is bound and a decoded video frame is ready (avoids blank/null captures).
    if (!video.srcObject && cameraStreamRef.current) {
      video.srcObject = cameraStreamRef.current;
      try {
        await video.play();
      } catch {
        // Autoplay may already be active
      }
    }

    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          video.removeEventListener('loadeddata', finish);
          video.removeEventListener('canplay', finish);
          window.clearTimeout(timer);
          resolve();
        };
        const timer = window.setTimeout(finish, 1500);
        video.addEventListener('loadeddata', finish, { once: true });
        video.addEventListener('canplay', finish, { once: true });
      });
    }

    if (video.videoWidth === 0 || video.videoHeight === 0) {
      return null;
    }

    const maxW = 768;
    const scale = video.videoWidth > maxW ? maxW / video.videoWidth : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    return dataUrl.startsWith('data:image/jpeg;base64,') && dataUrl.length > 100
      ? dataUrl
      : null;
  }, []);

  const submitPrompt = useCallback(
    async (rawPrompt: string, fromVoice = false) => {
      const prompt = rawPrompt.trim();
      if (!prompt) return;

      if (fromVoice && isSleepPhrase(prompt)) {
        setConversationMode(false);
        stopSpeaking();
        setSubtitle('Standing by. Clap whenever you need me.');
        return;
      }

      clearTimeout(relistenTimerRef.current);
      requestAbortRef.current?.abort();
      const controller = new AbortController();
      requestAbortRef.current = controller;
      const timeoutId = window.setTimeout(() => controller.abort(), 25000);

      stopSpeaking();
      setInputText('');
      setState('thinking');
      setSubtitle('...');

      const imageDataUrl = (await captureWebcamFrame()) ?? undefined;

      try {
        // Model provider, model ID, and keys are strictly driven by the CLI config on the server.
        const res = await fetch('/api/assistant', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            message: prompt,
            imageDataUrl,
            history: historyRef.current.slice(-6),
            memories: memoriesRef.current.slice(-16),
          }),
        });

        const data = (await res.json()) as {
          reply?: string;
          actionPlan?: ActionPlan | null;
          memoryToSave?: string | null;
          sources?: GroundedSource[];
          toolProposal?: ToolProposal | null;
        };

        if (!res.ok || !data.reply) {
          setSubtitle('Say that one more time?');
          setState(clapEnabledRef.current ? 'armed' : 'idle');
          return;
        }

        setHistory((prev) => [
          ...prev.slice(-8),
          { role: 'user', text: prompt },
          { role: 'assistant', text: data.reply! },
        ]);
        setSubtitle(data.reply);

        if (data.memoryToSave) {
          setMemories((prev) =>
            prev.includes(data.memoryToSave!)
              ? prev
              : [...prev.slice(-29), data.memoryToSave!]
          );
        }

        if (data.toolProposal) {
          setToolProposal(data.toolProposal);
          setPilotOpen(true);
          setToolRunStatus('Review this proposed workflow before saving it.');
        } else {
          setToolProposal(null);
        }

        if (data.actionPlan) {
          const plan = data.actionPlan;
          setActionPlan(plan);
          setStepResults({});
          setPilotOpen(true);

          // Automatically execute safe non-shell desktop actions when the local PC companion is paired.
          if (healthRef.current?.pcBridgeAvailable) {
            void (async () => {
              for (let i = 0; i < plan.steps.length; i++) {
                const step = plan.steps[i];
                const isSafeAuto =
                  !step.command &&
                  Boolean(
                    step.app ||
                      step.url ||
                      step.action === 'system_info' ||
                      step.action === 'list_files'
                  );
                if (!isSafeAuto) break;
                const ok = await runStepRef.current(i, step);
                if (!ok) break;
              }
            })();
          }
        }
        if (Array.isArray(data.sources) && data.sources.length > 0) {
          setSources(data.sources);
        }

        await speakText(data.reply, fromVoice && conversationModeRef.current);
      } catch {
        setSubtitle('Say that one more time?');
        setState(clapEnabledRef.current ? 'armed' : 'idle');
      } finally {
        clearTimeout(timeoutId);
      }
    },
    [captureWebcamFrame, speakText, stopSpeaking]
  );

  const startVoiceListen = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;

    clearTimeout(relistenTimerRef.current);
    stopSpeaking();

    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore
      }
    }

    const recognition = new Ctor();
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.lang = 'en-US';
    recognitionRef.current = recognition;

    let finalTranscript = '';

    recognition.onresult = (event) => {
      let interim = '';
      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        const part = res[0]?.transcript || '';
        if (res.isFinal) {
          finalTranscript += part;
        } else {
          interim += part;
        }
      }
      const display = (finalTranscript || interim).trim();
      if (display) {
        setSubtitle(display);
      }
    };

    recognition.onerror = (ev) => {
      recognitionRef.current = null;
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        setConversationMode(false);
      }
      if (stateRef.current === 'listening') {
        setState(clapEnabledRef.current ? 'armed' : 'idle');
      }
    };

    recognition.onend = () => {
      recognitionRef.current = null;
      const spoken = finalTranscript.trim();
      if (spoken) {
        void submitPrompt(spoken, true);
      } else if (stateRef.current === 'listening') {
        setState(clapEnabledRef.current ? 'armed' : 'idle');
        setConversationMode(false);
      }
    };

    setConversationMode(true);
    setState('listening');
    setSubtitle('Listening...');
    try {
      recognition.start();
    } catch {
      setConversationMode(false);
      setState(clapEnabledRef.current ? 'armed' : 'idle');
    }
  }, [stopSpeaking, submitPrompt]);

  useEffect(() => {
    startVoiceListenRef.current = startVoiceListen;
  }, [startVoiceListen]);

  const stopClapListener = useCallback(() => {
    cancelAnimationFrame(clapRafRef.current);
    if (clapStreamRef.current) {
      clapStreamRef.current.getTracks().forEach((track) => track.stop());
      clapStreamRef.current = null;
    }
    setClapEnabled(false);
    try {
      window.localStorage.setItem(STORAGE_KEY_CLAP, '0');
    } catch {
      // Ignore
    }
    if (stateRef.current === 'armed') {
      setState('idle');
      setSubtitle('Clap wake paused.');
    }
  }, []);

  const startClapListener = useCallback(async () => {
    if (clapStreamRef.current) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      clapStreamRef.current = stream;

      const ctx = ensureAudioContext();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);

      void warmWakeClip();

      const timeData = new Uint8Array(analyser.fftSize);
      let prevRms = 0;
      let lastClapAt = 0;

      setClapEnabled(true);
      try {
        window.localStorage.setItem(STORAGE_KEY_CLAP, '1');
      } catch {
        // Ignore
      }
      if (stateRef.current === 'idle') {
        setState('armed');
        setSubtitle('Clap sharply to wake auctoritas.');
      }

      const loop = () => {
        if (!clapStreamRef.current) return;
        analyser.getByteTimeDomainData(timeData);
        let sumSq = 0;
        let maxAbs = 0;
        for (let i = 0; i < timeData.length; i++) {
          const norm = (timeData[i] - 128) / 128;
          sumSq += norm * norm;
          const abs = Math.abs(norm);
          if (abs > maxAbs) maxAbs = abs;
        }
        const rms = Math.sqrt(sumSq / timeData.length);
        const now = performance.now();

        if (stateRef.current === 'armed' || stateRef.current === 'listening') {
          audioLevelRef.current = Math.min(1, rms * 3.8);
        }

        const isTransient = maxAbs > 0.52 && rms > 0.08 && rms > prevRms * 1.9;
        prevRms = prevRms * 0.72 + rms * 0.28;

        if (
          isTransient &&
          now - lastClapAt > 1200 &&
          (stateRef.current === 'armed' || stateRef.current === 'idle')
        ) {
          lastClapAt = now;
          clapPulseRef.current += 1;
          playWakeTone();
          setConversationMode(true);
          void (async () => {
            setSubtitle(WAKE_PHRASE);
            setState('speaking');
            if (wakeAudioBufferRef.current) {
              await playAudioBuffer(wakeAudioBufferRef.current);
            } else {
              await speakText(WAKE_PHRASE, false);
            }
            startVoiceListenRef.current();
          })();
        }

        clapRafRef.current = requestAnimationFrame(loop);
      };

      clapRafRef.current = requestAnimationFrame(loop);
    } catch {
      setClapEnabled(false);
    }
  }, [ensureAudioContext, playAudioBuffer, playWakeTone, speakText, warmWakeClip]);

  const toggleClapListener = useCallback(() => {
    if (clapEnabledRef.current) {
      stopClapListener();
    } else {
      void startClapListener();
    }
  }, [startClapListener, stopClapListener]);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(STORAGE_KEY_CLAP) === '1') {
        void startClapListener();
      }
    } catch {
      // Ignore
    }
  }, [startClapListener]);

  useEffect(() => {
    if (!cameraEnabled) return;
    const video = videoRef.current;
    const stream = cameraStreamRef.current;
    if (!video || !stream) return;
    if (video.srcObject !== stream) {
      video.srcObject = stream;
    }
    const tryPlay = () => {
      void video.play().catch(() => undefined);
    };
    tryPlay();
    video.addEventListener('loadedmetadata', tryPlay);
    return () => {
      video.removeEventListener('loadedmetadata', tryPlay);
    };
  }, [cameraEnabled]);

  const toggleCamera = useCallback(async () => {
    if (cameraEnabledRef.current) {
      cameraStreamRef.current?.getTracks().forEach((t) => t.stop());
      cameraStreamRef.current = null;
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      setCameraEnabled(false);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setSubtitle('Camera is unavailable in this browser or context.');
      return;
    }

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
      } catch (firstErr) {
        // Retry with generic constraints for desktop webcams that reject facingMode/resolution.
        const name = firstErr instanceof Error ? firstErr.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          throw firstErr;
        }
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      cameraStreamRef.current = stream;
      setCameraEnabled(true);
      setSubtitle('Camera ready—show me something and ask.');
    } catch (err) {
      cameraStreamRef.current = null;
      setCameraEnabled(false);
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setSubtitle('Camera permission blocked. Allow camera access in your browser and retry.');
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setSubtitle('No camera detected on this device.');
      } else {
        setSubtitle('Could not start camera. Check browser permissions or close other apps using it.');
      }
    }
  }, []);

  const handleOrbClick = useCallback(() => {
    void warmWakeClip();
    if (stateRef.current === 'speaking') {
      stopSpeaking();
      startVoiceListenRef.current();
      return;
    }
    if (stateRef.current === 'listening') {
      setConversationMode(false);
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore
      }
      return;
    }
    if (stateRef.current !== 'thinking') {
      clapPulseRef.current += 1;
      startVoiceListenRef.current();
    }
  }, [stopSpeaking, warmWakeClip]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      handleOrbClick();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleOrbClick]);

  useEffect(() => {
    return () => {
      clearTimeout(relistenTimerRef.current);
      requestAbortRef.current?.abort();
      cancelAnimationFrame(clapRafRef.current);
      cancelAnimationFrame(playbackRafRef.current);
      clearInterval(fallbackWaveRef.current);
      clapStreamRef.current?.getTracks().forEach((t) => t.stop());
      cameraStreamRef.current?.getTracks().forEach((t) => t.stop());
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore
      }
    };
  }, []);

  async function runStepOnDesktop(idx: number, step: ActionStep): Promise<boolean> {
    const bridgeReady = Boolean(healthRef.current?.pcBridgeAvailable);

    if (step.url && !bridgeReady) {
      window.open(step.url, '_blank', 'noopener,noreferrer');
      setStepResults((prev) => ({
        ...prev,
        [idx]: { ok: true, output: `Opened ${step.url} in browser.` },
      }));
      return true;
    }

    setRunningStepIdx(idx);
    if (step.commentary) {
      setSubtitle(step.commentary);
      void speakText(step.commentary, false);
    }

    let endpointPath = '/api/pc/execute';
    let payload: Record<string, unknown> = { command: step.command || '' };
    if (step.url) {
      endpointPath = '/api/pc/open-url';
      payload = { url: step.url };
    } else if (step.app) {
      endpointPath = '/api/pc/open-app';
      payload = { app: step.app };
    } else if (step.action === 'system_info') {
      endpointPath = '/api/pc/system-info';
      payload = {};
    } else if (step.action === 'list_files') {
      endpointPath = '/api/pc/list-files';
      payload = { path: step.path || 'Desktop' };
    }

    try {
      const res = await fetch(endpointPath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        stdout?: string;
        stderr?: string;
        error?: string;
        output?: string;
        durationMs?: number;
        url?: string;
        app?: string;
        system?: string;
        release?: string;
        machine?: string;
        hostname?: string;
        python?: string;
        cpuCount?: number;
        diskFreeGb?: number;
        diskTotalGb?: number;
        path?: string;
        entries?: Array<{ name: string; type: string; sizeBytes?: number | null }>;
      };

      setStepResults((prev) => ({
        ...prev,
        [idx]: {
          ok: Boolean(data.ok),
          output: formatStepOutput(step, data),
          error: data.ok ? undefined : data.error,
          durationMs: data.durationMs,
        },
      }));
      return Boolean(data.ok);
    } catch {
      setStepResults((prev) => ({
        ...prev,
        [idx]: {
          ok: false,
          output: 'Run npm run auctoritas locally so auctoritas can access your Desktop directly.',
        },
      }));
      return false;
    } finally {
      setRunningStepIdx(null);
    }
  }

  runStepRef.current = runStepOnDesktop;

  async function runAllStepsOnDesktop() {
    if (!actionPlan || runningAllSteps) return;
    setRunningAllSteps(true);
    try {
      for (let i = 0; i < actionPlan.steps.length; i++) {
        const ok = await runStepOnDesktop(i, actionPlan.steps[i]);
        if (!ok) break;
      }
    } finally {
      setRunningAllSteps(false);
    }
  }

  function handleCopy(text: string, key: string) {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1500);
  }

  const stateLabel =
    state === 'armed'
      ? 'clap wake active'
      : state === 'listening'
        ? conversationMode
          ? 'in conversation'
          : 'listening'
        : state === 'thinking'
          ? 'thinking'
          : state === 'speaking'
            ? 'speaking'
            : 'ready';

  return (
    <div className="relative flex min-h-screen flex-col bg-white text-neutral-900">
      <header className="flex items-center justify-between gap-6 px-6 py-5 sm:px-10">
        <span className="whitespace-nowrap shrink-0 text-base font-semibold tracking-tight text-neutral-900">
          auctoritas
        </span>

        <span className="hidden whitespace-nowrap font-mono text-[11px] text-neutral-400 sm:inline">
          {stateLabel}
        </span>

        <button
          type="button"
          onClick={() => setPilotOpen((open) => !open)}
          className={`whitespace-nowrap shrink-0 rounded text-sm font-medium transition-colors hover:text-[#ff5500] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff5500]/40 ${
            pilotOpen ? 'text-[#ff5500]' : 'text-neutral-600'
          }`}
        >
          {actionPlan
            ? `Pilot · ${actionPlan.steps.length}`
            : memories.length > 0
              ? `Pilot · ${memories.length}`
              : 'Pilot'}
        </button>
      </header>

      <main className="relative flex flex-1 flex-col items-center justify-center px-6 pb-8">
        <JigglyOrb
          state={state}
          audioLevelRef={audioLevelRef}
          frequencyBinsRef={frequencyBinsRef}
          clapPulseRef={clapPulseRef}
          onClick={handleOrbClick}
        />

        <p
          aria-live="polite"
          className="mt-4 max-w-[48ch] text-center text-[15px] leading-relaxed text-neutral-700"
        >
          {subtitle}
        </p>

        {cameraEnabled && (
          <div className="fixed bottom-28 right-6 z-20 w-44 overflow-hidden rounded-2xl border border-orange-200 bg-white shadow-sm sm:w-52">
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              className="aspect-[4/3] w-full scale-x-[-1] object-cover"
            />
            <button
              type="button"
              onClick={() => void toggleCamera()}
              aria-label="Turn off camera"
              className="absolute right-2 top-2 inline-flex h-7 w-7 items-center justify-center rounded-full bg-white/90 text-neutral-800 hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff5500]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}
      </main>

      <footer className="mx-auto flex w-full max-w-2xl flex-col items-center gap-4 px-6 pb-8">
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={toggleClapListener}
            className={`inline-flex min-h-[40px] items-center gap-2 whitespace-nowrap rounded-full px-4 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff5500] ${
              clapEnabled
                ? 'bg-[#ff5500] text-white'
                : 'border border-neutral-200 bg-white text-neutral-700 hover:border-orange-300 hover:text-[#ff5500]'
            }`}
          >
            <Hand className="h-3.5 w-3.5" aria-hidden="true" />
            {clapEnabled ? 'Clap wake on' : 'Clap wake'}
          </button>

          <button
            type="button"
            onClick={handleOrbClick}
            className={`inline-flex min-h-[40px] items-center gap-2 whitespace-nowrap rounded-full px-4 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff5500] ${
              state === 'listening'
                ? 'bg-[#ff5500] text-white'
                : state === 'speaking'
                  ? 'bg-neutral-900 text-white'
                  : 'border border-neutral-200 bg-white text-neutral-700 hover:border-orange-300 hover:text-[#ff5500]'
            }`}
          >
            {state === 'speaking' ? (
              <>
                <Square className="h-3.5 w-3.5" aria-hidden="true" />
                Interrupt
              </>
            ) : state === 'listening' ? (
              <>
                <MicOff className="h-3.5 w-3.5" aria-hidden="true" />
                Stop listening
              </>
            ) : (
              <>
                <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                Talk
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => void toggleCamera()}
            className={`inline-flex min-h-[40px] items-center gap-2 whitespace-nowrap rounded-full px-4 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff5500] ${
              cameraEnabled
                ? 'bg-[#ff5500] text-white'
                : 'border border-neutral-200 bg-white text-neutral-700 hover:border-orange-300 hover:text-[#ff5500]'
            }`}
          >
            {cameraEnabled ? (
              <>
                <CameraOff className="h-3.5 w-3.5" aria-hidden="true" />
                Camera on
              </>
            ) : (
              <>
                <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                Camera
              </>
            )}
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitPrompt(inputText, false);
          }}
          className="flex w-full items-center gap-3 border-b border-neutral-200 pb-2 focus-within:border-[#ff5500]"
        >
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder={
              cameraEnabled
                ? 'Ask about what is shown on your camera...'
                : 'Talk to auctoritas, or say "pilot mode install pytorch"...'
            }
            className="flex-1 bg-transparent text-sm text-neutral-900 placeholder:text-neutral-400 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!inputText.trim() || state === 'thinking'}
            aria-label="Send message"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#ff5500] text-white transition-colors hover:bg-[#e64b00] disabled:bg-neutral-200 disabled:text-neutral-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff5500] focus-visible:ring-offset-2"
          >
            <ArrowUp className="h-4 w-4" aria-hidden="true" />
          </button>
        </form>
      </footer>

      {pilotOpen && (
        <aside className="fixed inset-y-0 right-0 z-30 flex w-full max-w-md flex-col border-l border-neutral-200 bg-white">
          <div className="flex items-center justify-between border-b border-neutral-100 px-6 py-5">
            <h2 className="text-sm font-semibold text-neutral-900">Pilot &amp; Memory</h2>
            <button
              type="button"
              onClick={() => setPilotOpen(false)}
              aria-label="Close pilot panel"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
            {!actionPlan && sources.length === 0 && (
              <div className="space-y-3">
                <p className="text-sm text-neutral-500">
                  Say &ldquo;pilot mode&rdquo; followed by a desktop task to generate
                  executable steps. Models, voice ID, and PC access are configured via
                  CLI (<code className="font-mono text-xs text-neutral-700">npm run model</code>,{' '}
                  <code className="font-mono text-xs text-neutral-700">npm run voice</code>,{' '}
                  <code className="font-mono text-xs text-neutral-700">npm run pc</code>).
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setPilotOpen(false);
                    void submitPrompt('Pilot mode: search and install the PyTorch library', false);
                  }}
                  className="inline-flex min-h-[38px] items-center rounded-full border border-orange-200 px-4 py-1.5 text-xs font-medium text-[#ff5500] transition-colors hover:bg-[#fff2eb]"
                >
                  Try: Pilot mode install PyTorch
                </button>
              </div>
            )}

            {toolProposal && (
              <div className="space-y-3 rounded-xl border border-orange-200 bg-[#fff9f5] p-4">
                <div>
                  <p className="text-sm font-semibold text-neutral-900">New tool proposal: {toolProposal.name}</p>
                  <p className="mt-1 text-xs leading-relaxed text-neutral-600">{toolProposal.description}</p>
                  <p className="mt-2 text-[11px] text-neutral-500">The proposal is checked against the local capability schema. Saving does not execute it; running remains a separate click.</p>
                </div>
                <ol className="list-decimal space-y-1 pl-5 text-xs text-neutral-700">
                  {toolProposal.steps.map((step, idx) => <li key={idx}>{step.label} <span className="text-neutral-400">({step.type})</span></li>)}
                </ol>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={async () => {
                    setToolRunStatus('Validating proposal…');
                    const validation = await fetch('/api/tools/validate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(toolProposal) });
                    const checked = await validation.json();
                    if (!validation.ok || !checked.proposal) { setToolRunStatus(checked.error || 'Proposal validation failed.'); return; }
                    const res = await fetch('/api/tools', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(checked.proposal) });
                    const data = await res.json();
                    if (!res.ok || !data.tool) { setToolRunStatus(data.error || 'Could not save tool.'); return; }
                    setSavedTools((prev) => [...prev, data.tool as SavedTool]);
                    setToolProposal(null);
                    setToolRunStatus('Validated and saved. Run remains a separate action.');
                  }} className="rounded-full bg-[#ff5500] px-4 py-2 text-xs font-medium text-white">Validate & save</button>
                  <button type="button" onClick={() => setToolProposal(null)} className="rounded-full border border-neutral-300 px-4 py-2 text-xs font-medium text-neutral-700">Dismiss</button>
                </div>
              </div>
            )}

            <div className="space-y-3 rounded-xl border border-neutral-200 p-4">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-neutral-900">Available capabilities</p>
                <span className="text-[11px] text-neutral-400">{toolCapabilities.filter((item) => item.available).length}/{toolCapabilities.length} online</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {toolCapabilities.map((capability) => (
                  <div key={capability.id} className="flex items-center gap-2 text-[11px] text-neutral-600">
                    <span className={'h-1.5 w-1.5 rounded-full ' + (capability.available ? 'bg-emerald-500' : 'bg-neutral-300')} />
                    {capability.label}
                  </div>
                ))}
              </div>
              <p className="text-[10px] text-neutral-400">Capabilities reflect the paired desktop bridge. Offline capabilities cannot run until the bridge reconnects.</p>
            </div>

            <div className="space-y-3 rounded-xl border border-neutral-200 p-4">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-neutral-900">Dynamic tool library</p>
                <span className="text-[11px] text-neutral-400">{savedTools.length} saved</span>
              </div>
              {toolRunStatus && <p className="text-xs text-neutral-600">{toolRunStatus}</p>}
              {savedTools.length === 0 ? (
                <p className="text-xs text-neutral-500">Ask auctoritas to create a reusable tool. Review and approve its proposal here.</p>
              ) : savedTools.map((tool) => (
                <div key={tool.id} className="flex items-start justify-between gap-3 border-t border-neutral-100 pt-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-neutral-800">{tool.name}</p>
                    <p className="mt-1 text-xs text-neutral-500">{tool.description}</p>
                    <p className="mt-1 text-[10px] text-neutral-400">{tool.steps.length} approved steps</p>
                  </div>
                  <button type="button" onClick={async () => {
                    setToolRunStatus(`Running ${tool.name}…`);
                    const res = await fetch(`/api/tools/${encodeURIComponent(tool.id)}/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
                    const data = await res.json();
                    const detail = Array.isArray(data.results) ? JSON.stringify(data.results).slice(0, 700) : '';
                    setToolRunStatus(data.ok ? `${tool.name} completed. ${detail}` : `${data.error || `${tool.name} encountered an issue.`} ${detail}`.trim());
                  }} className="shrink-0 rounded-full border border-[#ff5500] px-3 py-1.5 text-xs font-medium text-[#ff5500]">Run</button>
                </div>
              ))}
            </div>

            {actionPlan && (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-neutral-900">
                      {actionPlan.goal}
                    </p>
                    <p className="text-xs leading-relaxed text-neutral-500">
                      {actionPlan.summary} · {actionPlan.shell}
                    </p>
                  </div>
                  {actionPlan.steps.length > 1 && (
                    <button
                      type="button"
                      disabled={runningAllSteps || runningStepIdx !== null}
                      onClick={() => void runAllStepsOnDesktop()}
                      className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-[#ff5500] px-3 py-1 text-xs font-medium text-[#ff5500] transition-colors hover:bg-[#fff2eb] disabled:opacity-50"
                    >
                      <Play className="h-3 w-3" aria-hidden="true" />
                      {runningAllSteps ? 'Running' : 'Run all'}
                    </button>
                  )}
                </div>

                <div className="divide-y divide-neutral-100">
                  {actionPlan.steps.map((step, idx) => {
                    const result = stepResults[idx];
                    const isRunning = runningStepIdx === idx;
                    const actionVerb = step.url
                      ? 'Open'
                      : step.app
                        ? 'Launch'
                        : step.action === 'system_info'
                          ? 'Inspect'
                          : step.action === 'list_files'
                            ? 'List'
                            : 'Run';
                    return (
                      <div key={`${step.label}-${idx}`} className="space-y-2.5 py-4">
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-0.5">
                            <p className="text-sm font-medium text-neutral-900">
                              {idx + 1}. {step.label}
                            </p>
                            {step.commentary && (
                              <p className="text-xs leading-relaxed text-neutral-500">
                                {step.commentary}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            disabled={isRunning || runningAllSteps}
                            onClick={() => void runStepOnDesktop(idx, step)}
                            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-[#ff5500] px-3 py-1 text-xs font-medium text-white transition-colors hover:bg-[#e64b00] disabled:bg-neutral-200 disabled:text-neutral-500"
                          >
                            <Play className="h-3 w-3" aria-hidden="true" />
                            {isRunning ? 'Running' : actionVerb}
                          </button>
                        </div>

                        {step.app && (
                          <p className="font-mono text-xs text-neutral-600">
                            app: {step.app}
                          </p>
                        )}

                        {step.action && (
                          <p className="font-mono text-xs text-neutral-600">
                            {step.action === 'list_files'
                              ? `list_files: ${step.path || 'Desktop'}`
                              : 'system_info'}
                          </p>
                        )}

                        {step.command && (
                          <div className="flex items-center justify-between gap-2 rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2">
                            <code className="overflow-x-auto whitespace-nowrap font-mono text-xs text-neutral-800">
                              {step.command}
                            </code>
                            <button
                              type="button"
                              onClick={() => handleCopy(step.command!, `cmd-${idx}`)}
                              aria-label="Copy command"
                              className="shrink-0 text-neutral-500 hover:text-[#ff5500]"
                            >
                              {copiedKey === `cmd-${idx}` ? (
                                <Check className="h-3.5 w-3.5 text-[#ff5500]" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        )}

                        {step.url && (
                          <a
                            href={step.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 truncate font-mono text-xs text-[#ff5500] hover:underline"
                          >
                            {step.url}
                            <ExternalLink className="h-3 w-3 shrink-0" />
                          </a>
                        )}

                        {result && (
                          <pre
                            className={`max-h-40 overflow-auto rounded-lg border px-3 py-2 font-mono text-[11px] leading-relaxed ${
                              result.ok
                                ? 'border-orange-200 bg-[#fff9f5] text-neutral-800'
                                : 'border-neutral-300 bg-neutral-50 text-[#b42318]'
                            }`}
                          >
                            {result.output}
                          </pre>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-3 border-t border-neutral-100 pt-5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-neutral-400">Saved memory</p>
                <span className="font-mono text-[11px] text-neutral-400">
                  {memories.length}
                </span>
              </div>
              {memories.length === 0 ? (
                <p className="text-xs text-neutral-500">
                  Tell auctoritas &ldquo;Remember that...&rdquo; and it will keep it
                  across conversations in this browser.
                </p>
              ) : (
                <ul className="divide-y divide-neutral-100">
                  {memories.map((mem, idx) => (
                    <li
                      key={`${mem}-${idx}`}
                      className="flex items-start justify-between gap-3 py-2 text-xs text-neutral-700"
                    >
                      <span className="leading-relaxed">{mem}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setMemories((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label="Forget memory"
                        className="shrink-0 text-neutral-400 hover:text-[#ff5500]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {sources.length > 0 && (
              <div className="space-y-2 border-t border-neutral-100 pt-4">
                <p className="text-xs font-medium text-neutral-400">Sources</p>
                <ul className="space-y-1.5">
                  {sources.map((src) => (
                    <li key={src.url}>
                      <a
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex max-w-full items-center gap-1.5 truncate text-xs text-neutral-700 hover:text-[#ff5500]"
                      >
                        <ExternalLink className="h-3 w-3 shrink-0" />
                        <span className="truncate">{src.title || src.url}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </aside>
      )}
    </div>
  );
}
