# Contributing to FreeChatTUI

Thanks for wanting to improve FreeChatTUI! A few ground rules before you code.

## Ground rules

1. **No hardcoded model ids, ever.** Model lists come from each gateway's own
   `/models` plus the models.dev index, at runtime, and the free/paid flag from
   each gateway's own signal. Availability churns — discover, never pin.
2. **Free-first, but not free-only.** The picker lists free models where a
   gateway exposes them, and the full catalog for bring-your-own-key gateways
   (NVIDIA NIM, SambaNova, Custom). "Show paid models" lifts the filter.
3. **No CORS relays.** A terminal is not a browser: every gateway is called
   directly. Never add proxy URLs back — that was a browser-only workaround and
   leaked keys through public relays.
4. **Keys never leave the machine.** Stored in `~/.config/freechat-tui` (0600)
   or env vars and sent only to that gateway. The GitHub MCP token goes only to
   `api.githubcopilot.com`.
5. **Keep the dependency footprint tiny.** `@earendil-works/pi-tui` and
   highlight.js. If a feature needs a heavy new package, it probably belongs in
   the web app, not here.
6. **Mirror the web app.** Theme tokens, layout, and behavior (open on a blank
   composer, never restore the last chat) follow FreeChat web. When the web
   changes, mirror it here.

## Getting started

1. `npm install`, then `node bin/freechat-tui` (or `make start`).
2. `make check` — lints every source file and runs `tests/test_core.mjs`
   (plain node, mocked fetch, no framework). All must pass.
3. `node tests/test_core.mjs` runs the suite on its own.

## Pull requests

- One feature/fix per PR; keep the diff focused.
- Gateway or catalog changes need mocked-fetch tests first.
- Commit style: short imperative subject (`fix: ...`, `feat: ...`, `docs: ...`).

## Reporting issues

Open an issue with your gateway/model, the command you ran, `node --version`,
and whether the gateway was reachable. Never paste secrets or API keys.
