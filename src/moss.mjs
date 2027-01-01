import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_VOICE_ALIAS,
  DEFAULT_VOICE_NAME,
  DEFAULT_VOICE_ASSET_PATH,
  saveVoices,
} from './config.mjs';

const AUDIO_MIME = {
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
};

function requireApiKey(config) {
  if (!config?.apiKey) {
    throw new Error(
      'MOSS_API_KEY is not configured. Set environment variable MOSS_API_KEY or run `node src/cli.mjs init` to configure ~/.ai-vocal-cords/config.json.'
    );
  }
  return config.apiKey;
}

function authHeaders(config, extra = {}) {
  return {
    Authorization: `Bearer ${requireApiKey(config)}`,
    Platform: 'moss-platform',
    ...extra,
  };
}

/**
 * Synthesize single-speaker speech via MOSS-TTS 2.0 (POST /v1/audio/speech).
 */
export async function synthesizeSpeech({
  text,
  voiceId,
  model = 'moss-tts-2.0-pro-preview',
  language = 'Chinese',
  format = 'wav',
  config,
}) {
  if (!text || !String(text).trim()) {
    throw new Error('text is required and cannot be empty.');
  }
  if (!voiceId) {
    throw new Error('voiceId is required.');
  }

  const body = {
    model,
    input: String(text).trim(),
    voice_id: voiceId,
    response_format: format,
    delivery_method: 'audio',
  };
  if (language && model !== 'moss-tts-1.0-pro') {
    body.language = language;
  }

  const t0 = Date.now();
  const res = await fetch(`${config.baseUrl}/v1/audio/speech`, {
    method: 'POST',
    headers: authHeaders(config, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`MOSS TTS failed (HTTP ${res.status}): ${errText.slice(0, 400)}`);
  }

  const contentType = res.headers.get('content-type') || `audio/${format}`;
  if (contentType.includes('application/json')) {
    const json = await res.json().catch(() => ({}));
    throw new Error(`Unexpected JSON response instead of audio: ${JSON.stringify(json).slice(0, 400)}`);
  }

  const buffer = Buffer.from(await res.arrayBuffer());
  return {
    buffer,
    elapsedMs: Date.now() - t0,
    contentType,
  };
}

/**
 * Synthesize multi-speaker dialogue via MOSS-TTSD (POST /v1/audio/speech/speakers).
 * @param {Array<{speakerId: string, voiceId: string, text: string}>} resolvedSegments
 */
export async function synthesizeDialogue({
  resolvedSegments,
  model = 'moss-ttsd-1.0',
  format = 'wav',
  config,
}) {
  if (!Array.isArray(resolvedSegments) || resolvedSegments.length === 0) {
    throw new Error('segments must be a non-empty array.');
  }

  const speakerMap = new Map();
  const normalizedSegments = [];

  for (const seg of resolvedSegments) {
    const lineText = String(seg.text || '').trim();
    if (!lineText) continue;
    const id = String(seg.speakerId || seg.voiceId);
    if (!speakerMap.has(id)) {
      speakerMap.set(id, { id, voice_id: seg.voiceId });
    }
    normalizedSegments.push({ speaker: id, text: lineText });
  }

  if (normalizedSegments.length === 0) {
    throw new Error('No non-empty dialogue lines to synthesize.');
  }

  const speakers = [...speakerMap.values()];
  const body = {
    model,
    speakers,
    segments: normalizedSegments,
    response_format: format,
    delivery_method: 'audio',
  };

  const t0 = Date.now();
  const res = await fetch(`${config.baseUrl}/v1/audio/speech/speakers`, {
    method: 'POST',
    headers: authHeaders(config, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`MOSS TTSD dialogue failed (HTTP ${res.status}): ${errText.slice(0, 400)}`);
  }

  const contentType = res.headers.get('content-type') || `audio/${format}`;
  if (contentType.includes('application/json')) {
    const json = await res.json().catch(() => ({}));
    throw new Error(`Unexpected JSON response instead of audio: ${JSON.stringify(json).slice(0, 400)}`);
  }

  const buffer = Buffer.from(await res.arrayBuffer());
  return {
    buffer,
    elapsedMs: Date.now() - t0,
    speakersCount: speakers.length,
    linesCount: normalizedSegments.length,
  };
}

/**
 * Design a brand-new synthetic voice from a natural-language description via
 * MOSS-Voice-Design-2.0 (POST /v1/audio/voice/generations).
 */
export async function designVoiceAudio({
  instruction,
  input,
  format = 'wav',
  sampleRate = 48000,
  model = 'moss-voice-design-2.0',
  config,
}) {
  if (!instruction || !String(instruction).trim()) {
    throw new Error('instruction (voice style description) is required.');
  }
  if (!input || !String(input).trim()) {
    throw new Error('input (audition text) is required.');
  }

  const body = {
    model,
    input: String(input).trim(),
    instruction: String(instruction).trim(),
    delivery_method: 'audio',
    response_format: format,
    sample_rate: sampleRate,
  };

  const t0 = Date.now();
  const res = await fetch(`${config.baseUrl}/v1/audio/voice/generations`, {
    method: 'POST',
    headers: authHeaders(config, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`MOSS voice design failed (HTTP ${res.status}): ${errText.slice(0, 400)}`);
  }

  const buffer = Buffer.from(await res.arrayBuffer());
  return {
    buffer,
    elapsedMs: Date.now() - t0,
  };
}

/**
 * Register a custom voice on MOSS from a local reference audio file (<=30s, <=10MB,
 * wav/mp3/m4a/flac) via POST /v1/audio/voices (multipart field `audio_sample`).
 */
export async function registerRemoteVoice({ filePath, name, config }) {
  if (!filePath) throw new Error('file_path is required.');
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Reference audio file not found: ${resolved}`);
  }

  const ext = path.extname(resolved).toLowerCase();
  const bytes = fs.readFileSync(resolved);
  const form = new FormData();
  if (name) form.append('name', String(name));
  form.append(
    'audio_sample',
    new Blob([bytes], { type: AUDIO_MIME[ext] || 'application/octet-stream' }),
    path.basename(resolved)
  );

  const res = await fetch(`${config.baseUrl}/v1/audio/voices`, {
    method: 'POST',
    headers: authHeaders(config),
    body: form,
  });
  const raw = await res.text();
  if (!res.ok) {
    throw new Error(`MOSS register voice failed (HTTP ${res.status}): ${raw.slice(0, 400)}`);
  }
  return JSON.parse(raw);
}

/**
 * List voices registered in the user's MOSS account (private or public scope).
 */
export async function listRemoteVoices({ config, scope = 'private', limit = 50, keyword = '' }) {
  const endpoint = scope === 'public' ? '/v1/audio/voices' : '/v1/audio/voices/private';
  const params = new URLSearchParams();
  if (limit) params.set('limit', String(limit));
  if (keyword) params.set('keyword', keyword);
  const url = `${config.baseUrl}${endpoint}${params.toString() ? `?${params.toString()}` : ''}`;

  const res = await fetch(url, {
    method: 'GET',
    headers: authHeaders(config),
  });
  const raw = await res.text();
  if (!res.ok) {
    throw new Error(`MOSS list voices failed (HTTP ${res.status}): ${raw.slice(0, 400)}`);
  }
  return JSON.parse(raw);
}

/**
 * Auto-register the bundled default voice on first use so users can start
 * speaking immediately with only a MOSS_API_KEY.
 */
export async function ensureDefaultVoiceIfNeeded(requestedVoice, config, voicesMap) {
  const target = String(requestedVoice || config.defaultVoice || DEFAULT_VOICE_ALIAS)
    .trim()
    .toLowerCase();
  const wantsBuiltIn =
    !requestedVoice ||
    target === DEFAULT_VOICE_ALIAS ||
    target === 'assistant';

  if (!wantsBuiltIn) return voicesMap;

  if (voicesMap[DEFAULT_VOICE_ALIAS]) return voicesMap;
  if (!requestedVoice && Object.keys(voicesMap).length > 0) return voicesMap;

  if (!fs.existsSync(DEFAULT_VOICE_ASSET_PATH)) {
    return voicesMap;
  }

  const remote = await registerRemoteVoice({
    filePath: DEFAULT_VOICE_ASSET_PATH,
    name: DEFAULT_VOICE_NAME,
    config,
  });
  const voiceId = remote.id || remote.voice_id || remote.data?.id;
  if (!voiceId) {
    throw new Error(`Failed to auto-register default voice: ${JSON.stringify(remote)}`);
  }

  const updated = {
    ...voicesMap,
    [DEFAULT_VOICE_ALIAS]: {
      id: voiceId,
      name: DEFAULT_VOICE_NAME,
      description: 'Built-in default voice auto-registered on first run',
      aliases: ['assistant'],
      source_file: DEFAULT_VOICE_ASSET_PATH,
      registered_at: new Date().toISOString(),
    },
  };
  saveVoices(config.voicesFile, updated);
  return updated;
}
