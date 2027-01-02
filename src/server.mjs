#!/usr/bin/env node
/**
 * AI Vocal Cords — Universal MOSS-TTS 2.0 MCP Server (JSON-RPC 2.0 over stdio)
 *
 * Works out of the box with Antigravity, DeepSeek Harness (dsh), OpenAI Codex,
 * Claude Desktop, Cursor, Windsurf, and any standard MCP client.
 * Zero runtime npm dependencies (Node.js >= 20).
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

import {
  DEFAULT_VOICE_ALIAS,
  DEFAULT_VOICE_ASSET_PATH,
  loadRuntimeConfig,
  loadVoices,
  saveVoices,
  resolveVoiceSpec,
  buildClipFilePath,
} from './config.mjs';
import {
  synthesizeSpeech,
  synthesizeDialogue,
  designVoiceAudio,
  registerRemoteVoice,
  listRemoteVoices,
  ensureDefaultVoiceIfNeeded,
} from './moss.mjs';
import { playLocalAudio, stopLocalPlayback } from './player.mjs';

const SERVER_INFO = {
  name: 'ai-vocal-cords',
  version: '1.1.0',
};

const PROTOCOL_VERSION = '2024-11-05';

const TOOLS = [
  {
    name: 'speak',
    description:
      'Synthesize natural speech via MOSS-TTS 2.0, save the audio clip locally, and optionally play it through the local speaker (automatically stopping previous playback to prevent overlap). Supports inline [pause 0.5s] tags, voice aliases from voices.json, weighted random voice pools, or raw MOSS voice_id UUIDs.',
    inputSchema: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description:
            'Spoken line in natural speech (strip markdown symbols, URLs, and stage directions; use [pause 0.4s] for pauses).',
        },
        voice: {
          type: 'string',
          description:
            'Voice alias from voices.json (e.g. "default", "assistant"), "alias:cardKey" for a specific card in a pool, or a raw MOSS voice_id UUID. Omit to automatically use the built-in default voice.',
        },
        title: {
          type: 'string',
          description:
            'Optional conversation or topic title prefix for the saved clip (<title>_YYYYMMDD_HHmmss.<ext>).',
        },
        format: {
          type: 'string',
          enum: ['wav', 'mp3', 'flac', 'aac', 'opus'],
          description: 'Output audio format (defaults to MOSS_DEFAULT_FORMAT or "wav").',
        },
        model: {
          type: 'string',
          enum: [
            'moss-tts-2.0-pro-preview',
            'moss-tts-2.0-flash-preview',
            'moss-tts-1.5-flash',
            'moss-tts-1.0-pro',
          ],
          description: 'MOSS TTS model (defaults to moss-tts-2.0-pro-preview).',
        },
        language: {
          type: 'string',
          description: 'Target language full name (e.g. "Chinese", "English", "Japanese"). Default: "Chinese".',
        },
        play: {
          type: 'boolean',
          description: 'Whether to play the synthesized clip through local speakers immediately.',
        },
        out_path: {
          type: 'string',
          description: 'Optional explicit output file path instead of the default clips directory.',
        },
      },
      required: ['text'],
    },
  },
  {
    name: 'speak_dialogue',
    description:
      'Synthesize a multi-speaker dialogue clip and optionally play it locally. Defaults to MOSS-TTS 2.0 per-line synthesis with zero-dependency PCM WAV stitching (90% cheaper and more reliable than legacy moss-ttsd-1.0); pass model="moss-ttsd-1.0" to opt into legacy single-pass TTSD.',
    inputSchema: {
      type: 'object',
      properties: {
        segments: {
          type: 'array',
          description: 'Ordered dialogue lines.',
          items: {
            type: 'object',
            properties: {
              speaker: {
                type: 'string',
                description: 'Voice alias from voices.json or raw MOSS voice_id UUID.',
              },
              text: {
                type: 'string',
                description: 'Spoken line for this speaker.',
              },
            },
            required: ['speaker', 'text'],
          },
        },
        title: {
          type: 'string',
          description: 'Optional title prefix for the saved clip.',
        },
        model: {
          type: 'string',
          enum: [
            'moss-tts-2.0-pro-preview',
            'moss-tts-2.0-flash-preview',
            'moss-tts-1.5-flash',
            'moss-ttsd-1.0',
          ],
          description: 'Dialogue synthesis engine (defaults to moss-tts-2.0-pro-preview with WAV stitching).',
        },
        language: {
          type: 'string',
          description: 'Target language full name (e.g. "Chinese", "English", "Japanese"). Default: "Chinese".',
        },
        gap_ms: {
          type: 'number',
          description: 'Natural silence gap in milliseconds between dialogue turns when using MOSS-TTS 2.0 stitching (default: 220).',
        },
        format: {
          type: 'string',
          enum: ['wav', 'mp3', 'flac', 'aac', 'opus'],
          description: 'Output audio format (default: "wav"; 2.0 stitching outputs lossless WAV).',
        },
        play: {
          type: 'boolean',
          description: 'Whether to play the dialogue clip immediately through local speakers.',
        },
        out_path: {
          type: 'string',
          description: 'Optional explicit output file path.',
        },
      },
      required: ['segments'],
    },
  },
  {
    name: 'register_voice',
    description:
      'Clone/register a custom voice on MOSS from a local clean speech sample (3-30s WAV/MP3/FLAC/M4A) and save it under a convenient alias in local voices.json.',
    inputSchema: {
      type: 'object',
      properties: {
        file_path: {
          type: 'string',
          description: 'Absolute path to the local clean reference audio file (no BGM).',
        },
        alias: {
          type: 'string',
          description: 'Short local alias to save in voices.json (e.g. "assistant", "narrator").',
        },
        name: {
          type: 'string',
          description: 'Display name sent to MOSS and stored locally.',
        },
        text: {
          type: 'string',
          description: 'Optional exact transcript of the reference audio to improve cloning fidelity.',
        },
        description: {
          type: 'string',
          description: 'Optional note describing this persona/timbre.',
        },
        aliases: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional extra trigger aliases for this voice.',
        },
      },
      required: ['file_path', 'alias'],
    },
  },
  {
    name: 'list_voices',
    description:
      'List all locally configured voice aliases (from voices.json) and optionally query remote voices registered in your MOSS account.',
    inputSchema: {
      type: 'object',
      properties: {
        include_remote: {
          type: 'boolean',
          description: 'Also fetch the voice list from MOSS API (/v1/audio/voices). Default: false.',
        },
      },
    },
  },
  {
    name: 'set_voice_pool',
    description:
      'Configure a weighted random voice pool under one alias in local voices.json (uses unbiased CSPRNG sampling so an AI persona can subtly vary tone/timbre across replies).',
    inputSchema: {
      type: 'object',
      properties: {
        alias: {
          type: 'string',
          description: 'Persona alias in voices.json (e.g. "assistant").',
        },
        name: {
          type: 'string',
          description: 'Display name for this persona.',
        },
        aliases: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional extra trigger aliases.',
        },
        pool: {
          type: 'array',
          description: 'Weighted voice cards; each needs a MOSS voice_id and positive integer weight.',
          items: {
            type: 'object',
            properties: {
              key: { type: 'string', description: 'Internal card key.' },
              label: { type: 'string', description: 'Optional human label.' },
              id: { type: 'string', description: 'MOSS voice_id UUID.' },
              weight: { type: 'number', description: 'Positive integer weight (e.g. 10, 1).' },
            },
            required: ['id', 'weight'],
          },
        },
      },
      required: ['alias', 'pool'],
    },
  },
  {
    name: 'design_voice',
    description:
      'Design a brand-new synthetic voice from a natural-language description via MOSS-Voice-Design-2.0 (no reference audio needed). Saves a 48kHz audition WAV, optionally plays it, and can immediately register it as a reusable alias in voices.json when `register_alias` is provided.',
    inputSchema: {
      type: 'object',
      properties: {
        instruction: {
          type: 'string',
          description:
            'Natural-language voice description (gender, age, timbre, pacing, mood, studio-dry acoustic quality).',
        },
        text: {
          type: 'string',
          description: 'Audition line (15-80 words recommended so cloning fidelity is high).',
        },
        register_alias: {
          type: 'string',
          description: 'Optional: immediately register the designed sample on MOSS and bind this local alias.',
        },
        name: {
          type: 'string',
          description: 'Optional display name when registering the designed voice.',
        },
        play: {
          type: 'boolean',
          description: 'Whether to play the designed audition clip locally.',
        },
        out_path: {
          type: 'string',
          description: 'Optional explicit path for the saved 48kHz audition WAV.',
        },
      },
      required: ['instruction', 'text'],
    },
  },
  {
    name: 'stop_audio',
    description: 'Stop any currently playing local audio immediately.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];

function okToolResult(text, structured = null) {
  const res = {
    content: [{ type: 'text', text }],
  };
  if (structured) res.structuredContent = structured;
  return res;
}

function errToolResult(message) {
  return {
    isError: true,
    content: [{ type: 'text', text: String(message) }],
  };
}

async function handleToolCall(name, args = {}) {
  const config = loadRuntimeConfig();

  if (name === 'stop_audio') {
    const stopped = stopLocalPlayback();
    return okToolResult(stopped ? 'Stopped active local playback.' : 'No active local playback.');
  }

  if (name === 'list_voices') {
    const voicesMap = loadVoices(config.voicesFile);
    const localSummary = Object.entries(voicesMap).map(([alias, entry]) => ({
      alias,
      name: entry.name || alias,
      description: entry.description || '',
      aliases: Array.isArray(entry.aliases) ? entry.aliases : [],
      mode: Array.isArray(entry.pool) && entry.pool.length > 0 ? 'weighted_pool' : 'single',
      pool_size: Array.isArray(entry.pool) ? entry.pool.length : undefined,
      voice_id: entry.id || entry.voice_id || undefined,
    }));

    const payload = {
      voices_file: config.voicesFile,
      out_dir: config.outDir,
      default_voice: config.defaultVoice || DEFAULT_VOICE_ALIAS,
      built_in_default_sample: fs.existsSync(DEFAULT_VOICE_ASSET_PATH)
        ? DEFAULT_VOICE_ASSET_PATH
        : null,
      default_model: config.defaultModel,
      auto_play: config.autoPlay,
      api_key_configured: Boolean(config.apiKey),
      local_voices: localSummary,
    };

    if (args.include_remote) {
      const remote = await listRemoteVoices({ config, scope: args.scope || 'private' });
      payload.remote_voices = remote;
    }

    return okToolResult(JSON.stringify(payload, null, 2));
  }

  if (name === 'set_voice_pool') {
    const alias = String(args.alias || '').trim();
    if (!alias) throw new Error('alias is required.');
    if (!Array.isArray(args.pool) || args.pool.length === 0) {
      throw new Error('pool must be a non-empty array of { id, weight } entries.');
    }
    const cleanPool = args.pool.map((card, i) => {
      if (!card?.id) throw new Error(`pool[${i}] is missing "id".`);
      const w = Number(card.weight);
      if (!Number.isFinite(w) || w <= 0) throw new Error(`pool[${i}].weight must be > 0.`);
      return {
        key: String(card.key || `card_${i + 1}`),
        label: String(card.label || card.key || `Card ${i + 1}`),
        weight: Math.round(w),
        id: String(card.id).trim(),
      };
    });

    const voicesMap = loadVoices(config.voicesFile);
    const prev = voicesMap[alias] || {};
    voicesMap[alias] = {
      ...prev,
      name: args.name || prev.name || alias,
      aliases: Array.isArray(args.aliases) ? args.aliases : prev.aliases || [],
      pool: cleanPool,
    };
    delete voicesMap[alias].id;
    saveVoices(config.voicesFile, voicesMap);

    return okToolResult(
      `Saved weighted voice pool "${alias}" (${cleanPool.length} cards) to ${config.voicesFile}.`
    );
  }

  if (name === 'register_voice') {
    const alias = String(args.alias || '').trim();
    if (!alias) throw new Error('alias is required.');
    const displayName = String(args.name || alias).trim();
    const remote = await registerRemoteVoice({
      filePath: args.file_path,
      name: displayName,
      config,
    });

    const voiceId = remote.id || remote.voice_id || remote.data?.id;
    if (!voiceId) {
      throw new Error(`MOSS did not return a voice id: ${JSON.stringify(remote)}`);
    }

    const voicesMap = loadVoices(config.voicesFile);
    voicesMap[alias] = {
      id: voiceId,
      name: displayName,
      description: args.description || '',
      aliases: Array.isArray(args.aliases) ? args.aliases : [],
      source_file: path.resolve(args.file_path),
      registered_at: new Date().toISOString(),
    };
    saveVoices(config.voicesFile, voicesMap);

    return okToolResult(
      JSON.stringify(
        {
          ok: true,
          alias,
          name: displayName,
          voice_id: voiceId,
          voices_file: config.voicesFile,
        },
        null,
        2
      )
    );
  }

  if (name === 'design_voice') {
    const instruction = String(args.instruction || '').trim();
    const text = String(args.text || '').trim();
    if (!instruction || !text) throw new Error('instruction and text are required.');

    const designed = await designVoiceAudio({
      instruction,
      input: text,
      format: 'wav',
      sampleRate: 48000,
      config,
    });

    const outFile = args.out_path
      ? path.resolve(args.out_path)
      : buildClipFilePath(config.outDir, args.register_alias || 'voice-design', text, 'wav');
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, designed.buffer);

    const shouldPlay = typeof args.play === 'boolean' ? args.play : config.autoPlay;
    let playback = { played: false };
    if (shouldPlay) {
      playback = playLocalAudio(outFile);
    }

    let registered = null;
    if (args.register_alias) {
      const alias = String(args.register_alias).trim();
      const displayName = String(args.name || alias).trim();
      const remote = await registerRemoteVoice({
        filePath: outFile,
        name: displayName,
        config,
      });
      const voiceId = remote.id || remote.voice_id || remote.data?.id;
      if (voiceId) {
        const voicesMap = loadVoices(config.voicesFile);
        voicesMap[alias] = {
          id: voiceId,
          name: displayName,
          description: instruction,
          source_file: outFile,
          registered_at: new Date().toISOString(),
        };
        saveVoices(config.voicesFile, voicesMap);
        registered = { alias, voice_id: voiceId };
      }
    }

    return okToolResult(
      JSON.stringify(
        {
          ok: true,
          model: 'moss-voice-design-2.0',
          elapsed_ms: designed.elapsedMs,
          bytes: designed.buffer.length,
          out_file: outFile,
          played: playback.played,
          registered,
        },
        null,
        2
      )
    );
  }

  if (name === 'speak') {
    const text = String(args.text || '').trim();
    if (!text) throw new Error('text is required.');

    const voicesMap = await ensureDefaultVoiceIfNeeded(args.voice, config, loadVoices(config.voicesFile));
    const resolved = resolveVoiceSpec(args.voice, voicesMap, config.defaultVoice || DEFAULT_VOICE_ALIAS);
    const format = String(args.format || config.defaultFormat || 'wav').toLowerCase();
    const model = String(args.model || config.defaultModel || 'moss-tts-2.0-pro-preview');
    const language = String(args.language || config.defaultLanguage || 'Chinese');
    const shouldPlay = typeof args.play === 'boolean' ? args.play : config.autoPlay;

    const synth = await synthesizeSpeech({
      text,
      voiceId: resolved.voiceId,
      model,
      language,
      format,
      config,
    });

    const outFile = args.out_path
      ? path.resolve(args.out_path)
      : buildClipFilePath(config.outDir, args.title, text, format);
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, synth.buffer);

    let playback = { played: false };
    if (shouldPlay) {
      playback = playLocalAudio(outFile);
    }

    const kb = (synth.buffer.length / 1024).toFixed(1);
    const sec = (synth.elapsedMs / 1000).toFixed(1);
    const summary = `[${resolved.displayName}] Audio ready (${model}, ${sec}s, ${kb} KB)${
      playback.played ? ' [playing]' : ''
    } -> ${outFile}\nLine: ${text}`;

    return okToolResult(summary);
  }

  if (name === 'speak_dialogue') {
    const rawSegments = Array.isArray(args.segments) ? args.segments : [];
    if (rawSegments.length === 0) throw new Error('segments must be a non-empty array.');

    let voicesMap = loadVoices(config.voicesFile);
    for (const seg of rawSegments) {
      voicesMap = await ensureDefaultVoiceIfNeeded(seg.speaker, config, voicesMap);
    }
    const resolvedSegments = rawSegments.map((seg) => {
      const spec = resolveVoiceSpec(seg.speaker, voicesMap, config.defaultVoice || DEFAULT_VOICE_ALIAS);
      return {
        speakerId: spec.alias,
        displayName: spec.displayName,
        voiceId: spec.voiceId,
        text: seg.text,
      };
    });

    const model = String(args.model || config.defaultModel || 'moss-tts-2.0-pro-preview');
    const language = String(args.language || config.defaultLanguage || 'Chinese');
    const gapMs = args.gap_ms !== undefined ? Number(args.gap_ms) : 220;
    const requestedFormat = String(args.format || config.defaultFormat || 'wav').toLowerCase();
    const shouldPlay = typeof args.play === 'boolean' ? args.play : config.autoPlay;

    const synth = await synthesizeDialogue({
      resolvedSegments,
      model,
      language,
      format: requestedFormat,
      gapMs,
      config,
    });
    const finalFormat = synth.format || requestedFormat;

    const outFile = args.out_path
      ? path.resolve(args.out_path)
      : buildClipFilePath(
          config.outDir,
          args.title || 'dialogue',
          resolvedSegments[0]?.text || 'dialogue',
          finalFormat
        );
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, synth.buffer);

    let playback = { played: false };
    if (shouldPlay) {
      playback = playLocalAudio(outFile);
    }

    const kb = (synth.buffer.length / 1024).toFixed(1);
    const sec = (synth.elapsedMs / 1000).toFixed(1);
    return okToolResult(
      `[Dialogue: ${synth.speakersCount} speakers, ${synth.linesCount} lines] Audio ready (${synth.model}, ${sec}s, ${kb} KB)${
        playback.played ? ' [playing]' : ''
      } -> ${outFile}`
    );
  }

  throw new Error(`Unknown tool: ${name}`);
}

function writeMessage(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function sendResult(id, result) {
  writeMessage({ jsonrpc: '2.0', id, result });
}

function sendError(id, code, message) {
  writeMessage({ jsonrpc: '2.0', id, error: { code, message } });
}

async function handleRequest(msg) {
  const { id, method, params } = msg;

  // JSON-RPC notifications have no id and expect no reply
  if (id === undefined || id === null) {
    return;
  }

  try {
    switch (method) {
      case 'initialize':
        return sendResult(id, {
          protocolVersion: params?.protocolVersion || PROTOCOL_VERSION,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: SERVER_INFO,
        });

      case 'ping':
        return sendResult(id, {});

      case 'tools/list':
        return sendResult(id, { tools: TOOLS });

      case 'resources/list':
        return sendResult(id, { resources: [] });

      case 'prompts/list':
        return sendResult(id, { prompts: [] });

      case 'tools/call': {
        const toolName = params?.name;
        const toolArgs = params?.arguments || {};
        try {
          const result = await handleToolCall(toolName, toolArgs);
          return sendResult(id, result);
        } catch (err) {
          return sendResult(id, errToolResult(err?.message || String(err)));
        }
      }

      default:
        return sendError(id, -32601, `Method not found: ${method}`);
    }
  } catch (err) {
    return sendError(id, -32603, err?.message || 'Internal server error');
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    sendError(null, -32700, 'Parse error');
    return;
  }
  handleRequest(msg);
});

process.on('SIGINT', () => {
  stopLocalPlayback();
  process.exit(0);
});

process.on('SIGTERM', () => {
  stopLocalPlayback();
  process.exit(0);
});
