# FreeChat TUI

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Terminal client for the FreeChat gateways (including keyless Free.ai, plus
keyed Cohere, AetherComputee, Synap, Vaaya and dl.new), with tools, MCP, chats and keys, plus
direct providers the browser build cannot use: NVIDIA NIM, SambaNova and any
custom OpenAI-compatible endpoint. Node 24 +
[pi-tui](https://github.com/earendil-works/pi-tui), no build step.

The layout follows the web app. Theme tokens are ported from
`css/styles.css`, user cards sit right-aligned on the `--user-card` tint, think
blocks use the `▏` rule and `▾` chevron, sources rows and failed-reply flags
match, and the streaming caret is drawn on the last line. Nerd Font icons are on
throughout; Settings → Icons turns them off.

## Demo

![FreeChat TUI welcome screen](docs/screenshot.png)

## Install

```sh
npm install            # installs @earendil-works/pi-tui (~3.7 MB, 3 deps)
node bin/freechat-tui  # or: make start

# or install it as a command on PATH (copies the app under
# ~/.local/lib/freechat-tui or $PREFIX/lib/freechat-tui; safe to delete the checkout after):
bash install.sh        # or: make install
freechat-tui           # then run it from any directory
```

Termux needs Node 22.19+ (`pkg install nodejs`). There is no build step, no
bundler and no native module to install.

## Usage

```sh
freechat-tui                       start the TUI
freechat-tui --repl                line-based REPL mode (plain stdin/stdout)
freechat-tui --list-gateways       show every gateway and whether it needs a key
freechat-tui --list-models [gw]    fetch live catalogs and print free models
freechat-tui --list-models --all   include paid models
freechat-tui --version
freechat-tui --help
```

### REPL mode

`freechat-tui --repl` runs the same chats, keys, model catalogs, tools and
streaming without the full-screen TUI — one line per prompt over plain
stdin/stdout, so it works in pipes and terminals that dislike alt-screen.
It keeps the TUI look: the active theme and icons, figlet banner, styled
prompt, live thinking spinner, thought summary, tool activity lines, source
chips, boxed error cards and colored command tables (piped output stays plain).
Commands: `/models`, `/model <gate|n>`, `/effort`, `/key <gateway> <key>`, `/new`,
`/chats`, `/switch`, `/clear`, `/tools`, `/prompts`, `/prompt`, `/apps`, `/image`,
`/refresh`, `/help`, `/exit`. Ctrl+C stops a streaming reply (press twice when
idle to exit). Tool approval questions reuse the same input line (`y`/`n`).

### Image generation

Generate images without leaving the TUI: `/image <prompt>` uses the selected
provider, `/image` opens the prompt dialog, `/image models` opens the provider
picker, `/image model <id>` selects one, and `/image ratio square|landscape|portrait`
sets the aspect ratio. Settings also has **Image provider** and **Image aspect
ratio**; the command palette has **Generate image…**. In REPL mode
`/image <prompt>` generates and saves the file and records the image turn.

Providers mirror FreeChat web, all called directly with no relay:

- **Pollinations** — keyless, 768px max, ~1 image / 45s per IP.
- **AI Horde** — keyless queue, live worker model list.
- **OVHcloud SDXL** — keyless free, ~2 images/min, square only (retiring Feb 2027).
- **Hugging Face Spaces** — keyless FLUX.1 schnell and FLUX.2 klein 4B demos via
  their Gradio API, shared anonymous ZeroGPU quota (~2 min/day); set `HF_TOKEN`
  to send `X-HF-Authorization` and use your own quota.
- **Cloudflare Workers AI** — free image models with your existing
  `account_id:token` key (10,000 free Neurons/day). FLUX.1 schnell takes only
  `prompt` + `steps` and is square-only (no seed/width/height); Cloudflare
  errors are shown with their provider message.

Generated images go to the user's visible Pictures folder on every platform:

- **Linux / macOS / Windows:** `~/Pictures/FreeChatTUI/` (respects
  `XDG_PICTURES_DIR` and `xdg-user-dir PICTURES` on Linux, which is how most
  desktops expose the Pictures folder to `~/Pictures`). `~/Pictures` is created
  if its parent is writable.
- **Android/Termux:** `/storage/emulated/0/Pictures/FreeChatTUI/` via the
  `~/storage/pictures` symlink, so Gallery, Photos and Files apps can see them.
  Files are written mode 0644 and indexed with `termux-media-scan <file>` (when
  `termux-api` is installed). Run `termux-setup-storage` once and grant Files
  and Media permission; without it, the TUI falls back to the private images
  folder and shows a hint.
- **Fallback:** `~/.local/share/freechat-tui/images/` when shared storage is
  unavailable. Set `FREECHAT_TUI_IMAGE_DIR` to override the directory on any
  platform.

The full saved path is shown under the image.

The TUI previews images inline with the Kitty/iTerm2 graphics protocol when the
terminal supports it (non-PNG images are transcoded to PNG with ImageMagick if
available), otherwise with a **chafa** ANSI preview when chafa is installed,
otherwise it simply prints `Image saved to <path>`. Temporary (secret) chats
keep the image in memory only — nothing is written to disk.

### Prompt library

Saved prompts live in your config (`prompts`, up to 50, deduped by body).
`/prompt save <name>` stores whatever is in the composer, `/prompts` opens a
searchable picker (or `/prompt <n|name>` loads one straight into the composer),
and `/prompt rm <name>` deletes it. In REPL mode `/prompt save <name>` saves the
last prompt you sent and `/prompt <n|name>` sends the saved prompt. The command
palette also has "Prompt library…" and "Save composer as prompt…".

### Mini Apps library

Assistant replies that include a fenced `html` (or `mini-app` / `app`) block —
single-file interactive apps, per the system prompt — are captured
automatically into the config's `miniapps` list (up to 30, validated on load;
same-title updates bump the version). `/apps` opens a searchable picker and
Enter writes the app to `~/.local/share/freechat-tui/miniapps/<id>.html` and
opens it with `termux-open`, `xdg-open` or `open` (falling back to printing the
path). `/apps open <n|name>`, `/apps export <n|name>`, `/apps copy <n|name>`
and `/apps rm <n|name>` work without the picker. In REPL mode `/apps` lists
saved apps, `/apps open <n|name>` writes/opens one, and `/apps rm` deletes it.

Code blocks in messages now render with exact indentation: fenced blocks are
split out of the markdown renderer, tabs expand to 4-column tab stops, spaces
are preserved, and long lines are truncated at the terminal width instead of
being soft-wrapped/reflowed.

### Keys

Enter a key in the TUI (`Ctrl+S` → API keys, or `/key <gateway> <key>`), set it
in the environment, or both. Keys live in
`~/.config/freechat-tui/config.json` (mode 0600).

| Env var | Gateway |
|---|---|
| `NVIDIA_API_KEY` | NVIDIA NIM |
| `SAMBANOVA_API_KEY` | SambaNova |
| `GEMINI_API_KEY` / `GOOGLE_API_KEY` | Google AI Studio |
| `OPENROUTER_API_KEY` | OpenRouter |
| `REQUESTY_API_KEY` | Requesty |
| `HANZO_API_KEY` | Hanzo |
| `AGNES_API_KEY` | Agnes |
| `MEGANOVA_API_KEY` | MegaNova |
| `COHERE_API_KEY` | Cohere |
| `AETHERCOMPUTEE_API_KEY` / `AETHER_API_KEY` | AetherComputee |
| `SYNAP_API_KEY` / `SYNAP402_API_KEY` | Synap |
| `VAAYA_API_KEY` | Vaaya |
| `DL_API_KEY` / `DLNEW_API_KEY` | dl.new |
| `SANDBASE_API_KEY` | SandBase |
| `ZAI_API_KEY` | Z.ai GLM |
| `FREECHAT_CUSTOM_KEY` | Custom endpoint |
| `FREECHAT_GITHUB_TOKEN` | GitHub MCP |

### Gateways

| Gateway | Key | Notes |
|---|---|---|
| Kilo | none | free models, streamed reasoning |
| Free.ai | none | zero-priced self-hosted models |
| **NVIDIA NIM** | yours | **exclusive**: direct `integrate.api.nvidia.com/v1`; catalog lists keyless |
| Google AI Studio | yours | Gemini family |
| OpenRouter | yours | free models list keyless |
| Requesty | yours | free models list keyless |
| Hanzo | yours | free plan |
| Agnes | yours | free forever |
| MegaNova | yours | free tags + per-user limits |
| Cohere | yours | free trial key, chat models only |
| AetherComputee | yours | free tiers list keyless |
| Synap | yours | free model from live free-tier metadata |
| Vaaya | yours | free zero-priced chat models (embedding/audio filtered out) |
| dl.new | yours | Free-plan model from live plans metadata |
| SandBase | yours | free catalog via the public snapshot |
| **SambaNova** | yours | **exclusive**: direct `api.sambanova.ai/v1` |
| BlockRun Free | none | open-weight free models |
| Z.ai GLM | yours | GLM Flash free |
| **Custom** | optional | **exclusive**: any OpenAI-compatible endpoint (Ollama, LM Studio, any provider) |

Every gateway is called directly from the terminal, so no key passes through a
public proxy. For the Custom gateway, context length and vision/tool
capabilities are also probed from Ollama's `/api/tags` and LM Studio's
`/api/v1/models` when present, so local models show what they support.

### Chat

- Model picker `Ctrl+K`: free models by default; `Settings → Show paid models`
  lists every catalog row. Keyed providers whose key you haven't set are hidden
  (`Settings → Hide keyed providers without a key`, on by default); turn it off to
  also browse the bring-your-own-key catalogs (NVIDIA NIM, SambaNova, Custom).
- Chats `Ctrl+L`: full-text search across titles and messages.
- Find in this chat `Ctrl+F` (or `/find`): filter the active chat's messages
  and open a match in a read-only preview.
- Copy messages `/copy [last|user|N]`: clipboard via termux-clipboard-set,
  pbcopy, wl-copy or xclip; palette entries copy the last reply/message.
- Prompt history: Up/Down in the composer recalls earlier prompts.
- Live streaming timer in the status bar while a reply generates.
- Sidebar `Ctrl+B`: the web-style chat list panel (New chat → chats → Settings);
  type to filter, Up/Down to move, Enter to open, Esc to close.
- Starter prompts `Ctrl+O` (also `/ideas`): a searchable pool of ~110 ready-made
  questions; empty chats list a few rolled ones. Picking one sends it
  immediately.
- Command palette `Ctrl+P`, settings `Ctrl+S`, effort `Ctrl+E`, theme `Ctrl+T`,
  regenerate `Ctrl+R`.
- Clear all saved chats `/clearall` (or the palette): asks first, then deletes
  every saved chat; temporary (secret) chats are kept.
- Streaming with reasoning blocks, tool calls, sources rows, syntax-highlighted
  code (highlight.js: 36 common languages, auto-detect for the rest), and stop
  via Esc.
- Nerd Font icons throughout; `Settings → Icons` or `/icons off` swaps them for
  plain text if your font lacks them.
- Powerline segment separators and colored labels in the header and status
  bars; `Settings → Powerline glyphs` or `/powerline off` toggles them separately
  from Nerd Font icons. `Settings → Powerline style` or
  `/powerline flat|angled|round|slant|slant-alt|flame|pixel`
  picks the separator shape, and `Settings → Powerline cap` or
  `/powerline cap match|angled|round|slant|slant-alt|flame|pixel` picks the
  right end cap independently (for example slant separators with a round cap).
- ASCII art banner on every welcome and new-chat screen (including temporary
  chats); `Settings → ASCII banner` turns it off.
- Attachments: `/attach <path>` for images (vision models), text files and PDFs
  (via `pdftotext`). No attachment cap; 50 MB per file, 2 MB of text per file.
- Generation parameters (`Settings → Generation parameters`): temperature, top
  P/K, frequency/presence/repeat penalty, stop sequences, seed and response
  format. Opt-in: nothing is sent unless you set it, so gateways are untouched
  by default. The repeat penalty goes out under both the llama.cpp/Ollama
  (`repeat_penalty`) and vLLM (`repetition_penalty`) spellings, which local
  servers disagree on.
- Tools: weather, web search (Exa → Tavily → Wikipedia + DuckDuckGo), page
  fetch, air quality, currency, time, local `run_command` (TUI only: each
  command is confirmed in a dialog, capped at 15s and truncated output), plus
  GitHub MCP and Wolfram MCP. All are discovered at runtime, never hardcoded.
  `Settings → YOLO mode` or `/yolo on|off` auto-approves commands without the
  dialog; off by default and shown as a red `YOLO` header segment.
- Export `/export md|json|txt [path]`, import `/import <path>`, fork, pin,
  rename, undo deletes (`/undo`).
- Temporary chats (`/temp`) are never written to disk.

### Sub-agents

The model gets a `subagent(task)` tool: it delegates a self-contained side task
(research, summarizing long material, comparing options) to an isolated child
conversation with a fresh context and the read-only built-in tools, then
receives only a concise summary back. The child cannot spawn sub-agents, so
recursion is bounded, and bulky tool output never floods the main chat.

### Themes

41 themes: `paper` (the web default), `midnight` (default here), `solar`,
`solar-dark`, `nord`, `dracula`, `gruvbox`, `gruvbox-light`, `tokyonight`,
`tokyo-night-day`, `catppuccin-mocha`, `catppuccin-latte`, `night-owl`,
`night-owl-light`, `rose-pine`, `rose-pine-dawn`, `ayu-dark`, `ayu-light`,
`material`, `material-dark`, `material-you`, `material-you-dark`, `one-dark`,
`one-light`, `palenight`, `flat`, `flat-dark`, `old-computer`, `oled`, `mono`,
`mono-light`, `kanagawa`, `everforest`, `catppuccin-frappe`, `ayu-mirage`,
`rose-pine-moon`, `github-light`, `cyberpunk`, `winter`, `fall`, `summer`, with
tokens copied from FreeChat's stylesheet. Light themes want a light terminal
background.

**Timed themes**: `Ctrl+S` → **Timed themes** opens a schedule editor. Switch
auto themes on and load a preset (Day & night, Classic, Detailed), or edit the
bands by hand. Each band is a start hour and a theme, and bands can be added,
removed and live-previewed (`f` flips band times between 12-hour and 24-hour).
The palette then follows the clock (dark at night, light in the morning), and a
manual pick holds until the next band.

### Storage

| Path | What |
|---|---|
| `~/.config/freechat-tui/config.json` | keys, settings, custom endpoint (0600) |
| `~/.local/share/freechat-tui/chats.json` | saved chats (never secret ones) |
| `~/.local/share/freechat-tui/drafts.json` | per-chat drafts |
| `~/.cache/freechat-tui/` | models.dev index + gateway catalogs |

Override with `FREECHAT_TUI_CONFIG`, `FREECHAT_TUI_DATA`, `FREECHAT_TUI_CACHE`.

## Development

```sh
make check   # lint every source file, then run the test suite
make test
make lint
```

Tests: `tests/test_core.mjs` (plain node, no framework) covers the gateway
roster and free filters, catalog mapping and the visibility policy, chat
streaming against mocked fetches (including the post-tool stall guard and
abort handling), tools, both MCP clients, storage, and the UI components.

## Related Mark44928 projects

- [FreeChat](https://github.com/Mark44928/FreeChat) — the web app this mirrors
- [Plusafetch](https://github.com/Mark44928/Plusafetch) — fast C++23 system fetch
- [Weatui](https://github.com/Mark44928/Weatui) — Open-Meteo weather TUI
- [SnakTUI](https://github.com/Mark44928/SnakTUI) — neon terminal Snake
- [Greenit](https://github.com/Mark44928/Greenit) · [Bluney](https://github.com/Mark44928/Bluney) · [Yellen](https://github.com/Mark44928/Yellen) — theme families
- Full hub: [Mark44928](https://mark44928.github.io/Mark44928/)

<img width="100%" src="https://api.star-history.com/svg?repos=Mark44928/FreeChatTUI&type=Date" alt="Star history" />
