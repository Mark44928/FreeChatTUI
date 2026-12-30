# Changelog

All notable changes to FreeChat TUI are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/), and this project adheres to
[Semantic Versioning](https://semver.org/).

## [0.3.0] - 2026-12-30

### Added
- Prompt library: saved reusable prompts in the config (`prompts`, up to 50,
  deduped, validated on load). `/prompt save <name>` stores the composer text,
  `/prompts` opens a searchable picker, `/prompt <n|name>` loads one into the
  composer, and `/prompt rm <name>` deletes it. Palette actions: "Prompt
  library…" and "Save composer as prompt…".
- REPL parity: `/prompts`, `/prompt save <name>` (saves the last prompt sent),
  `/prompt <n|name>` (sends the saved prompt), `/prompt rm <name>`.

## [0.2.0] - 2026-12-27 — "Chatin' Overhaul"

### Added
- In-chat find (`Ctrl+F` / `/find`) over the current chat's messages, with a
  preview overlay (`MessagePeek`) to view full matches.
- `/copy [last|user|N]` and palette actions to copy a message to the system
  clipboard (Termux, macOS, Wayland, X11 helpers, in that order).
- Prompt history: Up/Down in the composer recalls previously sent messages.
- Live streaming timer in the status bar (`streaming… 12s · Esc stops`).
- Cloudflare Workers AI gateway (keyed `account_id:token`, free Text
  Generation models only).

### Changed
- Help dialog and command list document the new find/copy commands.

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
- Quitting restores the terminal screen and prints a short goodbye with the
  number of saved chats.
