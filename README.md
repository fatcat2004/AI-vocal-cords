# AI Vocal Cords

[English](./README.md) | [简体中文](./README.zh-CN.md)

**Give any MCP-compatible AI agent real vocal cords powered by MOSS-TTS 2.0.**

A zero-dependency, universal stdio **Model Context Protocol (MCP)** server that connects to the [MOSS Platform API](https://platform.moss.cn) so **Antigravity**, **DeepSeek Harness (`dsh`)**, **OpenAI Codex**, **Claude Desktop**, **Cursor**, **Windsurf**, and any other MCP client can speak aloud out of the box.

> **Zero-Setup Surprise Default Voice + BYOK:** This repository ships with **no API keys and no private voices**, plus a clean built-in **mystery default voice** (no spoilers—plug in your `MOSS_API_KEY` and call `speak` once to hear who says hello!). On first run, the server automatically registers it to your own account so your AI can start talking immediately, and you can swap to any custom voice anytime.

---

## Features

- **Universal MCP over stdio** — One lightweight Node.js server works identically across **Antigravity**, **DeepSeek Harness (`dsh`)**, **OpenAI Codex**, **Claude Desktop**, and **Cursor**.
- **Zero npm dependencies** — Pure Node.js >= 20 ESM (`fetch`, `FormData`, `Blob`, `crypto`). Clone and run immediately without `npm install`.
- **MOSS-TTS 2.0 Single & Multi-Speaker Dialogue** — Fast cloud synthesis (`moss-tts-2.0-pro-preview`, `moss-tts-2.0-flash-preview`, `moss-tts-1.5-flash`) with inline `[pause 0.5s]` timing control and v1.1.0 zero-dependency MOSS-TTS 2.0 WAV-stitched multi-speaker dialogue (90% cheaper & more reliable than legacy `moss-ttsd-1.0`, which remains opt-in).
- **Built-in Mystery Default Voice** — Ships with a clean out-of-the-box default voice sample that auto-registers to your own account on your first `speak` call (zero voice setup required—try it once for a small surprise!).
- **One-Command Voice Cloning** — Upload a 3–30s clean speech sample via `register_voice` (MCP tool or CLI) to mint a MOSS `voice_id` and bind a short local alias.
- **Unbiased Weighted Random Voice Pools** — Map one persona alias to multiple subtle voice variations (`set_voice_pool`) sampled via OS CSPRNG + SplitMix32 rejection sampling so your AI sounds naturally alive across turns.
- **Cross-Platform Local Playback (Overlap-Free)** — Optional automatic local speaker playback on **Windows** (hidden PowerShell, zero popup window), **macOS** (`afplay`), and **Linux** (`ffplay` / `mpv` / `paplay` / `aplay`). Starting a new line automatically interrupts the previous one so lines never talk over each other.
- **Clean Clip Archiving** — Saves generated audio as `<title>_YYYYMMDD_HHmmss.<ext>` in your configured output directory.

---

## Quick Start

### 1. Prerequisites

- **Node.js 20+** (`node -v`)
- A **MOSS API Key** from [platform.moss.cn](https://platform.moss.cn)

### 2. Clone the Repository

```bash
git clone https://github.com/fatcat2004/AI-vocal-cords.git
cd AI-vocal-cords
```

No `npm install` required. Verify everything works locally with:

```bash
npm test
```

### 3. Initialize Your API Key & Speak Immediately

You can configure your API key via the `MOSS_API_KEY` environment variable **or** store it locally in `~/.ai-vocal-cords/config.json`:

```bash
# 1) Initialize ~/.ai-vocal-cords/config.json & voices.json
node src/cli.mjs init --api-key sk-your-moss-api-key

# 2) Speak right away using the built-in default voice (auto-registered on first run — no spoilers!)
node src/cli.mjs speak --text "Hello, my vocal cords are online."

# 3) Optional: register your own custom voice from any clean 3-30s WAV/MP3 sample
node src/cli.mjs register --alias assistant --file /path/to/clean-sample.wav --name "My Assistant"
```

> Already have a MOSS `voice_id` UUID from [platform.moss.cn](https://platform.moss.cn)? Copy [`voices.example.json`](./voices.example.json) to `~/.ai-vocal-cords/voices.json` and paste your `voice_id` there—or pass a raw UUID directly to `speak`.

---

## Client Setup Guides

Replace `/ABSOLUTE/PATH/TO/AI-vocal-cords/src/server.mjs` with the actual path on your machine (on Windows, use escaped backslashes like `C:\\path\\to\\AI-vocal-cords\\src\\server.mjs` in JSON/YAML or forward slashes in TOML).

### Antigravity

Add to your Antigravity MCP config (`~/.gemini/config/mcp_config.json` — see [`examples/antigravity.mcp_config.json`](./examples/antigravity.mcp_config.json)):

```json
{
  "mcpServers": {
    "ai-vocal-cords": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/AI-vocal-cords/src/server.mjs"],
      "env": {
        "MOSS_API_KEY": "sk-your-moss-api-key",
        "MOSS_DEFAULT_VOICE": "default",
        "MOSS_AUTO_PLAY": "true"
      }
    }
  }
}
```

Want your agent to speak automatically on every conversational reply? Copy [`examples/antigravity.AGENTS.md`](./examples/antigravity.AGENTS.md) into your rules/instructions.

### DeepSeek Harness (`dsh`)

Append the snippet from [`examples/dsh.cordis.patch.yml`](./examples/dsh.cordis.patch.yml) to `~/.dsh/profiles/desktop/cordis.patch.yml` and restart `dsh`:

```yaml
- insert:
    - id: mcp-ai-vocal-cords
      name: "@deepseek-ai/dsh-mcp-client"
      config:
        serverName: ai-vocal-cords
        transport: stdio
        command: "node"
        args:
          - "/ABSOLUTE/PATH/TO/AI-vocal-cords/src/server.mjs"
        env:
          MOSS_API_KEY: "sk-your-moss-api-key"
          MOSS_DEFAULT_VOICE: "default"
          MOSS_AUTO_PLAY: "true"
```

### OpenAI Codex (CLI / Desktop)

Append the snippet from [`examples/codex.config.toml`](./examples/codex.config.toml) to `~/.codex/config.toml`:

```toml
[mcp_servers.ai-vocal-cords]
command = "node"
args = ["/ABSOLUTE/PATH/TO/AI-vocal-cords/src/server.mjs"]

[mcp_servers.ai-vocal-cords.env]
MOSS_API_KEY = "sk-your-moss-api-key"
MOSS_DEFAULT_VOICE = "default"
MOSS_AUTO_PLAY = "true"
```

### Claude Desktop / Cursor / Windsurf / Other MCP Clients

Use standard `mcpServers` stdio configuration (see [`examples/generic-mcp.json`](./examples/generic-mcp.json)).

---

## MCP Tools Reference

| Tool | Description |
| :--- | :--- |
| `speak` | Synthesize speech with MOSS-TTS 2.0 (`text`, `voice`, `title`, `format`, `model`, `language`, `play`, `out_path`). Supports `[pause 0.5s]` tags. |
| `speak_dialogue` | Synthesize multi-speaker dialogue via MOSS-TTS 2.0 per-line synthesis + zero-dependency WAV stitching (`segments: [{ speaker, text }]`, `model`, `language`, `gap_ms`, `title`, `play`). Pass `model: "moss-ttsd-1.0"` for legacy single-pass TTSD. |
| `register_voice` | Upload a local 3–30s clean speech sample (`file_path`) to MOSS, mint a `voice_id`, and save it under `alias` in `voices.json`. |
| `design_voice` | Create a brand-new voice from a natural-language description via `moss-voice-design-2.0` (no sample needed) and optionally register it as a local alias. |
| `list_voices` | Show all locally configured aliases/pools, config paths, and optionally query your MOSS cloud voices (`include_remote: true`). |
| `set_voice_pool` | Bind multiple MOSS `voice_id` cards with integer weights under one alias for unbiased random timbre variation. |
| `stop_audio` | Immediately interrupt and stop any currently playing local audio. |

---

## Weighted Random Voice Pools

Want a single persona to stay consistent most of the time while occasionally showing subtle tonal variations? Define a `pool` in `~/.ai-vocal-cords/voices.json` (or call `set_voice_pool`):

```json
{
  "assistant": {
    "name": "My Assistant",
    "aliases": ["default", "ai"],
    "pool": [
      { "key": "primary", "label": "Normal", "weight": 14, "id": "YOUR-MOSS-VOICE-UUID-1" },
      { "key": "warm", "label": "Warm", "weight": 1, "id": "YOUR-MOSS-VOICE-UUID-2" },
      { "key": "playful", "label": "Playful", "weight": 1, "id": "YOUR-MOSS-VOICE-UUID-3" }
    ]
  }
}
```

- Calling `speak` with `voice: "assistant"` draws silently from the pool using CSPRNG + SplitMix32 rejection sampling.
- Need a specific card for a special scene? Pass `voice: "assistant:playful"` to pin it explicitly.

---

## Configuration & Environment Variables

Configuration is resolved in priority order: **CLI flags → Environment variables / `.env` → `~/.ai-vocal-cords/config.json` → Defaults**.

| Variable | CLI Flag | Default | Description |
| :--- | :--- | :--- | :--- |
| `MOSS_API_KEY` | — | *(required)* | Your MOSS API key |
| `MOSS_BASE_URL` | — | `https://api.moss.cn` | MOSS API endpoint |
| `MOSS_DEFAULT_VOICE` | — | *(first entry in `voices.json`)* | Default voice alias or raw UUID |
| `MOSS_DEFAULT_MODEL` | — | `moss-tts-2.0-pro-preview` | Default MOSS TTS model |
| `MOSS_DEFAULT_FORMAT` | — | `wav` | Default output format (`wav`, `mp3`, `flac`, `aac`, `opus`) |
| `MOSS_DEFAULT_LANGUAGE` | — | `Chinese` | Default language full name (`Chinese`, `English`, `Japanese`, etc.) |
| `MOSS_AUTO_PLAY` | `--no-play` | `true` | Auto-play audio on local speakers |
| `AI_VOCAL_CORDS_DIR` | `--data-dir` | `~/.ai-vocal-cords` | Base directory for config, voices, and clips |
| `MOSS_VOICES_FILE` | `--voices` | `<data-dir>/voices.json` | Path to local voice aliases map |
| `MOSS_OUT_DIR` | `--out-dir` | `<data-dir>/clips` | Directory where generated clips are saved |

---

## Security & Privacy

- Keep your `MOSS_API_KEY`, `.env`, `config.json`, `voices.json`, and reference audio samples local (`.gitignore` already excludes them).
- Never commit personal voice IDs, private recordings, or API keys to public repositories.

---

## License

[MIT](./LICENSE)
