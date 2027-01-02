# AI Vocal Cords（AI 声带）

[English](./README.md) | [简体中文](./README.zh-CN.md)

**基于 MOSS-TTS 2.0 的通用 MCP 声带服务——让 Antigravity、DeepSeek Harness (`dsh`)、OpenAI Codex、Claude Desktop、Cursor 等所有 MCP 客户端直接开口说话。**

> **开箱即用彩蛋默认音色 + 零密钥残留：** 本仓库**不包含任何 API Key，也不包含任何私人音色**，并悄悄内置了一份不剧透的**神秘默认音色**！填入你自己的 `MOSS_API_KEY` 后首次调用 `speak`，服务端会自动在你的账号下激活它并直接开口——具体是谁的声音，留给各位亲自解锁惊喜！随时也可以注册替换为你喜欢的任意声音。

---

## 核心特性

- **一处配置，多端通吃**：标准 JSON-RPC 2.0 over stdio MCP，原生兼容 **Antigravity**、**DeepSeek Harness (`dsh`)**、**OpenAI Codex**、**Claude Desktop**、**Cursor**、**Windsurf** 等所有 MCP 客户端。
- **零第三方依赖**：纯 Node.js >= 20 原生 ESM（`fetch` / `FormData` / `Blob` / `crypto`），克隆后**无需 `npm install`** 直接启动。
- **MOSS-TTS 2.0 单人 + 多角色对话**：支持 `moss-tts-2.0-pro-preview` / `flash` 高自然度单人合成（支持 `[pause 0.5s]` 停顿气口）；**v1.1.0 起 `speak_dialogue` 默认升级为 2.0 分句并发合成 + 零依赖纯 Node.js WAV 无缝拼接**（费用直降 90%、彻底告别旧版 1.0 偶发串音/乱码，仍保留 `model: "moss-ttsd-1.0"` 可选）。
- **内置神秘彩蛋默认音色**：附带开箱即用的隐藏默认音色样本，首次发声自动激活（不剧透，填个 Key 自己听惊喜！）。
- **一句话克隆专属音色**：内置 `register_voice` 工具与配套 CLI，上传 3～30 秒无背景音乐干声即可在 MOSS 注册并绑定本地别名。
- **无偏加权随机音色池**：支持为一个角色配置多张语气/微调音色卡（`set_voice_pool`），采用操作系统真随机种子 + SplitMix32 拒绝采样，让 AI 每次开口自然带有一点惊喜变化。
- **跨平台自动播报且防叠音**：支持 **Windows**（后台无弹窗 PowerShell）、**macOS**（`afplay`）和 **Linux**（自动探测 `ffplay` / `mpv` / `paplay` / `aplay`），新语音开播时自动打断旧语音，绝不叠音。
- **规范落盘命名**：音频默认按 `<对话标题>_YYYYMMDD_HHmmss.<ext>` 自动归档保存。

---

## 快速上手

### 1. 环境准备

- **Node.js 20+**（`node -v`）
- 前往 [MOSS 开放平台](https://platform.moss.cn) 获取你的 `MOSS_API_KEY`

### 2. 克隆与自检

```bash
git clone https://github.com/fatcat2004/AI-vocal-cords.git
cd AI-vocal-cords
npm test
```

### 3. 填入密钥，立刻开口试听

```bash
# 1) 初始化 ~/.ai-vocal-cords/config.json 与 voices.json
node src/cli.mjs init --api-key sk-你的MOSS密钥

# 2) 直接用内置默认音色开口试听（首次运行自动激活，具体是谁的声音自己听！）
node src/cli.mjs speak --text "你好，我的 AI 声带已经上线啦。"

# 3) 可选：上传一段 3~30 秒无 BGM 清晰人声，注册为你自己的自定义音色
node src/cli.mjs register --alias assistant --file /path/to/sample.wav --name "自定义助手"
```

> 如果你已经在 MOSS 网页端注册好了音色，直接参考 [`voices.example.json`](./voices.example.json) 填入 `~/.ai-vocal-cords/voices.json`，或在调用 `speak` 时直接传入原始 `voice_id` UUID 即可。

---

## 客户端接入指南

将下面示例中的 `/ABSOLUTE/PATH/TO/AI-vocal-cords/src/server.mjs` 替换为你本机的实际绝对路径（Windows 在 JSON/YAML 中使用双反斜杠 `C:\\...\\src\\server.mjs`）。

### Antigravity

添加到 `~/.gemini/config/mcp_config.json`（模板见 [`examples/antigravity.mcp_config.json`](./examples/antigravity.mcp_config.json)）：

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

如果希望 Agent 每轮对话都自动开口总结，可以把 [`examples/antigravity.AGENTS.md`](./examples/antigravity.AGENTS.md) 加入你的规则文件。

### DeepSeek Harness (`dsh`)

将 [`examples/dsh.cordis.patch.yml`](./examples/dsh.cordis.patch.yml) 追加到 `~/.dsh/profiles/desktop/cordis.patch.yml` 后重启 `dsh`：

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

### OpenAI Codex

将 [`examples/codex.config.toml`](./examples/codex.config.toml) 追加到 `~/.codex/config.toml`：

```toml
[mcp_servers.ai-vocal-cords]
command = "node"
args = ["/ABSOLUTE/PATH/TO/AI-vocal-cords/src/server.mjs"]

[mcp_servers.ai-vocal-cords.env]
MOSS_API_KEY = "sk-your-moss-api-key"
MOSS_DEFAULT_VOICE = "default"
MOSS_AUTO_PLAY = "true"
```

### Claude Desktop / Cursor / Windsurf 等通用 MCP 客户端

直接使用标准 `mcpServers` 配置即可，参考 [`examples/generic-mcp.json`](./examples/generic-mcp.json)。

---

## MCP 工具列表

| 工具名 | 功能说明 |
| :--- | :--- |
| `speak` | 调用 MOSS-TTS 2.0 单人合成、保存音频并按配置自动外放（支持 `[pause 0.5s]`、`title` 文件前缀、别名/随机池/原始 UUID）。 |
| `speak_dialogue` | 默认调用 MOSS-TTS 2.0 分句并发合成 + 零依赖 PCM WAV 无缝拼接（支持 `gap_ms` 句间停顿、`language`、`model`），也支持传 `model: "moss-ttsd-1.0"` 切回旧版单次接口。 |
| `register_voice` | 上传本地 3～30 秒干声文件到 MOSS 克隆音色，并自动写入本地 `voices.json`。 |
| `design_voice` | 调用 `moss-voice-design-2.0` 用自然语言直接“捏”出全新音色（无需参考音频），并可选直接注册绑定别名。 |
| `list_voices` | 查看本地已配置的所有音色别名、随机池和路径状态（可选 `include_remote: true` 查询云端音色）。 |
| `set_voice_pool` | 为单个角色别名绑定多张带权重的 `voice_id` 卡片，实现静默无偏随机抽音色。 |
| `stop_audio` | 立刻打断并停止当前正在播放的本地音频。 |

---

## 隐私与安全提醒

- 切勿将你自己的 `MOSS_API_KEY`、`.env`、`config.json`、`voices.json` 或个人参考录音提交到公开仓库（`.gitignore` 已默认屏蔽）。
- 完整环境变量与参数列表见英文文档 [`README.md`](./README.md)。

## 开源协议

[MIT](./LICENSE)
