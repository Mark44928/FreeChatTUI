# FreeChat TUI Makefile — Node 24 + pi-tui, no build step.
TMPDIR ?= /data/data/com.termux/files/usr/tmp
NODE ?= node

.PHONY: check lint test install start clean

check: lint test
	@echo "check: OK"

lint:
	@bash -n install.sh
	@bash -n tests/test_install.sh
	@for f in src/app.js src/catalog.js src/chat.js src/components.js src/core.js \
		src/github-mcp.js src/images.js src/index.js src/mcp.js src/powerline.js src/repl.js src/run-command.js src/store.js src/suggestions.js \
		src/theme.js src/timed-themes.js src/wolfram-mcp.js tests/test_core.mjs; do \
		$(NODE) --check "$$f" || exit 1; \
	done
	@$(NODE) -e "JSON.parse(require('fs').readFileSync('package.json','utf8')); console.log('package.json: OK')"
	@echo "lint: OK"

test:
	@$(NODE) tests/test_core.mjs
	@bash tests/test_install.sh

install:
	@bash install.sh

start:
	@$(NODE) bin/freechat-tui

clean:
	@rm -rf node_modules
