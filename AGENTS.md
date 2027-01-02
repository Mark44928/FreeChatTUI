# AGENTS.md — FreeChatTUI

## What this is

**Full terminal UI client for FreeChat gateways** — Node 24 +
[`@earendil-works/pi-tui`](https://github.com/earendil-works/pi-tui) (React-free
JSX/Ink-style TUI framework), no build step. It mirrors the web app's send
pipeline, chat storage, tools and MCP wiring, and adds **direct** providers the
browser build cannot use (NVIDIA NIM, SambaNova, any custom OpenAI-compatible
endpoint).

Run: `node bin/freechat-tui` (or `make start`). Gate: `make check`.

## Invariants

- **No hardcoded model ids, ever.** Model lists come from each gateway's
  `/models` plus the models.dev index, at runtime. The free/paid flag comes
  from each gateway's own signal (`isFree`), and `catalog.visibleModels` is the
  base list: free rows only where a gateway exposes free rows, full catalog for
  gateways with none (NVIDIA NIM, SambaNova, Custom). `Settings → Show paid
  models` lifts that filter; the picker (`pickerModels`) then hides keyed
  providers with no key set (`Settings → Hide keyed providers without a key`, on
  by default).
- **No CORS relays.** A terminal is not a browser: every gateway is called
  directly. Never add proxy URLs back; that was a browser-only workaround and
  leaked keys through public relays.
- **Keys never leave the machine they belong to.** Stored in
  `~/.config/freechat-tui/config.json` (0600) or env vars, sent only to that
  gateway. The GitHub MCP token goes only to `api.githubcopilot.com`.
- **Secret chats never hit disk.** `store.saveChats` filters them; drafts for
  secret chats stay in memory.
- **FreeChat web stays the source of truth for look and feel.** Theme tokens in
  `src/theme.js` are copied from FreeChat's `css/styles.css`; if the web app
  changes a palette or a message layout, mirror it here.
- **Image generation mirrors FreeChat web's providers and stays direct.** `src/images.js`
  speaks directly to Pollinations, AI Horde, OVHcloud SDXL, the keyless public
  Hugging Face Spaces (`core.HF_IMAGE_SPACES`, Gradio `/gradio_api/call/infer`)
  and Cloudflare Workers AI (keyed). Never add CORS relays here. Image turns
  save their file under `store.imagesDir()` and store only `imagePath`/metadata in
  the chat; temporary (secret) chats keep the image as in-memory base64 and
  never write it to disk. `imagesDir()` is cross-platform: desktop platforms
  (Linux/macOS/Windows) use `~/Pictures/FreeChatTUI` (honoring `XDG_PICTURES_DIR`
  and `xdg-user-dir PICTURES` on Linux, creating `~/Pictures` when its parent is
  writable); Android/Termux prefers `/storage/emulated/0/Pictures/FreeChatTUI`
  via `~/storage/pictures`, writes files mode 0644, and calls
  `termux-media-scan <file>` best-effort so Gallery/Photos/Files can see them.
  If shared storage is missing it falls back to `dataDir()/images` with 0600 and
  `imageStorageHint()` tells the user how to fix it (`termux-setup-storage` on
  Android). `FREECHAT_TUI_IMAGE_DIR` overrides the directory on any platform
  (tests use it), and `FREECHAT_TUI_PICTURES_DIR` overrides the Pictures root
  for tests. Cloudflare FLUX.1 schnell accepts only `{ prompt, steps }` (no `seed`/`width`/
  `height`, square-only); `core.cloudflareImagePayload` builds the body and
  `core.cloudflareImageSquareOnly` drives square dims. Hugging Face Space
  payloads clamp to each Space's range (FLUX.2 klein 4B max 1024). Rendering prefers
  Kitty/iTerm2 graphics (`Image` from pi-tui, with an ImageMagick PNG
  transcoder), falls back to `chafa`, and finally prints `Image saved to <path>`. Do not truncate the saved path without
  wrapping it; the user needs the complete file path.

## Layout

| File | Role |
|---|---|
| `src/app.js` | App class: layout root, keybindings, overlays, send/regenerate/failover, slash commands, exports |
| `src/components.js` | pi-tui components: `MessageView` (transcript turn), `LineView`, `SearchPicker`, dialogs, `Panel` |
| `src/theme.js` | palette tokens + role functions (`T.*`) + component themes + icon toggle |
| `src/icons.js` | Nerd Font glyph map (codepoint escapes) + plain fallbacks |
| `src/highlight.js` | code-block syntax highlighting: **highlight.js** (`lib/common`) does the tokenizing; this file only maps its `hljs-*` span classes onto the theme's ANSI colors |
| `src/catalog.js` | gateway catalog fetch/cache, models.dev index, `visibleModels`, `pickBest` |
| `src/images.js` | image providers ported from FreeChat web (Pollinations, AI Horde, OVHcloud SDXL, Hugging Face Spaces, Cloudflare) + request/save helpers |
| `src/store.js` | config/chats/drafts persistence, env key mapping |
| `src/core.js` | gateways, tools, system prompt, export/import (vendored from FreeChat `js/core.js`) |
| `src/chat.js` | streaming client, error taxonomy, tool loop, nudges (vendored from FreeChat `js/chat.js`) |
| `src/mcp.js`, `src/github-mcp.js`, `src/wolfram-mcp.js` | MCP transport + clients (vendored from FreeChat) |
| `tests/test_core.mjs` | the whole suite; plain node, mocked fetch, no framework |

The vendored files (`core.js`, `chat.js`, `mcp.js`, `github-mcp.js`,
`wolfram-mcp.js`) came from FreeChat `js/`. They are copies on purpose: the TUI
runs them under Node without a browser, and the two projects diverge (direct
gateways, no attachment cap, and TUI-only generation parameters in `chat.js`).
When a web fix matters here, port it deliberately.

## Gotchas

- **pi-tui renders every line ≤ width.** Custom components must truncate or
  pad; `MessageView` pads user cards to their own width so the block stays
  rectangular. `Panel` wraps dialogs in a full-width background Box so
  transcript text never bleeds through overlay margins.
- **Overlays are `Panel(child)`** and are shown full width; input, focus and
  `capturesViewportInput` are forwarded by `Panel`. If an overlay stops taking
  keys, check that its child is focusable and that `Panel` forwards it.
- **Theme changes mutate `T`** (role functions) rather than rebuilding widgets;
  after `applyTheme`, call `invalidateAll()` so cached renders repaint.
- **Streaming caret** is drawn on the last markdown line when it fits; do not
  append it unconditionally or long lines overflow.
- **`store.saveChats` takes the whole chats array** and drops secret chats;
  never write chats with your own `fs.writeFileSync`.
- **Tests set `FREECHAT_TUI_*` env dirs to temp paths** before importing the
  app, and clear provider env keys for App-level tests. Keep that pattern when
  adding tests.
- Node test files import `@earendil-works/pi-tui` for `visibleWidth` helpers;
  `node tests/test_core.mjs` must stay framework-free.

## Commands

```sh
make check   # node --check every source + test suite
make test    # tests/test_core.mjs
make start   # run the TUI
```
