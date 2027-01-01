# Optional Agent Rule: Auto-Speak Mode (Antigravity / DSH / Codex)

When the `ai-vocal-cords` MCP server is enabled:

1. **Speak naturally on conversational replies**: Call `speak` to voice concise, natural spoken summaries alongside your text reply. For long code blocks or debugging logs, only voice a 1–2 sentence core summary.
2. **Clean spoken text**: Strip Markdown formatting (`**bold**`, `` `code` ``), URLs, code snippets, and parenthetical stage directions before passing `text` to `speak`. Use `[pause 0.4s]` for natural breathing pauses.
3. **Pass conversation titles**: Pass a short `title` (current conversation or topic title) so saved audio clips are cleanly organized as `<title>_YYYYMMDD_HHmmss.<ext>`.
4. **Respect mute requests**: If the user asks to mute or stop talking, stop calling `speak` (and call `stop_audio` if something is currently playing).
