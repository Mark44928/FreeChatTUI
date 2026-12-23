# Changelog

All notable changes to FreeChat TUI are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/), and this project adheres to
[Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-23

First release.

### Added
- Full terminal client for FreeChat gateways (kilo, horde, google, groq,
  openrouter, …) plus direct-only NVIDIA NIM, SambaNova and any custom
  OpenAI-compatible endpoint.
- 12 themes with live preview, Nerd Font icons (toggleable), reasoning blocks,
  tool calls, sources rows, and syntax-highlighted code (highlight.js).
- Starter prompts: a searchable pool (~110) on `Ctrl+O`, plus a few rolled on
  empty chats. Picking one sends it.
- Settings: model picker, generation/sampling parameters, effort, API keys,
  GitHub MCP, custom endpoint, max output tokens (`auto` by default).
- Chats: full-text search, pin, fork, rename, delete + undo, export
  (md/json/txt), import, and `/clearall` with a confirm (secret chats kept).
- `install.sh` / `make install` to put `freechat-tui` on PATH.

### Changed
- No artificial output cap: the model's own limit is sent, and `max_tokens` is
  omitted when unknown (LibreChat/Open WebUI behavior), so reasoning models are
  no longer cut off mid-thought.
- A silent reply after a tool call now returns the tool's results instead of
  raising an empty-reply error and failing over to another model.
- Quitting restores the screen cleanly and prints a short goodbye with how many
  chats were saved.
