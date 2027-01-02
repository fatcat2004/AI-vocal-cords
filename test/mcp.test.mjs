import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_VOICE_ASSET_PATH,
  pickWeightedEntry,
  resolveVoiceSpec,
  sanitizeTitlePrefix,
  buildClipFilePath,
} from '../src/config.mjs';
import { parseWavBuffer, concatWavBuffers } from '../src/moss.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_PATH = path.resolve(__dirname, '..', 'src', 'server.mjs');

function testWeightedPoolDistribution() {
  const pool = [
    { key: 'primary', weight: 14, id: '00000000-0000-0000-0000-000000000001' },
    { key: 'variant_a', weight: 1, id: '00000000-0000-0000-0000-000000000002' },
    { key: 'variant_b', weight: 1, id: '00000000-0000-0000-0000-000000000003' },
  ];
  const counts = { primary: 0, variant_a: 0, variant_b: 0 };
  const trials = 16000;
  for (let i = 0; i < trials; i++) {
    const picked = pickWeightedEntry(pool);
    counts[picked.entry.key] += 1;
  }
  const pPrimary = counts.primary / trials;
  const pA = counts.variant_a / trials;
  const pB = counts.variant_b / trials;
  assert.ok(pPrimary > 0.85 && pPrimary < 0.90, `Unexpected primary ratio: ${pPrimary}`);
  assert.ok(pA > 0.045 && pA < 0.08, `Unexpected variant_a ratio: ${pA}`);
  assert.ok(pB > 0.045 && pB < 0.08, `Unexpected variant_b ratio: ${pB}`);
  console.log(
    `[PASS] Weighted pool CSPRNG (16k trials): primary=${(pPrimary * 100).toFixed(2)}%, a=${(pA * 100).toFixed(2)}%, b=${(pB * 100).toFixed(2)}%`
  );
}

function testVoiceResolutionAndPaths() {
  const voices = {
    assistant: {
      id: '00000000-0000-0000-0000-000000000001',
      name: 'Main Assistant',
      aliases: ['helper', 'bot'],
    },
    mood: {
      name: 'Dynamic Mood',
      pool: [
        { key: 'calm', weight: 5, id: '00000000-0000-0000-0000-000000000010' },
        { key: 'bright', weight: 1, id: '00000000-0000-0000-0000-000000000011' },
      ],
    },
  };

  assert.equal(resolveVoiceSpec('assistant', voices).voiceId, '00000000-0000-0000-0000-000000000001');
  assert.equal(resolveVoiceSpec('BOT', voices).voiceId, '00000000-0000-0000-0000-000000000001');
  assert.equal(
    resolveVoiceSpec('mood:bright', voices).voiceId,
    '00000000-0000-0000-0000-000000000011'
  );
  assert.equal(
    resolveVoiceSpec('11111111-2222-3333-4444-555555555555', voices).voiceId,
    '11111111-2222-3333-4444-555555555555'
  );

  assert.equal(sanitizeTitlePrefix('Hello [pause 0.5s] World: <test>?'), 'Hello World test');
  const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-vc-test-'));
  try {
    const clip = buildClipFilePath(tmpOut, 'Demo Chat', 'fallback', 'mp3');
    assert.ok(path.basename(clip).startsWith('Demo Chat_'));
    assert.ok(clip.endsWith('.mp3'));
  } finally {
    fs.rmSync(tmpOut, { recursive: true, force: true });
  }
  console.log('[PASS] Voice alias / pool / raw UUID resolution & clip path sanitization');
}

async function testStdioMcpHandshake() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-vc-mcp-'));
  try {
    const proc = spawn(process.execPath, [SERVER_PATH, '--data-dir', tmpDir, '--no-play'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, MOSS_API_KEY: '' },
    });

    const responses = new Map();
    let buffer = '';

    const waitForId = (id) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timeout waiting for id=${id}`)), 8000);
        const check = () => {
          if (responses.has(id)) {
            clearTimeout(timer);
            resolve(responses.get(id));
          }
        };
        proc.stdout.on('data', check);
        check();
      });

    proc.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        const msg = JSON.parse(line);
        if (msg.id !== undefined && msg.id !== null) {
          responses.set(msg.id, msg);
        }
      }
    });

    const send = (obj) => proc.stdin.write(JSON.stringify(obj) + '\n');

    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } },
    });
    const init = await waitForId(1);
    assert.equal(init.result.serverInfo.name, 'ai-vocal-cords');
    assert.equal(init.result.serverInfo.version, '1.1.0');

    send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    const toolsList = await waitForId(2);
    const toolNames = toolsList.result.tools.map((t) => t.name);
    for (const required of ['speak', 'speak_dialogue', 'register_voice', 'design_voice', 'list_voices', 'set_voice_pool', 'stop_audio']) {
      assert.ok(toolNames.includes(required), `Missing tool: ${required}`);
    }

    send({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'list_voices', arguments: {} },
    });
    const listRes = await waitForId(3);
    assert.equal(listRes.result.isError, undefined);
    const parsed = JSON.parse(listRes.result.content[0].text);
    assert.equal(parsed.api_key_configured, false);
    assert.equal(parsed.default_voice, 'default');
    assert.ok(parsed.built_in_default_sample && fs.existsSync(DEFAULT_VOICE_ASSET_PATH));
    assert.ok(fs.statSync(DEFAULT_VOICE_ASSET_PATH).size > 100000);

    send({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'set_voice_pool',
        arguments: {
          alias: 'demo',
          name: 'Demo Persona',
          pool: [
            { key: 'a', weight: 9, id: '00000000-0000-0000-0000-000000000001' },
            { key: 'b', weight: 1, id: '00000000-0000-0000-0000-000000000002' },
          ],
        },
      },
    });
    const poolRes = await waitForId(4);
    assert.equal(poolRes.result.isError, undefined);
    assert.ok(fs.existsSync(path.join(tmpDir, 'voices.json')));

    send({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'stop_audio', arguments: {} },
    });
    const stopRes = await waitForId(5);
    assert.equal(stopRes.result.isError, undefined);

    proc.kill();
    console.log(`[PASS] Stdio MCP JSON-RPC handshake & tools verified (${toolNames.join(', ')})`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function makeSyntheticWav(pcmBytes, sampleRate = 24000, channels = 1, bitsPerSample = 16) {
  const blockAlign = channels * (bitsPerSample / 8);
  const byteRate = sampleRate * blockAlign;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcmBytes.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcmBytes.length, 40);
  return Buffer.concat([header, pcmBytes]);
}

function testWavConcatenation() {
  const w1 = makeSyntheticWav(Buffer.alloc(4800, 1), 24000, 1, 16); // 100ms
  const w2 = makeSyntheticWav(Buffer.alloc(9600, 2), 24000, 1, 16); // 200ms
  const stitched = concatWavBuffers([w1, w2], 250); // +250ms silence = 6000 frames = 12000 bytes
  const parsed = parseWavBuffer(stitched);
  assert.equal(parsed.fmt.sampleRate, 24000);
  assert.equal(parsed.fmt.numChannels, 1);
  assert.equal(parsed.fmt.bitsPerSample, 16);
  assert.equal(parsed.data.length, 4800 + 12000 + 9600);
  assert.equal(parsed.data[0], 1);
  assert.equal(parsed.data[4800], 0);
  assert.equal(parsed.data[4800 + 12000], 2);
  console.log(`[PASS] Zero-dependency PCM WAV stitching (${stitched.length} bytes, exact silence gap)`);
}

testWeightedPoolDistribution();
testVoiceResolutionAndPaths();
testWavConcatenation();
await testStdioMcpHandshake();
console.log('ALL TESTS PASSED');
