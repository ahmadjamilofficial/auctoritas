#!/usr/bin/env node
/**
 * auctoritas CLI — Unified setup, model selection, ID config, PC access control, and launcher.
 * Repository: https://github.com/ahmadjamilofficial/auctoritas
 *
 * Commands:
 *   auctoritas [setup]              Full interactive setup wizard (then optionally start)
 *   auctoritas start                Launch web UI + auto-paired Python PC companion
 *   auctoritas model                Select provider, preset model, or custom model ID
 *   auctoritas voice                Set ElevenLabs voice ID and optional API key
 *   auctoritas pc [subcommand]      Configure PC access (enable/disable, port, shell, venv, autostart)
 *                                   Subcommands: status | sysinfo | open <app> | files [folder]
 *   auctoritas config               Show active non-secret configuration
 *   auctoritas help                 Show CLI usage
 */

import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');
const DESKTOP_DIR = path.join(ROOT_DIR, 'desktop');
const DESKTOP_ENV_PATH = path.join(DESKTOP_DIR, '.env');
const DEFAULT_VOICE_ID = 'TX3LPaxmHKxFdv7VOQHJ';
const DEFAULT_PORT = '8765';

const ORANGE = '\x1b[38;5;208m';
const BOLD = '\x1b[1m';
const DIM = '\x1b[2m';
const RESET = '\x1b[0m';

const SUPPORTED_APPS = [
  'chrome',
  'edge',
  'firefox',
  'safari',
  'vscode',
  'notepad',
  'calculator',
  'explorer',
  'taskmanager',
  'paint',
  'finder',
  'terminal',
  'powershell',
  'cmd',
  'settings',
  'spotify',
  'discord',
  'slack',
];

const PROVIDERS = [
  {
    key: '1',
    id: 'default',
    label: 'Default (openai/gpt-oss-120b — fastest cloud)',
    envVar: 'GROQ_API_KEY',
    prompt: 'API key for the default engine',
    presets: [
      { id: 'openai/gpt-oss-120b', note: 'Default · Ultra-fast' },
      { id: 'llama-3.3-70b-versatile', note: 'Balanced' },
      { id: 'llama-3.1-8b-instant', note: 'Instant' },
    ],
  },
  {
    key: '2',
    id: 'ollama',
    label: 'Ollama (100% local & offline, no key)',
    envVar: null,
    urlVar: 'OLLAMA_BASE_URL',
    defaultUrl: 'http://127.0.0.1:11434',
    presets: [
      { id: 'llama3.2', note: 'Fast local chat' },
      { id: 'qwen2.5:7b', note: 'Strong coding/tasks' },
      { id: 'gemma3:4b', note: 'Light + vision' },
      { id: 'deepseek-r1:8b', note: 'Local reasoning' },
      { id: 'llava', note: 'Local vision' },
    ],
  },
  {
    key: '3',
    id: 'lmstudio',
    label: 'LM Studio (local OpenAI-compatible server, no key)',
    envVar: null,
    urlVar: 'LMSTUDIO_BASE_URL',
    defaultUrl: 'http://127.0.0.1:1234',
    presets: [{ id: 'local-model', note: 'Uses active loaded model' }],
  },
  {
    key: '4',
    id: 'gemini',
    label: 'Gemini (cloud multimodal + web search)',
    envVar: 'GEMINI_API_KEY',
    prompt: 'GEMINI_API_KEY',
    presets: [
      { id: 'gemini-3.5-flash-lite', note: 'Fastest (~1s) + vision' },
      { id: 'gemini-helium', note: 'Balanced + vision' },
      { id: 'gemini-4-hydrogen', note: 'Deeper reasoning + vision' },
    ],
  },
  {
    key: '5',
    id: 'openrouter',
    label: 'OpenRouter (unified cloud model gateway)',
    envVar: 'OPENROUTER_API_KEY',
    prompt: 'OPENROUTER_API_KEY',
    presets: [
      { id: 'openai/gpt-oss-120b', note: '120B open model' },
      { id: 'meta-llama/llama-3.3-70b-instruct:free', note: 'Free tier' },
      { id: 'google/gemma-3-27b-it:free', note: 'Free tier + vision' },
      { id: 'openai/gpt-4o-mini', note: 'Fast + vision' },
    ],
  },
  {
    key: '6',
    id: 'openai',
    label: 'OpenAI (GPT-4o / GPT-4o mini)',
    envVar: 'OPENAI_API_KEY',
    prompt: 'OPENAI_API_KEY',
    presets: [
      { id: 'gpt-4o-mini', note: 'Fast + vision' },
      { id: 'gpt-4o', note: 'Capable + vision' },
    ],
  },
  {
    key: '7',
    id: 'anthropic',
    label: 'Claude (Anthropic)',
    envVar: 'ANTHROPIC_API_KEY',
    prompt: 'ANTHROPIC_API_KEY',
    presets: [
      { id: 'claude-sonnet-4-20250514', note: 'Flagship + vision' },
      { id: 'claude-3-5-haiku-20241022', note: 'Fast + vision' },
    ],
  },
];

function banner() {
  console.log('');
  console.log(`${ORANGE}${BOLD}  auctoritas${RESET}  ${DIM}minimal desktop intelligence · CLI${RESET}`);
  console.log('');
}

function parseEnvFile(filePath) {
  const map = new Map();
  if (!fs.existsSync(filePath)) return map;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    map.set(key, val);
  }
  return map;
}

function writeEnvFile(filePath, envMap) {
  const lines = [];
  for (const [k, v] of envMap.entries()) {
    const escaped = String(v).replace(/"/g, '\\"');
    lines.push(`${k}="${escaped}"`);
  }
  fs.writeFileSync(filePath, `${lines.join('\n')}\n`, { encoding: 'utf8', mode: 0o600 });
}

function isKeySet(envMap, name) {
  const val = (envMap.get(name) || '').trim();
  return Boolean(val && !val.startsWith('MY_'));
}

function isLoopbackUrl(raw) {
  try {
    const u = new URL(raw.trim());
    return (
      (u.protocol === 'http:' || u.protocol === 'https:') &&
      (u.hostname === '127.0.0.1' || u.hostname === 'localhost')
    );
  } catch {
    return false;
  }
}

function findPython() {
  for (const bin of process.platform === 'win32' ? ['python', 'py', 'python3'] : ['python3', 'python']) {
    const check = spawnSync(bin, ['--version'], { stdio: 'ignore' });
    if (check.status === 0) return bin;
  }
  return null;
}

function getVenvPython() {
  const candidates =
    process.platform === 'win32'
      ? [path.join(DESKTOP_DIR, '.venv', 'Scripts', 'python.exe')]
      : [path.join(DESKTOP_DIR, '.venv', 'bin', 'python')];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return findPython();
}

function openBrowser(url) {
  if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
  } else {
    spawn('xdg-open', [url], { stdio: 'ignore', detached: true }).unref();
  }
}

async function promptModelSelection(rl, envMap) {
  console.log(`${BOLD}Choose AI provider:${RESET}`);
  for (const p of PROVIDERS) {
    console.log(`  ${ORANGE}${p.key}${RESET}) ${p.label}`);
  }
  console.log('');

  const currentProvider = envMap.get('DEFAULT_PROVIDER') || 'default';
  const defaultChoice = PROVIDERS.find((p) => p.id === currentProvider)?.key || '1';
  const rawChoice =
    (await rl.question(`Select provider [1-${PROVIDERS.length}] (default ${defaultChoice}): `)).trim() ||
    defaultChoice;
  const selected =
    PROVIDERS.find((p) => p.key === rawChoice || p.id === rawChoice.toLowerCase()) || PROVIDERS[0];

  console.log(`\n${BOLD}Choose model ID for ${selected.id}:${RESET}`);
  selected.presets.forEach((preset, idx) => {
    console.log(`  ${ORANGE}${idx + 1}${RESET}) ${preset.id}  ${DIM}— ${preset.note}${RESET}`);
  });
  console.log(`  ${ORANGE}c${RESET}) Enter custom model ID`);
  console.log('');

  const rawModel = (
    await rl.question(`Select model [1-${selected.presets.length}/c] (default 1): `)
  ).trim();

  let modelId = selected.presets[0].id;
  if (rawModel.toLowerCase() === 'c') {
    const custom = (await rl.question('Custom model ID: ')).trim();
    if (custom) modelId = custom;
  } else if (/^\d+$/.test(rawModel)) {
    const idx = Number(rawModel) - 1;
    if (idx >= 0 && idx < selected.presets.length) {
      modelId = selected.presets[idx].id;
    }
  } else if (rawModel) {
    modelId = rawModel;
  }

  envMap.set('DEFAULT_PROVIDER', selected.id);
  envMap.set('DEFAULT_MODEL', modelId);

  if (selected.envVar) {
    const hasExisting = isKeySet(envMap, selected.envVar);
    const hint = hasExisting ? ' (Enter to keep current)' : ' (Enter to skip)';
    const key = (await rl.question(`\nEnter ${selected.prompt}${hint}: `)).trim();
    if (key) {
      envMap.set(selected.envVar, key);
    } else if (!hasExisting) {
      console.log(`${DIM}Skipped — add it anytime via npm run model or .env.${RESET}`);
    }
  } else if (selected.urlVar) {
    const existingUrl = envMap.get(selected.urlVar) || selected.defaultUrl;
    const rawUrl =
      (await rl.question(`\nLocal server URL (default ${existingUrl}): `)).trim() || existingUrl;
    if (isLoopbackUrl(rawUrl)) {
      envMap.set(selected.urlVar, rawUrl.replace(/\/+$/, ''));
    } else {
      console.log(`${DIM}Only loopback URLs (127.0.0.1 / localhost) are permitted. Keeping ${selected.defaultUrl}.${RESET}`);
      envMap.set(selected.urlVar, selected.defaultUrl);
    }
  }

  return { provider: selected.id, model: modelId };
}

async function promptVoiceConfig(rl, envMap) {
  console.log('');
  const elHasExisting = isKeySet(envMap, 'ELEVENLABS_API_KEY');
  const elHint = elHasExisting ? ' (Enter to keep current)' : ' (Enter to skip)';
  const elKey = (await rl.question(`ElevenLabs API key for voice${elHint}: `)).trim();
  if (elKey) {
    envMap.set('ELEVENLABS_API_KEY', elKey);
  }

  const currentVoice = envMap.get('ELEVENLABS_VOICE_ID') || DEFAULT_VOICE_ID;
  const voiceId =
    (await rl.question(`ElevenLabs voice ID (default ${currentVoice}): `)).trim() || currentVoice;
  envMap.set('ELEVENLABS_VOICE_ID', voiceId);

  const desktopEnv = parseEnvFile(DESKTOP_ENV_PATH);
  if (isKeySet(envMap, 'ELEVENLABS_API_KEY')) {
    desktopEnv.set('ELEVENLABS_API_KEY', envMap.get('ELEVENLABS_API_KEY'));
  }
  desktopEnv.set('ELEVENLABS_VOICE_ID', voiceId);
  writeEnvFile(DESKTOP_ENV_PATH, desktopEnv);

  return voiceId;
}

function installDesktopCompanion() {
  const python = findPython();
  if (!python) {
    console.log(`${DIM}Python 3.10+ not detected. Install Python to enable local PC access.${RESET}`);
    return false;
  }
  console.log(`${DIM}Creating desktop/.venv and installing requirements...${RESET}`);
  spawnSync(python, ['-m', 'venv', path.join(DESKTOP_DIR, '.venv')], { stdio: 'inherit' });
  const venvPy = getVenvPython();
  if (venvPy) {
    spawnSync(venvPy, ['-m', 'pip', 'install', '-q', '-r', path.join(DESKTOP_DIR, 'requirements.txt')], {
      stdio: 'inherit',
    });
  }
  return true;
}

async function promptPcAccessConfig(rl, envMap) {
  console.log(`\n${BOLD}PC Access configuration:${RESET}`);
  const enabledNow = (envMap.get('AUCTORITAS_PC_ENABLED') || '1') !== '0';
  const enableAns = (
    await rl.question(`Enable local PC companion bridge? [${enabledNow ? 'Y/n' : 'y/N'}]: `)
  )
    .trim()
    .toLowerCase();
  const pcEnabled = enableAns ? enableAns === 'y' || enableAns === 'yes' : enabledNow;
  envMap.set('AUCTORITAS_PC_ENABLED', pcEnabled ? '1' : '0');

  if (!pcEnabled) {
    console.log(`${DIM}PC bridge disabled. Re-enable anytime with npm run pc.${RESET}`);
    return;
  }

  const currentPort = envMap.get('AUCTORITAS_BRIDGE_PORT') || DEFAULT_PORT;
  const rawPort = (await rl.question(`Local bridge port (default ${currentPort}): `)).trim();
  const portNum = rawPort && /^\d+$/.test(rawPort) ? Number(rawPort) : Number(currentPort);
  const safePort = portNum >= 1024 && portNum <= 65535 ? String(portNum) : DEFAULT_PORT;
  envMap.set('AUCTORITAS_BRIDGE_PORT', safePort);

  const shellNow = (envMap.get('AUCTORITAS_ALLOW_SHELL') || '1') !== '0';
  const shellAns = (
    await rl.question(
      `Allow user-confirmed shell commands (PowerShell/bash)? [${shellNow ? 'Y/n' : 'y/N'}]: `
    )
  )
    .trim()
    .toLowerCase();
  const allowShell = shellAns ? shellAns === 'y' || shellAns === 'yes' : shellNow;
  envMap.set('AUCTORITAS_ALLOW_SHELL', allowShell ? '1' : '0');

  const hasVenv = fs.existsSync(path.join(DESKTOP_DIR, '.venv'));
  const installPrompt = hasVenv
    ? 'Reinstall Python desktop companion dependencies? [y/N]: '
    : 'Install Python desktop companion dependencies now? [Y/n]: ';
  const installAns = (await rl.question(installPrompt)).trim().toLowerCase();
  const shouldInstall = hasVenv ? installAns === 'y' : installAns !== 'n';
  if (shouldInstall) {
    installDesktopCompanion();
  }

  if (process.platform === 'win32') {
    const autoStart =
      (await rl.question('Launch auctoritas automatically on Windows sign-in? [y/N]: '))
        .trim()
        .toLowerCase() === 'y';
    if (autoStart) {
      spawnSync(
        'powershell',
        ['-ExecutionPolicy', 'Bypass', '-File', path.join(DESKTOP_DIR, 'install_autostart.ps1')],
        { stdio: 'inherit' }
      );
    }
  }
}

async function cmdSetup() {
  const rl = readline.createInterface({ input, output });
  try {
    banner();
    const envMap = parseEnvFile(ENV_PATH);
    envMap.set('APP_URL', envMap.get('APP_URL') || 'http://localhost:3000');

    await promptModelSelection(rl, envMap);
    await promptVoiceConfig(rl, envMap);
    await promptPcAccessConfig(rl, envMap);

    writeEnvFile(ENV_PATH, envMap);
    console.log(`\n${ORANGE}Saved${RESET} ${DIM}.env & desktop/.env (0600 owner-only permissions).${RESET}`);

    if (!fs.existsSync(path.join(ROOT_DIR, 'node_modules'))) {
      console.log(`\n${DIM}Installing Node dependencies...${RESET}`);
      spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install'], {
        cwd: ROOT_DIR,
        stdio: 'inherit',
      });
    }

    const launchNow =
      (await rl.question(`\n${BOLD}Turn auctoritas ON now? [Y/n]:${RESET} `))
        .trim()
        .toLowerCase() !== 'n';
    if (launchNow) {
      rl.close();
      await cmdStart();
      return;
    }
    console.log(`\n${ORANGE}Ready.${RESET} Run ${BOLD}npm run auctoritas${RESET} anytime to start.\n`);
  } finally {
    rl.close();
  }
}

async function cmdModel() {
  const rl = readline.createInterface({ input, output });
  try {
    banner();
    const envMap = parseEnvFile(ENV_PATH);
    const chosen = await promptModelSelection(rl, envMap);
    writeEnvFile(ENV_PATH, envMap);
    console.log(
      `\n${ORANGE}Updated${RESET} active engine → ${BOLD}${chosen.provider}${RESET} / ${BOLD}${chosen.model}${RESET}\n`
    );
  } finally {
    rl.close();
  }
}

async function cmdVoice() {
  const rl = readline.createInterface({ input, output });
  try {
    banner();
    const envMap = parseEnvFile(ENV_PATH);
    const voiceId = await promptVoiceConfig(rl, envMap);
    writeEnvFile(ENV_PATH, envMap);
    console.log(`\n${ORANGE}Updated${RESET} voice ID → ${BOLD}${voiceId}${RESET}\n`);
  } finally {
    rl.close();
  }
}

function cmdPcQuick(subArgs) {
  const action = (subArgs[0] || '').toLowerCase();
  if (action === 'status') {
    const envMap = parseEnvFile(ENV_PATH);
    console.log(`PC bridge enabled : ${(envMap.get('AUCTORITAS_PC_ENABLED') || '1') !== '0' ? 'yes' : 'no'}`);
    console.log(`Bridge port       : ${envMap.get('AUCTORITAS_BRIDGE_PORT') || DEFAULT_PORT}`);
    console.log(`Shell commands    : ${(envMap.get('AUCTORITAS_ALLOW_SHELL') || '1') !== '0' ? 'allowed (confirmed)' : 'disabled'}`);
    console.log(`Python venv       : ${fs.existsSync(path.join(DESKTOP_DIR, '.venv')) ? 'installed' : 'not installed'}`);
    return true;
  }
  if (action === 'sysinfo') {
    const home = os.homedir();
    console.log(`OS       : ${os.type()} ${os.release()} (${os.arch()})`);
    console.log(`Host     : ${os.hostname()}`);
    console.log(`CPUs     : ${os.cpus().length}`);
    console.log(`Memory   : ${(os.freemem() / 1e9).toFixed(1)} GB free / ${(os.totalmem() / 1e9).toFixed(1)} GB total`);
    console.log(`Home     : ${home}`);
    return true;
  }
  if (action === 'files') {
    const home = path.resolve(os.homedir());
    const rawRel = (subArgs[1] || 'Desktop').replace(/^[/\\]+/, '');
    const lower = rawRel.toLowerCase();
    const special = {
      desktop: 'Desktop',
      documents: 'Documents',
      docs: 'Documents',
      downloads: 'Downloads',
      pictures: 'Pictures',
      music: 'Music',
      videos: 'Videos',
    };
    const candidates = [];
    if (lower === '.' || lower === 'home' || lower === '~') {
      candidates.push(home);
    } else if (special[lower]) {
      const name = special[lower];
      candidates.push(path.join(home, name));
      if (process.env.OneDrive) candidates.push(path.join(process.env.OneDrive, name));
      candidates.push(path.join(home, 'OneDrive', name));
    } else {
      candidates.push(path.join(home, rawRel));
    }

    const target = candidates
      .map((c) => path.resolve(c))
      .find(
        (resolved) =>
          (resolved === home || resolved.startsWith(home + path.sep)) &&
          fs.existsSync(resolved) &&
          fs.statSync(resolved).isDirectory()
      );

    if (!target) {
      console.error(`Error: folder not found inside home directory: ${rawRel}`);
      process.exit(1);
    }
    const entries = fs.readdirSync(target, { withFileTypes: true }).slice(0, 60);
    console.log(target);
    for (const entry of entries) {
      console.log(`  ${entry.isDirectory() ? '[dir] ' : '      '}${entry.name}`);
    }
    return true;
  }
  if (action === 'open') {
    const appName = subArgs.slice(1).join(' ').trim();
    if (!appName) {
      console.error(`Supported apps: ${SUPPORTED_APPS.join(', ')}`);
      process.exit(1);
    }
    const python = getVenvPython();
    if (!python) {
      console.error('Python 3.10+ required to launch apps.');
      process.exit(1);
    }
    const code = `import sys; sys.path.insert(0, ${JSON.stringify(DESKTOP_DIR)}); import auctoritas_agent as a; print(a.safe_open_app(${JSON.stringify(appName)}))`;
    const run = spawnSync(python, ['-c', code], { stdio: 'inherit' });
    if (run.status !== 0) process.exit(run.status || 1);
    return true;
  }
  return false;
}

async function cmdPc(subArgs) {
  if (cmdPcQuick(subArgs)) return;
  const rl = readline.createInterface({ input, output });
  try {
    banner();
    const envMap = parseEnvFile(ENV_PATH);
    await promptPcAccessConfig(rl, envMap);
    writeEnvFile(ENV_PATH, envMap);
    console.log(`\n${ORANGE}Saved${RESET} PC access settings.\n`);
  } finally {
    rl.close();
  }
}

function cmdConfig() {
  banner();
  const envMap = parseEnvFile(ENV_PATH);
  const provider = envMap.get('DEFAULT_PROVIDER') || 'default';
  const model = envMap.get('DEFAULT_MODEL') || 'openai/gpt-oss-120b';
  const voiceId = envMap.get('ELEVENLABS_VOICE_ID') || DEFAULT_VOICE_ID;
  const pcEnabled = (envMap.get('AUCTORITAS_PC_ENABLED') || '1') !== '0';
  const pcPort = envMap.get('AUCTORITAS_BRIDGE_PORT') || DEFAULT_PORT;
  const allowShell = (envMap.get('AUCTORITAS_ALLOW_SHELL') || '1') !== '0';

  console.log(`${BOLD}Active configuration${RESET} ${DIM}(no secret values displayed)${RESET}`);
  console.log(`  Provider        : ${provider}`);
  console.log(`  Model ID        : ${model}`);
  console.log(`  Voice ID        : ${voiceId}`);
  console.log(`  Voice key set   : ${isKeySet(envMap, 'ELEVENLABS_API_KEY') ? 'yes' : 'no (browser speech fallback)'}`);
  console.log(`  Default key set : ${isKeySet(envMap, 'GROQ_API_KEY') ? 'yes' : 'no'}`);
  console.log(`  PC bridge       : ${pcEnabled ? `enabled (127.0.0.1:${pcPort})` : 'disabled'}`);
  console.log(`  Shell commands  : ${allowShell ? 'allowed (user-confirmed)' : 'disabled'}`);
  console.log(`  Ollama URL      : ${envMap.get('OLLAMA_BASE_URL') || 'http://127.0.0.1:11434'}`);
  console.log(`  LM Studio URL   : ${envMap.get('LMSTUDIO_BASE_URL') || 'http://127.0.0.1:1234'}`);
  console.log('');
}

function cmdHelp() {
  banner();
  console.log(`${BOLD}Usage:${RESET}  auctoritas <command>\n`);
  console.log(`  ${ORANGE}setup${RESET}                 Interactive wizard (provider, model ID, voice ID, PC access)`);
  console.log(`  ${ORANGE}start${RESET}                 Launch web interface + auto-paired Python PC companion`);
  console.log(`  ${ORANGE}model${RESET}                 Switch provider, preset model, or custom model ID`);
  console.log(`  ${ORANGE}voice${RESET}                 Set ElevenLabs voice ID and API key`);
  console.log(`  ${ORANGE}pc${RESET}                    Configure local PC access, port, shell policy & venv`);
  console.log(`  ${ORANGE}pc status${RESET}             Show local PC bridge settings`);
  console.log(`  ${ORANGE}pc sysinfo${RESET}            Print local machine specs`);
  console.log(`  ${ORANGE}pc files [folder]${RESET}     List files inside your home directory (default: Desktop)`);
  console.log(`  ${ORANGE}pc open <app>${RESET}         Launch an allowlisted desktop app`);
  console.log(`  ${ORANGE}config${RESET}                Display active non-secret configuration`);
  console.log(`  ${ORANGE}help${RESET}                  Show this help message\n`);
  console.log(`${DIM}Repo: https://github.com/ahmadjamilofficial/auctoritas${RESET}\n`);
}

async function cmdStart() {
  banner();
  const envMap = parseEnvFile(ENV_PATH);
  const pcEnabled = (envMap.get('AUCTORITAS_PC_ENABLED') || '1') !== '0';
  const pcPort = envMap.get('AUCTORITAS_BRIDGE_PORT') || DEFAULT_PORT;
  const allowShell = (envMap.get('AUCTORITAS_ALLOW_SHELL') || '1') !== '0';
  const bridgeUrl = `http://127.0.0.1:${pcPort}`;
  const bridgeToken = pcEnabled ? crypto.randomBytes(24).toString('base64url') : '';

  const sharedEnv = {
    ...process.env,
    ...(pcEnabled
      ? {
          AUCTORITAS_BRIDGE_TOKEN: bridgeToken,
          AUCTORITAS_BRIDGE_URL: bridgeUrl,
          AUCTORITAS_ALLOW_SHELL: allowShell ? '1' : '0',
        }
      : {}),
  };

  const children = [];
  if (pcEnabled) {
    const pythonBin = getVenvPython();
    if (pythonBin && fs.existsSync(path.join(DESKTOP_DIR, 'auctoritas_agent.py'))) {
      console.log(
        `${ORANGE}Starting${RESET} local PC companion bridge (${bridgeUrl}, shell: ${allowShell ? 'on' : 'off'})...`
      );
      const pyProc = spawn(
        pythonBin,
        [path.join(DESKTOP_DIR, 'auctoritas_agent.py'), '--listen', '--port', pcPort],
        { cwd: DESKTOP_DIR, env: sharedEnv, stdio: 'inherit' }
      );
      children.push(pyProc);
    } else {
      console.log(`${DIM}PC companion skipped (Python or script missing).${RESET}`);
    }
  } else {
    console.log(`${DIM}PC bridge disabled by CLI configuration (enable via npm run pc).${RESET}`);
  }

  console.log(
    `${ORANGE}Starting${RESET} auctoritas (${envMap.get('DEFAULT_PROVIDER') || 'default'} / ${envMap.get('DEFAULT_MODEL') || 'openai/gpt-oss-120b'}) at http://localhost:3000...\n`
  );
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const webProc = spawn(npmCmd, ['run', 'dev'], {
    cwd: ROOT_DIR,
    env: sharedEnv,
    stdio: 'inherit',
  });
  children.push(webProc);

  const timer = setTimeout(() => openBrowser('http://localhost:3000'), 2200);

  const shutdown = () => {
    clearTimeout(timer);
    console.log(`\n${DIM}Shutting down auctoritas...${RESET}`);
    for (const child of children) {
      try {
        child.kill('SIGTERM');
      } catch {
        // Ignore
      }
    }
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const [rawCmd, ...rest] = process.argv.slice(2);
const cmd = (rawCmd || 'setup').replace(/^--/, '').toLowerCase();

switch (cmd) {
  case 'setup':
    await cmdSetup();
    break;
  case 'start':
    await cmdStart();
    break;
  case 'model':
    await cmdModel();
    break;
  case 'voice':
    await cmdVoice();
    break;
  case 'pc':
    await cmdPc(rest);
    break;
  case 'config':
    cmdConfig();
    break;
  case 'help':
  case '-h':
    cmdHelp();
    break;
  default:
    console.log(`Unknown command: ${rawCmd}`);
    cmdHelp();
    process.exit(1);
}
