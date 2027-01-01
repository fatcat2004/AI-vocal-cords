#!/usr/bin/env node
/**
 * AI Vocal Cords — Companion CLI for quick setup, voice registration, and local testing.
 */

import fs from 'node:fs';
import path from 'node:path';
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
  registerRemoteVoice,
  listRemoteVoices,
  ensureDefaultVoiceIfNeeded,
} from './moss.mjs';
import { playLocalAudio } from './player.mjs';

function getFlag(args, name) {
  const idx = args.indexOf(name);
  if (idx >= 0 && args[idx + 1] && !args[idx + 1].startsWith('--')) return args[idx + 1];
  const prefix = `${name}=`;
  const hit = args.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

function printHelp() {
  console.log(`
AI Vocal Cords CLI (MOSS-TTS 2.0)

Usage:
  node src/cli.mjs init [--api-key <key>]       Create ~/.ai-vocal-cords/config.json & voices.json
  node src/cli.mjs register --alias <name> --file <audio> [--name <label>] [--text <transcript>]
                                                Upload a 3-30s clean speech sample to MOSS and bind an alias
  node src/cli.mjs voices [--remote]            Show local voice aliases (and optionally remote MOSS voices)
  node src/cli.mjs speak --text "<line>" [--voice <alias|uuid>] [--out <file>] [--no-play]
                                                Synthesize speech and optionally play locally
  node src/cli.mjs help                         Show this help
`.trim());
}

async function main() {
  const [, , cmd = 'help', ...rest] = process.argv;
  const config = loadRuntimeConfig();

  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    printHelp();
    return;
  }

  if (cmd === 'init') {
    fs.mkdirSync(config.dataDir, { recursive: true });
    const apiKey = getFlag(rest, '--api-key') || process.env.MOSS_API_KEY || '';
    const baseUrl = getFlag(rest, '--base-url') || 'https://api.moss.cn';

    if (!fs.existsSync(config.configPath) || apiKey) {
      const existing = fs.existsSync(config.configPath)
        ? JSON.parse(fs.readFileSync(config.configPath, 'utf8'))
        : {};
      const nextCfg = {
        apiKey: apiKey || existing.apiKey || 'REPLACE_WITH_YOUR_MOSS_API_KEY',
        baseUrl: existing.baseUrl || baseUrl,
        defaultModel: existing.defaultModel || 'moss-tts-2.0-pro-preview',
        defaultFormat: existing.defaultFormat || 'wav',
        defaultLanguage: existing.defaultLanguage || 'Chinese',
        autoPlay: existing.autoPlay ?? true,
      };
      fs.writeFileSync(config.configPath, JSON.stringify(nextCfg, null, 2) + '\n', 'utf8');
      console.log(`Config written: ${config.configPath}`);
    } else {
      console.log(`Config already exists: ${config.configPath}`);
    }

    if (!fs.existsSync(config.voicesFile)) {
      saveVoices(config.voicesFile, {});
      console.log(`Voices map initialized: ${config.voicesFile}`);
    } else {
      console.log(`Voices map already exists: ${config.voicesFile}`);
    }
    if (fs.existsSync(DEFAULT_VOICE_ASSET_PATH)) {
      console.log('Built-in default voice is ready (auto-registers on your first `speak` call — no spoilers!).');
      console.log('Next step: run `node src/cli.mjs speak --text "Hello, my vocal cords are online."`, or register your own with `node src/cli.mjs register --alias custom --file <sample.wav>`.');
    } else {
      console.log('Next step: register your first voice with `node src/cli.mjs register --alias assistant --file <sample.wav>`');
    }
    return;
  }

  if (cmd === 'register') {
    const alias = getFlag(rest, '--alias');
    const file = getFlag(rest, '--file');
    const name = getFlag(rest, '--name') || alias;
    const text = getFlag(rest, '--text') || undefined;
    if (!alias || !file) {
      throw new Error('Usage: node src/cli.mjs register --alias <alias> --file <sample.wav>');
    }
    const remote = await registerRemoteVoice({ filePath: file, name, text, config });
    const voiceId = remote.id || remote.voice_id || remote.data?.id;
    if (!voiceId) throw new Error(`Unexpected MOSS response: ${JSON.stringify(remote)}`);

    const voicesMap = loadVoices(config.voicesFile);
    voicesMap[alias] = {
      id: voiceId,
      name,
      source_file: path.resolve(file),
      registered_at: new Date().toISOString(),
    };
    saveVoices(config.voicesFile, voicesMap);
    console.log(`Registered voice "${alias}" -> ${voiceId}`);
    console.log(`Saved to: ${config.voicesFile}`);
    return;
  }

  if (cmd === 'voices') {
    const voicesMap = loadVoices(config.voicesFile);
    console.log('Local voices:', JSON.stringify(voicesMap, null, 2));
    if (rest.includes('--remote')) {
      const remote = await listRemoteVoices({ config });
      console.log('Remote MOSS voices:', JSON.stringify(remote, null, 2));
    }
    return;
  }

  if (cmd === 'speak') {
    const text = getFlag(rest, '--text');
    if (!text) throw new Error('Usage: node src/cli.mjs speak --text "Hello" [--voice <alias|uuid>]');
    const voiceArg = getFlag(rest, '--voice');
    const format = (getFlag(rest, '--format') || config.defaultFormat || 'wav').toLowerCase();
    const outArg = getFlag(rest, '--out');
    const language = getFlag(rest, '--language') || config.defaultLanguage;
    const model = getFlag(rest, '--model') || config.defaultModel;

    const voicesMap = await ensureDefaultVoiceIfNeeded(voiceArg, config, loadVoices(config.voicesFile));
    const resolved = resolveVoiceSpec(voiceArg, voicesMap, config.defaultVoice || DEFAULT_VOICE_ALIAS);
    const synth = await synthesizeSpeech({
      text,
      voiceId: resolved.voiceId,
      model,
      language,
      format,
      config,
    });

    const outFile = outArg
      ? path.resolve(outArg)
      : buildClipFilePath(config.outDir, 'cli', text, format);
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, synth.buffer);
    console.log(`[${resolved.displayName}] Saved (${(synth.buffer.length / 1024).toFixed(1)} KB, ${(synth.elapsedMs / 1000).toFixed(1)}s) -> ${outFile}`);

    if (!rest.includes('--no-play') && config.autoPlay) {
      playLocalAudio(outFile);
    }
    return;
  }

  throw new Error(`Unknown command "${cmd}". Run "node src/cli.mjs help".`);
}

main().catch((err) => {
  console.error(`Error: ${err?.message || err}`);
  process.exit(1);
});
