import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const DEFAULT_VOICE_ALIAS = 'default';
export const DEFAULT_VOICE_NAME = 'Default Voice';
export const DEFAULT_VOICE_ASSET_PATH = path.resolve(
  __dirname,
  '..',
  'assets',
  'default-voice.wav'
);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseArgValue(argv, flag) {
  const idx = argv.indexOf(flag);
  if (idx >= 0 && argv[idx + 1] && !argv[idx + 1].startsWith('--')) {
    return argv[idx + 1];
  }
  const prefix = `${flag}=`;
  const eq = argv.find((a) => a.startsWith(prefix));
  return eq ? eq.slice(prefix.length) : null;
}

function parseBool(val, fallback) {
  if (val === undefined || val === null || val === '') return fallback;
  const s = String(val).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(s)) return true;
  if (['0', 'false', 'no', 'off'].includes(s)) return false;
  return fallback;
}

function parseEnvFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return {};
  const result = {};
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key) result[key] = val;
  }
  return result;
}

function readJsonSafe(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

export function getDataDir(argv = process.argv) {
  const cliDir = parseArgValue(argv, '--data-dir');
  if (cliDir) return path.resolve(cliDir);
  if (process.env.AI_VOCAL_CORDS_DIR) return path.resolve(process.env.AI_VOCAL_CORDS_DIR);
  return path.join(os.homedir(), '.ai-vocal-cords');
}

export function loadRuntimeConfig(argv = process.argv) {
  const dataDir = getDataDir(argv);
  const dotEnvLocal = parseEnvFile(path.join(process.cwd(), '.env'));
  const dotEnvHome = parseEnvFile(path.join(dataDir, '.env'));

  const envGet = (key) => process.env[key] || dotEnvLocal[key] || dotEnvHome[key] || '';

  const configPath = path.resolve(
    parseArgValue(argv, '--config') ||
      envGet('MOSS_CONFIG_FILE') ||
      path.join(dataDir, 'config.json')
  );
  const fileCfg = readJsonSafe(configPath) || {};

  const voicesFile = path.resolve(
    parseArgValue(argv, '--voices') ||
      envGet('MOSS_VOICES_FILE') ||
      fileCfg.voicesFile ||
      path.join(dataDir, 'voices.json')
  );

  const outDir = path.resolve(
    parseArgValue(argv, '--out-dir') ||
      envGet('MOSS_OUT_DIR') ||
      fileCfg.outDir ||
      path.join(dataDir, 'clips')
  );

  const noPlayFlag = argv.includes('--no-play');
  const autoPlay = noPlayFlag
    ? false
    : parseBool(envGet('MOSS_AUTO_PLAY'), parseBool(fileCfg.autoPlay, true));

  const apiKey = (envGet('MOSS_API_KEY') || fileCfg.apiKey || '').trim();
  const baseUrl = (envGet('MOSS_BASE_URL') || fileCfg.baseUrl || 'https://api.moss.cn')
    .trim()
    .replace(/\/+$/, '');
  const defaultModel = (
    envGet('MOSS_DEFAULT_MODEL') ||
    fileCfg.defaultModel ||
    'moss-tts-2.0-pro-preview'
  ).trim();
  const defaultFormat = (envGet('MOSS_DEFAULT_FORMAT') || fileCfg.defaultFormat || 'wav')
    .trim()
    .toLowerCase();
  const defaultLanguage = (envGet('MOSS_DEFAULT_LANGUAGE') || fileCfg.defaultLanguage || 'Chinese').trim();
  const defaultVoice = (envGet('MOSS_DEFAULT_VOICE') || fileCfg.defaultVoice || '').trim();

  return {
    dataDir,
    configPath,
    voicesFile,
    outDir,
    apiKey,
    baseUrl,
    defaultModel,
    defaultFormat,
    defaultLanguage,
    defaultVoice,
    autoPlay,
  };
}

export function loadVoices(voicesFile) {
  const data = readJsonSafe(voicesFile);
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  return data;
}

export function saveVoices(voicesFile, voicesMap) {
  fs.mkdirSync(path.dirname(voicesFile), { recursive: true });
  fs.writeFileSync(voicesFile, JSON.stringify(voicesMap, null, 2) + '\n', 'utf8');
}

export function isUuid(value) {
  return UUID_RE.test(String(value || '').trim());
}

/**
 * Unbiased weighted random picker using OS CSPRNG + SplitMix32 mixing.
 */
export function pickWeightedEntry(pool) {
  const valid = (pool || []).filter((item) => item && item.id);
  if (!valid.length) {
    throw new Error('Voice pool contains no entries with a valid voice id.');
  }
  const weights = valid.map((item) => {
    const w = Number(item.weight);
    return Number.isFinite(w) && w > 0 ? Math.round(w) : 1;
  });
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);

  // Rejection sampling over uint32 eliminates modulo bias completely.
  const maxUnbiased = Math.floor(0x100000000 / totalWeight) * totalWeight;
  let z = 0;
  do {
    const seed = crypto.randomBytes(4).readUInt32BE(0);
    z = (seed + 0x9e3779b9) >>> 0;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    z = (z ^ (z >>> 16)) >>> 0;
  } while (z >= maxUnbiased);

  let r = z % totalWeight;
  let pickedIdx = 0;
  for (let i = 0; i < weights.length; i++) {
    if (r < weights[i]) {
      pickedIdx = i;
      break;
    }
    r -= weights[i];
  }

  return {
    entry: valid[pickedIdx],
    index: pickedIdx,
    totalWeight,
  };
}

function findVoiceEntry(voicesMap, query) {
  if (!query) return null;
  const raw = String(query).trim();
  const lower = raw.toLowerCase();

  // Direct key match (exact or case-insensitive)
  if (voicesMap[raw]) return { key: raw, entry: voicesMap[raw] };
  for (const [k, v] of Object.entries(voicesMap)) {
    if (k.toLowerCase() === lower) return { key: k, entry: v };
  }

  // Alias match inside each voice entry
  for (const [k, v] of Object.entries(voicesMap)) {
    const aliases = Array.isArray(v?.aliases) ? v.aliases : [];
    if (aliases.some((a) => String(a).trim().toLowerCase() === lower)) {
      return { key: k, entry: v };
    }
  }
  return null;
}

/**
 * Resolve a voice argument into a concrete MOSS `voice_id`.
 * Supports:
 *   - raw MOSS UUID
 *   - alias or key in `voices.json`
 *   - `alias:cardKey` to pin a specific card inside a weighted pool
 *   - fallback to `config.defaultVoice` or the first entry in `voices.json`
 */
export function resolveVoiceSpec(requestedVoice, voicesMap, defaultVoice = '') {
  const raw = String(requestedVoice || defaultVoice || '').trim();

  if (isUuid(raw)) {
    return {
      alias: raw.slice(0, 8),
      displayName: `Voice ${raw.slice(0, 8)}`,
      voiceId: raw,
      fromPool: false,
    };
  }

  // Support explicit pool card pinning via "alias:cardKey"
  let targetQuery = raw;
  let pinnedCardKey = null;
  if (raw.includes(':')) {
    const [head, tail] = raw.split(':', 2);
    if (head && tail) {
      targetQuery = head.trim();
      pinnedCardKey = tail.trim().toLowerCase();
    }
  }

  let match = findVoiceEntry(voicesMap, targetQuery);

  // If no explicit voice requested and defaultVoice wasn't set, use first configured voice
  if (!match && !targetQuery) {
    const firstKey = Object.keys(voicesMap)[0];
    if (firstKey) {
      match = { key: firstKey, entry: voicesMap[firstKey] };
    }
  }

  if (!match) {
    const configuredKeys = Object.keys(voicesMap);
    const hint = configuredKeys.length
      ? `Available aliases: ${configuredKeys.join(', ')}`
      : 'No voices configured yet. Register one with `register_voice` or pass a raw MOSS voice_id UUID.';
    throw new Error(`Unknown voice "${raw || '(empty)'}". ${hint}`);
  }

  const { key, entry } = match;
  const displayName = entry.name || key;

  if (Array.isArray(entry.pool) && entry.pool.length > 0) {
    if (pinnedCardKey) {
      const card = entry.pool.find(
        (c) =>
          String(c.key || '').toLowerCase() === pinnedCardKey ||
          String(c.label || '').toLowerCase() === pinnedCardKey
      );
      if (!card || !card.id) {
        throw new Error(`Pool "${key}" has no card matching "${pinnedCardKey}".`);
      }
      return {
        alias: key,
        displayName,
        voiceId: card.id,
        fromPool: true,
        poolCardKey: card.key || card.label,
      };
    }

    const picked = pickWeightedEntry(entry.pool);
    return {
      alias: key,
      displayName,
      voiceId: picked.entry.id,
      fromPool: true,
      poolCardKey: picked.entry.key || picked.entry.label,
    };
  }

  const voiceId = entry.id || entry.voice_id;
  if (!voiceId) {
    throw new Error(`Voice entry "${key}" is missing an "id" (or "pool") field in voices.json.`);
  }

  return {
    alias: key,
    displayName,
    voiceId,
    fromPool: false,
  };
}

export function sanitizeTitlePrefix(raw, maxLen = 36) {
  let s = String(raw || '')
    .replace(/\[pause\s+[\d.]+s?\]/gi, ' ')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s_-]+|[.\s_-]+$/g, '');
  if (!s) return '';
  if (s.length > maxLen) s = s.slice(0, maxLen).trim();
  return s;
}

export function formatTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

export function buildClipFilePath(outDir, title, fallbackText, ext = 'wav') {
  fs.mkdirSync(outDir, { recursive: true });
  const cleanExt = String(ext || 'wav').replace(/^\./, '').toLowerCase();
  const prefix =
    sanitizeTitlePrefix(title, 36) ||
    sanitizeTitlePrefix(fallbackText, 18) ||
    'voice';
  const stamp = formatTimestamp(new Date());
  let candidate = path.join(outDir, `${prefix}_${stamp}.${cleanExt}`);
  let n = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(outDir, `${prefix}_${stamp}_${n}.${cleanExt}`);
    n += 1;
  }
  return candidate;
}
