// pi-tui components for the FreeChat TUI: the transcript message view,
// header/status lines, and the overlay dialogs (search picker, input dialog,
// confirm dialog, multiline dialog, help).

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  Box,
  Container,
  Editor,
  Image,
  Input,
  Markdown,
  SelectList,
  Text,
  getCapabilities,
  getImageDimensions,
  matchesKey,
  setImageTranscoder,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { T, editorTheme, markdownTheme, selectListTheme } from "./theme.js";
import { THEME_NAMES } from "./theme.js";
import * as timed from "./timed-themes.js";
import * as store from "./store.js";

// Reasoning blocks are collapsed after this many visible lines; longer
// blocks show a "...(N more lines)" overflow line, matching Claude Code /
// Cursor / Codex collapsed-thought UX.
const THINK_MAX_LINES = 4;

// Wrap text to `width`, collapsing to at most `maxLines` visible lines with
// Wrap text to `width`, collapsing to at most `maxLines` visible lines.
// When `tail` is true (live streaming thinking), show the LAST maxLines lines
// with a leading overflow indicator so the newest line stays visible — it
// looks like work is happening. When `tail` is false (completed blocks), show
// the FIRST maxLines lines with a trailing overflow count.
function wrapTruncated(text, width, maxLines, tail = false) {
  const lines = wrapTextWithAnsi(String(text).trim(), width);
  if (lines.length <= maxLines) return lines;
  if (tail) return [`…(${lines.length - maxLines} more lines)`].concat(lines.slice(-maxLines));
  return lines.slice(0, maxLines).concat(`…(${lines.length - maxLines} more lines)`);
}

function fmtTime(ts) {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

export function formatThinkMs(ms) {
  if (!ms || ms < 0) return "";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${Math.max(1, s)}s`;
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}

// GFM task lists render as literal "- [ ]" / "- [x]" in the terminal. Swap the
// markers for ballot-box glyphs so they read as checkboxes. Fenced code blocks
// are left untouched (a "[ ]" inside code is code, not a task).
export function transformTaskLists(markdown) {
  const lines = String(markdown ?? "").split("\n");
  let inFence = false;
  return lines
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line;
      return line.replace(/^(\s*[-*+]\s+)\[([ xX])\]\s?/, (_m, pre, mark) =>
        pre + (mark.toLowerCase() === "x" ? "☑ " : "☐ ")
      );
    })
    .join("\n");
}

// Empty-chat onboarding: a friendly orientation plus a few rolled starter
// prompts, so a new (or reopened blank) chat is never an empty void.
// Big figlet wordmark shown on the welcome/new-chat screen (figlet -f small
// FreeChat); Settings -> ASCII banner turns it off. Narrow terminals get the
// text title instead so every line still fits.
export const BANNER = [
  " ___             ___ _         _",
  "| __| _ ___ ___ / __| |_  __ _| |_",
  "| _| '_/ -_) -_) (__| ' \\/ _` |  _|",
  "|_||_| \\___\\___|\\___|_||_\\__,_|\\__|",
];
const BANNER_WIDTH = Math.max(...BANNER.map((l) => l.length));

export class WelcomeView {
  constructor(opts = {}) {
    this.getModelLabel = opts.getModelLabel || (() => "");
    this.getSuggestions = opts.getSuggestions || (() => []);
    this.fresh = opts.fresh !== false;
    this.showBanner = opts.showBanner !== false;
    this.cached = null;
    this.cachedWidth = 0;
  }
  setShowBanner(on) {
    if (on !== this.showBanner) {
      this.showBanner = on;
      this.cached = null;
    }
  }
  invalidate() {
    this.cached = null;
  }
  render(width) {
    if (this.cached && this.cachedWidth === width) return this.cached;
    const model = this.getModelLabel();
    const sugs = this.getSuggestions() || [];
    const rows = [];
    if (this.showBanner) {
      if (width >= BANNER_WIDTH) {
        for (const line of BANNER) rows.push(T.accent(line));
      } else {
        rows.push(T.iconGap("wordmark", T.accent) + T.bold(T.accent("FreeChat TUI")));
      }
      rows.push("");
    }
    if (this.fresh) {
      rows.push(T.ink("A free-model AI chat client in your terminal — no account, no tracking."));
      rows.push("");
      rows.push(model ? T.muted("Your model is ready: ") + T.accent(model) : T.muted("Picking a free model…"));
      rows.push("");
    }
    rows.push(T.bold("Get started"));
    rows.push(T.muted("  Type a message, press Enter to send"));
    rows.push(T.muted("  Ctrl+K model  ·  Ctrl+P commands  ·  Ctrl+O ideas  ·  /help"));
    if (sugs.length) {
      rows.push("");
      rows.push(T.bold("Starter prompts") + T.muted("   Ctrl+O to pick one, or just type"));
      for (const s of sugs) rows.push(T.muted("  · ") + T.ink(s.label));
    }
    const out = rows.map((l) => (visibleWidth(l) > width ? truncateToWidth(l, width) : l));
    this.cached = out;
    this.cachedWidth = width;
    return out;
  }
}

// Expand tabs to tab stops (width 4) before highlighting so code indentation
// survives terminals that render tabs unpredictably.
export function expandTabs(line, size = 4) {
  const s = String(line ?? "");
  if (!s.includes("\t")) return s;
  let out = "";
  let col = 0;
  for (const ch of s) {
    if (ch === "\t") {
      const n = size - (col % size);
      out += " ".repeat(n);
      col += n;
    } else {
      out += ch;
      col += 1;
    }
  }
  return out;
}

// Code-safe markdown: pi-tui's Markdown replaces tabs globally and soft-wraps
// code lines, which mangles indentation. Fenced blocks are split out first and
// rendered directly (tab expansion + truncation, never reflow), while prose
// keeps pi-tui's markdown renderer.
export class RichMarkdown {
  constructor(theme) {
    this.theme = theme;
    this.md = new Markdown("", 1, 0, theme, undefined, { transform: transformTaskLists });
    this.text = "";
    this.cachedText = null;
    this.cachedWidth = 0;
    this.cachedLines = [];
  }
  setText(text) {
    this.text = String(text ?? "");
  }
  invalidate() {
    this.md.invalidate();
    this.cachedText = null;
  }
  render(width) {
    if (this.cachedText === this.text && this.cachedWidth === width) return this.cachedLines;
    const lines = [];
    const src = this.text;
    if (!src || !src.trim()) {
      this.cachedText = this.text;
      this.cachedWidth = width;
      this.cachedLines = [];
      return [];
    }
    const rows = src.split("\n");
    const buf = [];
    const flush = () => {
      const chunk = buf.join("\n").trim();
      buf.length = 0;
      if (!chunk) return;
      this.md.setText(chunk);
      lines.push(...this.md.render(width));
    };
    for (let i = 0; i < rows.length; ) {
      const open = /^\s*(`{3,}|~{3,})\s*([^\s`]*)\s*$/.exec(rows[i]);
      if (!open) {
        buf.push(rows[i]);
        i++;
        continue;
      }
      flush();
      const fenceChar = open[1][0];
      const fenceLen = open[1].length;
      const closeRe = new RegExp("^\\s*" + (fenceChar === "`" ? "`" : "~") + "{" + fenceLen + ",}\\s*$");
      const lang = (open[2] || "").trim();
      const code = [];
      i++;
      while (i < rows.length && !closeRe.test(rows[i])) {
        code.push(rows[i]);
        i++;
      }
      if (i < rows.length) i++;
      lines.push(...this.renderCode(code, lang, width));
      lines.push("");
    }
    flush();
    this.cachedText = this.text;
    this.cachedWidth = width;
    this.cachedLines = lines;
    return lines;
  }
  renderCode(codeRows, lang, width) {
    const theme = this.theme;
    const indent = theme.codeBlockIndent ?? "  ";
    const expanded = codeRows.map((line) => expandTabs(line));
    const styled = theme.highlightCode
      ? theme.highlightCode(expanded.join("\n"), lang)
      : expanded.map((line) => theme.codeBlock(line));
    const out = [truncateToWidth(theme.codeBlockBorder("```" + lang), width)];
    for (const line of styled) out.push(truncateToWidth(indent + line, width));
    out.push(truncateToWidth(theme.codeBlockBorder("```"), width));
    return out;
  }
}

function commandAvailable(name) {
  try {
    const r = spawnSync(name, ["--version"], { stdio: "ignore", timeout: 2000 });
    return !r.error && r.status === 0;
  } catch {
    return false;
  }
}

let transcoderReady = false;
let imageMagickBin = "";
function findImageMagick() {
  if (imageMagickBin) return imageMagickBin;
  if (commandAvailable("magick")) imageMagickBin = "magick";
  else if (commandAvailable("convert")) imageMagickBin = "convert";
  return imageMagickBin;
}

function ensureImageTranscoder() {
  if (transcoderReady) return;
  transcoderReady = true;
  const bin = findImageMagick();
  if (!bin) return;
  setImageTranscoder((base64, mime) => {
    try {
      const input = Buffer.from(base64, "base64");
      const fmt = mime === "image/jpeg" ? "jpeg" : mime === "image/webp" ? "webp" : mime === "image/gif" ? "gif" : "";
      const src = fmt ? `${fmt}:-` : "-";
      const r = spawnSync(bin, [src, "png:-"], { input, maxBuffer: 64 * 1024 * 1024 });
      if (r.status === 0 && r.stdout && r.stdout.length > 8 && r.stdout[0] === 0x89) {
        return r.stdout.toString("base64");
      }
    } catch {
      /* fall through to chafa/text */
    }
    return null;
  });
}

let chafaReady = false;
let chafaBin = false;
function hasChafa() {
  if (chafaReady) return chafaBin;
  chafaReady = true;
  chafaBin = commandAvailable("chafa");
  return chafaBin;
}

function mimeFromFile(file) {
  const ext = path.extname(String(file || "")).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  return "image/png";
}

// Generated images: Kitty/iTerm2 inline graphics via pi-tui's Image when the
// terminal advertises support; otherwise a chafa ANSI preview when installed;
// otherwise a plain "Image saved to <path>" line.
export class GeneratedImage {
  constructor(msg) {
    this.msg = msg;
    this.cached = null;
    this.cachedKey = "";
    this.cachedWidth = 0;
  }
  invalidate() {
    this.cached = null;
  }
  readBytes() {
    const m = this.msg || {};
    if (typeof m.imageDataBase64 === "string" && m.imageDataBase64) {
      try {
        return {
          buffer: Buffer.from(m.imageDataBase64, "base64"),
          mime: m.imageMime || "image/png",
          path: "",
        };
      } catch {
        return null;
      }
    }
    if (m.imagePath) {
      try {
        return {
          buffer: fs.readFileSync(m.imagePath),
          mime: m.imageMime || mimeFromFile(m.imagePath),
          path: m.imagePath,
        };
      } catch {
        return { missing: true, path: m.imagePath };
      }
    }
    return null;
  }
  render(width) {
    const key = `${width}|${this.msg.imagePath || ""}|${this.msg.imageDataBase64 ? this.msg.imageDataBase64.length : 0}|${this.msg.pending ? 1 : 0}`;
    if (this.cached && this.cachedKey === key && this.cachedWidth === width) return this.cached;
    const m = this.msg || {};
    const out = [];
    if (m.pending) {
      out.push(truncateToWidth(T.muted("  " + T.iconGap("image", T.accent) + "Generating image…"), width));
      this.cached = out;
      this.cachedKey = key;
      this.cachedWidth = width;
      return out;
    }
    const data = this.readBytes();
    if (!data) return [];
    if (data.missing) {
      out.push(...wrapTextWithAnsi("  " + T.warn("Image file not found: " + data.path), width));
      this.cached = out;
      this.cachedKey = key;
      this.cachedWidth = width;
      return out;
    }
    const caps = getCapabilities();
    let shown = false;
    if (caps.images === "kitty") {
      ensureImageTranscoder();
      const canShow = data.mime === "image/png" || !!findImageMagick();
      if (canShow) {
        try {
          const img = new Image(
            data.buffer.toString("base64"),
            data.mime,
            { fallbackColor: (s) => T.muted(s) },
            {
              maxWidthCells: Math.max(20, Math.min(width - 4, 56)),
              maxHeightCells: 18,
              filename: data.path ? path.basename(data.path) : "generated-image",
            }
          );
          const lines = img.render(width);
          if (Array.isArray(lines) && lines.length) {
            out.push(...lines);
            shown = true;
          }
        } catch {
          shown = false;
        }
      }
    }
    if (!shown && hasChafa()) {
      const cols = Math.max(20, Math.min(width - 2, 64));
      const b64 = data.buffer.toString("base64");
      const dim = getImageDimensions(b64, data.mime) || { widthPx: 1024, heightPx: 1024 };
      const rows = Math.max(3, Math.min(24, Math.round((cols * dim.heightPx * 0.5) / Math.max(1, dim.widthPx))));
      const args = [
        "--format", "symbols",
        "--colors", "256",
        "--animate", "off",
        "--size", `${cols}x${rows}`,
      ];
      if (data.path) args.push(data.path);
      else args.push("-");
      const r = spawnSync("chafa", args, {
        input: data.path ? undefined : data.buffer,
        maxBuffer: 24 * 1024 * 1024,
        encoding: "utf8",
      });
      if (r.status === 0 && r.stdout) {
        const rowsOut = r.stdout
          .replace(/\x1b\[\?25[hl]/g, "")
          .split(/\r?\n/)
          .filter((line, i, arr) => !(i === arr.length - 1 && line === ""));
        for (const line of rowsOut) out.push("  " + line);
        shown = rowsOut.length > 0;
      }
    }
    if (!shown) {
      const where = data.path
        ? `Image saved to ${data.path}`
        : "Image generated in memory (temporary chat — not saved)";
      out.push(...wrapTextWithAnsi("  " + T.muted(where), width));
    } else if (data.path) {
      out.push(...wrapTextWithAnsi("  " + T.muted("Saved to " + data.path), width));
    }
    const hint = store.imageStorageHint();
    if (hint) out.push(...wrapTextWithAnsi("  " + T.warn(hint), width));
    this.cached = out;
    this.cachedKey = key;
    this.cachedWidth = width;
    return out;
  }
}

export class MessageView {
  constructor(msg, opts = {}) {
    this.msg = msg;
    this.modelLabel = opts.modelLabel || "";
    this.showReasoning = opts.showReasoning !== false;
    this.md = new RichMarkdown(markdownTheme());
    this.lastContent = null;
    this.cached = null;
    this.cachedWidth = 0;
    this.image = null;
  }

  setModelLabel(label) {
    if (label !== this.modelLabel) {
      this.modelLabel = label;
      this.cached = null;
    }
  }

  setShowReasoning(on) {
    if (on !== this.showReasoning) {
      this.showReasoning = on;
      this.cached = null;
    }
  }

  refresh() {
    this.cached = null;
  }

  invalidate() {
    this.md.invalidate();
    this.image?.invalidate();
    this.cached = null;
  }

  // A chip like the web's attachment pills: icon + kind + name.
  chip(width, kind, name) {
    const icon = kind === "image" ? "image" : kind === "text" ? "fileText" : "file";
    const text = `  ${T.iconGap(icon, T.accent)}${T.ink(kind)} ${T.muted(name)}`;
    return truncateToWidth(text, width);
  }

  render(width) {
    if (this.cached && this.cachedWidth === width) return this.cached;
    const m = this.msg;
    const lines = [];
    const inner = Math.max(10, width - 2);
    const right = (s) => " ".repeat(Math.max(0, width - visibleWidth(s))) + s;

    if (m.role === "user") {
      // Web look: the user's turn is a right-aligned card on --user-card.
      const head =
        T.iconGap("user", T.user) +
        T.user("You") +
        (m.ts ? T.muted(" · " + fmtTime(m.ts)) : "");
      lines.push(right(head));

      const atts = Array.isArray(m.attachments) ? m.attachments : [];
      const bodyLines = wrapTextWithAnsi(String(m.content || ""), Math.max(8, width - 8));
      const widest = bodyLines.reduce((w, l) => Math.max(w, visibleWidth(l)), 0);
      const cardW = Math.min(width - 2, Math.max(widest + 4, 12));
      const padRight = (s) => s + " ".repeat(Math.max(0, cardW - 2 - visibleWidth(s)));
      const pushCard = (text) => {
        const padded = padRight(text);
        const left = Math.max(0, width - cardW);
        lines.push(" ".repeat(left) + T.card(padded));
      };
      for (const a of atts) {
        pushCard(this.chip(cardW, a.kind, a.name).replace(/^ {2}/, "  "));
      }
      for (const l of bodyLines) pushCard("  " + l);
      if (!m.content && !atts.length) pushCard("  ");
      return this.finish(lines, width);
    }

    // ── assistant turn ──
    const bits = [];
    if (this.modelLabel) bits.push(this.modelLabel);
    if (m.ts) bits.push(fmtTime(m.ts));
    lines.push(
      T.iconGap("robot", T.assistant) +
        T.assistant("FreeChat") +
        (bits.length ? T.muted(" · " + bits.join(" · ")) : "")
    );

    if (m.reasoning && this.showReasoning) {
      const thinkLabel =
        m.streaming && !m.content
          ? "Thinking…"
          : m.reasoningMs
            ? `Thought for ${formatThinkMs(m.reasoningMs)}`
            : "Thought";
      const chevron = T.icon("chevron");
      lines.push(T.inkSoft((chevron ? chevron + " " : "") + thinkLabel));
      for (const l of wrapTruncated(String(m.reasoning).trim(), inner - 2, THINK_MAX_LINES, m.streaming && !m.content)) {
        lines.push(T.border("▏") + T.reasoning(l));
      }
      lines.push("");
    }

    if (m.image) {
      if (!this.image) this.image = new GeneratedImage(m);
      const meta = [m.imageModelLabel || m.imageModel, m.imageWidth && m.imageHeight ? `${m.imageWidth}×${m.imageHeight}` : ""].filter(Boolean).join(" · ");
      if (meta) lines.push(truncateToWidth("  " + T.muted(meta), width));
      if (!m.failed) lines.push(...this.image.render(width));
      lines.push("");
    }

    if (m.content) {
      if (this.lastContent !== m.content) {
        this.md.setText(m.content);
        this.lastContent = m.content;
      }
      const mdLines = this.md.render(width);
      for (const l of mdLines) lines.push(l);
      if (m.streaming) {
        // The web's streaming caret: a blinking block after the text.
        const caret = T.accent(T.icon("caret"));
        const last = lines.length ? lines[lines.length - 1] : "";
        if (last && visibleWidth(last) + visibleWidth(caret) <= width) {
          lines[lines.length - 1] = last + caret;
        } else {
          lines.push(caret);
        }
      }
    } else if (m.streaming) {
      lines.push(T.muted("  " + T.iconGap("bolt", T.accent) + "generating…"));
    }

    if (Array.isArray(m.attachments) && m.attachments.length) {
      for (const a of m.attachments) lines.push(this.chip(width, a.kind, a.name));
    }

    if (Array.isArray(m.sources) && m.sources.length) {
      lines.push("  " + T.iconGap("link", T.muted) + T.muted("SOURCES"));
      for (const s of m.sources) {
        const n = T.accent(`[${s.n}]`);
        const title = T.ink(s.title || s.url || "");
        const url = s.url && s.title ? T.muted(" — " + s.url) : "";
        lines.push(truncateToWidth("  " + n + " " + title + url, width));
      }
    }

    if (m.stopped) lines.push(T.warn("  " + T.iconGap("info", T.warn) + "stopped"));
    if (m.interrupted) lines.push(T.warn("  " + T.iconGap("info", T.warn) + "interrupted"));
    if (m.failed) {
      const body = [];
      body.push(T.err(T.iconGap("err", T.err) + "Error: ") + T.err(truncateToWidth(String(m.failMsg || "Request failed."), inner)));
      if (m.failKind === "context") {
        body.push(T.muted("  Context full — start a new chat or switch to a bigger-context model."));
      }
      body.push(T.muted("  /retry regenerates · /del removes this turn"));
      lines.push(...this.errorCard(body, width));
    }

    lines.push("");
    return this.finish(lines, width);
  }

  // Wrap a failed turn in its own err-colored bordered panel so an error can't
  // be mistaken for a reply ("warp the errors": distinct, unmissable card).
  errorCard(lines, width) {
    const innerW = Math.max(8, width - 4);
    const pad = (s) => s + " ".repeat(Math.max(0, innerW - visibleWidth(s)));
    const top = T.err("┌" + "─".repeat(innerW) + "┐");
    const bot = T.err("└" + "─".repeat(innerW) + "┘");
    const out = [top];
    for (const l of lines) out.push(T.err("│ " + pad(l) + " │"));
    out.push(bot);
    return out;
  }

  finish(lines, width) {
    const out = lines.map((l) => (visibleWidth(l) > width ? truncateToWidth(l, width) : l));
    this.cached = out;
    this.cachedWidth = width;
    return out;
  }
}

// One-line component whose text comes from a callback.
export class LineView {
  constructor(getLine) {
    this.getLine = getLine;
    this.cached = null;
    this.cachedWidth = 0;
  }
  invalidate() {
    this.cached = null;
  }
  render(width) {
    if (this.cached && this.cachedWidth === width) return this.cached;
    const line = truncateToWidth(String(this.getLine() || ""), width);
    this.cached = [line];
    this.cachedWidth = width;
    return this.cached;
  }
}

// ── Dialog plumbing ────────────────────────────────────────────────────────

function dialogTheme() {
  return {
    title: (s) => T.bold(T.accent(s)),
    hint: (s) => T.muted(s),
  };
}

// Searchable picker: an Input filter over a SelectList. Items are recomputed
// from the query via getItems(query), so chat full-text search and model
// fuzzy filtering both plug in here.
export class SearchPicker extends Container {
  constructor(opts) {
    super();
    this.opts = opts;
    this.maxVisible = opts.maxVisible || 10;
    this.query = "";
    this.baseTitle = opts.title || "";
    this.input = new Input({ placeholder: opts.placeholder || "Type to filter…" });
    this.title = new Text("", 1, 0);
    this.hint = new Text(dialogTheme().hint(opts.hint || "↑↓ choose · Enter select · Esc cancel"), 1, 0);
    this.list = null;
    this._focused = false;
    this.addChild(this.title);
    this.addChild(this.input);
    this._buildList();
    this.addChild(this.hint);
  }

  get focused() {
    return this._focused;
  }
  set focused(v) {
    this._focused = !!v;
    this.input.focused = !!v;
  }

  _buildList() {
    if (this.list) this.removeChild(this.list);
    const items = this.opts.getItems(this.query) || [];
    this.title.setText(dialogTheme().title(this.baseTitle) + " " + dialogTheme().hint(`(${items.length})`));
    this.list = new SelectList(items, this.maxVisible, selectListTheme(), this.opts.layout);
    this.list.onSelect = (item) => this.opts.onSelect?.(item);
    this.list.onCancel = () => this.opts.onCancel?.();
    if (this.opts.onHighlight) this.list.onSelectionChange = (item) => this.opts.onHighlight(item);
    // Keep the hint last: insert the list just before it.
    const hintIdx = this.children.indexOf(this.hint);
    if (hintIdx >= 0) {
      this.children.splice(hintIdx, 0, this.list);
      this.list.invalidate?.();
    } else {
      this.addChild(this.list);
    }
    this.invalidate();
  }

  handleInput(data) {
    if (matchesKey(data, "escape")) {
      this.opts.onCancel?.();
      return;
    }
    if (
      matchesKey(data, "up") ||
      matchesKey(data, "down") ||
      matchesKey(data, "pageup") ||
      matchesKey(data, "pagedown") ||
      matchesKey(data, "enter")
    ) {
      this.list.handleInput(data);
      return;
    }
    this.input.handleInput(data);
    const q = this.input.getValue();
    if (q !== this.query) {
      this.query = q;
      this._buildList();
    }
  }

  invalidate() {
    super.invalidate();
    this.title?.invalidate?.();
    this.hint?.invalidate?.();
  }
}

export class InputDialog extends Container {
  constructor(opts) {
    super();
    this.opts = opts;
    this.input = new Input({ placeholder: opts.placeholder || "" });
    if (opts.initial) this.input.setValue(opts.initial);
    this.input.onSubmit = (value) => opts.onSubmit?.(value);
    this.input.onEscape = () => opts.onCancel?.();
    this._focused = false;
    this.addChild(new Text(dialogTheme().title(opts.title || ""), 1, 0));
    this.addChild(this.input);
    this.addChild(new Text(dialogTheme().hint(opts.hint || "Enter save · Esc cancel"), 1, 0));
  }

  get focused() {
    return this._focused;
  }
  set focused(v) {
    this._focused = !!v;
    this.input.focused = !!v;
  }

  handleInput(data) {
    if (matchesKey(data, "escape")) {
      this.opts.onCancel?.();
      return;
    }
    this.input.handleInput(data);
  }
}

export class ConfirmDialog extends Container {
  constructor(opts) {
    super();
    this.opts = opts;
    this.addChild(new Text(dialogTheme().title(opts.title || "Confirm"), 1, 0));
    if (opts.body) this.addChild(new Text(String(opts.body), 1, 0));
    this.addChild(new Text(dialogTheme().hint("y / Enter confirm · n / Esc cancel"), 1, 0));
  }

  handleInput(data) {
    if (matchesKey(data, "enter") || data === "y" || data === "Y") {
      this.opts.onYes?.();
    } else if (matchesKey(data, "escape") || data === "n" || data === "N") {
      this.opts.onNo?.();
    }
  }

  invalidate() {}
}

export class BreakReminderDialog extends Container {
  constructor(opts = {}) {
    super();
    this.opts = opts;
    this.addChild(new Text(dialogTheme().title("Just checking in"), 1, 0));
    this.addChild(new Text("You've been chatting for a while — is this a good time for a break?", 1, 0));
    this.addChild(new Text(dialogTheme().hint("Enter / y: keep chatting · b: take a break"), 1, 0));
  }

  handleInput(data) {
    if (matchesKey(data, "enter") || data === "y" || data === "Y") this.opts.onKeep?.();
    else if (data === "b" || data === "B") this.opts.onBreak?.();
    else if (matchesKey(data, "escape") || data === "n" || data === "N") this.opts.onKeep?.();
  }

  invalidate() {}
}

// FireBurn: the "clear saved chats" send-off. Each saved chat title ignites in
// turn with a multi-phase fire simulation: flicker → engulf → char → ash.
// Uses a heat-diffusion-inspired character palette and color gradient
// (white-hot → yellow → orange → red → ember → ash) for realistic burn.
// Secret chats are never listed.
const FIRE_CHARS = [" ", ".", ":", "-", "=", "+", "*", "#", "%", "@"];
const FLAME_FRAMES = [
  [" ", "^", "~", "^", " "],
  ["~", "^", "*", "^", "~"],
  ["*", "%", "#", "%", "*"],
  ["#", "@", "#", "@", "#"],
];
const EMBER_CHARS = [".", "*", "'", "."];

export class FireBurn {
  constructor(tui, opts = {}) {
    this.tui = tui;
    this.opts = opts;
    this.titles = opts.titles || [];
    this.frame = 0;
    this.done = false;
    this.container = new Container();
    this.container.addChild(new Text(dialogTheme().title(opts.title || "Burning the saved chats…"), 1, 0));
    this.rows = this.titles.map((t) => {
      const row = new Text("", 1, 0);
      this.container.addChild(row);
      return row;
    });
    this.emberRow = new Text("", 1, 0);
    this.container.addChild(this.emberRow);
    this.container.addChild(new Text(dialogTheme().hint("flames consume every saved chat…"), 1, 0));
    this.timer = setInterval(() => this.tick(), 80);
    this.totalFrames = 24 + this.titles.length * 3;
    setTimeout(() => this.stop(), (opts.ms || 2400));
  }
  tick() {
    this.frame++;
    this.renderRows();
    this.renderEmbers();
    this.tui.requestRender();
  }
  renderRows() {
    this.titles.forEach((t, i) => {
      const ignite = i * 3;
      const f = this.frame - ignite;
      const row = this.rows[i];
      if (f <= 0) {
        row.setText("  " + t);
        return;
      }
      if (f < 4) {
        // Phase 1: flicker — text starts to glow, small flames appear
        const flicker = FLAME_FRAMES[f % FLAME_FRAMES.length];
        const flameStr = flicker.join("");
        row.setText(T.warn(flameStr) + T.err(" " + t));
        return;
      }
      if (f < 12) {
        // Phase 2: engulf — fire characters replace text, colors shift hot
        const heat = Math.min(9, Math.floor((f - 4) * 9 / 8));
        const fireChar = FIRE_CHARS[Math.min(9, heat + 2)];
        const width = Math.min(t.length, 40);
        let line = "";
        for (let c = 0; c < width; c++) {
          const jitter = (this.frame * 7 + c * 13 + i * 3) % 5;
          line += jitter < 2 ? FIRE_CHARS[9] : FIRE_CHARS[Math.min(9, heat + (jitter % 3))];
        }
        const colorFn = heat > 6 ? T.err : T.warn;
        row.setText("  " + colorFn(line));
        return;
      }
      if (f < 20) {
        // Phase 3: char — text is mostly ash with glowing embers
        const cool = Math.min(9, Math.floor((f - 12) * 9 / 8));
        const width = Math.min(t.length, 40);
        let line = "";
        for (let c = 0; c < width; c++) {
          const jitter = (this.frame * 11 + c * 7 + i * 5) % 6;
          if (jitter === 0 && cool < 5) line += "*";
          else if (jitter < 3) line += ".";
          else line += FIRE_CHARS[Math.max(0, 3 - cool + (jitter % 2))];
        }
        row.setText("  " + T.muted(line));
        return;
      }
      // Phase 4: ash — everything is gray dust
      row.setText(T.muted("  " + "~".repeat(Math.min(24, Math.max(1, t.length)))));
    });
  }
  renderEmbers() {
    if (this.frame < 4) { this.emberRow.setText(""); return; }
    const n = Math.min(20, Math.floor((this.frame - 4) * 1.5));
    let line = "";
    for (let e = 0; e < n; e++) {
      const x = (this.frame * 17 + e * 31) % 50;
      const ch = EMBER_CHARS[(this.frame + e) % EMBER_CHARS.length];
      line += x < 50 ? (x === Math.floor((this.frame * 3 + e * 7) % 50) ? ch : " ") : "";
    }
    this.emberRow.setText(T.warn("  " + line.trimEnd()));
  }
  stop() {
    if (this.done) return;
    this.done = true;
    clearInterval(this.timer);
    this.opts.onDone?.();
  }
}

// Multiline dialog built on pi-tui's Editor (Shift+Enter for newlines,
// Enter submits).
export class EditorDialog {
  constructor(tui, opts) {
    this.opts = opts;
    this.editor = new Editor(tui, editorTheme());
    this.editor.onSubmit = (text) => opts.onSubmit?.(text);
    if (opts.initial) this.editor.setText(opts.initial);
    this._focused = false;
    // Title/hint are plain components wrapped by Container in the caller.
    this.container = new Container();
    this.container.addChild(new Text(dialogTheme().title(opts.title || ""), 0, 0));
    this.container.addChild(this.editor);
    this.container.addChild(new Text(dialogTheme().hint("Enter save · Shift+Enter newline · Esc cancel"), 0, 0));
  }

  get focused() {
    return this._focused;
  }
  set focused(v) {
    this._focused = !!v;
    this.editor.focused = !!v;
  }

  handleInput(data) {
    if (matchesKey(data, "escape")) {
      this.opts.onCancel?.();
      return;
    }
    this.editor.handleInput(data);
  }

  render(width) {
    return this.container.render(width);
  }

  invalidate() {
    this.container.invalidate();
  }
}

export class HelpDialog extends Container {
  constructor(onClose) {
    super();
    this.onClose = onClose;
    const row = (icon, key, desc) => `  ${T.iconGap(icon, T.accent)}${T.bold(key.padEnd(16))}${T.muted(desc)}`;
    this.addChild(
      new Text(
        [
          T.iconGap("wordmark", T.accent) + T.bold(T.accent("FreeChat TUI")) + T.muted(" — keys & commands"),
          "",
          row("terminal", "Enter", "send (Shift+Enter newline)"),
          row("cube", "Ctrl+K", "model picker (free models by default)"),
          row("comments", "Ctrl+L", "chats picker (full-text search)"),
          row("search", "Ctrl+F", "find in this chat"),
          row("comments", "Ctrl+B", "toggle the chat sidebar"),
          row("bulb", "Ctrl+O", "starter prompts (ready-made questions)"),
          row("terminal", "Ctrl+P", "command palette"),
          row("bolt", "Ctrl+E", "reasoning effort"),
          row("cog", "Ctrl+S", "settings (keys, icons, powerline, GitHub MCP, instructions)"),
          row("paint", "Ctrl+T", "choose theme (live preview)"),
          row("refresh", "Ctrl+R", "regenerate last reply"),
          row("power", "Ctrl+C", "stop streaming/image, or quit when idle"),
          row("undo", "Esc", "stop streaming or image generation"),
          row("search", "PgUp / PgDn", "scroll transcript"),
          "",
          T.iconGap("branch", T.accent) + T.bold("Slash commands"),
          T.muted("  /new /temp /chats /models /settings /key <gateway> <key> /persona <id> /stats"),
          T.muted("  /ideas  pick a starter prompt  ·  /attach <path>  attach a file"),
          T.muted("  /image <prompt>  generate an image  ·  /image models  ·  /image ratio square|landscape|portrait"),
          T.muted("  /detach  /effort <level>  /export md|json|txt [path]  /import <path>"),
          T.muted("  /fork  /rename <title>  /pin  /retry  /edit  /del  /clear  /undo"),
          T.muted("  /copy [last|user|N]  copy a message  ·  /find  search this chat"),
          T.muted("  /clearall  delete every saved chat (secret chats stay)"),
          T.muted("  /reasoning  /icons on|off  /powerline on|off|<style>  /yolo on|off  /theme <name> (" + THEME_HINT() + ")  /refresh  /help  /quit"),
        ].join("\n"),
        1,
        0
      )
    );
  }

  handleInput(data) {
    if (matchesKey(data, "escape") || matchesKey(data, "enter")) this.onClose?.();
  }

  invalidate() {}
}

function THEME_HINT() {
  return THEME_NAMES.join(" | ");
}

// MessagePeek — read-only full message viewer used by in-chat find. Esc or
// Enter closes it back to the transcript.
export class MessagePeek extends Container {
  constructor(msg, onClose) {
    super();
    this.onClose = onClose;
    this.view = new MessageView(msg, {});
    this.hint = new Text(T.muted("Esc or Enter closes"), 1, 0);
    this.addChild(this.view);
    this.addChild(this.hint);
  }
  get focused() {
    return true;
  }
  set focused(_v) {}
  handleInput(data) {
    if (matchesKey(data, "escape") || matchesKey(data, "enter") || data === "q") this.onClose?.();
  }
  invalidate() {
    this.view.invalidate();
    this.hint.invalidate?.();
    super.invalidate();
  }
}

// Panel wraps a dialog in a padded, full-width background Box so the
// overlay never lets transcript text bleed through on the sides. It forwards
// focus, input, mouse and viewport-capture flags to the wrapped component.
export class Panel {
  constructor(child) {
    this.child = child;
    this.box = new Box(1, 1, (text) => T.panelBg(text));
    this.box.addChild(child);
  }
  get focused() {
    return !!this.child.focused;
  }
  set focused(v) {
    this.child.focused = !!v;
  }
  get capturesViewportInput() {
    return !!this.child.capturesViewportInput;
  }
  render(width) {
    return this.box.render(width);
  }
  handleInput(data) {
    this.child.handleInput?.(data);
  }
  handleMouse(event) {
    return this.box.handleMouse?.(event);
  }
  invalidate() {
    this.box.invalidate();
  }
}

// Persistent left sidebar mirroring the web app's chat list: a "New chat" row,
// the saved chats (pinned first, then recent), and a "Settings" row. Typing
// filters by title/message (via matchFn); Up/Down move, Enter activates,
// Esc closes. The App owns the data and decides what each row does.
export class ChatSidebar {
  constructor(opts = {}) {
    this.opts = opts;
    this.items = [];
    this.matchFn = opts.matchFn || (() => true);
    this.hasDraft = opts.hasDraft || (() => false);
    this.query = "";
    this.index = 0;
    this.height = 24;
    this._focused = false;
    this.cached = null;
    this.cachedWidth = 0;
    this.cachedHeight = 0;
  }

  setItems(items) {
    const list = Array.isArray(items) ? items : [];
    const sig =
      list
        .map((c) => `${c.id}:${c.updated || 0}:${c.pinned ? 1 : 0}:${this.hasDraft(c.id) ? 1 : 0}`)
        .join("|") + "|" + this.query;
    if (sig === this._sig) return;
    this._sig = sig;
    this.items = list;
    this.clamp();
    this.cached = null;
  }
  setHeight(h) {
    const n = Math.max(3, h | 0);
    if (n !== this.height) {
      this.height = n;
      this.cached = null;
    }
  }
  setQuery(q) {
    this.query = String(q || "");
    this.index = 0;
    this.cached = null;
  }
  get focused() {
    return this._focused;
  }
  set focused(v) {
    this._focused = !!v;
    this.cached = null;
  }
  get capturesViewportInput() {
    return this._focused;
  }
  invalidate() {
    this.cached = null;
  }

  visible() {
    const q = this.query.trim().toLowerCase();
    let list = this.items;
    if (q) list = list.filter((c) => this.matchFn(c, q));
    return [...list].sort(
      (a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.updated || 0) - (a.updated || 0)
    );
  }
  rows() {
    return [{ type: "new" }, ...this.visible().map((c) => ({ type: "chat", c })), { type: "settings" }];
  }
  clamp() {
    const n = this.rows().length;
    this.index = Math.max(0, Math.min(this.index, n - 1));
  }
  listRows() {
    return Math.max(1, this.height - 4);
  }

  activate(row) {
    if (!row) return;
    if (row.type === "new") this.opts.onNew?.();
    else if (row.type === "settings") this.opts.onSettings?.();
    else if (row.type === "chat") this.opts.onOpen?.(row.c.id);
  }

  handleInput(data) {
    const rows = this.rows();
    if (matchesKey(data, "up")) {
      this.index = (this.index - 1 + rows.length) % rows.length;
      this.cached = null;
    } else if (matchesKey(data, "down")) {
      this.index = (this.index + 1) % rows.length;
      this.cached = null;
    } else if (matchesKey(data, "pageup")) {
      this.index = Math.max(0, this.index - this.listRows());
      this.cached = null;
    } else if (matchesKey(data, "pagedown")) {
      this.index = Math.min(rows.length - 1, this.index + this.listRows());
      this.cached = null;
    } else if (matchesKey(data, "enter")) {
      this.activate(rows[this.index]);
    } else if (matchesKey(data, "escape")) {
      this.opts.onClose?.();
    } else if (matchesKey(data, "backspace") || data === "\x7f" || data === "\b") {
      this.setQuery(this.query.slice(0, -1));
    } else if (data && data.length === 1 && data >= " " && data !== "\x7f") {
      this.setQuery(this.query + data);
    }
  }

  rowText(row, selected, width) {
    const pad = selected ? T.accent("› ") : "  ";
    if (row.type === "new") {
      const t = T.iconGap("plus", selected ? T.accent : T.muted) + "New chat";
      return pad + (selected ? T.accent(t) : T.ink(t));
    }
    if (row.type === "settings") {
      const t = T.iconGap("cog", selected ? T.accent : T.muted) + "Settings ›";
      return pad + (selected ? T.accent(t) : T.muted(t));
    }
    const c = row.c;
    let title = (c.pinned ? T.iconGap("star", T.warn) : "") + (c.title || "Chat");
    if (this.hasDraft(c.id)) {
      const pen = T.iconOf("pencil", T.muted);
      if (pen) title += " " + pen;
    }
    const t = truncateToWidth(title, Math.max(4, width - 2));
    return pad + (selected ? T.accent(t) : T.ink(t));
  }

  // One sidebar line: content on the theme's panel background, a hairline
  // border on the right so the panel reads as separate from the transcript.
  side(s, width) {
    const body = truncateToWidth(s, Math.max(1, width - 1));
    const padded = body + " ".repeat(Math.max(0, width - 1 - visibleWidth(body)));
    return T.panelBg(padded) + T.border("│");
  }

  render(width) {
    if (this.cached && this.cachedWidth === width && this.cachedHeight === this.height) return this.cached;
    const rows = this.rows();
    const listRows = this.listRows();
    let start = 0;
    if (this.index >= listRows) {
      start = Math.min(this.index - listRows + 1, Math.max(0, rows.length - listRows));
    }
    const win = rows.slice(start, start + listRows);
    const lines = [];
    lines.push(this.side(T.iconGap("wordmark", T.accent) + T.accent("FreeChat"), width));
    const q = this.query;
    lines.push(this.side(T.muted(" Search: ") + (q ? T.accent(q) : T.muted("…")), width));
    lines.push(this.side(T.border("─".repeat(Math.max(0, width - 1))), width));
    for (let i = 0; i < win.length; i++) {
      const idx = start + i;
      lines.push(this.side(this.rowText(win[i], idx === this.index, width - 1), width));
    }
    while (lines.length < this.height) lines.push(this.side("", width));
    const out = lines
      .slice(0, this.height)
      .map((l) => (visibleWidth(l) > width ? truncateToWidth(l, width) : l));
    this.cached = out;
    this.cachedWidth = width;
    this.cachedHeight = this.height;
    return out;
  }
}

// TimedThemeEditor: a self-contained schedule editor for timed themes. The user
// toggles auto themes, picks a preset, then hand-edits bands (start hour +
// theme), adding/removing rows. Every edit calls onPreview with the working
// schedule so the host can live-preview the resolved theme; Enter saves
// (onSave) and Esc cancels (onCancel). Pure state + keys — no App coupling —
// so it unit-tests without a terminal.
export class TimedThemeEditor extends Container {
  constructor(opts = {}) {
    super();
    this.opts = opts;
    this.themeNames = opts.themeNames || THEME_NAMES;
    this.working = {
      enabled: !!opts.enabled,
      bands: (opts.bands || []).map((b) => ({ hour: b.hour, theme: b.theme })),
    };
    this.sel = 0;
    this.presetIdx = -1;
    this.clock = opts.clock === "12h" ? "12h" : "24h";
    this._focused = false;
    this.title = new Text(dialogTheme().title(T.iconGap("clock", T.accent) + "Timed themes"), 1, 0);
    this.status = new Text("", 1, 0);
    this.hint = new Text(
      dialogTheme().hint(
        opts.hint || "↑↓ band · ←→ theme · +- hour · a add · d del · p preset · t auto · f 12/24h · Enter save · Esc back",
      ),
      1,
      0,
    );
    this.bandTexts = [];
    this.addChild(this.title);
    this.addChild(this.status);
    this.addChild(this.hint);
    this._rebuild();
  }

  get focused() {
    return this._focused;
  }
  set focused(v) {
    this._focused = !!v;
  }

  _resolvedNow() {
    return timed.resolveTheme(this.working.bands, new Date(), (t) => this.themeNames.includes(t));
  }

  _rebuild() {
    for (const t of this.bandTexts) this.removeChild(t);
    this.bandTexts = [];
    this.working.bands.sort((a, b) => a.hour - b.hour);
    if (this.sel >= this.working.bands.length) this.sel = Math.max(0, this.working.bands.length - 1);
    if (this.sel < 0) this.sel = 0;

    const now = this._resolvedNow();
    this.status.setText(
      this.working.enabled
        ? T.ok("Auto themes: ON") + (now ? T.muted(`   now → ${now}`) : "")
        : T.muted("Auto themes: off"),
    );

    const rows = this.working.bands.map((band, i) => {
      const selected = i === this.sel;
      const marker = selected ? T.accent("▸ ") : T.muted("  ");
      const body = `${timed.hourLabel(band.hour, this.clock === "12h")} → ${band.theme}`;
      const txt = selected ? marker + T.bold(T.ink(body)) : marker + T.inkSoft(body);
      return new Text(txt, 1, 0);
    });
    this.bandTexts = rows;
    const hintIdx = this.children.indexOf(this.hint);
    rows.forEach((r, k) => this.children.splice(hintIdx + k, 0, r));
    this.invalidate();
  }

  _snapshot() {
    return {
      enabled: this.working.enabled,
      bands: this.working.bands.map((b) => ({ ...b })),
      clock: this.clock,
    };
  }

  _changed() {
    this._rebuild();
    this.opts.onPreview?.(this._snapshot());
  }

  _cycleTheme(dir) {
    const band = this.working.bands[this.sel];
    if (!band) return;
    const i = this.themeNames.indexOf(band.theme);
    const next = ((i < 0 ? 0 : i) + dir + this.themeNames.length) % this.themeNames.length;
    band.theme = this.themeNames[next];
    this._changed();
  }

  _adjustHour(dir) {
    const band = this.working.bands[this.sel];
    if (!band) return;
    band.hour = timed.clampHour(band.hour + dir);
    this._changed();
  }

  _addBand() {
    if (this.working.bands.length >= timed.MAX_BANDS) return;
    const theme = this.working.bands[this.sel]?.theme || this.themeNames[0];
    const nb = { hour: 12, theme };
    this.working.bands.push(nb);
    this.working.bands.sort((a, b) => a.hour - b.hour);
    this.sel = this.working.bands.indexOf(nb);
    this._changed();
  }

  _removeBand() {
    if (this.working.bands.length <= 1) return;
    this.working.bands.splice(this.sel, 1);
    if (this.sel >= this.working.bands.length) this.sel = this.working.bands.length - 1;
    this._changed();
  }

  _cyclePreset() {
    const names = timed.PRESET_NAMES;
    this.presetIdx = (this.presetIdx + 1) % names.length;
    this.working.bands = timed.PRESETS[names[this.presetIdx]].map((b) => ({ ...b }));
    this.sel = 0;
    this._changed();
  }

  handleInput(data) {
    const n = this.working.bands.length;
    if (matchesKey(data, "escape")) {
      this.opts.onCancel?.();
      return;
    }
    if (matchesKey(data, "enter")) {
      this.opts.onSave?.(this._snapshot());
      return;
    }
    if (matchesKey(data, "up") || data === "k") {
      if (n) {
        this.sel = (this.sel - 1 + n) % n;
        this._rebuild();
      }
      return;
    }
    if (matchesKey(data, "down") || data === "j") {
      if (n) {
        this.sel = (this.sel + 1) % n;
        this._rebuild();
      }
      return;
    }
    if (matchesKey(data, "left") || data === "h") {
      this._cycleTheme(-1);
      return;
    }
    if (matchesKey(data, "right") || data === "l") {
      this._cycleTheme(1);
      return;
    }
    if (data === "-" || data === ",") {
      this._adjustHour(-1);
      return;
    }
    if (data === "+" || data === "=" || data === ".") {
      this._adjustHour(1);
      return;
    }
    if (data === "a") {
      this._addBand();
      return;
    }
    if (data === "d" || matchesKey(data, "delete")) {
      this._removeBand();
      return;
    }
    if (data === "p") {
      this._cyclePreset();
      return;
    }
    if (data === "f") {
      this.clock = this.clock === "12h" ? "24h" : "12h";
      this._changed();
      return;
    }
    if (data === "t") {
      this.working.enabled = !this.working.enabled;
      this._changed();
    }
  }
}
