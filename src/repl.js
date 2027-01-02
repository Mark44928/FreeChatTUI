// Line-based REPL mode (`freechat-tui --repl`).
// Shares config, keys, model catalogs, streaming, tools and chat storage with
// the full-screen TUI, but reads one prompt per line through node:readline so
// it works over plain pipes, tmux panes and terminals without alt-screen.
import readline from "node:readline";
import process from "node:process";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import * as core from "./core.js";
import * as chatApi from "./chat.js";
import * as store from "./store.js";
import * as catalog from "./catalog.js";
import * as images from "./images.js";
import * as githubMcp from "./github-mcp.js";
import * as wolframMcp from "./wolfram-mcp.js";
import { setRunCommandApproval } from "./run-command.js";
import {
  applyTheme,
  T,
  THEME_NAMES,
  setIcons,
  setPowerline,
  setPowerlineStyle,
  setPowerlineCap,
} from "./theme.js";
import { BANNER, formatThinkMs } from "./components.js";
import * as timed from "./timed-themes.js";
import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

const ANSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]/g;
export function stripAnsi(s) {
  return String(s ?? "").replace(ANSI_RE, "");
}

const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const REPL_HELP = `Commands:
  /help                  show this help
  /models [filter]       list available models
  /model <gate/id|n>     switch model (or a unique bare id)
  /effort <level|auto>   set reasoning effort
  /key [gateway [key]]   show key status or save a key ("-" clears)
  /new                   start a new chat
  /chats                 list saved chats
  /switch <n|id>         switch to a saved chat
  /clear                 clear messages in the current chat
  /tools                 list available tools
  /prompts [filter]      list saved prompts
  /prompt <n|name>       send a saved prompt
  /prompt save <name>    save the last prompt you sent
  /prompt rm <name>      delete a saved prompt
  /apps                  list saved Mini Apps
  /apps open <n|name>    open a Mini App in the browser
  /apps rm <n|name>      delete a saved Mini App
  /image <prompt>        generate an image (saved to a file)
  /image models          list image providers
  /image model <id>      choose the image provider
  /image ratio <name>    square | landscape | portrait
  /refresh               refresh model catalogs
  /exit, /quit           leave the REPL

Keys: Enter sends · Ctrl+C stops a reply (or exits) · Ctrl+D exits.
`;

export function parseReplInput(line) {
  const raw = String(line ?? "").trim();
  if (!raw) return { type: "empty" };
  if (raw.startsWith("/")) {
    const m = raw.match(/^\/([^\s]+)(?:\s+([\s\S]*))?$/);
    if (!m) return { type: "empty" };
    return { type: "command", name: m[1].toLowerCase(), args: (m[2] || "").trim() };
  }
  return { type: "prompt", text: raw };
}

function fmtCtx(ctx) {
  if (!ctx) return "";
  if (ctx >= 1000000) return (ctx / 1000000).toFixed(1).replace(/\.0$/, "") + "M";
  return Math.round(ctx / 1024) + "k";
}

function argsSummary(args) {
  try {
    const s = JSON.stringify(args || {});
    return s.length > 2 ? " " + s.slice(0, 100) : "";
  } catch {
    return "";
  }
}

export class ReplSession {
  constructor(opts = {}) {
    this.cfg = opts.cfg || store.loadConfig();
    this.keys = opts.keys || store.effectiveKeys(this.cfg);
    this.loader = opts.loader || catalog.loadModels;
    this.streamChat = opts.streamChat || chatApi.streamChat;
    const rawWrite = opts.write || ((s) => process.stdout.write(String(s)));
    this.color = opts.color !== undefined ? !!opts.color : Boolean(process.stdout.isTTY);
    this.tty = opts.tty !== undefined ? !!opts.tty : false;
    this.write = (s) => rawWrite(this.color ? String(s) : stripAnsi(String(s)));
    this.writeErr = opts.writeErr || ((s) => process.stderr.write(String(s)));
    this.confirmFn = opts.confirm || null;
    this.models = Array.isArray(opts.models) ? opts.models.slice() : [];
    this.perGate = opts.perGate || {};
    this.gateway = opts.gateway || this.cfg.settings.gateway || "";
    this.model = opts.model || this.cfg.settings.model || "";
    this.effort = opts.effort !== undefined ? opts.effort : this.cfg.settings.effort || "";
    this.chats = Array.isArray(opts.chats) ? opts.chats : [];
    this.activeId = opts.activeId || "";
    this.chat = null;
    this.streaming = false;
    this.abort = null;
    this.exited = false;
    this.pendingAsk = null;
    this._askOpen = false;
    this._lastModels = [];
    this._lastChats = [];
    this._spinnerTimer = null;
    this.sessionStart = Date.now();
    this.sessionTurns = 0;
    this.applyThemeFromConfig();
    const ghToken = this.cfg.github?.token || store.envGithubToken();
    if (ghToken) githubMcp.ghSetToken(ghToken);
    githubMcp.ghSetReadonly(this.cfg.github?.readonly !== false);
  }

  applyThemeFromConfig() {
    let name = this.cfg.settings.theme;
    try {
      const tt = this.cfg.settings.timedThemes;
      if (tt && tt.enabled) {
        const active = timed.resolveTheme(tt.bands, new Date(), (x) => THEME_NAMES.includes(x));
        if (active) name = active;
      }
    } catch {
      /* timed theme lookup is best-effort */
    }
    applyTheme(THEME_NAMES.includes(name) ? name : "midnight");
    setIcons(this.cfg.settings.icons !== false);
    setPowerline(this.cfg.settings.powerline !== false);
    setPowerlineStyle(this.cfg.settings.powerlineStyle || "angled");
    setPowerlineCap(this.cfg.settings.powerlineCap || "match");
  }

  termWidth() {
    return Math.max(40, Number(process.stdout.columns) || 80);
  }

  print(s = "") {
    this.write(String(s) + "\n");
  }

  printBanner() {
    const width = this.termWidth();
    if (this.cfg.settings.showBanner !== false) {
      const bannerW = Math.max(...BANNER.map((l) => l.length));
      if (width >= bannerW + 2) {
        for (const line of BANNER) this.print("  " + T.accent(line));
      } else {
        this.print(T.iconGap("wordmark", T.accent) + T.bold(T.accent("FreeChat TUI")));
      }
      this.print("");
    }
    this.print(T.bold(T.accent("FreeChat TUI REPL")) + T.muted("  ·  no login  ·  local chats"));
    this.print(T.border("─".repeat(Math.min(64, Math.max(24, width - 2)))));
    const meta = this.currentModelMeta();
    const modelLabel = this.model
      ? `${this.gateway}/${this.model}`
      : this.models.length
        ? "none selected"
        : "loading…";
    this.print("  " + T.muted("Model    ") + (this.model ? T.ok("● " + modelLabel) : T.warn("○ " + modelLabel)));
    if (this.effort) this.print("  " + T.muted("Effort   ") + T.accent(T.iconGap("bolt", T.accent) + this.effort));
    if (meta && meta.ctx) this.print("  " + T.muted("Context  ") + T.ink(fmtCtx(meta.ctx)));
    const chat = this.chat || this.chats.find((c) => c.id === this.activeId);
    if (chat) this.print("  " + T.muted("Chat     ") + T.ink(chat.title || "New chat"));
    this.print("");
    this.print(T.muted("  /help commands · /models pick model · /chats saved chats · Ctrl+C stops · /exit quits"));
    this.print("");
  }

  promptText() {
    const label = T.iconGap("user", T.accent) + "you";
    if (!this.color) return stripAnsi(label) + " › ";
    return T.accent(label) + T.muted(" › ");
  }

  printHelp() {
    for (const raw of REPL_HELP.trimEnd().split("\n")) {
      if (!raw.trim()) {
        this.print("");
        continue;
      }
      if (raw === "Commands:") {
        this.print(T.bold(T.accent("Commands:")));
        continue;
      }
      const m = raw.match(/^(\s{2})(\S.*?)(\s{2,})(.*)$/);
      if (m) {
        this.print(m[1] + T.accent(m[2]) + m[3] + T.muted(m[4]));
        continue;
      }
      if (raw.startsWith("Keys:")) {
        this.print(T.bold(T.accent("Keys:")) + T.muted(raw.slice(5)));
        continue;
      }
      this.print(T.muted(raw));
    }
  }

  printErrorCard(msg, kind = "http") {
    const hint =
      kind === "auth"
        ? "Set a key with /key <gateway> <key>, or switch models with /models."
        : kind === "rate"
          ? "Wait a moment, then try again."
          : kind === "context"
            ? "Try /clear or pick a bigger-context model with /models."
            : "Try /refresh or switch models with /models.";
    const innerW = Math.max(24, Math.min(72, this.termWidth() - 6));
    const body = wrapTextWithAnsi(T.err(T.iconGap("err", T.err) + "Error: " + msg), innerW - 2);
    const hintLines = wrapTextWithAnsi(T.muted("→ " + hint), innerW - 2);
    this.print("");
    this.print("  " + T.err("╭" + "─".repeat(innerW) + "╮"));
    for (const line of [...body, ...hintLines]) {
      const pad = " ".repeat(Math.max(0, innerW - 2 - visibleWidth(line)));
      this.print("  " + T.err("│") + " " + line + pad + " " + T.err("│"));
    }
    this.print("  " + T.err("╰" + "─".repeat(innerW) + "╯"));
  }

  startSpinner(labelFn) {
    if (!this.tty) return;
    this.stopSpinner();
    let i = 0;
    const render = () => {
      const label = typeof labelFn === "function" ? labelFn() : String(labelFn || "");
      const line = "  " + T.accent(SPINNER_FRAMES[i++ % SPINNER_FRAMES.length]) + " " + T.muted(label);
      this.write("\r\x1b[2K" + line);
    };
    render();
    this._spinnerTimer = setInterval(render, 90);
    this._spinnerTimer.unref?.();
  }

  stopSpinner() {
    if (!this._spinnerTimer) return;
    clearInterval(this._spinnerTimer);
    this._spinnerTimer = null;
    if (this.tty) this.write("\r\x1b[2K");
  }

  // Approval questions share the same line stream as prompts. runRepl routes
  // the next line into provideAnswer(); unit tests can inject confirm().
  ask(question) {
    if (typeof this.confirmFn === "function") return Promise.resolve(this.confirmFn(question));
    if (!this._askOpen) return Promise.resolve(false);
    return new Promise((resolve) => {
      this.pendingAsk = resolve;
      this.write(question);
    });
  }

  provideAnswer(line) {
    if (!this.pendingAsk) return false;
    const resolve = this.pendingAsk;
    this.pendingAsk = null;
    const a = String(line || "").trim().toLowerCase();
    resolve(a === "y" || a === "yes");
    return true;
  }

  cancelAsk() {
    if (!this.pendingAsk) return false;
    const resolve = this.pendingAsk;
    this.pendingAsk = null;
    resolve(false);
    return true;
  }

  visibleModels() {
    return catalog.visibleModels(this.models, { showPaid: this.cfg.settings.showPaid === true });
  }

  currentModelMeta() {
    return this.models.find((m) => m.id === this.model && m.gate === this.gateway) || null;
  }

  saveChats() {
    try {
      store.saveChats(this.chats, this.activeId);
    } catch {
      /* disk errors never break the REPL */
    }
  }

  saveSettings() {
    this.cfg.settings.gateway = this.gateway;
    this.cfg.settings.model = this.model;
    this.cfg.settings.effort = this.effort;
    try {
      store.saveConfig(this.cfg);
    } catch {
      /* keep in-memory settings */
    }
  }

  pickDefaultModel() {
    const visible = this.visibleModels();
    if (visible.some((m) => m.gate === this.gateway && m.id === this.model)) return;
    const usable = visible.filter((m) => {
      const gw = core.GATEWAYS[m.gate];
      return gw && !core.needsKey(gw, this.keys[gw.id]);
    });
    const best = catalog.pickBest(usable.length ? usable : visible, this.gateway);
    if (best) {
      this.gateway = best.gate;
      this.model = best.id;
    }
  }

  async refreshModels({ force = false, announce = true } = {}) {
    try {
      const perGate = await this.loader({
        keys: this.keys,
        custom: { base: this.cfg.custom.base, models: this.cfg.custom.models },
        force,
      });
      this.perGate = perGate || {};
      this.models = catalog.flattenModels(this.perGate);
      this.pickDefaultModel();
      return true;
    } catch (err) {
      if (announce) this.print(`Could not load models: ${(err && err.message) || err}`);
      return false;
    }
  }

  async init() {
    if (!this.models.length) await this.refreshModels({ announce: false });
    else this.pickDefaultModel();
    if (!this.chats.length) {
      const loaded = store.loadChats();
      this.chats = loaded.chats;
      if (!this.activeId) this.activeId = loaded.activeId;
    }
    // Reuse a leftover empty chat so repeated `--repl` launches don't pile up
    // blank sessions; send() saves once there is real content.
    let chat = this.chats.find((c) => !c.secret && !(c.messages || []).length);
    if (!chat) {
      chat = store.newChat(false, this.model);
      this.chats.unshift(chat);
    }
    this.activeId = chat.id;
    this.chat = chat;
    this.saveChats();
  }

  ensureChat() {
    let chat = this.chats.find((c) => c.id === this.activeId);
    if (!chat) {
      chat = store.newChat(false, this.model);
      this.chats.unshift(chat);
      this.activeId = chat.id;
    }
    this.chat = chat;
    return chat;
  }

  systemPrompt(chat) {
    return core.composeSystem([
      this.cfg.settings.humanMode !== false ? core.humanModePrompt() : "",
      core.personaPrompt(this.cfg.settings.persona),
      this.cfg.settings.customInstructions,
      chat.custom || "",
    ]);
  }

  async collectTools() {
    let ghTools = [];
    let wfTools = [];
    try {
      ghTools = await githubMcp.ghTools();
    } catch {
      /* MCP tools are optional */
    }
    try {
      wfTools = await wolframMcp.wfTools();
    } catch {
      /* MCP tools are optional */
    }
    return [...core.TOOLS, ...ghTools, ...wfTools];
  }

  async send(text) {
    const content = String(text || "").trim();
    if (!content) return;
    this.lastPrompt = content;
    if (this.streaming) {
      this.print("  " + T.warn(T.iconGap("warn", T.warn) + "Still streaming — press Ctrl+C to stop, then try again."));
      return;
    }
    const chat = this.ensureChat();
    const gw = core.GATEWAYS[this.gateway];
    const meta = this.currentModelMeta();
    if (!gw || !this.model || !meta) {
      this.print("  " + T.warn(T.iconGap("warn", T.warn) + "No model selected. Run /models, then /model <n|gate/id>."));
      return;
    }
    if (core.needsKey(gw, this.keys[gw.id])) {
      this.print("  " + T.warn(T.iconGap("warn", T.warn) + `${gw.name} needs a key. Set one with /key ${gw.id} <key>.`));
      return;
    }
    if (chat.title === "New chat" || chat.title === "Secret chat") {
      chat.title = content.slice(0, 48) || "Attachment";
    }
    chat.messages.push({ role: "user", content, ts: Date.now() });
    chat.model = this.model;
    chat.updated = Date.now();
    const assistant = {
      role: "assistant",
      content: "",
      reasoning: "",
      reasoningMs: 0,
      ts: Date.now(),
      modelLabel: `${this.gateway}/${this.model}`,
    };
    chat.messages.push(assistant);
    this.saveChats();
    this.streaming = true;
    this.abort = new AbortController();
    this.sessionTurns += 1;
    const t0 = Date.now();
    const clock = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    let streamed = false;
    let answerStarted = false;
    let hadReasoning = false;
    let lastReasoning = "";
    let lastChar = "\n";
    const ensureNewline = () => {
      if (lastChar !== "\n") {
        this.write("\n");
        lastChar = "\n";
      }
    };
    const beginAnswer = () => {
      if (answerStarted) return;
      answerStarted = true;
      this.stopSpinner();
      if (hadReasoning && this.cfg.settings.showReasoning !== false) {
        const ms = assistant.reasoningMs || Date.now() - t0;
        this.print("  " + T.muted(`▾ Thought for ${formatThinkMs(ms) || "1s"}`));
      }
    };
    const thinkingLabel = () => {
      const sec = Math.max(0, Math.round((Date.now() - t0) / 1000));
      if (!lastReasoning) return `Thinking… ${sec}s`;
      const snip = lastReasoning.length > 44 ? "…" + lastReasoning.slice(-43) : lastReasoning;
      return `Thinking… ${sec}s  ${T.border("▏")} ${T.muted(snip)}`;
    };
    this.print("");
    this.print("  " + T.iconGap("robot", T.assistant) + T.assistant("FreeChat") + T.muted(` · ${this.gateway}/${this.model} · ${clock}`));
    this.startSpinner(thinkingLabel);
    try {
      let tools = [];
      try {
        tools = await this.collectTools();
      } catch {
        tools = core.TOOLS;
      }
      const reqMessages = [
        { role: "system", content: this.systemPrompt(chat) },
        ...chatApi.buildMessages(
          chat.messages.filter((m) => m !== assistant && !m.failed),
          []
        ),
      ];
      const thinkT0 = Date.now();
      const out = await this.streamChat({
        gateway: gw,
        model: this.model,
        modelMeta: meta,
        apiKey: this.keys[gw.id] || "",
        messages: reqMessages,
        tools,
        effort: this.effort || undefined,
        maxTokens: this.cfg.settings.maxTokens,
        generation: this.cfg.settings.generation,
        signal: this.abort.signal,
        onReasoning: (chunk) => {
          assistant.reasoning += chunk;
          if (!assistant.reasoningMs) assistant.reasoningMs = Date.now() - thinkT0;
          hadReasoning = true;
          const lines = String(assistant.reasoning || "").trim().split(/\r?\n/).filter(Boolean);
          lastReasoning = lines.length ? lines[lines.length - 1].trim().replace(/\s+/g, " ") : "";
        },
        onToken: (tok) => {
          if (!answerStarted) beginAnswer();
          assistant.content += tok;
          this.write(tok);
          if (tok) lastChar = tok.endsWith("\n") ? "\n" : tok.slice(-1);
          streamed = true;
        },
        onTool: (name, args) => {
          this.stopSpinner();
          ensureNewline();
          const arg = argsSummary(args).trim();
          this.print("  " + T.accent(T.iconGap("tools", T.accent) + name) + (arg ? T.muted(" " + arg) : ""));
          lastChar = "\n";
          this.startSpinner(thinkingLabel);
        },
      });
      if (out) {
        assistant.content = out.text || assistant.content;
        if (out.reasoning) {
          assistant.reasoning = out.reasoning;
          if (String(out.reasoning).trim()) hadReasoning = true;
        }
        if (out.reasoningMs) assistant.reasoningMs = out.reasoningMs;
        if (Array.isArray(out.sources) && out.sources.length) assistant.sources = out.sources;
        if (out.model && out.model !== this.model) chat.servedBy = out.model;
        if (!streamed && assistant.content) {
          beginAnswer();
          this.write(assistant.content);
          lastChar = assistant.content.endsWith("\n") ? "\n" : assistant.content.slice(-1);
          streamed = true;
        }
      }
      this.stopSpinner();
      if (!answerStarted && hadReasoning && this.cfg.settings.showReasoning !== false) {
        answerStarted = true;
        const ms = assistant.reasoningMs || Date.now() - t0;
        this.print("  " + T.muted(`▾ Thought for ${formatThinkMs(ms) || "1s"}`));
      }
      ensureNewline();
      if (Array.isArray(assistant.sources) && assistant.sources.length) {
        this.print("");
        this.print("  " + T.muted(T.iconGap("link", T.muted) + "Sources"));
        assistant.sources.slice(0, 8).forEach((s, i) => {
          this.print(
            "  " +
              T.accent(`[${s.n || i + 1}]`) +
              " " +
              T.ink(s.title || s.url || "Source") +
              (s.title && s.url ? T.muted(" — " + s.url) : "")
          );
        });
      }
      const elapsed = Math.max(0, Date.now() - t0) / 1000;
      const tok = assistant.content ? Math.ceil(assistant.content.length / 4) : 0;
      this.print("  " + T.dim(`${elapsed.toFixed(1)}s${tok ? ` · ~${tok} tok` : ""}`));
      const savedApps = store.saveMiniAppsFromText(this.cfg, assistant.content || "");
      if (savedApps.length) {
        this.print("  " + T.ok(T.iconGap("check", T.ok) + `Mini App saved: ${savedApps[0].title} — /apps open`));
      }
      chat.updated = Date.now();
      this.saveChats();
    } catch (err) {
      this.stopSpinner();
      ensureNewline();
      if (err && err.name === "AbortError") {
        if (assistant.content || assistant.reasoning) {
          assistant.stopped = true;
        } else {
          const i = chat.messages.indexOf(assistant);
          if (i >= 0) chat.messages.splice(i, 1);
        }
        this.print("  " + T.warn(T.iconGap("warn", T.warn) + "Stopped."));
      } else {
        const msg = err instanceof chatApi.ChatError ? err.message : String((err && err.message) || err);
        if (assistant.content || assistant.reasoning) {
          assistant.interrupted = true;
        } else {
          assistant.failed = true;
          assistant.failMsg = msg;
          assistant.failKind = (err && err.kind) || "http";
        }
        this.printErrorCard(msg, (err && err.kind) || "http");
      }
      chat.updated = Date.now();
      this.saveChats();
    } finally {
      this.stopSpinner();
      this.streaming = false;
      this.abort = null;
    }
  }

  async handleLine(line) {
    const parsed = parseReplInput(line);
    if (parsed.type === "empty") return !this.exited;
    if (parsed.type === "prompt") {
      await this.send(parsed.text);
      return !this.exited;
    }
    return await this.handleCommand(parsed.name, parsed.args);
  }

  async handleCommand(name, args = "") {
    const arg = String(args || "").trim();
    const words = arg.split(/\s+/).filter(Boolean);
    switch (name) {
      case "help":
      case "?":
        this.printHelp();
        return true;
      case "exit":
      case "quit":
      case "q": {
        this.exited = true;
        const mins = Math.max(1, Math.round((Date.now() - this.sessionStart) / 60000));
        const stats = this.sessionTurns ? `${this.sessionTurns} message${this.sessionTurns === 1 ? "" : "s"} in ${mins}m` : `${mins}m`;
        this.print("");
        this.print(T.accent("Bye.") + T.muted(`  ${stats} · chats saved locally`));
        return false;
      }
      case "new": {
        const chat = store.newChat(false, this.model);
        this.chats.unshift(chat);
        this.activeId = chat.id;
        this.chat = chat;
        this.saveChats();
        this.print("  " + T.ok(T.iconGap("check", T.ok) + "New chat started") + T.muted(`  [${chat.id}]`));
        return true;
      }
      case "chats": {
        const list = this.chats
          .filter((c) => !c.secret)
          .sort((a, b) => (b.updated || 0) - (a.updated || 0));
        this._lastChats = list;
        if (!list.length) {
          this.print("  " + T.muted("No saved chats yet."));
          return true;
        }
        this.print(T.bold(T.accent(T.iconGap("comments", T.accent) + "Saved chats")));
        list.slice(0, 30).forEach((c, i) => {
          const active = c.id === this.activeId;
          this.print(
            `  ${active ? T.ok("●") : " "} ${T.muted(String(i + 1).padStart(2) + ".")} ` +
              (active ? T.accent(c.title || "Untitled") : T.ink(c.title || "Untitled")) +
              T.muted(`  · ${(c.messages || []).length} msgs · ${c.id}`)
          );
        });
        this.print(T.muted("  Use /switch <n|id> to open one."));
        return true;
      }
      case "switch": {
        if (!arg) {
          this.print("  " + T.muted("Usage: /switch <n|id> (see /chats)"));
          return true;
        }
        let target = this._lastChats[Number(arg) - 1];
        if (!target && /^\d+$/.test(arg)) {
          const sorted = this.chats.filter((c) => !c.secret).sort((a, b) => (b.updated || 0) - (a.updated || 0));
          target = sorted[Number(arg) - 1];
        }
        if (!target) target = this.chats.find((c) => c.id === arg && !c.secret);
        if (!target) {
          this.print("  " + T.warn(T.iconGap("warn", T.warn) + `No saved chat matches "${arg}". Run /chats.`));
          return true;
        }
        this.activeId = target.id;
        this.chat = target;
        this.saveChats();
        this.print(
          "  " + T.ok(T.iconGap("check", T.ok) + "Switched to ") +
            T.accent(target.title || target.id) +
            T.muted(` (${(target.messages || []).length} msgs)`)
        );
        return true;
      }
      case "clear": {
        const chat = this.ensureChat();
        chat.messages = [];
        chat.title = "New chat";
        chat.updated = Date.now();
        this.saveChats();
        this.print("  " + T.ok(T.iconGap("check", T.ok) + "Cleared the current chat."));
        return true;
      }
      case "prompts":
      case "prompt": {
        const list = () => (Array.isArray(this.cfg.prompts) ? this.cfg.prompts : []);
        const save = arg.match(/^save(?:\s+([\s\S]+))?$/i);
        if (save) {
          if (!this.lastPrompt) {
            this.print("  " + T.warn(T.iconGap("warn", T.warn) + "Nothing to save yet — send a prompt first."));
            return true;
          }
          const body = this.lastPrompt;
          const dup = list().find((p) => p.text === body);
          if (dup) {
            this.print("  " + T.muted(`Already saved as "${dup.title}".`));
            return true;
          }
          const title = String(save[1] || "").replace(/\s+/g, " ").trim().slice(0, 80) || body.replace(/\s+/g, " ").slice(0, 40);
          this.cfg.prompts = [{ title, text: body }, ...list()].slice(0, store.PROMPT_CAP || 50);
          store.saveConfig(this.cfg);
          this.print("  " + T.ok(T.iconGap("check", T.ok) + "Saved prompt: ") + T.accent(title));
          return true;
        }
        const rm = arg.match(/^(?:rm|del|delete)\s+([\s\S]+)$/i);
        if (rm) {
          const q = rm[1].trim().toLowerCase();
          const hit = list().find((p) => p.title.toLowerCase() === q) || list().find((p) => p.title.toLowerCase().startsWith(q));
          if (!hit) {
            this.print("  " + T.warn(T.iconGap("warn", T.warn) + `No saved prompt "${rm[1]}". Run /prompts.`));
            return true;
          }
          this.cfg.prompts = list().filter((p) => p !== hit);
          store.saveConfig(this.cfg);
          this.print("  " + T.ok(T.iconGap("check", T.ok) + "Deleted prompt: ") + T.accent(hit.title));
          return true;
        }
        const q = arg.trim().toLowerCase();
        if (!arg) {
          const rows = this._lastPrompts = list();
          if (!rows.length) {
            this.print("  " + T.muted("No saved prompts yet. Send a prompt, then /prompt save <name>."));
            return true;
          }
          this.print("");
          this.print(T.bold(T.accent(T.iconGap("bulb", T.accent) + `Saved prompts (${rows.length})`)));
          rows.slice(0, 40).forEach((p, i) => {
            this.print(`  ${T.muted(String(i + 1).padStart(2) + ".")} ${T.ink(p.title)} ${T.muted("· " + p.text.replace(/\s+/g, " ").slice(0, 60))}`);
          });
          this.print(T.muted("  Use /prompt <n|name> to send one."));
          return true;
        }
        if (/^\d+$/.test(arg)) {
          const hit = (this._lastPrompts || list())[Number(arg) - 1];
          if (!hit) {
            this.print("  " + T.warn(T.iconGap("warn", T.warn) + "No prompt with that number. Run /prompts first."));
            return true;
          }
          await this.send(hit.text);
          return true;
        }
        const hit = list().find((p) => p.title.toLowerCase() === q) || list().find((p) => p.title.toLowerCase().startsWith(q));
        if (!hit) {
          this.print("  " + T.warn(T.iconGap("warn", T.warn) + `No saved prompt "${arg}". Run /prompts.`));
          return true;
        }
        await this.send(hit.text);
        return true;
      }
      case "image": {
        const text = arg.trim();
        if (!text) {
          this.print("  " + T.muted("Usage: /image <prompt> | /image models | /image model <id> | /image ratio square|landscape|portrait"));
          this.print("  " + T.muted("Current provider: ") + T.accent(images.imageModelLabel(this.cfg.settings.imageModel || "pollinations")) + T.muted(" · ratio ") + T.accent(images.imageRatioFor(this.cfg.settings.imageRatio)));
          return true;
        }
        if (/^(models?|providers?)$/i.test(text)) {
          this.print("");
          this.print(T.bold(T.accent(T.iconGap("image", T.accent) + "Image providers")));
          const cur = images.normalizeImageModel(this.cfg.settings.imageModel || "pollinations") || "pollinations";
          for (const p of images.imageProviderOptions()) {
            this.print(`  ${p.id === cur ? T.ok("●") : " "} ${T.ink(p.id)} ${T.muted("· " + p.label)}`);
          }
          this.print(T.muted("  Use /image model <id> to pick one."));
          return true;
        }
        const pm = text.match(/^(?:model|provider)\s+([\s\S]+)$/i);
        if (pm) {
          const q = pm[1].trim().toLowerCase();
          const hit = images.imageProviderOptions().find((o) => o.id.toLowerCase() === q || o.label.toLowerCase() === q);
          if (!hit) {
            this.print("  " + T.warn(T.iconGap("warn", T.warn) + `Unknown image provider "${pm[1]}". /image models lists them.`));
            return true;
          }
          this.cfg.settings.imageModel = hit.id;
          store.saveConfig(this.cfg);
          this.print("  " + T.ok(T.iconGap("check", T.ok) + "Image provider: ") + T.accent(images.imageModelLabel(hit.id)));
          return true;
        }
        const rm = text.match(/^ratio\s+(\S+)$/i);
        if (rm) {
          const r = rm[1].toLowerCase();
          if (!images.IMAGE_RATIOS[r]) {
            this.print("  " + T.warn(T.iconGap("warn", T.warn) + `Usage: /image ratio ${images.RATIO_NAMES.join("|")}`));
            return true;
          }
          this.cfg.settings.imageRatio = r;
          store.saveConfig(this.cfg);
          this.print("  " + T.ok(T.iconGap("check", T.ok) + "Image aspect ratio: ") + T.accent(r));
          return true;
        }
        const modelId = images.normalizeImageModel(this.cfg.settings.imageModel || "pollinations") || "pollinations";
        if (images.imageModelNeedsKey(modelId) && !core.cloudflareImageUrl(modelId, String(this.keys.cloudflare || "").trim())) {
          this.print("  " + T.warn(T.iconGap("warn", T.warn) + "Cloudflare image models need your account_id:token key in API keys."));
          return true;
        }
        this.print("  " + T.muted(`Generating image with ${images.imageModelLabel(modelId)}…`));
        try {
          const res = await images.generateImage({
            model: modelId,
            prompt: text,
            ratio: images.imageRatioFor(this.cfg.settings.imageRatio),
            keys: this.keys,
            hfToken: store.envHfToken(),
          });
          const file = store.saveGeneratedImage(res.buffer, res.mime, text);
          const chat = this.currentChatForUpdate();
          if (chat) {
            const ts = Date.now();
            chat.messages.push({ role: "user", content: text, ts });
            chat.messages.push({
              role: "assistant",
              content: "",
              image: true,
              imagePath: file,
              imageModel: modelId,
              imageModelLabel: images.imageModelLabel(modelId),
              imageMime: res.mime,
              imageWidth: res.width,
              imageHeight: res.height,
              ts: ts + 1,
            });
            chat.updated = ts;
            this.saveChats();
          }
          const hint = store.imageStorageHint();
          this.print("  " + T.ok(T.iconGap("check", T.ok) + "Image saved to ") + T.accent(file));
          if (hint) this.print("  " + T.warn(T.iconGap("warn", T.warn) + hint));
        } catch (err) {
          this.print("  " + T.warn(T.iconGap("warn", T.warn) + `Image generation failed: ${String((err && err.message) || err)}`));
        }
        return true;
      }
      case "apps":
      case "app": {
        const apps = Array.isArray(this.cfg.miniapps) ? this.cfg.miniapps : [];
        if (!arg || arg.toLowerCase() === "list") {
          if (!apps.length) {
            this.print("  " + T.muted("No saved Mini Apps yet. Ask for a single-file HTML app; it is saved automatically."));
            return true;
          }
          this._lastApps = apps;
          this.print("");
          this.print(T.bold(T.accent(T.iconGap("bulb", T.accent) + `Mini Apps (${apps.length})`)));
          apps.slice(0, 40).forEach((a, i) => {
            this.print(`  ${T.muted(String(i + 1).padStart(2) + ".")} ${T.ink(a.title)} ${T.muted(`v${a.version} · ${Math.ceil(a.code.length / 1024)} KB`)}`);
          });
          this.print(T.muted("  Use /apps open <n|name> or /apps rm <n|name>."));
          return true;
        }
        const m = arg.match(/^(open|export|rm|del|delete)\s+([\s\S]+)$/i);
        if (!m) {
          this.print("  " + T.muted("Usage: /apps | /apps open <n|name> | /apps export <n|name> | /apps rm <n|name>"));
          return true;
        }
        const act = m[1].toLowerCase();
        const q = m[2].trim().toLowerCase();
        const app = /^\d+$/.test(q)
          ? (this._lastApps || apps)[Number(q) - 1]
          : apps.find((a) => a.title.toLowerCase() === q) || apps.find((a) => a.title.toLowerCase().startsWith(q));
        if (!app) {
          this.print("  " + T.warn(T.iconGap("warn", T.warn) + `No saved Mini App "${m[2]}". Run /apps.`));
          return true;
        }
        if (act === "rm" || act === "del" || act === "delete") {
          this.cfg.miniapps = apps.filter((a) => a !== app);
          store.saveConfig(this.cfg);
          this.print("  " + T.ok(T.iconGap("check", T.ok) + "Deleted Mini App: ") + T.accent(app.title));
          return true;
        }
        const dir = path.join(store.dataDir(), "miniapps");
        fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, `${app.id}.html`);
        fs.writeFileSync(file, app.code, "utf8");
        if (act === "export") {
          this.print("  " + T.ok(T.iconGap("check", T.ok) + "Saved Mini App: ") + T.accent(file));
          return true;
        }
        for (const cmd of ["termux-open", "xdg-open", "open"]) {
          const res = spawnSync(cmd, [file], { stdio: "ignore" });
          if (res && res.error && res.error.code === "ENOENT") continue;
          this.print("  " + T.ok(T.iconGap("check", T.ok) + "Opening Mini App: ") + T.accent(app.title));
          return true;
        }
        this.print("  " + T.warn(T.iconGap("warn", T.warn) + `Saved Mini App to ${file} — open it in a browser.`));
        return true;
      }
      case "models": {
        const q = arg.toLowerCase();
        const rows = this.visibleModels().filter(
          (m) => !q || `${m.gate}/${m.id} ${m.label || ""}`.toLowerCase().includes(q)
        );
        this._lastModels = rows;
        if (!rows.length) {
          this.print("  " + T.warn(T.iconGap("warn", T.warn) + (q ? `No models match "${arg}".` : "No models loaded. Run /refresh.")));
          return true;
        }
        this.print("");
        this.print(T.bold(T.accent(T.iconGap("cube", T.accent) + `Models (${rows.length})`)));
        rows.slice(0, 60).forEach((m, i) => {
          const active = m.gate === this.gateway && m.id === this.model;
          const tags = [m.free ? "free" : "", m.ctx ? fmtCtx(m.ctx) : "", ...(m.caps || [])].filter(Boolean);
          const label = `${m.gate}/${m.id}`;
          this.print(
            `  ${active ? T.ok("●") : " "} ${T.muted(String(i + 1).padStart(2) + ".")} ` +
              (active ? T.accent(label) : T.ink(label)) +
              (tags.length ? T.muted("  [" + tags.join(", ") + "]") : "")
          );
        });
        if (rows.length > 60) this.print(T.muted(`  … ${rows.length - 60} more — filter with /models <text>`));
        this.print(T.muted("  Use /model <n|gate/id> to switch."));
        return true;
      }
      case "model": {
        if (!arg) {
          if (!this.model) {
            this.print("  " + T.warn(T.iconGap("warn", T.warn) + "No model selected."));
            return true;
          }
          this.print(
            "  " + T.muted("Model   ") + T.accent(`${this.gateway}/${this.model}`) +
              (this.effort ? T.muted("  · effort ") + T.accent(this.effort) : "")
          );
          return true;
        }
        let picked = null;
        if (/^\d+$/.test(arg)) {
          picked = this._lastModels[Number(arg) - 1] || null;
        } else if (arg.includes("/")) {
          const slash = arg.indexOf("/");
          const gate = arg.slice(0, slash);
          const id = arg.slice(slash + 1);
          picked = this.visibleModels().find((m) => m.gate === gate && m.id === id) || null;
        } else {
          const matches = this.visibleModels().filter((m) => m.id === arg || m.id.endsWith("/" + arg));
          if (matches.length === 1) picked = matches[0];
          else if (matches.length > 1) {
            this.print("  " + T.warn(T.iconGap("warn", T.warn) + `"${arg}" matches ${matches.length} models — use gate/id or /models.`));
            return true;
          }
        }
        if (!picked) {
          this.print("  " + T.warn(T.iconGap("warn", T.warn) + `Model not found: ${arg}. Run /models first.`));
          return true;
        }
        this.gateway = picked.gate;
        this.model = picked.id;
        const meta = this.currentModelMeta();
        if (meta && meta.reasoningOptions && meta.reasoningOptions.length && this.effort && !meta.reasoningOptions.includes(this.effort)) {
          this.effort = "";
        }
        const chat = this.currentChatForUpdate();
        if (chat) chat.model = this.model;
        this.saveSettings();
        this.print("  " + T.ok(T.iconGap("check", T.ok) + "Model: ") + T.accent(`${this.gateway}/${this.model}`));
        return true;
      }
      case "effort": {
        const meta = this.currentModelMeta();
        const opts =
          meta && meta.reasoningOptions && meta.reasoningOptions.length
            ? meta.reasoningOptions
            : core.FALLBACK_EFFORTS;
        if (!arg || arg === "auto" || arg === "default") {
          this.effort = "";
          this.saveSettings();
          this.print("  " + T.ok(T.iconGap("bolt", T.accent) + "Reasoning effort: auto"));
          return true;
        }
        const val = arg.toLowerCase();
        if (!opts.includes(val)) {
          this.print("  " + T.warn(T.iconGap("warn", T.warn) + `Unknown effort "${arg}". Choose: auto, ${opts.join(", ")}`));
          return true;
        }
        this.effort = val;
        this.saveSettings();
        this.print("  " + T.ok(T.iconGap("bolt", T.accent) + "Reasoning effort: ") + T.accent(val));
        return true;
      }
      case "key": {
        if (!words.length) {
          this.print("");
          this.print(T.bold(T.accent(T.iconGap("key", T.accent) + "API keys")));
          for (const id of core.GATEWAY_ORDER) {
            const gw = core.GATEWAYS[id];
            if (!gw) continue;
            const saved = !!(this.keys[id] || "").trim();
            const state = saved
              ? T.ok("✓ key saved")
              : gw.keyed
                ? T.warn("✗ key needed")
                : T.muted("· keyless");
            this.print(`  ${T.ink(id.padEnd(12))} ${T.muted(gw.name)}  ${state}`);
          }
          return true;
        }
        const id = words[0].toLowerCase();
        const gw = core.GATEWAYS[id];
        if (!gw) {
          this.print("  " + T.warn(T.iconGap("warn", T.warn) + `Unknown gateway "${words[0]}". Run /key to list gateways.`));
          return true;
        }
        if (words.length === 1) {
          this.print(
            "  " + T.muted(gw.keyed ? `Usage: /key ${id} <key>  (use "-" to clear)` : `${gw.name} is keyless — no key needed.`)
          );
          return true;
        }
        const key = arg.slice(arg.indexOf(words[0]) + words[0].length).trim();
        const clearing = key === "-" || key.toLowerCase() === "clear";
        if (clearing) delete this.cfg.keys[id];
        else this.cfg.keys[id] = key;
        try {
          store.saveConfig(this.cfg);
        } catch {
          /* keep in-memory */
        }
        this.keys = store.effectiveKeys(this.cfg);
        this.print(
          "  " +
            (clearing
              ? T.warn(T.iconGap("warn", T.warn) + `${gw.name} key cleared.`)
              : T.ok(T.iconGap("check", T.ok) + `${gw.name} key saved. `) + T.muted("Run /refresh to reload its models."))
        );
        return true;
      }
      case "tools": {
        const names = core.TOOLS.map((t) => t.function && t.function.name).filter(Boolean);
        this.print("");
        this.print(T.bold(T.accent(T.iconGap("tools", T.accent) + `Tools (${names.length})`)));
        for (const n of names) this.print("  " + T.accent("· ") + T.ink(n));
        this.print(T.muted("  GitHub/Wolfram MCP tools are added automatically when configured."));
        return true;
      }
      case "refresh": {
        this.print("  " + T.muted(T.iconGap("refresh", T.accent) + "Refreshing model catalogs…"));
        const ok = await this.refreshModels({ force: true });
        this.print(
          "  " +
            (ok
              ? T.ok(T.iconGap("check", T.ok) + `Loaded ${this.visibleModels().length} models. `) +
                T.muted("Current: ") +
                T.accent(this.model ? `${this.gateway}/${this.model}` : "none")
              : T.warn(T.iconGap("warn", T.warn) + "Refresh failed — keeping the previous catalog."))
        );
        return true;
      }
      default:
        this.print("  " + T.warn(T.iconGap("warn", T.warn) + `Unknown command /${name}. Type /help for commands.`));
        return true;
    }
  }

  currentChatForUpdate() {
    return this.chats.find((c) => c.id === this.activeId) || null;
  }
}

export async function runRepl(opts = {}) {
  const stdin = opts.stdin || process.stdin;
  const stdout = opts.stdout || process.stdout;
  const stderr = opts.stderr || process.stderr;
  const interactive = Boolean(stdin.isTTY && stdout.isTTY);
  const session = new ReplSession({
    ...opts,
    color: interactive,
    tty: interactive,
    write: (s) => stdout.write(String(s)),
    writeErr: (s) => stderr.write(String(s)),
  });
  session._askOpen = true;
  setRunCommandApproval(async (command, cwd) => {
    if (session.cfg.settings.yolo === true) return true;
    return await session.ask(
      "\n  " +
        T.warn(T.iconGap("warn", T.warn) + "Allow command?") +
        "\n  " +
        T.accent("$ ") +
        T.ink(command) +
        "\n  " +
        T.muted("in " + cwd) +
        "\n  " +
        T.muted("Run? [y/N] ")
    );
  });

  if (!session.models.length) {
    session.print("  " + T.muted(T.iconGap("refresh", T.accent) + "Loading model catalogs…"));
  }
  await session.init();
  session.printBanner();
  if (!session.model) {
    session.print("  " + T.warn(T.iconGap("warn", T.warn) + "No model selected yet — run /models and /model."));
  }

  const rl = readline.createInterface({
    input: stdin,
    output: stdout,
    terminal: interactive,
    prompt: session.promptText(),
  });

  let inputClosed = false;
  let busy = false;
  const queue = [];
  let lastSigint = 0;
  let sigintTimer = null;

  return await new Promise((resolve) => {
    const cleanup = () => {
      clearTimeout(sigintTimer);
      session.stopSpinner();
      setRunCommandApproval(null);
      session.cancelAsk();
    };
    const finish = () => {
      if (!inputClosed || busy || queue.length) return;
      cleanup();
      resolve();
    };
    const prompt = () => {
      if (interactive && !inputClosed && !session.exited && !session.pendingAsk && !session.streaming) {
        try {
          rl.prompt();
        } catch {
          /* terminal closed */
        }
      }
    };
    const drain = async () => {
      if (busy) return;
      busy = true;
      while (queue.length && !session.exited) {
        const line = queue.shift();
        await session.handleLine(line);
        prompt();
      }
      busy = false;
      if (session.exited && !inputClosed) {
        inputClosed = true;
        rl.close();
      }
      finish();
    };

    rl.on("line", (line) => {
      if (session.provideAnswer(line)) {
        prompt();
        return;
      }
      queue.push(line);
      drain();
    });
    rl.on("close", () => {
      inputClosed = true;
      session.cancelAsk();
      finish();
    });
    rl.on("SIGINT", () => {
      if (session.pendingAsk) {
        session.cancelAsk();
        session.write("\n  " + T.warn("Cancelled.") + "\n");
        prompt();
        return;
      }
      if (session.streaming && session.abort) {
        try {
          session.abort.abort();
        } catch {
          /* ignore */
        }
        session.write("\n  " + T.warn(T.iconGap("warn", T.warn) + "Stopping…") + "\n");
        return;
      }
      const now = Date.now();
      if (now - lastSigint < 1200) {
        session.exited = true;
        if (!inputClosed) {
          inputClosed = true;
          rl.close();
        }
        finish();
        return;
      }
      lastSigint = now;
      session.write("\n  " + T.muted("Press Ctrl+C again to exit, or /exit.") + "\n");
      clearTimeout(sigintTimer);
      sigintTimer = setTimeout(() => {
        lastSigint = 0;
      }, 1300);
      sigintTimer.unref?.();
      prompt();
    });

    prompt();
  });
}
