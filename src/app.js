// FreeChat TUI — the application. Layout: header / scrollable transcript /
// composer + status bar, with overlays for pickers, settings and dialogs.
// Chat logic mirrors FreeChat/js/app.js (send, regenerate, fork, failover,
// drafts, secrets). The model picker lists free models by default (paid ones
// via Settings → Show paid models) and gateways connect directly, no CORS relays.

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import {
  ProcessTerminal,
  TuiAltScreen,
  VStack,
  HStack,
  ScrollView,
  Container,
  Editor,
  SettingsList,
  matchesKey,
  CombinedAutocompleteProvider,
} from "@earendil-works/pi-tui";
import * as core from "./core.js";
import * as chatApi from "./chat.js";
import * as githubMcp from "./github-mcp.js";
import * as wolframMcp from "./wolfram-mcp.js";
import { setRunCommandApproval } from "./run-command.js";
import * as store from "./store.js";
import * as catalog from "./catalog.js";
import * as images from "./images.js";
import * as timed from "./timed-themes.js";
import { SUGGESTION_POOL, rollSuggestions } from "./suggestions.js";
import {
  T,
  THEME_NAMES,
  applyTheme,
  editorTheme,
  settingsListTheme,
  setIcons,
  setPowerline,
  setPowerlineStyle,
  setPowerlineCap,
} from "./theme.js";
import { POWERLINE_STYLE_NAMES, POWERLINE_CAP_NAMES } from "./powerline.js";
import {
  MessageView,
  LineView,
  SearchPicker,
  InputDialog,
  ConfirmDialog,
  BreakReminderDialog,
  FireBurn,
  EditorDialog,
  HelpDialog,
  Panel,
  ChatSidebar,
  WelcomeView,
  TimedThemeEditor,
  MessagePeek,
} from "./components.js";

const FAILOVER_KINDS = new Set([
  "auth", "rate", "server", "timeout", "network", "empty", "tools", "model", "http", "context",
]);
const MAX_FILE = 50 * 1024 * 1024;
const MAX_TEXT = 2 * 1024 * 1024;
export const BREAK_REMINDER_MS = 60 * 60 * 1000;
// "FreeChatTUI" in figlet's small font, shown in the exit farewell.
const EXIT_ART = [
  " ___             ___ _         _  _____ _   _ ___",
  "| __| _ ___ ___ / __| |_  __ _| ||_   _| | | |_ _|",
  "| _| '_/ -_) -_) (__| ' \\/ _` |  _|| | | |_| || |",
  "|_||_| \\___\\___|\\___|_||_\\__,_|\\__||_|  \\___/|___|",
];
const GOODBYE_MESSAGES = [
  "See ya later.",
  "You look great.",
  "Have a gorgeous time.",
  "Get some rest.",
  "Come back soon.",
  "You worked handsomely.",
  "Time for a snack.",
  "Who’s hungry?",
  "That was fun.",
  "Take care of yourself.",
  "Remember to hydrate.",
  "Nice work.",
  "You’re a sensation.",
  "It’s tea time.",
  "Go touch some grass.",
  "The free models will be here when you get back.",
  "May your prompts be short and your answers complete.",
  "See you at breakfast?",
];
const pickGoodbye = () => {
  const hour = new Date().getHours();
  if (hour >= 21 || hour < 5) return "Good night chating! rest well.";
  return GOODBYE_MESSAGES[Math.floor(Math.random() * GOODBYE_MESSAGES.length)];
};
const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);
const IMAGE_MIME = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};

// Sub-agent tool: delegates a self-contained side task to a fresh context
// (same model + read-only built-in tools, no recursion) and returns a summary.
const SUBAGENT_TOOL = {
  type: "function",
  function: {
    name: "subagent",
    description:
      "Delegate a self-contained side task (multi-source research, summarizing long material, comparing options) to an isolated sub-agent with fresh context. It returns only a concise summary, keeping bulky tool output out of the main conversation. Put every detail the sub-agent needs in the task.",
    parameters: {
      type: "object",
      properties: {
        task: { type: "string", description: "Complete, self-contained instructions for the sub-agent." },
      },
      required: ["task"],
    },
  },
};

const SLASH_COMMANDS = [
  { name: "new", description: "Start a new chat" },
  { name: "temp", description: "Start a temporary (unsaved) chat" },
  { name: "chats", description: "Open the chats picker (Ctrl+L)" },
  { name: "models", description: "Pick a model (Ctrl+K)" },
  { name: "settings", description: "Open settings (Ctrl+S)" },
  { name: "key", description: "Set an API key: /key <gateway> <key>" },
  { name: "attach", description: "Attach a file: /attach <path>" },
  { name: "image", description: "Generate an image: /image <prompt> | /image models | /image ratio <square|landscape|portrait>" },
  { name: "detach", description: "Drop staged attachments" },
  { name: "effort", description: "Set reasoning effort: /effort <level|auto>" },
  { name: "persona", description: "Set the system-prompt persona: /persona <id>" },
  { name: "human", description: "Human Mode on/off: /human on|off" },
  { name: "export", description: "Export this chat: /export md|json|txt [path]" },
  { name: "import", description: "Import a chat export: /import <path>" },
  { name: "fork", description: "Duplicate this chat" },
  { name: "rename", description: "Rename this chat: /rename <title>" },
  { name: "pin", description: "Pin or unpin this chat" },
  { name: "retry", description: "Regenerate the last reply" },
  { name: "edit", description: "Edit and resend the last message" },
  { name: "del", description: "Delete the last turn" },
  { name: "undo", description: "Restore the last deleted messages or chat" },
  { name: "clear", description: "Clear this chat's messages" },
  { name: "reasoning", description: "Toggle reasoning display" },
  { name: "icons", description: "Toggle Nerd Font icons: /icons on|off" },
  { name: "powerline", description: "Toggle Powerline glyphs / style: /powerline on|off|style" },
  { name: "auto-route", description: "Toggle auto-route to a replacement model: /auto-route on|off (alias /auto)" },
  { name: "yolo", description: "Run commands without confirmation: /yolo on|off" },
  { name: "theme", description: "Switch theme: /theme <name>" },
  { name: "find", description: "Find messages in this chat (Ctrl+F)" },
  { name: "copy", description: "Copy a message: /copy [last|user|N]" },
  { name: "prompts", description: "Prompt library: /prompts | /prompt save <name> | /prompt rm <name> | /prompt <name>" },
  { name: "apps", description: "Mini Apps library: /apps | /apps open <name> | /apps copy <name> | /apps rm <name>" },
  { name: "refresh", description: "Refresh model catalogs" },
  { name: "help", description: "Show keys and commands" },
  { name: "quit", description: "Quit FreeChat TUI" },
];

// selectMessageForCopy — resolve "/copy" arguments against a chat's messages.
// "" / "last" picks the latest assistant reply (falling back to the last
// message), "user" the latest user turn, and a number counts from the end
// (1 = newest message). Returns null when there is nothing to copy.
export function selectMessageForCopy(messages, arg = "") {
  const list = (Array.isArray(messages) ? messages : []).filter(
    (m) => m && m.role !== "system" && (String(m.content || "").trim() || m.failed)
  );
  if (!list.length) return null;
  const a = String(arg || "").trim().toLowerCase();
  if (!a || a === "last" || a === "reply" || a === "assistant") {
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].role === "assistant" && String(list[i].content || "").trim()) return list[i];
    }
    return a === "reply" || a === "assistant" ? null : list[list.length - 1];
  }
  if (a === "user") {
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].role === "user" && String(list[i].content || "").trim()) return list[i];
    }
    return null;
  }
  if (/^\d+$/.test(a)) {
    const n = Number(a);
    if (n >= 1 && n <= list.length) return list[list.length - n];
  }
  return null;
}

// copyTextToClipboard — try the platform clipboard helpers in order.
export function copyTextToClipboard(text) {
  const s = String(text ?? "");
  if (!s) return false;
  const candidates = [
    ["termux-clipboard-set", []],
    ["pbcopy", []],
    ["wl-copy", []],
    ["xclip", ["-selection", "clipboard"]],
    ["xsel", ["--clipboard", "--input"]],
  ];
  for (const [cmd, args] of candidates) {
    try {
      const r = spawnSync(cmd, args, { input: s, timeout: 3000, stdio: ["pipe", "ignore", "ignore"] });
      if (!r.error && r.status === 0) return true;
    } catch {
      /* try the next helper */
    }
  }
  return false;
}

function fmtClock(ts) {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

export function fmtK(n) {
  if (!n) return "0";
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, "") + "M";
  if (n >= 1000) return Math.round(n / 1000) + "k";
  return String(n);
}

// A miniature context-usage bar mirroring the web's .ctx-track/.ctx-fill:
// accent fill at ok, warn colour when high-ish, error colour near full, on a
// dim empty track.
function ctxBar(ratio, level, width = 12) {
  const r = Math.max(0, Math.min(1, Number(ratio) || 0));
  const filled = Math.round(r * width);
  const color = level === "warn" ? T.warn : level === "high" || level === "full" ? T.err : T.accent;
  return color("█".repeat(filled)) + T.muted("░".repeat(width - filled));
}

function expandHome(p) {
  const s = String(p || "").trim();
  if (s === "~") return os.homedir();
  if (s.startsWith("~/")) return path.join(os.homedir(), s.slice(2));
  return s;
}

function slugify(title) {
  return (
    String(title || "chat")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "chat"
  );
}

function maskToken(t) {
  const s = String(t || "");
  if (!s) return "not set";
  return s.length <= 8 ? "set" : `set (…${s.slice(-4)})`;
}

function short(s) {
  const t = String(s || "").trim().replace(/\s+/g, " ");
  return t.length > 40 ? t.slice(0, 39) + "…" : t;
}

export class App {
  constructor({ terminal = new ProcessTerminal() } = {}) {
    this.cfg = store.loadConfig();
    this.keys = store.effectiveKeys(this.cfg);
    this.chats = [];
    this.activeId = "";
    this.drafts = store.loadDrafts();
    this.models = [];
    this.perGate = {};
    this.index = null;
    this.gateway = this.cfg.settings.gateway || "";
    this.model = this.cfg.settings.model || "";
    this.effort = this.cfg.settings.effort || "";
    this.streaming = false;
    this.streamStart = 0;
    this.abort = null;
    this.streams = new Map();
    this.pendingFiles = [];
    this.imageBusy = false;
    this.imageAbort = null;
    this.status = "";
    this.statusKind = "info";
    this.statusTimer = 0;
    this.deletedChat = null;
    this.lastDeleted = null;
    this.overlayHandle = null;
    this.draftTimer = 0;
    this.views = new Map();

    const loaded = store.loadChats();
    this.chats = loaded.chats;
    // First-ever launch (no saved chats) is the only time we show onboarding;
    // later launches open a plain blank composer like the web does.
    this.freshInstall = loaded.chats.length === 0;
    // Starter prompts are rolled once per empty chat and kept stable while it
    // stays empty (mirrors the web's per-chat suggestion set).
    this.suggestionChatId = null;
    this.suggestions = [];
    // Session stats, shown in the exit summary (Codex/Gemini style).
    this.sessionStart = Date.now();
    this.sessionTurns = 0;
    // Match web FreeChat: open on a blank composer, never restore the last
    // chat. Reuse an empty chat that survived a previous session; otherwise a
    // fresh one is created just below.
    const blank = this.chats.find((c) => !c.messages || !c.messages.length);
    this.activeId = blank ? blank.id : "";

    applyTheme(this.cfg.settings.theme);
    // Timed themes: apply the schedule now (before first paint) and start a
    // low-frequency ticker so the theme keeps following the clock. The ticker
    // is unref'd so a headless test process can still exit.
    this._timedLastKey = "";
    this._applyTimedBoot();
    this._startTimedTicker();
    this.breakSessionStart = 0;
    this.breakNextAt = 0;
    this._breakOpen = false;
    this.breakTimer = setInterval(() => this.checkBreakReminder(), 30000);
    this.breakTimer.unref?.();
    setIcons(this.cfg.settings.icons !== false);
    setPowerline(this.cfg.settings.powerline !== false);
    this.cfg.settings.powerlineStyle = setPowerlineStyle(this.cfg.settings.powerlineStyle || "angled");
    this.cfg.settings.powerlineCap = setPowerlineCap(this.cfg.settings.powerlineCap || "match");
    const ghToken = this.cfg.github.token || store.envGithubToken();
    if (ghToken) githubMcp.ghSetToken(ghToken);
    githubMcp.ghSetReadonly(this.cfg.github.readonly !== false);
    setRunCommandApproval((command, cwd) => this.approveCommand(command, cwd));

    this.terminal = terminal;
    this.tui = new TuiAltScreen(terminal, { mouse: true });
    this.transcript = new Container();
    this.header = new LineView(() => this.headerLine());
    this.statusBar = new LineView(() => this.statusLine());
    this.scrollView = new ScrollView(this.transcript, {
      follow: "end",
      primary: true,
      scrollbar: "auto",
      overscroll: "chain",
    });
    this.editor = new Editor(this.tui, editorTheme());
    this.editor.onSubmit = (text) => this.onSubmit(text);
    this.editor.onChange = (text) => this.onEditorChange(text);
    try {
      this.editor.setAutocompleteProvider(new CombinedAutocompleteProvider(SLASH_COMMANDS, process.cwd()));
    } catch {
      /* autocomplete is optional */
    }
    const bottom = new VStack([this.editor, this.statusBar]);
    this.bottom = bottom;
    this.sidebarOpen = false;
    this.sidebar = new ChatSidebar({
      matchFn: (c, q) => !!core.chatSearch(c, q),
      hasDraft: (id) => !!this.drafts[id],
      onOpen: (id) => {
        this.switchChat(id);
        this.closeSidebar();
      },
      onNew: () => {
        this.newChat(false);
        this.closeSidebar();
      },
      onSettings: () => {
        this.closeSidebar();
        this.openSettings();
      },
      onClose: () => this.closeSidebar(),
    });
    if (!this.chats.some((c) => c.id === this.activeId)) {
      this.ensureChat();
      this.saveChats();
    }

    this.buildLayout();
    this.tui.addInputListener((data) => this.onGlobalKey(data));
  }

  // The main column (header / transcript / composer). Rebuilt on sidebar
  // toggle so the same component instances keep their state.
  mainColumn() {
    return new VStack([
      { component: this.header, basis: 1, shrink: 0, minSize: 1 },
      { component: this.scrollView, basis: 0, grow: 1, minSize: 1 },
      { component: this.bottom, basis: "auto", shrink: 0, minSize: 1 },
    ]);
  }

  sidebarWidth() {
    const cols = (this.terminal && this.terminal.columns) || 100;
    return Math.min(34, Math.max(22, Math.floor(cols * 0.28)));
  }

  buildLayout() {
    if (typeof this.tui.setLayoutRoot !== "function") return;
    if (this.sidebarOpen) {
      const w = this.sidebarWidth();
      this.tui.setLayoutRoot(
        new HStack([
          { component: this.sidebar, basis: w, shrink: 0, minSize: 0, maxSize: w },
          { component: this.mainColumn(), grow: 1, minSize: 1 },
        ])
      );
    } else {
      this.tui.setLayoutRoot(this.mainColumn());
    }
  }

  syncSidebar() {
    if (!this.sidebarOpen) return;
    this.sidebar.setItems(this.chats.filter((c) => !c.secret));
    this.sidebar.setHeight((this.terminal && this.terminal.rows) || 24);
  }

  toggleSidebar() {
    this.sidebarOpen = !this.sidebarOpen;
    this.buildLayout();
    if (this.sidebarOpen) {
      this.sidebar.setItems(this.chats.filter((c) => !c.secret));
      this.sidebar.setHeight((this.terminal && this.terminal.rows) || 24);
      this.tui.setFocus(this.sidebar);
    } else {
      this.tui.setFocus(this.editor);
    }
    this.refreshAll();
  }

  closeSidebar() {
    if (!this.sidebarOpen) return;
    this.sidebarOpen = false;
    this.buildLayout();
    this.tui.setFocus(this.editor);
    this.refreshAll();
  }

  // ── state helpers ───────────────────────────────────────────────────────

  currentChat(create = false) {
    let c = this.chats.find((x) => x.id === this.activeId);
    if (!c && create) c = this.ensureChat();
    return c || null;
  }

  ensureChat() {
    const c = store.newChat(false, this.model);
    this.chats.unshift(c);
    this.activeId = c.id;
    return c;
  }

  saveChats() {
    try {
      store.saveChats(this.chats, this.activeId);
    } catch {
      /* disk errors never break the session */
    }
  }

  saveSettings() {
    this.cfg.settings.gateway = this.gateway;
    this.cfg.settings.model = this.model;
    this.cfg.settings.effort = this.effort;
    try {
      store.saveConfig(this.cfg);
    } catch {
      /* ignore */
    }
  }

  setStatus(message, kind = "info", ms = 0) {
    clearTimeout(this.statusTimer);
    this.status = String(message || "");
    this.statusKind = kind;
    if (ms > 0) {
      this.statusTimer = setTimeout(() => {
        this.status = "";
        this.refreshAll();
      }, ms);
    }
    this.refreshAll();
  }

  notify(message, kind = "info", ms = 4000) {
    this.setStatus(message, kind, ms);
  }

  currentModelMeta() {
    return this.models.find((m) => m.id === this.model && m.gate === this.gateway) || null;
  }

  // The list the picker, auto-pick and failover use: free models only where
  // a gateway exposes a free flag, full catalog for key-access gateways with
  // no free rows (NVIDIA NIM, SambaNova, custom). "Show paid models" lifts it.
  visibleModels() {
    return catalog.visibleModels(this.models, { showPaid: this.cfg.settings.showPaid === true });
  }

  // Models the user can actually send to right now: keyless gateways, or keyed
  // gateways where a key is already set (config or env). The auto-pick prefers
  // these so a fresh start never lands on a gateway that would just ask for a
  // key before the first message.
  usableModels() {
    return this.visibleModels().filter((m) => {
      const gw = core.GATEWAYS[m.gate];
      return !!gw && !core.needsKey(gw, this.keys[m.gate]);
    });
  }

  // What the model picker offers. "Hide keyed providers without a key" (default
  // on) omits keyed gateways that have no key set, so the list only holds models
  // you can send to right now; turn it off to also browse the bring-your-own-key
  // catalogs (NVIDIA NIM, SambaNova, custom).
  pickerModels() {
    return this.cfg.settings.hideKeyedNoKey === false ? this.visibleModels() : this.usableModels();
  }

  effortValues() {
    const meta = this.currentModelMeta();
    const opts = meta && meta.reasoningOptions && meta.reasoningOptions.length
      ? meta.reasoningOptions
      : core.FALLBACK_EFFORTS;
    return opts;
  }

  // ── rendering ───────────────────────────────────────────────────────────

  headerLine() {
    const chat = this.chats.find((c) => c.id === this.activeId);
    const title = chat ? chat.title : "New chat";
    const segments = [
      { tone: "accent", text: T.iconGap("robot") + "FreeChat TUI" },
      {
        tone: chat && chat.secret ? "warn" : "surface",
        text:
          (chat && chat.pinned ? T.iconGap("star") : "") +
          title +
          (chat && chat.secret ? " · temporary" : ""),
      },
    ];
    const modelBit = this.model
      ? `${this.gateway}/${this.model}`
      : this.models.length
        ? "no model"
        : "loading models…";
    segments.push({
      tone: this.model ? "ok" : this.models.length ? "warn" : "muted",
      text: (this.model ? "●" : "○") + " " + modelBit,
    });
    if (this.effort) segments.push({ tone: "card", text: T.iconGap("bolt") + this.effort });
    if (this.cfg.settings.yolo) segments.push({ tone: "err", text: T.iconGap("warn") + "YOLO" });
    const meta = this.currentModelMeta();
    if (meta && meta.ctx) segments.push({ tone: "muted", text: T.iconGap("db") + fmtK(meta.ctx) });
    return T.powerlineBar(segments);
  }

  statusLine() {
    const chat = this.chats.find((c) => c.id === this.activeId);
    const used = chat ? core.estimateTokens(chat.messages) : 0;
    const meta = this.currentModelMeta();
    const ctx = (meta && meta.ctx) || 0;
    const segments = [];
    if (ctx) {
      const stt = core.contextState(used, ctx);
      segments.push({
        tone: "surface",
        text: ctxBar(stt.ratio, stt.level) + " ~" + fmtK(used) + " / " + fmtK(ctx),
      });
    } else if (used) {
      segments.push({ tone: "surface", text: "~" + fmtK(used) + " tokens" });
    }
    if (this.pendingFiles.length) {
      segments.push({
        tone: "accent",
        text: T.iconGap("attach") + "attached: " + this.pendingFiles.map((f) => f.name).join(", "),
      });
    }
    if (this.streaming) {
      const el = this.streamStart ? Math.max(0, Math.round((Date.now() - this.streamStart) / 1000)) : 0;
      segments.push({ tone: "accent", text: T.iconGap("bolt") + `streaming… ${el}s · Esc stops` });
    }
    if (this.status) {
      const icon = this.statusKind === "error" ? "err" : this.statusKind === "warn" ? "warn" : "info";
      const tone = this.statusKind === "error" ? "err" : this.statusKind === "warn" ? "warn" : "accent";
      segments.push({ tone, text: T.iconGap(icon) + this.status });
    } else if (!this.streaming && !this.pendingFiles.length) {
      segments.push({
        tone: "muted",
        text: T.iconGap("terminal") + "Ctrl+P commands · Ctrl+K models · Ctrl+B chats · /help",
      });
    }
    return T.powerlineBar(segments);
  }

  refreshAll() {
    this.header.invalidate();
    this.statusBar.invalidate();
    if (this.welcomeView) this.welcomeView.invalidate();
    this.syncSidebar();
    this.tui.requestRender();
  }

  maxListRows() {
    const rows = (this.terminal && this.terminal.rows) || 24;
    return Math.max(4, Math.min(16, rows - 8));
  }

  rebuildTranscript() {
    this.transcript.clear();
    this.views.clear();
    const chat = this.currentChat(false);
    if (!chat) {
      this.tui.requestRender();
      return;
    }
    for (const m of chat.messages) this.appendMessageView(m, chat);
    this.welcomeView = null;
    if (!chat.messages.length) {
      this.welcomeView = new WelcomeView({
        getModelLabel: () => (this.model ? `${this.gateway}/${this.model}` : ""),
        getSuggestions: () => this.currentSuggestions(chat),
        fresh: this.freshInstall,
        showBanner: this.cfg.settings.showBanner !== false,
      });
      this.transcript.addChild(this.welcomeView);
    }
    this.tui.requestRender();
  }

  // Rolled starter prompts, stable for one empty chat and re-rolled for the
  // next. GitHub prompts only appear when a token is configured.
  currentSuggestions(chat) {
    if (!chat) return [];
    if (this.suggestionChatId !== chat.id || !this.suggestions.length) {
      this.suggestions = rollSuggestions({ github: !!this.cfg.github.token });
      this.suggestionChatId = chat.id;
    }
    return this.suggestions;
  }

  appendMessageView(msg, chat) {
    const view = new MessageView(msg, {
      modelLabel: msg.modelLabel || (chat && chat.model ? "" : ""),
      showReasoning: this.cfg.settings.showReasoning,
    });
    this.views.set(msg, view);
    this.transcript.addChild(view);
    return view;
  }

  removeView(msg) {
    const view = this.views.get(msg);
    if (!view) return;
    this.views.delete(msg);
    this.transcript.removeChild(view);
  }

  invalidateAll() {
    for (const v of this.views.values()) v.invalidate();
    if (this.editor.invalidate) this.editor.invalidate();
    this.header.invalidate();
    this.statusBar.invalidate();
    this.tui.requestRender();
  }

  // ── overlays ────────────────────────────────────────────────────────────

  showOverlay(component, options) {
    if (this.overlayHandle) {
      this.overlayHandle.hide();
      this.overlayHandle = null;
    }
    const panel = new Panel(component);
    this.overlayHandle = this.tui.showOverlay(panel, {
      width: "100%",
      maxHeight: "100%",
      margin: 0,
      ...(options || {}),
    });
    this.refreshAll();
    return this.overlayHandle;
  }

  closeOverlay() {
    if (this.overlayHandle) {
      this.overlayHandle.hide();
      this.overlayHandle = null;
    } else {
      this.tui.hideOverlay();
    }
    this.tui.setFocus(this.editor);
    this.refreshAll();
  }

  approveCommand(command, cwd) {
    if (this.cfg.settings.yolo === true) return Promise.resolve(true);
    return new Promise((resolve) => {
      let settled = false;
      let timer = 0;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.closeOverlay();
        resolve(ok);
      };
      timer = setTimeout(() => finish(false), 30000);
      this.showOverlay(
        new ConfirmDialog({
          title: "Run command?",
          body: `$ ${command}\n\nIn ${cwd}`,
          onYes: () => finish(true),
          onNo: () => finish(false),
        })
      );
    });
  }

  // ── model catalog ───────────────────────────────────────────────────────

  async loadModels(force = false) {
    if (!this.models.length) this.notify("Loading model catalogs…", "info", 0);
    try {
      const perGate = await catalog.loadModels({
        keys: this.keys,
        custom: { base: this.cfg.custom.base, models: this.cfg.custom.models },
        force,
        onUpdate: (pg, idx) => {
          if (idx) this.index = idx;
          this.perGate = pg;
          this.applyModels();
        },
      });
      this.perGate = perGate;
      this.applyModels();
      if (this.status === "Loading model catalogs…") this.setStatus("", "info", 0);
    } catch (err) {
      this.notify(`Could not load models (${err && err.message ? err.message : err}).`, "error", 8000);
    }
  }

  applyModels() {
    this.models = catalog.flattenModels(this.perGate);
    for (const gw of Object.values(core.GATEWAYS)) {
      gw._rosterIds = (this.perGate[gw.id] || []).map((m) => m.id);
    }
    const visible = this.visibleModels();
    const ok = visible.some((m) => m.id === this.model && m.gate === this.gateway);
    if (!ok && visible.length && !this.cfg.settings.model && this.cfg.settings.autoRouteModel !== false) {
      // Prefer a model that works immediately (keyless, or a key is present);
      // only fall back to the full visible list when nothing is usable yet.
      const usable = this.usableModels();
      const best = catalog.pickBest(usable.length ? usable : visible, this.gateway);
      if (best) {
        this.gateway = best.gate;
        this.model = best.id;
      }
    }
    const meta = this.currentModelMeta();
    if (meta && this.effort && meta.reasoningOptions && meta.reasoningOptions.length && !meta.reasoningOptions.includes(this.effort)) {
      this.effort = "";
    }
    this.saveSettings();
    this.refreshAll();
  }

  selectModel(gate, id) {
    const gw = core.GATEWAYS[gate];
    if (!gw) return;
    this.gateway = gate;
    this.model = id;
    const meta = this.currentModelMeta();
    if (meta && meta.reasoningOptions && this.effort && !meta.reasoningOptions.includes(this.effort)) {
      this.effort = "";
    }
    const chat = this.currentChat(false);
    if (chat) chat.model = id;
    this.saveSettings();
    this.refreshAll();
    this.notify(`Model: ${gate}/${id}${meta && meta.free ? " (free)" : ""}`, "info", 2500);
  }

  // ── keys & settings ─────────────────────────────────────────────────────

  setKey(id, key) {
    const v = String(key || "").trim();
    if (v) this.cfg.keys[id] = v;
    else delete this.cfg.keys[id];
    try {
      store.saveConfig(this.cfg);
    } catch {
      /* ignore */
    }
    this.keys = store.effectiveKeys(this.cfg);
    const gw = core.GATEWAYS[id];
    if (gw && gw.id === "custom") {
      /* the custom endpoint key rides in keys.custom */
    }
    this.loadModels(false).catch(() => {});
  }

  promptKey(gw) {
    const dlg = new InputDialog({
      title: `${gw.name} API key${gw.keyUrl ? " — " + gw.keyUrl : ""}`,
      placeholder: "paste key (empty clears)",
      hint: "Enter save · Esc cancel" + (gw.optionalKey ? " · optional" : ""),
      onSubmit: (value) => {
        this.closeOverlay();
        this.setKey(gw.id, value);
        this.notify(value.trim() ? `${gw.name} key saved.` : `${gw.name} key cleared.`);
      },
      onCancel: () => this.closeOverlay(),
    });
    this.showOverlay(dlg);
  }

  openSettings() {
    if (this.tui.hasOverlay()) return;
    const chat = this.currentChat(false);
    const setKeysCount = Object.keys(this.keys).length;
    const items = [
      {
        id: "model",
        label: `${T.iconGap("cube", T.accent)}Model`,
        currentValue: this.model ? `${this.gateway}/${this.model}` : "(none)",
        description: "Pick the model used for replies.",
        submenu: (cur, done) => this.modelPickerComponent((gate, id) => done(`${gate}/${id}`)),
      },
      {
        id: "theme",
        label: `${T.iconGap("paint", T.accent)}Theme`,
        currentValue: this.cfg.settings.theme,
        description: "Color palette — opens a live-preview picker.",
        submenu: (cur, done) =>
          this.themePickerComponent({
            onPick: (name) => done(name),
            onCancel: () => done(),
          }),
      },
      {
        id: "imageModel",
        label: `${T.iconGap("image", T.accent)}Image provider`,
        currentValue: images.imageModelLabel(this.cfg.settings.imageModel || "pollinations"),
        description: "Provider used by /image <prompt>. Cloudflare models need your account_id:token key.",
        submenu: (cur, done) =>
          this.imageModelPickerComponent((id) => done(images.imageModelLabel(id)), () => done()),
      },
      {
        id: "imageRatio",
        label: `${T.iconGap("image", T.accent)}Image aspect ratio`,
        currentValue: images.imageRatioFor(this.cfg.settings.imageRatio),
        values: images.RATIO_NAMES,
        description: "Requested shape for generated images (OVHcloud SDXL is square only).",
      },
      {
        id: "timedThemes",
        label: `${T.iconGap("clock", T.accent)}Timed themes`,
        currentValue:
          this.cfg.settings.timedThemes && this.cfg.settings.timedThemes.enabled
            ? `on · ${this.cfg.settings.timedThemes.bands.length} bands`
            : "off",
        description: "Schedule themes by time of day — dark at night, light in the morning.",
        submenu: (cur, done) => this.timedThemeEditor(done),
      },
      {
        id: "effort",
        label: `${T.iconGap("bolt", T.accent)}Reasoning effort`,
        currentValue: this.effort || "auto",
        values: ["auto", ...this.effortValues()],
        description: "Sent as reasoning_effort where the model supports it.",
      },
      {
        id: "showReasoning",
        label: `${T.iconGap("bulb", T.accent)}Show reasoning`,
        currentValue: this.cfg.settings.showReasoning ? "on" : "off",
        values: ["on", "off"],
        description: "Display the model's thinking trace in the transcript.",
      },
      {
        id: "showPaid",
        label: `${T.iconGap("dollar", T.accent)}Show paid models`,
        currentValue: this.cfg.settings.showPaid ? "on" : "off",
        values: ["off", "on"],
        description: "List every catalog row in the model picker instead of free models only.",
      },
      {
        id: "hideKeyedNoKey",
        label: `${T.iconGap("key", T.accent)}Hide keyed providers without a key`,
        currentValue: this.cfg.settings.hideKeyedNoKey === false ? "off" : "on",
        values: ["on", "off"],
        description: "Omit models from gateways that need an API key you haven't set, so the picker only lists models you can use now.",
      },
      {
        id: "showBanner",
        label: `${T.iconGap("wordmark", T.accent)}ASCII banner`,
        currentValue: this.cfg.settings.showBanner === false ? "off" : "on",
        values: ["on", "off"],
        description: "Show the figlet FreeChat banner on the welcome and new-chat screens.",
      },
      {
        id: "breakReminder",
        label: `${T.iconGap("clock", T.accent)}Break reminders`,
        currentValue: this.cfg.settings.breakReminder === false ? "off" : "on",
        values: ["on", "off"],
        description: "A gentle \"Just checking in\" reminder after a long session.",
      },
      {
        id: "icons",
        label: `${T.iconGap("terminal", T.accent)}Icons`,
        currentValue: this.cfg.settings.icons === false ? "off" : "on",
        values: ["on", "off"],
        description: "Nerd Font glyphs; turn off for fonts without them.",
      },
      {
        id: "powerline",
        label: `${T.iconGap("terminal", T.accent)}Powerline glyphs`,
        currentValue: this.cfg.settings.powerline === false ? "off" : "on",
        values: ["on", "off"],
        description: "Segment separators for the header and status bars; independent of Nerd Font icons.",
      },
      {
        id: "powerlineStyle",
        label: `${T.iconGap("terminal", T.accent)}Powerline style`,
        currentValue: this.cfg.settings.powerlineStyle || "angled",
        values: POWERLINE_STYLE_NAMES,
        description: "Separator shape: flat blocks, angled arrows, round, slant, slant-alt, flame, or pixel.",
      },
      {
        id: "powerlineCap",
        label: `${T.iconGap("terminal", T.accent)}Powerline cap`,
        currentValue: this.cfg.settings.powerlineCap || "match",
        values: POWERLINE_CAP_NAMES,
        description: "Right end cap shape; match follows the separator style, flat drops it.",
      },
      {
        id: "maxTokens",
        label: `${T.iconGap("db", T.accent)}Max output tokens`,
        currentValue: this.cfg.settings.maxTokens > 0 ? String(this.cfg.settings.maxTokens) : "auto",
        values: ["auto", "4096", "8192", "16384", "32768"],
        description: "Auto sends the model's own limit (no cap when unknown). Gemini always gets its native cap.",
      },
      {
        id: "generation",
        label: `${T.iconGap("tools", T.accent)}Generation parameters`,
        currentValue: this.generationSummary(),
        description: "Temperature, top P/K, penalties, stop, seed, response format.",
        submenu: (cur, done) => this.generationSettings(done),
      },
      {
        id: "humanMode",
        label: `${T.iconGap("user", T.accent)}Human Mode`,
        currentValue: this.cfg.settings.humanMode !== false ? "on" : "off",
        values: ["on", "off"],
        description: "Natural, human-sounding replies. On by default.",
      },
      {
        id: "persona",
        label: `${T.iconGap("user", T.accent)}Persona`,
        currentValue: this.cfg.settings.persona || "default",
        values: core.PERSONAS.map((p) => p.id),
        description: "A system-prompt persona layered ahead of your custom instructions.",
      },
      {
        id: "customGlobal",
        label: `${T.iconGap("pencil", T.accent)}Global custom instructions`,
        currentValue: short(this.cfg.settings.customInstructions) || "(none)",
        description: "Appended after the system rules; cannot override them.",
        submenu: (cur, done) =>
          new EditorDialog(this.tui, {
            title: "Global custom instructions",
            initial: this.cfg.settings.customInstructions,
            onSubmit: (text) => {
              this.cfg.settings.customInstructions = text.trim();
              store.saveConfig(this.cfg);
              done(short(this.cfg.settings.customInstructions) || "(none)");
            },
            onCancel: () => done(),
          }),
      },
      {
        id: "customChat",
        label: `${T.iconGap("pencil", T.accent)}Chat custom instructions`,
        currentValue: short(chat && chat.custom) || "(none)",
        description: "Appended for this chat only.",
        submenu: (cur, done) =>
          new EditorDialog(this.tui, {
            title: "Chat custom instructions",
            initial: (chat && chat.custom) || "",
            onSubmit: (text) => {
              if (chat) {
                chat.custom = text.trim();
                this.saveChats();
              }
              done(short(chat && chat.custom) || "(none)");
            },
            onCancel: () => done(),
          }),
      },
      {
        id: "keys",
        label: `${T.iconGap("key", T.accent)}API keys`,
        currentValue: `${setKeysCount} set`,
        description: "Stored in ~/.config/freechat-tui/config.json (0600); env vars also work.",
        submenu: (cur, done) => this.keysSettings(done),
      },
      {
        id: "customBase",
        label: `${T.iconGap("globe", T.accent)}Custom endpoint URL`,
        currentValue: this.cfg.custom.base || "(none)",
        description: "OpenAI-compatible base URL for the Custom gateway.",
        submenu: (cur, done) =>
          new InputDialog({
            title: "Custom endpoint base URL",
            placeholder: "http://127.0.0.1:11434/v1",
            initial: this.cfg.custom.base,
            onSubmit: (v) => {
              this.cfg.custom.base = v.trim().replace(/\/+$/, "");
              store.saveConfig(this.cfg);
              done(this.cfg.custom.base || "(none)");
              this.loadModels(true).catch(() => {});
            },
            onCancel: () => done(),
          }),
      },
      {
        id: "customModels",
        label: `${T.iconGap("cube", T.accent)}Custom endpoint models`,
        currentValue: this.cfg.custom.models.length
          ? short(this.cfg.custom.models.join(", "))
          : "(discover from /models)",
        description: "Comma-separated ids when the endpoint has no /models listing.",
        submenu: (cur, done) =>
          new InputDialog({
            title: "Custom endpoint model ids (comma separated)",
            placeholder: "llama3.2, qwen3",
            initial: this.cfg.custom.models.join(", "),
            onSubmit: (v) => {
              this.cfg.custom.models = v.split(",").map((s) => s.trim()).filter(Boolean);
              store.saveConfig(this.cfg);
              done(short(this.cfg.custom.models.join(", ")) || "(discover from /models)");
              this.loadModels(true).catch(() => {});
            },
            onCancel: () => done(),
          }),
      },
      {
        id: "githubToken",
        label: `${T.iconGap("github", T.accent)}GitHub MCP token`,
        currentValue: maskToken(this.cfg.github.token),
        description: "PAT for api.githubcopilot.com/mcp/ — sent only to GitHub, never to chats or exports.",
        submenu: (cur, done) =>
          new InputDialog({
            title: "GitHub MCP token",
            placeholder: "github_pat_… or ghp_…",
            onSubmit: (v) => {
              this.cfg.github.token = v.trim();
              githubMcp.ghSetToken(this.cfg.github.token);
              store.saveConfig(this.cfg);
              done(maskToken(this.cfg.github.token));
            },
            onCancel: () => done(),
          }),
      },
      {
        id: "githubReadonly",
        label: `${T.iconGap("github", T.accent)}GitHub MCP read-only`,
        currentValue: this.cfg.github.readonly ? "on" : "off",
        values: ["on", "off"],
        description: "Keeps GitHub tools read-only (X-MCP-Readonly).",
      },
      {
        id: "yolo",
        label: `${T.iconGap("warn", T.warn)}YOLO mode`,
        currentValue: this.cfg.settings.yolo ? "on" : "off",
        values: ["off", "on"],
        description: "Auto-approve run_command calls without confirmation. Dangerous: the model can execute anything.",
      },
      {
        id: "refresh",
        label: `${T.iconGap("refresh", T.accent)}Refresh model catalogs`,
        currentValue: "press Enter",
        values: ["now"],
        description: "Refetch every gateway's /models and the models.dev index.",
      },
    ];
    const settings = new SettingsList(
      items,
      this.maxListRows(),
      settingsListTheme(),
      (id, value) => this.onSettingChanged(id, value),
      () => this.closeOverlay()
    );
    this._settingsList = settings;
    this.showOverlay(settings);
  }

  keysSettings(parentDone) {
    const items = [];
    for (const id of core.GATEWAY_ORDER) {
      const gw = core.GATEWAYS[id];
      if (!gw || !gw.keyed) continue;
      items.push({
        id: gw.id,
        label: `${T.iconGap(gw.id === "nvidia" ? "cube" : gw.id === "custom" ? "globe" : "key", T.accent)}${gw.name}`,
        currentValue: maskToken(this.keys[gw.id]),
        description: (gw.note || "") + (gw.keyUrl ? " — " + gw.keyUrl : ""),
        submenu: (cur, done) =>
          new InputDialog({
            title: `${gw.name} API key` + (gw.keyUrl ? " — " + gw.keyUrl : ""),
            placeholder: "paste key · empty clears",
            onSubmit: (v) => {
              this.setKey(gw.id, v);
              done(maskToken(this.keys[gw.id]));
            },
            onCancel: () => done(),
          }),
      });
    }
    const list = new SettingsList(
      items,
      this.maxListRows(),
      settingsListTheme(),
      () => {},
      () => parentDone(),
      { enableSearch: true }
    );
    return list;
  }

  generationSummary() {
    const g = this.cfg.settings.generation || {};
    const set = (v) => v !== null && v !== undefined;
    let n = 0;
    for (const k of ["temperature", "topP", "topK", "frequencyPenalty", "presencePenalty", "repeatPenalty", "seed"]) {
      if (set(g[k])) n++;
    }
    if (String(g.stop || "").trim()) n++;
    if (g.responseFormat === "json") n++;
    return n ? `${n} set` : "default";
  }

  // Nested settings list for the opt-in sampling parameters. Every change runs
  // the list's onChange, which also refreshes the parent "Generation parameters"
  // summary, so the hint stays live while the submenu is open.
  generationSettings(parentDone) {
    const g = this.cfg.settings.generation;
    const save = () => store.saveConfig(this.cfg);
    const showNum = (v) => (v === null || v === undefined ? "default" : String(v));
    const numItem = (id, label, desc, placeholder) => ({
      id,
      label,
      currentValue: showNum(g[id]),
      description: desc,
      submenu: (cur, done) =>
        new InputDialog({
          title: label,
          placeholder,
          initial: g[id] === null || g[id] === undefined ? "" : String(g[id]),
          hint: "Enter save · empty = default · Esc cancel",
          onSubmit: (v) => {
            const t = v.trim();
            const n = t === "" ? null : Number(t);
            g[id] = n !== null && Number.isFinite(n) ? n : null;
            save();
            done(showNum(g[id]));
          },
          onCancel: () => done(),
        }),
    });
    const items = [
      numItem("temperature", "Temperature", "Sampling temperature, 0–2. Higher = more random.", "e.g. 0.7"),
      numItem("topP", "Top P", "Nucleus sampling, 0–1.", "e.g. 0.9"),
      numItem("topK", "Top K", "Sample from the top K tokens (local servers).", "e.g. 40"),
      numItem("frequencyPenalty", "Frequency penalty", "−2 to 2. Penalizes tokens by how often they appeared.", "e.g. 0.5"),
      numItem("presencePenalty", "Presence penalty", "−2 to 2. Penalizes tokens already present.", "e.g. 0.5"),
      numItem("repeatPenalty", "Repeat penalty", "1 = off; ~1.05–1.15 reduces repetition (local servers).", "e.g. 1.1"),
      numItem("seed", "Seed", "Integer seed for reproducible output.", "e.g. 42"),
      {
        id: "stop",
        label: "Stop sequences",
        currentValue: String(g.stop || "").trim() || "default",
        description: "Comma-separated; generation halts at the first (max 4).",
        submenu: (cur, done) =>
          new InputDialog({
            title: "Stop sequences (comma-separated)",
            placeholder: "e.g. ###, END",
            initial: String(g.stop || ""),
            hint: "Enter save · empty = default · Esc cancel",
            onSubmit: (v) => {
              g.stop = v.trim();
              save();
              done(g.stop || "default");
            },
            onCancel: () => done(),
          }),
      },
      {
        id: "responseFormat",
        label: "Response format",
        currentValue: g.responseFormat === "json" ? "json" : "text",
        values: ["text", "json"],
        description: "json asks the model to return a JSON object (opt-in).",
      },
    ];
    const list = new SettingsList(
      items,
      this.maxListRows(),
      settingsListTheme(),
      (id, value) => {
        if (id === "responseFormat") {
          g.responseFormat = value === "json" ? "json" : "text";
          save();
        }
        if (this._settingsList) {
          this._settingsList.updateValue("generation", this.generationSummary());
          this.tui.requestRender();
        }
      },
      () => parentDone(),
      { enableSearch: true }
    );
    return list;
  }

  onSettingChanged(id, value) {
    switch (id) {
      case "imageModel":
        if (images.normalizeImageModel(value)) {
          this.cfg.settings.imageModel = images.normalizeImageModel(value);
          store.saveConfig(this.cfg);
        }
        break;
      case "imageRatio":
        this.cfg.settings.imageRatio = images.imageRatioFor(value);
        store.saveConfig(this.cfg);
        break;
      case "theme":
        if (THEME_NAMES.includes(value)) {
          applyTheme(value);
          this.cfg.settings.theme = value;
          store.saveConfig(this.cfg);
          this.invalidateAll();
        }
        break;
      case "effort":
        this.effort = value === "auto" ? "" : value;
        this.cfg.settings.effort = this.effort;
        store.saveConfig(this.cfg);
        break;
      case "showReasoning":
        this.cfg.settings.showReasoning = value === "on";
        store.saveConfig(this.cfg);
        for (const v of this.views.values()) v.setShowReasoning(this.cfg.settings.showReasoning);
        break;
      case "showPaid":
        this.cfg.settings.showPaid = value === "on";
        store.saveConfig(this.cfg);
        this.applyModels();
        break;
      case "hideKeyedNoKey":
        this.cfg.settings.hideKeyedNoKey = value !== "off";
        store.saveConfig(this.cfg);
        break;
      case "showBanner":
        this.cfg.settings.showBanner = value === "on";
        store.saveConfig(this.cfg);
        if (this.welcomeView) this.welcomeView.setShowBanner(this.cfg.settings.showBanner);
        break;
      case "breakReminder":
        this.cfg.settings.breakReminder = value === "on";
        store.saveConfig(this.cfg);
        break;
      case "icons":
        this.cfg.settings.icons = value !== "off";
        setIcons(this.cfg.settings.icons);
        store.saveConfig(this.cfg);
        this.invalidateAll();
        break;
      case "powerline":
        this.cfg.settings.powerline = value !== "off";
        setPowerline(this.cfg.settings.powerline);
        store.saveConfig(this.cfg);
        this.invalidateAll();
        break;
      case "powerlineStyle":
        this.applyPowerlineStyle(value);
        break;
      case "powerlineCap":
        this.applyPowerlineCap(value);
        break;
      case "yolo":
        this.applyYolo(value === "on");
        break;
      case "maxTokens":
        this.cfg.settings.maxTokens = value === "auto" ? 0 : Number(value) || 0;
        store.saveConfig(this.cfg);
        break;
      case "humanMode":
        this.cfg.settings.humanMode = value !== "off";
        store.saveConfig(this.cfg);
        break;
      case "persona":
        this.cfg.settings.persona = value;
        store.saveConfig(this.cfg);
        break;
      case "autoRouteModel":
        this.applyAutoRouteModel(value === "on");
        break;
      case "githubReadonly":
        this.cfg.github.readonly = value === "on";
        githubMcp.ghSetReadonly(this.cfg.github.readonly);
        store.saveConfig(this.cfg);
        break;
      case "refresh":
        this.loadModels(true).catch(() => {});
        break;
      default:
        break;
    }
    this.refreshAll();
  }

  // ── pickers ─────────────────────────────────────────────────────────────

  modelPickerComponent(onPicked) {
    const rows = this.pickerModels();
    if (!rows.length) {
      return new Text("Models are still loading — try again in a moment, or /refresh.", 1, 1);
    }
    const showPaid = this.cfg.settings.showPaid === true;
    // A gateway only gets a "$" marker when it actually mixes free and paid
    // rows. Exclusive bring-your-own-key gateways (NVIDIA NIM, SambaNova,
    // Custom) have no free flag at all, so their models show a key, not "$" —
    // a "$" there read as "paid" on models that are free to call with a key.
    const gateHasFree = {};
    for (const m of this.models) if (m.free) gateHasFree[m.gate] = true;
    const priceIcon = (m) =>
      m.free
        ? T.iconGap("star", T.ok)
        : m.gate === "custom"
          ? T.iconGap("globe", T.accent) // custom OpenAI-compatible endpoint, key optional
          : gateHasFree[m.gate]
            ? T.iconGap("dollar", T.muted)
            : T.iconGap("key", T.accent);
    const getItems = (q) => {
      const needle = q.trim().toLowerCase();
      let out = rows;
      if (needle) {
        const terms = needle.split(/\s+/).filter(Boolean);
        out = rows.filter((m) => {
          const hay = `${m.gate}/${m.id} ${m.free ? "free" : ""} ${(m.caps || []).join(" ")}`.toLowerCase();
          return terms.every((t) => hay.includes(t));
        });
      }
      return out.slice(0, 500).map((m) => ({
        value: `${m.gate}\u0000${m.id}`,
        label: `${priceIcon(m)}${m.gate}/${m.id}`,
        description: [
          m.free ? "free" : "",
          m.ctx ? fmtK(m.ctx) + " ctx" : "",
          (m.caps || []).join(","),
        ]
          .filter(Boolean)
          .join(" · "),
      }));
    };
    return new SearchPicker({
      title: showPaid
        ? "Models — all models (paid included) · type to filter"
        : "Models — free models · type to filter (Settings → Show paid models lists all)",
      hint: "↑↓ choose · Enter select · Esc cancel",
      getItems,
      maxVisible: this.maxListRows(),
      layout: { minPrimaryColumnWidth: 30, maxPrimaryColumnWidth: 60 },
      onSelect: (item) => {
        const [gate, id] = String(item.value).split("\u0000");
        this.closeOverlay();
        this.selectModel(gate, id);
        onPicked?.(gate, id);
      },
      onCancel: () => this.closeOverlay(),
    });
  }

  openModelPicker() {
    if (this.tui.hasOverlay()) return;
    if (!this.pickerModels().length) {
      if (!this.models.length) {
        this.notify("Models are still loading — try again in a moment or /refresh.", "warn");
      } else {
        this.notify("No free models are listed right now — /refresh, or enable Settings → Show paid models.", "warn", 6000);
      }
      return;
    }
    const picker = this.modelPickerComponent();
    this.showOverlay(picker);
  }

  openFindInChat() {
    if (this.tui.hasOverlay()) return;
    const chat = this.currentChat(false);
    const msgs = (chat && chat.messages) || [];
    const searchable = msgs.filter((m) => String(m.content || "").trim());
    if (!searchable.length) {
      this.notify("Nothing to search in this chat yet.", "info", 2000);
      return;
    }
    const picker = new SearchPicker({
      title: "Find in this chat — type to filter",
      hint: "↑↓ choose · Enter view · Esc cancel",
      getItems: (q) => {
        const needle = q.trim().toLowerCase();
        const out = [];
        for (const m of searchable) {
          const text = String(m.content || "");
          const low = text.toLowerCase();
          const pos = needle ? low.indexOf(needle) : 0;
          if (needle && pos < 0) continue;
          const start = Math.max(0, pos - 20);
          const snip = text.slice(start, start + 70).replace(/\s+/g, " ").trim();
          const who = m.role === "user" ? T.iconGap("user", T.user) + "You" : T.iconGap("robot", T.assistant) + "FreeChat";
          out.push({
            value: String(msgs.indexOf(m)),
            label: who + T.muted(" · " + fmtClock(m.ts)),
            description: snip || "(empty)",
          });
        }
        return out.slice(-300);
      },
      maxVisible: this.maxListRows(),
      layout: { minPrimaryColumnWidth: 24, maxPrimaryColumnWidth: 40 },
      onSelect: (item) => {
        const msg = msgs[Number(item.value)];
        this.closeOverlay();
        if (msg) this.showOverlay(new MessagePeek(msg, () => this.closeOverlay()));
      },
      onCancel: () => this.closeOverlay(),
    });
    this.showOverlay(picker);
  }

  openChatsPicker() {
    if (this.tui.hasOverlay()) return;
    const sorted = () =>
      [...this.chats].sort(
        (a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.updated || 0) - (a.updated || 0)
      );
    const getItems = (q) => {
      const needle = q.trim();
      const out = [];
      for (const c of sorted()) {
        let hit = null;
        if (needle) {
          hit = core.chatSearch(c, needle);
          if (!hit) continue;
        }
        const draft = this.drafts[c.id] ? " · draft" : "";
        out.push({
          value: c.id,
          label: `${c.pinned ? T.iconGap("star", T.warn) : T.iconGap("comments", T.accent)}${c.title}${c.secret ? " (temporary)" : ""}`,
          description: `${(c.messages || []).length} msgs${draft}${hit ? ` · ${hit.hits} hits: ${short(hit.snippet)}` : ""}`,
        });
      }
      return out.slice(0, 300);
    };
    const picker = new SearchPicker({
      title: "Chats — type to search titles and messages",
      hint: "↑↓ choose · Enter open · Esc cancel",
      getItems,
      maxVisible: this.maxListRows(),
      layout: { minPrimaryColumnWidth: 28, maxPrimaryColumnWidth: 48 },
      onSelect: (item) => {
        this.closeOverlay();
        this.switchChat(item.value);
      },
      onCancel: () => this.closeOverlay(),
    });
    this.showOverlay(picker);
  }

  openEffortPicker() {
    if (this.tui.hasOverlay()) return;
    const values = ["auto", ...this.effortValues()];
    const picker = new SearchPicker({
      title: "Reasoning effort",
      hint: "↑↓ choose · Enter select · Esc cancel",
      getItems: (q) => {
        const needle = q.trim().toLowerCase();
        return values
          .filter((v) => !needle || v.includes(needle))
          .map((v) => ({
            value: v,
            label: v,
            description: v === "auto" ? "Model default" : "",
          }));
      },
      maxVisible: this.maxListRows(),
      onSelect: (item) => {
        this.effort = item.value === "auto" ? "" : item.value;
        this.cfg.settings.effort = this.effort;
        store.saveConfig(this.cfg);
        this.closeOverlay();
        this.notify(`Reasoning effort: ${item.value}`);
      },
      onCancel: () => this.closeOverlay(),
    });
    this.showOverlay(picker);
  }

  openSuggestions() {
    if (this.tui.hasOverlay()) return;
    const github = !!this.cfg.github.token;
    const pool = SUGGESTION_POOL.filter((s) => s.cat !== "github" || github);
    const picker = new SearchPicker({
      title: "Starter prompts",
      hint: "↑↓ choose · Enter fill composer · Esc cancel",
      getItems: (q) => {
        const needle = q.trim().toLowerCase();
        return pool
          .map((s, i) => ({ s, i }))
          .filter(({ s }) => !needle || `${s.label} ${s.prompt} ${s.cat}`.toLowerCase().includes(needle))
          .map(({ s, i }) => ({ value: String(i), label: s.label, description: s.cat }));
      },
      maxVisible: this.maxListRows(),
      layout: { minPrimaryColumnWidth: 28, maxPrimaryColumnWidth: 52 },
      onSelect: (item) => {
        this.closeOverlay();
        const s = pool[Number(item.value)];
        if (!s) return;
        this.editor.setText(s.prompt);
        this.tui.setFocus(this.editor);
        this.send(s.prompt).catch(() => {});
      },
      onCancel: () => this.closeOverlay(),
    });
    this.showOverlay(picker);
  }

  openPalette() {
    if (this.tui.hasOverlay()) return;
    const acts = this.paletteActions();
    const picker = new SearchPicker({
      title: "Command palette",
      hint: "↑↓ choose · Enter run · Esc cancel",
      getItems: (q) => {
        const needle = q.trim().toLowerCase();
        return acts
          .map((a, i) => ({ a, i }))
          .filter(({ a }) => !needle || (`${a.label} ${a.description}`).toLowerCase().includes(needle))
          .map(({ a, i }) => ({
            value: String(i),
            label: `${T.iconGap(a.icon, T.accent)}${a.label}`,
            description: a.description,
          }));
      },
      maxVisible: this.maxListRows(),
      layout: { minPrimaryColumnWidth: 24, maxPrimaryColumnWidth: 44 },
      onSelect: (item) => {
        this.closeOverlay();
        const act = acts[Number(item.value)];
        if (act) act.run();
      },
      onCancel: () => this.closeOverlay(),
    });
    this.showOverlay(picker);
  }

  paletteActions() {
    const acts = [
      ["plus", "New chat", "Start a fresh chat", () => this.newChat(false)],
      ["comments", "New temporary chat", "Never saved to disk", () => this.newChat(true)],
      ["cube", "Models…", "Pick a model (Ctrl+K)", () => this.openModelPicker()],
      ["bulb", "Starter prompts…", "Pick a ready-made question (Ctrl+O)", () => this.openSuggestions()],
      ["comments", "Chats…", "Search and open saved chats (Ctrl+L)", () => this.openChatsPicker()],
      ["search", "Find in this chat…", "Search the messages in the open chat (Ctrl+F)", () => this.openFindInChat()],
      ["copy", "Copy last reply", "Put the latest assistant reply on the clipboard", () => this.copyMessage("")],
      ["copy", "Copy last message", "Copy the newest message in this chat", () => this.copyMessage("1")],
      ["cog", "Settings…", "Keys, theme, instructions, GitHub MCP (Ctrl+S)", () => this.openSettings()],
      ["attach", "Attach file…", "Stage an image, text file or PDF for the next message", () => this.promptAttach()],
      ["image", "Generate image…", `Current provider: ${images.imageModelLabel(this.cfg.settings.imageModel || "pollinations")}`, () => this.promptImage()],
      ["trash", "Detach files", "Drop staged attachments", () => {
        this.pendingFiles = [];
        this.notify("Attachments cleared.");
      }],
      ["bolt", "Reasoning effort…", "Auto or a model-specific level (Ctrl+E)", () => this.openEffortPicker()],
      ["bulb", "Toggle reasoning display", "Show or hide the thinking trace", () => this.toggleReasoning()],
      ["route", "Toggle auto-route to model", "Auto-pick a model when the saved one is unavailable", () => this.applyAutoRouteModel(!this.cfg.settings.autoRouteModel)],
      ["paint", "Choose theme…", `Current: ${this.cfg.settings.theme} — live preview`, () => this.openThemePicker()],
      ["refresh", "Regenerate last reply", "Re-run the last user message (Ctrl+R)", () => this.regenerateLast()],
      ["pencil", "Edit last message", "Put the last user message back in the composer", () => this.editLast()],
      ["trash", "Delete last turn", "Remove the last user turn and its reply", () => this.deleteLast()],
      ["pencil", "Rename chat…", "Set this chat's title", () => this.promptRename()],
      ["star", "Pin / unpin chat", "Pinned chats sort first", () => this.togglePin()],
      ["copy", "Duplicate chat", "Fork a copy of this chat", () => this.forkChat()],
      ["bulb", "Prompt library…", "Reuse saved prompts (/prompts)", () => this.openPromptPicker()],
      ["copy", "Save composer as prompt…", "Reuse the current composer text later", () => this.promptSaveName()],
      ["bulb", "Mini Apps…", "Saved HTML apps from replies (/apps)", () => this.openMiniAppsPicker()],
      ["trash", "Delete chat…", "Remove this chat (undo from the palette)", () => this.confirmDeleteChat()],
      ["trash", "Clear all saved chats…", "Delete every saved chat (secret chats stay)", () => this.confirmClearAllChats()],
      ["download", "Export chat as Markdown", "Write a .md file", () => this.exportChat("md")],
      ["download", "Export chat as JSON", "Write a .json file", () => this.exportChat("json")],
      ["download", "Export chat as text", "Write a .txt file", () => this.exportChat("txt")],
      ["upload", "Import chat JSON…", "Load a FreeChat export", () => this.promptImport()],
      ["refresh", "Refresh model catalogs", "Refetch /models and models.dev", () => this.loadModels(true)],
    ];
    if (this.lastDeleted) {
      acts.push(["undo", "Undo last delete", "Restore the last deleted messages", () => this.undoLastDelete()]);
    }
    if (this.deletedChat) {
      acts.push([
        "undo",
        "Undo delete chat",
        `Restore "${this.deletedChat.chat.title}"`,
        () => this.undoDeleteChat(),
      ]);
    }
    acts.push(["info", "Help", "Keys and slash commands", () => this.openHelp()]);
    acts.push(["power", "Quit", "Exit FreeChat TUI", () => this.quit()]);
    return acts.map(([icon, label, description, run]) => ({ icon, label, description, run }));
  }

  openHelp() {
    if (this.tui.hasOverlay()) return;
    const dlg = new HelpDialog(() => this.closeOverlay());
    this.showOverlay(dlg);
  }

  // ── global keys ─────────────────────────────────────────────────────────

  onGlobalKey(data) {
    if (matchesKey(data, "ctrl+c")) {
      if (this.imageBusy) {
        this.stopImage();
      } else if (this.streaming) {
        this.stopStream();
      } else {
        this.quit();
      }
      return { consume: true };
    }
    if (this.tui.hasOverlay()) return undefined;
    if (matchesKey(data, "ctrl+d")) {
      if (!this.editor.getText().trim()) {
        this.quit();
        return { consume: true };
      }
      return undefined;
    }
    if (matchesKey(data, "ctrl+k")) {
      this.openModelPicker();
      return { consume: true };
    }
    if (matchesKey(data, "ctrl+l")) {
      this.openChatsPicker();
      return { consume: true };
    }
    if (matchesKey(data, "ctrl+f")) {
      this.openFindInChat();
      return { consume: true };
    }
    if (matchesKey(data, "ctrl+p")) {
      this.openPalette();
      return { consume: true };
    }
    if (matchesKey(data, "ctrl+s")) {
      this.openSettings();
      return { consume: true };
    }
    if (matchesKey(data, "ctrl+e")) {
      this.openEffortPicker();
      return { consume: true };
    }
    if (matchesKey(data, "ctrl+o")) {
      this.openSuggestions();
      return { consume: true };
    }
    if (matchesKey(data, "ctrl+t")) {
      this.openThemePicker();
      return { consume: true };
    }
    if (matchesKey(data, "ctrl+r")) {
      this.regenerateLast();
      return { consume: true };
    }
    if (matchesKey(data, "ctrl+b")) {
      this.toggleSidebar();
      return { consume: true };
    }
    if (matchesKey(data, "escape") && this.imageBusy) {
      this.stopImage();
      return { consume: true };
    }
    if (matchesKey(data, "escape") && this.streaming) {
      this.stopStream();
      return { consume: true };
    }
    return undefined;
  }

  quit() {
    this.flushDrafts();
    if (this.breakTimer) clearInterval(this.breakTimer);
    clearTimeout(this.statusTimer);
    clearTimeout(this.draftTimer);
    try {
      this.saveChats();
    } catch {
      /* ignore */
    }
    const saved = this.chats.filter((c) => !c.secret).length;
    try {
      // preserveScreen restores the pre-TUI screen instead of re-printing the
      // last frame (header/status bar) into the scrollback on exit.
      this.tui.stop({ preserveScreen: true });
    } catch {
      /* ignore */
    }
    // A short farewell on the restored screen, like the AI CLIs.
    const chats = saved ? `${saved} chat${saved === 1 ? "" : "s"} saved` : "no chats to save";
    const mins = Math.max(1, Math.round((Date.now() - this.sessionStart) / 60000));
    const session = this.sessionTurns ? `${this.sessionTurns} message${this.sessionTurns === 1 ? "" : "s"} in ${mins}m` : `${mins}m`;
    const art = EXIT_ART.map((l) => T.accent(l)).join("\n");
    process.stdout.write(`\n${art}\n\n${pickGoodbye()}  ${session} · ${chats} — reopen and press Ctrl+L to continue.\n`);
    process.exit(0);
  }

  // ── drafts ──────────────────────────────────────────────────────────────

  onEditorChange(text) {
    const chat = this.currentChat(false);
    if (!chat) return;
    if (text && text.trim()) this.drafts[chat.id] = text;
    else delete this.drafts[chat.id];
    clearTimeout(this.draftTimer);
    this.draftTimer = setTimeout(() => {
      try {
        store.saveDrafts(this.drafts, this.chats);
      } catch {
        /* ignore */
      }
    }, 500);
  }

  flushDrafts() {
    clearTimeout(this.draftTimer);
    try {
      store.saveDrafts(this.drafts, this.chats);
    } catch {
      /* ignore */
    }
  }

  // ── chats ───────────────────────────────────────────────────────────────

  syncStreamState() {
    const live = this.streams.get(this.activeId) || null;
    this.streaming = !!live;
    this.streamStart = live ? live.start : 0;
    this.abort = live ? live.abort : null;
  }

  newChat(secret = false) {
    const c = store.newChat(secret, this.model);
    this.chats.unshift(c);
    this.activeId = c.id;
    this.syncStreamState();
    this.saveChats();
    this.rebuildTranscript();
    this.editor.setText("");
    this.refreshAll();
    this.notify(secret ? "Temporary chat — never saved to disk." : "New chat.", "info", 1800);
  }

  switchChat(id) {
    const c = this.chats.find((x) => x.id === id);
    if (!c) return;
    this.flushDrafts();
    this.activeId = id;
    this.syncStreamState();
    this.saveChats();
    this.rebuildTranscript();
    this.editor.setText(this.drafts[id] || "");
    this.refreshAll();
    this.notify(`Opened: ${c.title}`, "info", 1500);
  }

  renameChat(title) {
    const chat = this.currentChat(false);
    if (!chat) return;
    const next = String(title || "").trim().slice(0, 80);
    if (!next) return;
    chat.title = next;
    chat.updated = Date.now();
    this.saveChats();
    this.refreshAll();
    this.notify("Chat renamed.", "info", 1500);
  }

  togglePin() {
    const chat = this.currentChat(false);
    if (!chat) return;
    chat.pinned = !chat.pinned;
    this.saveChats();
    this.notify(chat.pinned ? "Chat pinned." : "Chat unpinned.", "info", 1500);
  }

  forkChat() {
    const chat = this.currentChat(false);
    if (!chat) return;
    if (this.streaming) {
      this.notify("Still streaming — Esc stops the reply.", "warn");
      return;
    }
    const now = Date.now();
    const fork = core.forkChat(
      chat,
      chat.messages.length - 1,
      "c" + now.toString(36),
      now,
      this.model || chat.model || ""
    );
    this.chats.unshift(fork);
    this.activeId = fork.id;
    this.syncStreamState();
    this.saveChats();
    this.rebuildTranscript();
    this.editor.setText(this.drafts[fork.id] || "");
    this.refreshAll();
    this.notify("Duplicated chat.", "info", 1800);
  }

  confirmDeleteChat() {
    const chat = this.currentChat(false);
    if (!chat) return;
    const dlg = new ConfirmDialog({
      title: `Delete chat "${chat.title}"?`,
      body: `${(chat.messages || []).length} message(s) will be removed. Undo is available from the palette.`,
      onYes: () => {
        this.closeOverlay();
        this.deleteChat(chat);
      },
      onNo: () => this.closeOverlay(),
    });
    this.showOverlay(dlg);
  }

  deleteChat(chat) {
    const idx = this.chats.indexOf(chat);
    if (idx < 0) return;
    this.chats.splice(idx, 1);
    delete this.drafts[chat.id];
    this.deletedChat = { chat, index: idx };
    const next = this.chats.find((c) => !c.secret) || this.chats[0];
    if (next) {
      this.activeId = next.id;
    } else {
      this.activeId = "";
      this.ensureChat();
    }
    this.saveChats();
    this.flushDrafts();
    this.rebuildTranscript();
    this.editor.setText(this.drafts[this.activeId] || "");
    this.refreshAll();
    this.notify(`Deleted "${chat.title}". Undo from the palette.`, "warn", 5000);
  }

  confirmClearAllChats() {
    const saved = this.chats.filter((c) => !c.secret);
    if (!saved.length) {
      this.notify("No saved chats to clear.", "info", 2000);
      return;
    }
    const dlg = new ConfirmDialog({
      title: "Clear all saved chats?",
      body: `${saved.length} saved chat${saved.length === 1 ? "" : "s"} will be permanently deleted. Secret chats in this session stay. This cannot be undone.`,
      onYes: () => {
        this.closeOverlay();
        this.fireClearAllChats();
      },
      onNo: () => this.closeOverlay(),
    });
    this.showOverlay(dlg);
  }

  // Play the burn-down over the saved chat titles, then actually clear.
  fireClearAllChats() {
    const saved = this.chats.filter((c) => !c.secret);
    if (!saved.length) {
      this.clearAllChats();
      return;
    }
    const titles = saved.map((c) => c.title || "Chat");
    const ms = 1600 + Math.min(titles.length * 60, 600);
    const burn = new FireBurn(this.tui, {
      titles,
      ms,
      onDone: () => {
        this.closeOverlay();
        this.clearAllChats();
      },
    });
    this.showOverlay(burn.container);
  }

  clearAllChats() {
    const kept = this.chats.filter((c) => c.secret);
    this.chats = kept;
    // Drafts of the deleted chats go with them; secret chats keep theirs.
    for (const id of Object.keys(this.drafts)) {
      if (!kept.some((c) => c.id === id)) delete this.drafts[id];
    }
    this.deletedChat = null;
    this.lastDeleted = null;
    if (kept.length) {
      this.activeId = kept[0].id;
    } else {
      this.activeId = "";
      this.ensureChat();
    }
    this.saveChats();
    this.flushDrafts();
    this.rebuildTranscript();
    this.editor.setText(this.drafts[this.activeId] || "");
    this.refreshAll();
    this.notify("All saved chats cleared. Secret chats untouched.", "info", 3000);
  }

  undoDeleteChat() {
    if (!this.deletedChat) return;
    const { chat, index } = this.deletedChat;
    this.chats.splice(Math.min(index, this.chats.length), 0, chat);
    this.deletedChat = null;
    this.activeId = chat.id;
    this.saveChats();
    this.rebuildTranscript();
    this.editor.setText(this.drafts[chat.id] || "");
    this.refreshAll();
    this.notify(`Restored "${chat.title}".`, "ok", 2500);
  }

  undoLastDelete() {
    if (!this.lastDeleted) return;
    const { chat, index, messages } = this.lastDeleted;
    this.lastDeleted = null;
    if (this.chats.includes(chat)) {
      const before = (chat.messages || []).slice(0, index);
      chat.messages = before.concat(messages);
      this.saveChats();
      if (chat.id === this.activeId) this.rebuildTranscript();
      this.refreshAll();
      this.notify("Restored deleted messages.", "ok", 2500);
    }
  }

  undoCommand() {
    if (this.lastDeleted) this.undoLastDelete();
    else if (this.deletedChat) this.undoDeleteChat();
    else this.notify("Nothing to undo.", "info", 1500);
  }

  // ── attachments ─────────────────────────────────────────────────────────

  attachFile(p) {
    const file = expandHome(p);
    if (!file) {
      this.notify("Usage: /attach <path>", "warn");
      return;
    }
    let stat;
    try {
      stat = fs.statSync(file);
    } catch {
      this.notify(`No such file: ${file}`, "error");
      return;
    }
    if (!stat.isFile()) {
      this.notify(`${file} is not a file.`, "error");
      return;
    }
    if (stat.size > MAX_FILE) {
      this.notify(`File is too large (max ${Math.round(MAX_FILE / 1048576)} MB).`, "error");
      return;
    }
    const name = path.basename(file);
    const ext = path.extname(file).toLowerCase();
    try {
      if (IMAGE_EXT.has(ext)) {
        const mime = IMAGE_MIME[ext];
        const dataUrl = `data:${mime};base64,` + fs.readFileSync(file).toString("base64");
        this.pendingFiles.push({ name, kind: "image", dataUrl, thumbDataUrl: dataUrl });
        this.notify(`Attached image: ${name}`);
      } else if (ext === ".pdf") {
        const r = spawnSync("pdftotext", [file, "-"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
        if (r.error) {
          this.notify("pdftotext is not available — install poppler to attach PDFs.", "error");
          return;
        }
        if (r.status !== 0) {
          const err = String(r.stderr || "").trim().slice(0, 160) || "pdftotext failed";
          this.notify(`Could not read PDF: ${err}`, "error");
          return;
        }
        const text = String(r.stdout || "").trim();
        if (!text) {
          this.notify("No text layer in this PDF — scanned PDFs need OCR.", "warn");
          return;
        }
        this.pendingFiles.push({ name, kind: "text", text: text.slice(0, MAX_TEXT) });
        this.notify(`Attached PDF text (${text.length} chars): ${name}`);
      } else {
        const buf = fs.readFileSync(file);
        if (buf.subarray(0, 1024).includes(0)) {
          this.notify(`${name} looks binary — attach images, text files or PDFs.`, "error");
          return;
        }
        const text = buf.toString("utf8").slice(0, MAX_TEXT);
        this.pendingFiles.push({ name, kind: "text", text });
        this.notify(`Attached text (${text.length} chars): ${name}`);
      }
    } catch (err) {
      this.notify(`Could not attach ${name}: ${err && err.message ? err.message : err}`, "error");
      return;
    }
    this.refreshAll();
  }

  promptAttach() {
    const dlg = new InputDialog({
      title: "Attach a file (image, text, or PDF)",
      placeholder: "/path/to/file or ~/file",
      hint: "Enter attach · Esc cancel",
      onSubmit: (v) => {
        this.closeOverlay();
        this.attachFile(v);
      },
      onCancel: () => this.closeOverlay(),
    });
    this.showOverlay(dlg);
  }

  // ── commands ────────────────────────────────────────────────────────────

  async onSubmit(text) {
    if ((this.streaming || this.imageBusy) && !String(text || "").startsWith("/")) {
      this.notify(this.imageBusy ? "Still generating an image — Esc stops it." : "Still streaming — Esc stops the reply.", "warn");
      return;
    }
    const value = String(text || "").trim();
    if (value) this.editor.addToHistory?.(value);
    if (value.startsWith("/")) {
      const handled = await this.runCommand(value);
      if (handled) {
        this.editor.setText("");
        const chat = this.currentChat(false);
        if (chat) {
          delete this.drafts[chat.id];
          this.flushDrafts();
        }
        this.refreshAll();
        return;
      }
    }
    await this.send(value);
  }

  async runCommand(line) {
    const m = String(line).match(/^\/(\S+)\s*([\s\S]*)$/);
    if (!m) return false;
    const cmd = m[1].toLowerCase();
    const rest = m[2].trim();
    switch (cmd) {
      case "new":
        this.newChat(false);
        return true;
      case "temp":
        this.newChat(true);
        return true;
      case "chats":
        this.openChatsPicker();
        return true;
      case "models":
        this.openModelPicker();
        return true;
      case "settings":
        this.openSettings();
        return true;
      case "human": {
        const arg = rest.toLowerCase();
        if (!arg || (arg !== "on" && arg !== "off")) {
          this.notify(`Human Mode: ${this.cfg.settings.humanMode !== false ? "on" : "off"} · usage: /human on|off`, "info", 5000);
          return true;
        }
        this.cfg.settings.humanMode = arg === "on";
        store.saveConfig(this.cfg);
        this.notify(`Human Mode: ${arg}`, "ok", 2000);
        return true;
      }
      case "persona": {
        const arg = rest.toLowerCase();
        if (!arg) {
          this.notify(`Persona: ${this.cfg.settings.persona || "default"} · ${core.PERSONAS.map((p) => p.id).join(", ")}`, "info", 6000);
          return true;
        }
        const hit = core.PERSONAS.find((p) => p.id === arg || p.label.toLowerCase() === arg);
        if (!hit) {
          this.notify(`Unknown persona "${rest}". Options: ${core.PERSONAS.map((p) => p.id).join(", ")}`, "warn", 5000);
          return true;
        }
        this.cfg.settings.persona = hit.id;
        store.saveConfig(this.cfg);
        this.notify(`Persona: ${hit.label}`, "ok", 2000);
        return true;
      }
      case "stats": {
        const mins = Math.max(1, Math.round((Date.now() - this.sessionStart) / 60000));
        const chat = this.currentChat(false);
        const total = chat ? chat.messages.length : 0;
        const turns = this.sessionTurns;
        this.notify(`Session: ${turns} message${turns === 1 ? "" : "s"} in ${mins}m · ${total} in this chat · ${this.gateway}/${this.model}`, "info", 6000);
        return true;
      }
      case "ideas":
      case "suggest":
        this.openSuggestions();
        return true;
      case "help":
        this.openHelp();
        return true;
      case "quit":
        this.quit();
        return true;
      case "key": {
        const km = rest.match(/^(\S+)(?:\s+([\s\S]+))?$/);
        if (!km) {
          this.notify(`Usage: /key <gateway> <key> — gateways: ${core.GATEWAY_ORDER.join(", ")}`, "warn", 8000);
          return true;
        }
        const gw = core.GATEWAYS[km[1].toLowerCase()];
        if (!gw) {
          this.notify(`Unknown gateway "${km[1]}". Gateways: ${core.GATEWAY_ORDER.join(", ")}`, "error", 8000);
          return true;
        }
        if (km[2] !== undefined) {
          this.setKey(gw.id, km[2]);
          this.notify(`${gw.name} key ${km[2].trim() ? "saved" : "cleared"}.`, "ok", 2500);
        } else {
          this.promptKey(gw);
        }
        return true;
      }
      case "attach":
        this.attachFile(rest.replace(/^["'](.*)["']$/, "$1"));
        return true;
      case "image":
        await this.imageCommand(rest);
        return true;
      case "detach":
        this.pendingFiles = [];
        this.notify("Attachments cleared.", "info", 1800);
        return true;
      case "effort": {
        if (!rest) {
          this.openEffortPicker();
          return true;
        }
        const v = rest.toLowerCase();
        if (v === "auto" || v === "default") {
          this.effort = "";
        } else if (["none", "off", "on", "minimal", "low", "medium", "high", "xhigh", "max"].includes(v)) {
          this.effort = v;
        } else {
          this.notify(`Unknown effort "${rest}". Use auto or: ${["none", "minimal", "low", "medium", "high", "xhigh", "max"].join(", ")}`, "error", 5000);
          return true;
        }
        this.cfg.settings.effort = this.effort;
        store.saveConfig(this.cfg);
        this.notify(`Reasoning effort: ${this.effort || "auto"}`, "ok", 2000);
        return true;
      }
      case "export": {
        const parts = rest.split(/\s+/);
        const fmt = (parts[0] || "").toLowerCase();
        if (!["md", "json", "txt"].includes(fmt)) {
          this.notify("Usage: /export md|json|txt [path]", "warn");
          return true;
        }
        const target = rest.slice(parts[0].length).trim();
        this.exportChat(fmt, target);
        return true;
      }
      case "import":
        if (!rest) {
          this.notify("Usage: /import <path-to-json>", "warn");
          return true;
        }
        this.importChatFile(rest.replace(/^["'](.*)["']$/, "$1"));
        return true;
      case "fork":
        this.forkChat();
        return true;
      case "rename":
        if (!rest) {
          this.promptRename();
        } else {
          this.renameChat(rest);
        }
        return true;
      case "pin":
        this.togglePin();
        return true;
      case "prompt":
      case "prompts":
        this.promptCommand(rest);
        return true;
      case "app":
      case "apps":
        this.miniAppsCommand(rest);
        return true;
      case "retry":
        this.regenerateLast();
        return true;
      case "edit":
        this.editLast();
        return true;
      case "del":
        this.deleteLast();
        return true;
      case "undo":
        this.undoCommand();
        return true;
      case "clearall":
      case "wipe":
        this.confirmClearAllChats();
        return true;
      case "clear": {
        const chat = this.currentChat(false);
        if (chat) {
          this.lastDeleted = { chat, index: 0, messages: chat.messages.slice(), cleared: true };
          chat.messages = [];
          this.saveChats();
          this.rebuildTranscript();
          this.editor.setText("");
          this.notify("Chat cleared. Use /undo to restore.", "warn", 4000);
        }
        return true;
      }
      case "find":
        this.openFindInChat();
        return true;
      case "copy":
        this.copyMessage(rest);
        return true;
      case "reasoning":
        this.toggleReasoning();
        return true;
      case "icons": {
        const v = rest.toLowerCase();
        if (!rest) this.applyIcons(this.cfg.settings.icons === false);
        else if (v === "on" || v === "off") this.applyIcons(v === "on");
        else this.notify("Usage: /icons on|off", "warn");
        return true;
      }
      case "powerline": {
        const v = rest.toLowerCase();
        if (!rest) this.applyPowerline(this.cfg.settings.powerline === false);
        else if (v === "on" || v === "off") this.applyPowerline(v === "on");
        else if (v.startsWith("cap ")) {
          if (!this.applyPowerlineCap(v.slice(4).trim())) {
            this.notify("Usage: /powerline cap " + POWERLINE_CAP_NAMES.join("|"), "warn", 6000);
          }
        } else if (!this.applyPowerlineStyle(v)) {
          this.notify("Usage: /powerline on|off|cap <style>|" + POWERLINE_STYLE_NAMES.join("|"), "warn", 6000);
        }
        return true;
      }
      case "yolo": {
        const v = rest.toLowerCase();
        if (!rest) this.applyYolo(!this.cfg.settings.yolo);
        else if (v === "on" || v === "off") this.applyYolo(v === "on");
        else this.notify("Usage: /yolo on|off", "warn");
        return true;
      }
      case "auto-route":
      case "auto": {
        const v = rest.toLowerCase();
        if (!rest) this.applyAutoRouteModel(!this.cfg.settings.autoRouteModel);
        else if (v === "on" || v === "off") this.applyAutoRouteModel(v === "on");
        else this.notify("Usage: /auto-route on|off", "warn");
        return true;
      }
        if (!rest) this.openThemePicker();
        else if (THEME_NAMES.includes(rest)) this.setTheme(rest);
        else this.notify(`Themes: ${THEME_NAMES.join(", ")}`, "warn");
        return true;
      case "refresh":
        this.loadModels(true).catch(() => {});
        return true;
      default:
        return false;
    }
  }

  // ── image generation ────────────────────────────────────────────────────
  imageModelPickerComponent(onPick, onCancel, showOverlay = false) {
    const options = images.imageProviderOptions();
    const current = images.normalizeImageModel(this.cfg.settings.imageModel || "pollinations") || "pollinations";
    const picker = new SearchPicker({
      title: "Image provider — type to filter",
      hint: "↑↓ choose · Enter select · Esc cancel",
      getItems: (q) => {
        const needle = String(q || "").trim().toLowerCase();
        return options
          .filter((o) => !needle || `${o.id}\n${o.label}`.toLowerCase().includes(needle))
          .map((o) => ({
            value: o.id,
            label: `${o.id === current ? "● " : "  "}${o.label}`,
            description: o.id,
          }));
      },
      maxVisible: this.maxListRows(),
      onSelect: (item) => {
        const id = images.normalizeImageModel(item.value) || "pollinations";
        this.cfg.settings.imageModel = id;
        store.saveConfig(this.cfg);
        if (showOverlay) this.closeOverlay();
        this.notify(`Image provider: ${images.imageModelLabel(id)}`, "ok", 2500);
        if (onPick) onPick(id);
      },
      onCancel: () => {
        if (showOverlay) this.closeOverlay();
        if (onCancel) onCancel();
      },
    });
    return picker;
  }

  openImageModelPicker() {
    if (this.tui.hasOverlay()) return;
    this.showOverlay(this.imageModelPickerComponent(null, null, true));
  }

  async imageCommand(rest) {
    const arg = String(rest || "").trim();
    if (!arg) {
      this.promptImage();
      return;
    }
    if (/^(models?|providers?)$/i.test(arg)) {
      this.openImageModelPicker();
      return;
    }
    const pm = arg.match(/^(?:model|provider)\s+([\s\S]+)$/i);
    if (pm) {
      const q = pm[1].trim().toLowerCase();
      const hit = images.imageProviderOptions().find((o) => o.id.toLowerCase() === q || o.label.toLowerCase() === q);
      if (!hit) {
        this.notify(`Unknown image provider "${pm[1]}". /image models lists them.`, "warn", 5000);
        return;
      }
      this.cfg.settings.imageModel = hit.id;
      store.saveConfig(this.cfg);
      this.notify(`Image provider: ${images.imageModelLabel(hit.id)}`, "ok", 2500);
      return;
    }
    const rm = arg.match(/^ratio\s+(\S+)$/i);
    if (rm) {
      const r = rm[1].toLowerCase();
      if (!images.IMAGE_RATIOS[r]) {
        this.notify(`Usage: /image ratio ${images.RATIO_NAMES.join("|")}`, "warn", 4000);
        return;
      }
      this.cfg.settings.imageRatio = r;
      store.saveConfig(this.cfg);
      this.notify(`Image aspect ratio: ${r}`, "ok", 2200);
      return;
    }
    await this.generateImage(arg);
  }

  promptImage() {
    if (this.tui.hasOverlay()) return;
    const dlg = new InputDialog({
      title: "Generate image",
      placeholder: "Describe the image you want…",
      hint: `Enter generate · Esc cancel · provider: ${images.imageModelLabel(this.cfg.settings.imageModel || "pollinations")}`,
      onSubmit: (v) => {
        this.closeOverlay();
        this.generateImage(v);
      },
      onCancel: () => this.closeOverlay(),
    });
    this.showOverlay(dlg);
  }

  stopImage() {
    if (!this.imageBusy) return;
    try {
      this.imageAbort?.abort();
    } catch {
      /* ignore */
    }
    this.notify("Stopping image generation…", "warn", 1500);
  }

  async generateImage(prompt, opts = {}) {
    const text = String(prompt || "").trim();
    if (!text) {
      this.notify("Describe the image you want first.", "info", 2500);
      return;
    }
    if (this.imageBusy) {
      this.notify("An image is still generating — give it a moment.", "warn", 2500);
      return;
    }
    const modelId = images.normalizeImageModel(opts.model || this.cfg.settings.imageModel || "pollinations") || "pollinations";
    if (images.imageModelNeedsKey(modelId)) {
      const key = String(this.keys.cloudflare || "").trim();
      if (!core.cloudflareImageUrl(modelId, key)) {
        this.notify("Cloudflare image models need your account_id:token key in API keys.", "error", 6000);
        return;
      }
    }
    const ratioKey = images.imageRatioFor(opts.ratio || this.cfg.settings.imageRatio || "square");
    const dims = images.imageDims(modelId, ratioKey);
    const chat = this.currentChat(true);
    if (!chat) return;
    this.noteChatActivity();
    if (chat.title === "New chat" || chat.title === "Secret chat") {
      chat.title = text.slice(0, 48) || "Image";
    }
    const ts = Date.now();
    chat.messages.push({ role: "user", content: text, ts });
    const assistant = {
      role: "assistant",
      content: "",
      image: true,
      pending: true,
      imagePrompt: text,
      imageModel: modelId,
      imageModelLabel: images.imageModelLabel(modelId),
      imageRatio: ratioKey,
      imageWidth: dims.w,
      imageHeight: dims.h,
      ts: ts + 1,
    };
    chat.messages.push(assistant);
    this.sessionTurns += 1;
    chat.updated = ts;
    this.saveChats();
    this.rebuildTranscript();
    this.scrollView.scrollToEnd?.();
    this.imageBusy = true;
    const abort = new AbortController();
    this.imageAbort = abort;
    this.setStatus(`Generating image with ${images.imageModelLabel(modelId)}…`, "info", 0);
    try {
      const res = await images.generateImage({
        model: modelId,
        prompt: text,
        ratio: ratioKey,
        keys: this.keys,
        signal: abort.signal,
        hfToken: store.envHfToken(),
      });
      delete assistant.pending;
      assistant.imageMime = res.mime;
      if (chat.secret) {
        assistant.imageDataBase64 = res.buffer.toString("base64");
      } else {
        assistant.imagePath = store.saveGeneratedImage(res.buffer, res.mime, text);
      }
      chat.updated = Date.now();
      this.saveChats();
      this.setStatus("", "info", 0);
      if (chat.secret) this.notify("Image generated in memory (temporary chat — not saved).", "ok", 5000);
      else {
        const hint = store.imageStorageHint();
        this.notify(`Image saved to ${assistant.imagePath}${hint ? ` — ${hint}` : ""}`, "ok", 5000);
      }
    } catch (err) {
      delete assistant.pending;
      const stopped = abort.signal.aborted;
      assistant.failed = true;
      assistant.failMsg = stopped ? "Image generation stopped." : String((err && err.message) || err);
      assistant.failKind = stopped ? "stop" : "http";
      chat.updated = Date.now();
      this.saveChats();
      this.setStatus("", "info", 0);
      this.notify(stopped ? "Image generation stopped." : "Image generation failed.", stopped ? "warn" : "error", 4000);
    } finally {
      if (this.imageAbort === abort) this.imageAbort = null;
      this.imageBusy = false;
      this.rebuildTranscript();
      this.scrollView.scrollToEnd?.();
      this.refreshAll();
    }
  }

  // ── prompt library ──────────────────────────────────────────────────────
  savedPrompts() {
    return Array.isArray(this.cfg.prompts) ? this.cfg.prompts : [];
  }
  findPrompt(name) {
    const q = String(name || "").trim().toLowerCase();
    if (!q) return null;
    return this.savedPrompts().find((p) => p.title.toLowerCase() === q) ||
      this.savedPrompts().find((p) => p.title.toLowerCase().startsWith(q)) || null;
  }
  promptCommand(rest) {
    const arg = String(rest || "").trim();
    if (!arg) {
      this.openPromptPicker();
      return;
    }
    const save = arg.match(/^save(?:\s+([\s\S]+))?$/i);
    if (save) {
      this.savePrompt(save[1] || "");
      return;
    }
    const rm = arg.match(/^(?:rm|del|delete)\s+([\s\S]+)$/i);
    if (rm) {
      this.deletePrompt(rm[1]);
      return;
    }
    const hit = this.findPrompt(arg);
    if (hit) {
      this.editor.setText(hit.text);
      this.notify(`Prompt loaded: ${hit.title}`, "ok", 1800);
      return;
    }
    this.notify(
      `No saved prompt "${arg}". /prompt save <name> saves the composer text; /prompts lists them.`,
      "warn",
      5000
    );
  }
  savePrompt(name) {
    const text = String(this.editor.getText() || "").trim();
    if (!text) {
      this.notify("Type the prompt in the composer first, then save it.", "warn", 3000);
      return false;
    }
    const prompts = this.savedPrompts().slice();
    const dup = prompts.find((p) => p.text === text);
    if (dup) {
      this.notify(`Already saved as "${dup.title}".`, "info", 2500);
      return false;
    }
    const title =
      String(name || "").replace(/\s+/g, " ").trim().slice(0, 80) ||
      text.replace(/\s+/g, " ").slice(0, 40);
    prompts.unshift({ title, text });
    this.cfg.prompts = prompts.slice(0, store.PROMPT_CAP || 50);
    store.saveConfig(this.cfg);
    this.notify(`Saved prompt: ${title}`, "ok", 2000);
    return true;
  }
  deletePrompt(name) {
    const hit = this.findPrompt(name);
    if (!hit) {
      this.notify(`No saved prompt "${name}".`, "warn", 2500);
      return false;
    }
    this.cfg.prompts = this.savedPrompts().filter((p) => p !== hit);
    store.saveConfig(this.cfg);
    this.notify(`Deleted prompt: ${hit.title}`, "ok", 2000);
    return true;
  }
  promptSaveName() {
    if (!String(this.editor.getText() || "").trim()) {
      this.notify("Type a prompt in the composer first.", "info", 2200);
      return;
    }
    if (this.tui.hasOverlay()) return;
    const dlg = new InputDialog({
      title: "Save prompt as",
      placeholder: "Prompt name",
      hint: "Enter save · Esc cancel",
      onSubmit: (v) => {
        this.closeOverlay();
        this.savePrompt(v);
      },
      onCancel: () => this.closeOverlay(),
    });
    this.showOverlay(dlg);
  }
  openPromptPicker() {
    if (this.tui.hasOverlay()) return;
    const prompts = this.savedPrompts();
    if (!prompts.length) {
      this.notify("No saved prompts yet. Type a prompt, then /prompt save <name>.", "info", 4000);
      return;
    }
    const picker = new SearchPicker({
      title: "Prompt library — type to filter",
      hint: "↑↓ choose · Enter load into composer · Esc cancel",
      getItems: (q) => {
        const needle = String(q || "").trim().toLowerCase();
        return prompts
          .map((p, i) => ({ p, i }))
          .filter(({ p }) => !needle || `${p.title}\n${p.text}`.toLowerCase().includes(needle))
          .map(({ p, i }) => ({
            value: String(i),
            label: p.title,
            description: p.text.replace(/\s+/g, " ").slice(0, 70),
          }));
      },
      maxVisible: this.maxListRows(),
      onSelect: (item) => {
        const p = prompts[Number(item.value)];
        this.closeOverlay();
        if (p) {
          this.editor.setText(p.text);
          this.notify(`Prompt loaded: ${p.title}`, "ok", 1800);
        }
      },
      onCancel: () => this.closeOverlay(),
    });
    this.showOverlay(picker);
  }

  // ── Mini Apps library ──────────────────────────────────────────────────
  savedMiniApps() {
    return Array.isArray(this.cfg.miniapps) ? this.cfg.miniapps : [];
  }
  findMiniApp(name) {
    const q = String(name || "").trim().toLowerCase();
    if (!q) return null;
    if (/^\d+$/.test(q)) return this.savedMiniApps()[Number(q) - 1] || null;
    return this.savedMiniApps().find((a) => a.title.toLowerCase() === q) ||
      this.savedMiniApps().find((a) => a.title.toLowerCase().startsWith(q)) || null;
  }
  miniAppsCommand(rest) {
    const arg = String(rest || "").trim();
    if (!arg || arg.toLowerCase() === "list") {
      this.openMiniAppsPicker();
      return;
    }
    const m = arg.match(/^(open|copy|rm|del|delete|export)\s+([\s\S]+)$/i);
    if (!m) {
      this.notify("Usage: /apps | /apps open <n|name> | /apps copy <n|name> | /apps rm <n|name>", "info", 5000);
      return;
    }
    const act = m[1].toLowerCase();
    const app = this.findMiniApp(m[2].trim());
    if (!app) {
      this.notify(`No saved Mini App "${m[2]}". /apps lists them.`, "warn", 3000);
      return;
    }
    if (act === "open") {
      this.openMiniAppExternally(app);
    } else if (act === "copy") {
      if (copyTextToClipboard(app.code)) this.notify(`Copied ${app.title} HTML.`, "ok", 2000);
      else this.notify("Clipboard helper not found — use /apps export.", "warn", 3000);
    } else if (act === "export") {
      const file = this.miniAppFile(app);
      this.notify(`Saved Mini App: ${file}`, "ok", 4000);
    } else {
      this.cfg.miniapps = this.savedMiniApps().filter((a) => a !== app);
      store.saveConfig(this.cfg);
      this.notify(`Deleted Mini App: ${app.title}`, "ok", 2000);
    }
  }
  miniAppFile(app) {
    const dir = path.join(store.dataDir(), "miniapps");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${app.id}.html`);
    fs.writeFileSync(file, app.code, "utf8");
    return file;
  }
  openMiniAppExternally(app) {
    const file = this.miniAppFile(app);
    for (const cmd of ["termux-open", "xdg-open", "open"]) {
      const res = spawnSync(cmd, [file], { stdio: "ignore" });
      if (!res || (res.error && res.error.code === "ENOENT")) continue;
      this.notify(`Opening ${app.title} in your browser…`, "ok", 2500);
      return file;
    }
    this.notify(`Saved Mini App to ${file} — open it in a browser.`, "warn", 5000);
    return file;
  }
  openMiniAppsPicker() {
    if (this.tui.hasOverlay()) return;
    const apps = this.savedMiniApps();
    if (!apps.length) {
      this.notify("No saved Mini Apps yet. Ask for a single-file HTML app; it is saved automatically.", "info", 4000);
      return;
    }
    const picker = new SearchPicker({
      title: "Mini Apps — type to filter",
      hint: "↑↓ choose · Enter open in browser · Esc cancel",
      getItems: (q) => {
        const needle = String(q || "").trim().toLowerCase();
        return apps
          .map((a, i) => ({ a, i }))
          .filter(({ a }) => !needle || `${a.title}\n${a.code}`.toLowerCase().includes(needle))
          .map(({ a, i }) => ({
            value: String(i),
            label: `${a.title}  v${a.version}`,
            description: `${a.code.split("\n").length} lines · ${Math.ceil(a.code.length / 1024)} KB`,
          }));
      },
      maxVisible: this.maxListRows(),
      onSelect: (item) => {
        const app = apps[Number(item.value)];
        this.closeOverlay();
        if (app) this.openMiniAppExternally(app);
      },
      onCancel: () => this.closeOverlay(),
    });
    this.showOverlay(picker);
  }

  promptRename() {
    const chat = this.currentChat(false);
    if (!chat) return;
    const dlg = new InputDialog({
      title: "Rename chat",
      initial: chat.title,
      onSubmit: (v) => {
        this.closeOverlay();
        this.renameChat(v);
      },
      onCancel: () => this.closeOverlay(),
    });
    this.showOverlay(dlg);
  }

  promptImport() {
    const dlg = new InputDialog({
      title: "Import chat JSON (FreeChat export)",
      placeholder: "/path/to/chats.json",
      hint: "Enter import · Esc cancel",
      onSubmit: (v) => {
        this.closeOverlay();
        this.importChatFile(v);
      },
      onCancel: () => this.closeOverlay(),
    });
    this.showOverlay(dlg);
  }

  exportChat(format, target) {
    const chat = this.currentChat(false);
    if (!chat) return;
    let content;
    let ext;
    if (format === "md") {
      content = core.exportMarkdown(chat);
      ext = ".md";
    } else if (format === "txt") {
      content = core.exportText(chat);
      ext = ".txt";
    } else {
      content = JSON.stringify(exportChatJson(chat), null, 2);
      ext = ".json";
    }
    const file = target ? path.resolve(expandHome(target)) : path.join(process.cwd(), slugify(chat.title) + ext);
    try {
      fs.writeFileSync(file, content);
      this.notify(`Exported to ${file}`, "ok", 8000);
    } catch (err) {
      this.notify(`Export failed: ${err && err.message ? err.message : err}`, "error", 6000);
    }
  }

  importChatFile(fileArg) {
    const file = expandHome(fileArg);
    if (!file) {
      this.notify("Usage: /import <path>", "warn");
      return;
    }
    let raw;
    try {
      raw = fs.readFileSync(path.resolve(file), "utf8");
    } catch (err) {
      this.notify(`Could not read ${file}: ${err && err.message ? err.message : err}`, "error");
      return;
    }
    const { chats, error } = core.parseChatImport(raw);
    if (error) {
      this.notify(`Import failed: ${error}`, "error", 6000);
      return;
    }
    if (!chats.length) {
      this.notify("No chats found in that file.", "error");
      return;
    }
    this.chats.unshift(...chats);
    this.activeId = chats[0].id;
    this.saveChats();
    this.rebuildTranscript();
    this.editor.setText("");
    this.refreshAll();
    this.notify(`Imported ${chats.length} chat(s).`, "ok", 4000);
  }

  // ── theme / reasoning toggles ───────────────────────────────────────────

  setTheme(name) {
    if (!THEME_NAMES.includes(name)) return;
    applyTheme(name);
    this.cfg.settings.theme = name;
    store.saveConfig(this.cfg);
    this.invalidateAll();
    this.notify(`Theme: ${name}`, "info", 1800);
  }

  // ── timed themes ────────────────────────────────────────────────────────
  _isThemeName(t) {
    return THEME_NAMES.includes(t);
  }

  // Apply the schedule's theme for "now". force=true always applies (boot /
  // after a save); otherwise it applies only when the active band changed, so
  // a manual theme pick survives until the next time boundary.
  _applyTimedTheme(force = false) {
    const tt = this.cfg.settings.timedThemes;
    if (!tt || !tt.enabled) return;
    const now = new Date();
    const theme = timed.resolveTheme(tt.bands, now, (x) => this._isThemeName(x));
    const key = timed.activeBandKey(tt.bands, now);
    if (theme && (force || key !== this._timedLastKey)) {
      this._timedLastKey = key;
      applyTheme(theme);
      this.invalidateAll();
    }
  }

  // Boot-time apply: restyle before the first paint, so no invalidate needed.
  _applyTimedBoot() {
    const tt = this.cfg.settings.timedThemes;
    if (!tt || !tt.enabled) return;
    const now = new Date();
    const theme = timed.resolveTheme(tt.bands, now, (x) => this._isThemeName(x));
    if (theme) {
      this._timedLastKey = timed.activeBandKey(tt.bands, now);
      applyTheme(theme);
    }
  }

  _startTimedTicker() {
    if (this._timedTicker) return;
    // 60s is ample for an hour-granular schedule; unref so headless tests exit.
    const h = setInterval(() => this._applyTimedTheme(false), 60000);
    if (h && typeof h.unref === "function") h.unref();
    this._timedTicker = h;
  }

  // Settings → Timed themes: a live-preview schedule editor. Saving persists +
  // (re)applies the schedule; disabling reverts to the manual theme; cancelling
  // restores whatever was showing when the editor opened.
  timedThemeEditor(done) {
    const original = this.cfg.settings.theme;
    const tt = this.cfg.settings.timedThemes || { enabled: false, bands: [], clock: "24h" };
    return new TimedThemeEditor({
      bands: tt.bands,
      enabled: tt.enabled,
      clock: tt.clock,
      themeNames: THEME_NAMES,
      onPreview: (sched) => {
        const t = timed.resolveTheme(sched.bands, new Date(), (x) => this._isThemeName(x));
        if (t) {
          applyTheme(t);
          this.invalidateAll();
        }
      },
      onSave: (sched) => {
        this.cfg.settings.timedThemes = {
          enabled: !!sched.enabled,
          bands: timed.normalizeBands(sched.bands, (x) => this._isThemeName(x)),
          clock: timed.normalizeClock(sched.clock),
        };
        store.saveConfig(this.cfg);
        this._timedLastKey = "";
        if (this.cfg.settings.timedThemes.enabled) this._applyTimedTheme(true);
        else {
          applyTheme(original);
          this.invalidateAll();
        }
        done();
      },
      onCancel: () => {
        applyTheme(original);
        this.invalidateAll();
        done();
      },
    });
  }

  // A theme chooser with LIVE PREVIEW: arrowing through the list re-themes the
  // whole UI (and the picker itself) so you see each theme before committing.
  // Enter applies + saves; Esc reverts to the theme you started on. Used both
  // as a standalone overlay (Ctrl+T) and as the Settings → Theme submenu.
  themePickerComponent({ onPick, onCancel }) {
    const original = this.cfg.settings.theme;
    const items = THEME_NAMES.map((t) => ({
      value: t,
      label: t,
      description: t === original ? "current" : "",
    }));
    const picker = new SearchPicker({
      title: "Theme — live preview",
      hint: "↑↓ preview · Enter apply · Esc cancel",
      getItems: (q) => {
        const n = q.trim().toLowerCase();
        return n ? items.filter((i) => i.value.includes(n)) : items;
      },
      maxVisible: Math.min(THEME_NAMES.length, this.maxListRows()),
      onHighlight: (item) => {
        if (!item || !THEME_NAMES.includes(item.value)) return;
        applyTheme(item.value); // preview only; saved on Enter
        picker.invalidate();
        this.invalidateAll();
      },
      onSelect: (item) => onPick?.(item.value),
      onCancel: () => {
        applyTheme(original); // undo the preview
        picker.invalidate();
        this.invalidateAll();
        onCancel?.();
      },
    });
    picker.list.setSelectedIndex(Math.max(0, THEME_NAMES.indexOf(original)));
    return picker;
  }

  openThemePicker() {
    if (this.tui.hasOverlay()) return;
    this.showOverlay(
      this.themePickerComponent({
        onPick: (name) => {
          this.setTheme(name);
          this.closeOverlay();
        },
        onCancel: () => this.closeOverlay(),
      })
    );
  }

  toggleReasoning() {
    this.cfg.settings.showReasoning = !this.cfg.settings.showReasoning;
    store.saveConfig(this.cfg);
    for (const v of this.views.values()) v.setShowReasoning(this.cfg.settings.showReasoning);
    this.refreshAll();
    this.notify(`Reasoning display: ${this.cfg.settings.showReasoning ? "on" : "off"}`, "info", 1800);
  }

  applyIcons(on) {
    this.cfg.settings.icons = on !== false;
    setIcons(this.cfg.settings.icons);
    store.saveConfig(this.cfg);
    this.invalidateAll();
    this.notify(`Icons: ${this.cfg.settings.icons ? "on" : "off"}`, "info", 1800);
  }

  applyPowerline(on) {
    this.cfg.settings.powerline = on !== false;
    setPowerline(this.cfg.settings.powerline);
    store.saveConfig(this.cfg);
    this.invalidateAll();
    this.notify(`Powerline glyphs: ${this.cfg.settings.powerline ? "on" : "off"}`, "info", 1800);
  }

  applyPowerlineStyle(style) {
    const next = String(style || "").toLowerCase();
    if (!POWERLINE_STYLE_NAMES.includes(next)) return false;
    this.cfg.settings.powerlineStyle = next;
    this.cfg.settings.powerline = true;
    setPowerline(true);
    setPowerlineStyle(next);
    store.saveConfig(this.cfg);
    this.invalidateAll();
    this.notify(`Powerline style: ${next}`, "info", 1800);
    return true;
  }

  applyPowerlineCap(cap) {
    const next = String(cap || "").toLowerCase();
    if (!POWERLINE_CAP_NAMES.includes(next)) return false;
    this.cfg.settings.powerlineCap = next;
    this.cfg.settings.powerline = true;
    setPowerline(true);
    setPowerlineCap(next);
    store.saveConfig(this.cfg);
    this.invalidateAll();
    this.notify(`Powerline cap: ${next}`, "info", 1800);
    return true;
  }

  applyYolo(on) {
    this.cfg.settings.yolo = on === true || on === "on";
    store.saveConfig(this.cfg);
    this.invalidateAll();
    this.notify(
      this.cfg.settings.yolo ? "YOLO mode ON: commands run without confirmation." : "YOLO mode off.",
      this.cfg.settings.yolo ? "warn" : "info",
      this.cfg.settings.yolo ? 5000 : 1800
    );
  }

  applyAutoRouteModel(on) {
    this.cfg.settings.autoRouteModel = on === true || on === "on";
    store.saveConfig(this.cfg);
    this.invalidateAll();
    this.notify(
      this.cfg.settings.autoRouteModel ? "Auto-route to model: ON (picks a model when saved one is unavailable)." : "Auto-route to model: OFF (keeps saved model).",
      "info",
      3000
    );
  }

  // ── send pipeline ───────────────────────────────────────────────────────

  checkSendReady(files) {
    const gw = core.GATEWAYS[this.gateway];
    if (!gw) {
      this.notify("Pick a model first (Ctrl+K).", "error");
      return false;
    }
    if (core.needsKey(gw, this.keys[gw.id])) {
      this.notify(
        gw.keylessCatalog
          ? `${gw.name} models list without a key, but sending needs yours.`
          : `${gw.name} needs your API key first.`,
        "error",
        6000
      );
      this.promptKey(gw);
      return false;
    }
    const meta = this.currentModelMeta();
    if (!meta) {
      this.notify("No model available yet — wait for the catalog or /refresh.", "error");
      return false;
    }
    if ((files || []).some((f) => f.kind === "image") && !(meta.caps || []).includes("vision")) {
      this.notify(
        `"${meta.label || this.model}" can't see images — pick a vision model or /detach.`,
        "error",
        6000
      );
      return false;
    }
    return true;
  }

  failoverCandidates(filesWanted) {
    const wantVision = (filesWanted || []).some((f) => f.kind === "image");
    const eligible = (m) => {
      if (wantVision && !(m.caps || []).includes("vision")) return false;
      const gw = core.GATEWAYS[m.gate];
      if (!gw) return false;
      if (core.needsKey(gw, this.keys[gw.id])) return false;
      return true;
    };
    const score = (m) => catalog.scoreModel(m);
    const pool = this.visibleModels().filter(
      (m) => !(m.gate === this.gateway && m.id === this.model) && eligible(m)
    );
    const sameIdOther = pool.filter(
      (m) =>
        m.gate !== this.gateway &&
        (m.id === this.model || m.id.replace(/:free$/, "") === this.model.replace(/:free$/, ""))
    );
    const otherGw = pool.filter((m) => m.gate !== this.gateway && !sameIdOther.includes(m));
    const sameGw = pool.filter((m) => m.gate === this.gateway);
    const byScore = (a, b) => score(b) - score(a) || (b.ctx || 0) - (a.ctx || 0);
    otherGw.sort(byScore);
    sameGw.sort(byScore);
    const ordered = [...sameIdOther, ...otherGw, ...sameGw];
    if (this._failoverKind === "context") {
      const curCtx =
        (this.models.find((m) => m.id === this.model && m.gate === this.gateway) || {}).ctx || 0;
      ordered.sort(
        (a, b) => ((b.ctx || 0) > curCtx) - ((a.ctx || 0) > curCtx) || byScore(a, b)
      );
    }
    return ordered.slice(0, 3);
  }

  noteChatActivity(now = Date.now()) {
    if (!this.breakSessionStart) {
      this.breakSessionStart = now;
      this.breakNextAt = now + BREAK_REMINDER_MS;
    }
  }

  checkBreakReminder(now = Date.now()) {
    if (this.cfg.settings.breakReminder === false) return false;
    if (this._breakOpen || this.overlayHandle || !this.breakSessionStart) return false;
    if (now < this.breakNextAt) return false;
    this._breakOpen = true;
    const finish = (takeBreak) => {
      this._breakOpen = false;
      this.breakNextAt = Date.now() + BREAK_REMINDER_MS;
      this.closeOverlay();
      if (takeBreak) this.notify("Take a break — I'll be here when you're back.", "info", 4000);
      this.tui.requestRender();
    };
    this.showOverlay(
      new BreakReminderDialog({ onKeep: () => finish(false), onBreak: () => finish(true) })
    );
    return true;
  }

  async send(text, presetFiles) {
    const chat = this.currentChat(true);
    if (this.streams.has(chat.id)) return;
    const content = String(text ?? "").trim();
    const files = presetFiles ? presetFiles.slice() : this.pendingFiles.slice();
    if (!content && !files.length) return;
    this.noteChatActivity();
    const draftOwner = chat.id;

    if (!this.checkSendReady(files)) return;

    if (chat.title === "New chat" || chat.title === "Secret chat") {
      chat.title = content.slice(0, 48) || "Attachment";
    }

    chat.messages.push({
      role: "user",
      content,
      attachments: files.map((f) => ({
        name: f.name,
        kind: f.kind,
        dataUrl: f.dataUrl,
        thumbDataUrl: f.thumbDataUrl,
        text: f.text,
      })),
      ts: Date.now(),
    });
    this.sessionTurns += 1;
    chat.model = this.model;
    chat.updated = Date.now();
    this.pendingFiles = [];
    this.editor.setText("");
    delete this.drafts[draftOwner];
    this.flushDrafts();
    this.saveChats();

    const assistant = {
      role: "assistant",
      content: "",
      reasoning: "",
      reasoningMs: 0,
      ts: Date.now(),
      modelLabel: `${this.gateway}/${this.model}`,
      streaming: true,
    };
    chat.messages.push(assistant);
    const abort = new AbortController();
    this.streams.set(chat.id, { abort, start: Date.now() });
    this.syncStreamState();
    this.rebuildTranscript();
    const view = this.views.get(assistant);
    const refreshView = () => {
      if (this.activeId !== chat.id) return;
      (this.views.get(assistant) || view)?.refresh();
    };
    this.scrollView.scrollToEnd?.();
    this.refreshAll();

    const thinkT0 = Date.now();
    let dirty = false;
    let dirtyTimer = 0;
    const flush = () => {
      dirty = false;
      refreshView();
      this.refreshAll();
    };
    const markDirty = () => {
      if (dirty) return;
      dirty = true;
      dirtyTimer = setTimeout(flush, 70);
    };

    const gateway = core.GATEWAYS[this.gateway];
    try {
      let ghTools = [];
      let wfTools = [];
      try {
        ghTools = await githubMcp.ghTools();
        const st = githubMcp.ghStatus();
        if (ghTools.length === 0 && st.state === "error") {
          this.notify("GitHub MCP: " + st.detail, "warn", 8000);
        }
      } catch {
        /* tools are optional */
      }
      try {
        wfTools = await wolframMcp.wfTools();
      } catch {
        /* tools are optional */
      }
      const tools = [...core.TOOLS, SUBAGENT_TOOL, ...ghTools, ...wfTools];

      let modelId = this.model;
      let attemptGw = gateway;
      let attemptMeta = this.currentModelMeta();
      let failoverTried = 0;
      let out;
      for (;;) {
        const reqMessages = [
          {
            role: "system",
            content: core.composeSystem([
              this.cfg.settings.humanMode !== false ? core.humanModePrompt() : "",
              core.personaPrompt(this.cfg.settings.persona),
              this.cfg.settings.customInstructions,
              chat.custom || "",
            ]),
          },
          ...chatApi.buildMessages(
            chat.messages.filter((m) => m !== assistant && !m.failed),
            []
          ),
        ];
        assistant.modelLabel = `${attemptGw.id}/${modelId}`;
        const liveView = this.activeId === chat.id ? (this.views.get(assistant) || view) : null;
        liveView?.setModelLabel(assistant.modelLabel);
        liveView?.refresh();
        try {
          out = await chatApi.streamChat({
            gateway: attemptGw,
            model: modelId,
            modelMeta: attemptMeta,
            apiKey: this.keys[attemptGw.id] || "",
            messages: reqMessages,
            tools,
            toolRunner: (name, args) => this.runToolWithSubagents(name, args, {
              gateway: attemptGw,
              model: modelId,
              modelMeta: attemptMeta,
            }),
            effort: this.effort || undefined,
            maxTokens: this.cfg.settings.maxTokens,
            generation: this.cfg.settings.generation,
            signal: abort.signal,
            onReasoning: (chunk) => {
              assistant.reasoning += chunk;
              if (!assistant.reasoningMs) assistant.reasoningMs = Date.now() - thinkT0;
              markDirty();
            },
            onToken: (tok) => {
              assistant.content += tok;
              if (assistant.reasoning && !assistant.reasoningMs) {
                assistant.reasoningMs = Date.now() - thinkT0;
              }
              markDirty();
            },
            onTool: (name, args) => {
              this.setStatus(name === "run_command" ? `Run: ${String((args && args.command) || "").slice(0, 80)}…` : `Using ${name}…`, "info", 0);
            },
          });
          break;
        } catch (err) {
          const kind = err && err.kind;
          this._failoverKind = kind;
          const canFailover =
            this.cfg.settings.autoRouteModel !== false &&
            !(err && err.name === "AbortError") &&
            FAILOVER_KINDS.has(kind) &&
            !abort.signal.aborted &&
            failoverTried < 2;
          if (!canFailover) throw err;
          const cands = this.failoverCandidates(files);
          const next = cands[failoverTried];
          failoverTried += 1;
          if (!next) throw err;
          attemptGw = core.GATEWAYS[next.gate];
          modelId = next.id;
          attemptMeta = next;
          assistant.content = "";
          assistant.reasoning = "";
          assistant.reasoningMs = 0;
          refreshView();
          this.notify(
            `${gateway.name} failed (${kind || "error"}) — retrying on ${next.gate}/${next.id}`,
            "warn",
            4000
          );
          continue;
        }
      }

      if (out) {
        assistant.content = out.text || assistant.content;
        if (out.reasoning) assistant.reasoning = out.reasoning;
        if (out.reasoningMs) assistant.reasoningMs = out.reasoningMs;
        if (Array.isArray(out.sources) && out.sources.length) assistant.sources = out.sources;
        if (out.model && attemptGw.id === this.gateway && out.model !== modelId) {
          chat.servedBy = out.model;
        } else if (attemptGw.id !== this.gateway) {
          chat.servedBy = `${attemptGw.id}/${modelId}`;
        }
      }
      delete assistant.streaming;
      const savedApps = store.saveMiniAppsFromText(this.cfg, assistant.content || "");
      this.saveChats();
      this.notify(
        savedApps.length ? `Reply complete · Mini App saved: ${savedApps[0].title} (/apps)` : "Reply complete.",
        savedApps.length ? "ok" : "info",
        savedApps.length ? 4000 : 1500
      );
    } catch (err) {
      delete assistant.streaming;
      if (err && err.name === "AbortError") {
        if (assistant.content || assistant.reasoning) {
          assistant.stopped = true;
        } else {
          const i = chat.messages.indexOf(assistant);
          if (i >= 0) chat.messages.splice(i, 1);
          this.removeView(assistant);
        }
        this.notify("Stopped.", "warn", 2000);
      } else {
        const msg = err instanceof chatApi.ChatError ? err.message : String((err && err.message) || err);
        if (assistant.content || assistant.reasoning) {
          assistant.interrupted = true;
        } else {
          assistant.failed = true;
          assistant.failMsg = msg;
          assistant.failKind = (err && err.kind) || "http";
        }
        this.saveChats();
        this.notify("Reply failed.", "error", 4000);
      }
      this.saveChats();
    } finally {
      clearTimeout(dirtyTimer);
      this.streams.delete(chat.id);
      this.syncStreamState();
      refreshView();
      this.rebuildTranscript();
      this.scrollView.scrollToEnd?.();
      this.refreshAll();
    }
  }

  // ── sub-agents ──────────────────────────────────────────────────────────
  async runToolWithSubagents(name, args, opts = {}) {
    if (name === "subagent") return this.runSubagent(args && args.task, opts);
    return core.runTool(name, args);
  }
  async runSubagent(task, opts = {}) {
    const prompt = String(task || "").trim();
    if (!prompt) return { error: "The subagent task is empty." };
    const gw = opts.gateway || core.GATEWAYS[this.gateway];
    const model = opts.model || this.model;
    if (!gw || !model) return { error: "No model is available for the sub-agent." };
    let text = "";
    try {
      const out = await chatApi.streamChat({
        gateway: gw,
        model,
        modelMeta: opts.modelMeta || this.currentModelMeta(),
        apiKey: this.keys[gw.id] || "",
        messages: [
          {
            role: "system",
            content:
              "You are a focused sub-agent working for the main assistant. Use the available tools when needed, stay on the task, and finish with a concise factual summary. Do not ask follow-up questions.",
          },
          { role: "user", content: prompt },
        ],
        tools: core.TOOLS,
        useTools: true,
        maxTokens: 1200,
        generation: this.cfg.settings.generation,
        signal: this.abort ? this.abort.signal : undefined,
        onToken: (tok) => {
          text += tok;
        },
      });
      const result = String((out && out.text) || text || "").trim();
      if (!result) return { error: "The sub-agent returned no text." };
      return { task: prompt.slice(0, 240), result: result.slice(0, 8000), agent: "research" };
    } catch (err) {
      return { error: `Sub-agent failed: ${String((err && err.message) || err)}` };
    }
  }

  stopStream() {
    const live = this.streams.get(this.activeId);
    if (!live) return;
    try {
      live.abort.abort();
    } catch {
      /* ignore */
    }
    this.notify("Stopping…", "warn", 1200);
  }

  copyMessage(arg = "") {
    const chat = this.currentChat(false);
    const msg = selectMessageForCopy(chat ? chat.messages : [], arg);
    if (!msg) {
      this.notify("Nothing to copy — /copy [last|user|N].", "warn", 3500);
      return;
    }
    const text = String(msg.content || "").trim();
    if (!text) {
      this.notify("That message has no text to copy.", "warn", 2500);
      return;
    }
    if (copyTextToClipboard(text)) {
      this.notify(`Copied ${msg.role === "user" ? "your message" : "the reply"} (${text.length} chars).`, "ok", 2500);
    } else {
      this.notify("No clipboard helper found (termux-clipboard-set / pbcopy / wl-copy / xclip).", "err", 5000);
    }
  }

  regenerateLast() {
    if (this.streaming) return;
    const chat = this.currentChat(false);
    if (!chat) return;
    const idx = chat.messages.map((m) => m.role).lastIndexOf("assistant");
    if (idx < 0) {
      this.notify("Nothing to regenerate yet.", "info", 1500);
      return;
    }
    const lastUser = chat.messages.slice(0, idx).filter((x) => x.role === "user").pop();
    if (
      !lastUser ||
      (!String(lastUser.content || "").trim() && !(lastUser.attachments || []).length)
    ) {
      this.notify("Nothing to regenerate from.", "info", 1500);
      return;
    }
    if (!this.checkSendReady(lastUser.attachments || [])) return;
    chat.messages = chat.messages.slice(0, idx);
    chat.messages.pop(); // send() re-adds the user turn
    this.saveChats();
    this.rebuildTranscript();
    this.send(lastUser.content, lastUser.attachments || []);
  }

  editLast() {
    if (this.streaming) return;
    const chat = this.currentChat(false);
    if (!chat) return;
    const idx = chat.messages.map((m) => m.role).lastIndexOf("user");
    if (idx < 0) {
      this.notify("No user message to edit.", "info", 1500);
      return;
    }
    const m = chat.messages[idx];
    chat.messages = chat.messages.slice(0, idx);
    this.pendingFiles = (m.attachments || []).map((a) => ({ ...a }));
    this.saveChats();
    this.rebuildTranscript();
    this.editor.setText(m.content || "");
    this.tui.setFocus(this.editor);
    this.notify("Editing last message — press Enter to resend.", "info", 3000);
  }

  deleteLast() {
    if (this.streaming) return;
    const chat = this.currentChat(false);
    if (!chat || !chat.messages.length) return;
    const idx = chat.messages.map((m) => m.role).lastIndexOf("user");
    const from = idx >= 0 ? idx : chat.messages.length - 1;
    const removed = chat.messages.splice(from);
    this.lastDeleted = { chat, index: from, messages: removed };
    this.saveChats();
    this.rebuildTranscript();
    this.refreshAll();
    this.notify(`Deleted ${removed.length} message(s). Use /undo or the palette to restore.`, "warn", 4000);
  }

  // ── boot ────────────────────────────────────────────────────────────────

  start() {
    this.tui.start();
    this.tui.setFocus(this.editor);
    this.rebuildTranscript();
    const chat = this.currentChat(false);
    this.editor.setText((chat && this.drafts[chat.id]) || "");
    this.refreshAll();
    this.loadModels(false).catch(() => {});
  }
}

// JSON shape written by single-chat export (matches the web export menu).
export function exportChatJson(chat) {
  return {
    title: chat.title,
    messages: (chat.messages || []).map((m) => {
      const out = { role: m.role, content: m.content || "" };
      if (typeof m.ts === "number") out.ts = m.ts;
      if (m.stopped === true) out.stopped = true;
      if (m.interrupted === true) out.interrupted = true;
      if (m.failed === true) {
        out.failed = true;
        out.failMsg = m.failMsg;
        out.failKind = m.failKind;
      }
      if (m.reasoning) {
        out.reasoning = m.reasoning;
        if (m.reasoningMs) out.reasoningMs = m.reasoningMs;
      }
      if (Array.isArray(m.sources) && m.sources.length) out.sources = m.sources;
      if (Array.isArray(m.attachments) && m.attachments.length) {
        out.attachments = m.attachments.map((a) => {
          const o = { name: a.name, kind: a.kind };
          if (a.text !== undefined) o.text = a.text;
          if (a.dataUrl) o.dataUrl = a.dataUrl;
          return o;
        });
      }
      return out;
    }),
    custom: chat.custom || "",
    updated: chat.updated || Date.now(),
  };
}
