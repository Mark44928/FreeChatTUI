# Changelog

All notable changes to FreeChat TUI are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/), and this project adheres to
[Semantic Versioning](https://semver.org/).

## [0.6.1] - 2026-01-02

### Fixed
- Cloudflare Workers AI FLUX.1 schnell generation: the model accepts only
  `prompt` + `steps` (no `seed`/`width`/`height`) and always outputs a square
  image. Sending the extra fields caused the HTTP 400 failure; the TUI now uses
  the model-specific payload, reports the provider error text, and keeps the
  requested dimensions square for it.
- Quirk sweep: Public Hugging Face FLUX.2 klein 4B Space dimensions are clamped
  to its 256..1024 range (not 2048), and the web Cloudflare relay loop only
  skips alternate proxies for genuine provider 4xx responses.

## [0.6.0] - 2026-01-02

### Added
- Image generation in the TUI: `/image <prompt>`, `/image models`,
  `/image model <id>`, `/image ratio square|landscape|portrait`, the command
  palette's "Generate image…" action, and Settings → Image provider / Image
  aspect ratio. REPL parity: `/image <prompt>` saves the generated image and
  records the image turn.
- All FreeChat web image providers ported to the TUI, calling providers
  directly: Pollinations (keyless), AI Horde (keyless live worker models),
  OVHcloud SDXL (keyless free), two keyless Hugging Face Spaces (FLUX.1 schnell
  and FLUX.2 klein 4B via Gradio), and Cloudflare Workers AI free image models
  (keyed `account_id:token`). `HF_TOKEN` is sent as `X-HF-Authorization` when
  set to raise the Hugging Face ZeroGPU quota.
- Inline image viewer: Kitty/iTerm2 graphics through pi-tui's `Image` component
  (non-PNG images transcoded with ImageMagick), a `chafa` ANSI preview fallback,
  and a plain `Image saved to <path>` fallback when neither is available.
- Generated images save under `~/.local/share/freechat-tui/images/` (0600) with
  the path shown under the preview. Temporary/secret chats keep the image in
  memory only and never write it to disk.
- Generated images now save to the visible Pictures folder on every platform:
  desktop Linux/macOS/Windows use `~/Pictures/FreeChatTUI/` (honoring
  `XDG_PICTURES_DIR` / `xdg-user-dir PICTURES` on Linux), while Android/Termux
  saves to `/storage/emulated/0/Pictures/FreeChatTUI/` (via `~/storage/pictures`)
  with mode 0644 and indexes with `termux-media-scan` so Gallery, Photos and
  Files apps can view them. Falls back to the private images dir with a
  `termux-setup-storage` hint when shared storage is unavailable.

## [0.5.0] - 2026-12-30

### Added
- `subagent(task)` tool: delegates a focused read-only side task to an isolated
  child context and returns only a summary (fresh context, no recursion).
- Six more themes: `kanagawa`, `everforest`, `catppuccin-frappe`,
  `ayu-mirage`, `rose-pine-moon`, `github-light` (41 total).

## [0.4.0] - 2026-12-30

### Added
- Mini Apps library: fenced `html` / `mini-app` / `app` blocks in replies are
  saved automatically to the config (`miniapps`, up to 30, validated, same-title
  updates bump the version). `/apps` opens a picker that writes the HTML to the
  data dir and opens it in a browser (`termux-open` / `xdg-open` / `open`);
  `/apps open|export|copy|rm <n|name>` work directly. REPL supports `/apps`,
  `/apps open`, `/apps export`, `/apps rm`.

### Fixed
- Code blocks preserve tabs and spaces: fenced code is split out of pi-tui's
  markdown renderer, tabs expand to 4-column tab stops, and long lines truncate
  at the terminal width instead of being reflowed.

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
