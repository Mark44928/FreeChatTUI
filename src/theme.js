// Terminal theme engine: the FreeChat web palette tokens, ported per theme.
// Roles live on the mutable T object so applyTheme(name) re-styles every
// component on the next render without rebuilding the widget tree.

import { styleText, getTerminalColorMode, parseColor, visibleWidth } from "@earendil-works/pi-tui";
import { ICONS } from "./icons.js";
import { highlightLines } from "./highlight.js";

// Tokens copied from FreeChat's css/styles.css [data-theme] blocks. Dark
// themes brighten ok/warn/err a little for terminal contrast; light themes
// use the web values as-is.
const PALETTES = {
  paper: {
    paper: "#fcfaf4", surface: "#fffdf9", line: "#e4ddcd", lineStrong: "#cbc0a8",
    ink: "#26221a", inkSoft: "#4f4a3e", muted: "#8a8271", accent: "#9a3b1f",
    ok: "#3f7a4e", warn: "#a86f12", err: "#b3261e", userCard: "#f1ead9",
  },
  midnight: {
    paper: "#14161c", surface: "#1d2029", line: "#2e3342", lineStrong: "#3d4457",
    ink: "#ece7db", inkSoft: "#c9c3b2", muted: "#8d94a6", accent: "#d97a4e",
    ok: "#7fc98f", warn: "#e0b256", err: "#f28b82", userCard: "#2a2f3c",
  },
  solar: {
    paper: "#fdf6e3", surface: "#fffdf4", line: "#e8dcc0", lineStrong: "#d3be8e",
    ink: "#3b3325", inkSoft: "#5f543f", muted: "#97896b", accent: "#b58900",
    ok: "#4a7a3f", warn: "#a86f12", err: "#b3261e", userCard: "#f1e7c4",
  },
  nord: {
    paper: "#2e3440", surface: "#3b4252", line: "#4c566a", lineStrong: "#616e88",
    ink: "#eceff4", inkSoft: "#d8dee9", muted: "#9aa6bb", accent: "#88c0d0",
    ok: "#a3be8c", warn: "#ebcb8b", err: "#bf616a", userCard: "#3f4b66",
  },
  dracula: {
    paper: "#282a36", surface: "#343746", line: "#44475a", lineStrong: "#565a73",
    ink: "#f8f8f2", inkSoft: "#e2e2d8", muted: "#a8abc0", accent: "#bd93f9",
    ok: "#50fa7b", warn: "#f1fa8c", err: "#ff5555", userCard: "#3a3d55",
  },
  gruvbox: {
    paper: "#282828", surface: "#3c3836", line: "#504945", lineStrong: "#665c54",
    ink: "#ebdbb2", inkSoft: "#d5c4a1", muted: "#a89a7e", accent: "#fabd2f",
    ok: "#b8bb26", warn: "#fabd2f", err: "#fb4934", userCard: "#423d33",
  },
  tokyonight: {
    paper: "#1a1b26", surface: "#24283b", line: "#2f3549", lineStrong: "#414868",
    ink: "#c0caf5", inkSoft: "#a9b1d6", muted: "#565f89", accent: "#7aa2f7",
    ok: "#9ece6a", warn: "#e0af68", err: "#f7768e", userCard: "#24283b",
  },
  "catppuccin-mocha": {
    paper: "#1e1e2e", surface: "#313244", line: "#45475a", lineStrong: "#585b70",
    ink: "#cdd6f4", inkSoft: "#bac2de", muted: "#7f849c", accent: "#cba6f7",
    ok: "#a6e3a1", warn: "#f9e2af", err: "#f38ba8", userCard: "#313244",
  },
  "night-owl": {
    paper: "#011627", surface: "#0b253f", line: "#1d3b53", lineStrong: "#2a4a63",
    ink: "#d6deeb", inkSoft: "#a5b6cf", muted: "#5f7a9e", accent: "#82aaff",
    ok: "#addcaa", warn: "#ecc48d", err: "#ef5350", userCard: "#0b253f",
  },
  "rose-pine": {
    paper: "#191724", surface: "#26233a", line: "#403d52", lineStrong: "#524f67",
    ink: "#e0def4", inkSoft: "#908caa", muted: "#6e6a86", accent: "#c4a7e7",
    ok: "#9ccfd8", warn: "#f6c177", err: "#eb6f92", userCard: "#26233a",
  },
  oled: {
    paper: "#000000", surface: "#0a0a0a", line: "#1f1f1f", lineStrong: "#2e2e2e",
    ink: "#ffffff", inkSoft: "#d4d4d4", muted: "#8a8a8a", accent: "#22d3ee",
    ok: "#6ee7b7", warn: "#fcd34d", err: "#f87171", userCard: "#111111",
  },
  mono: {
    paper: "#0e0e0e", surface: "#171717", line: "#2b2b2b", lineStrong: "#3d3d3d",
    ink: "#eaeaea", inkSoft: "#cfcfcf", muted: "#969696", accent: "#e8e8e8",
    ok: "#e8e8e8", warn: "#e8e8e8", err: "#e8e8e8", userCard: "#242424",
  },
  "gruvbox-light": {
    paper: "#fbf1c7", surface: "#ebdbb2", line: "#d5c4a1", lineStrong: "#bdae93",
    ink: "#282828", inkSoft: "#3c3836", muted: "#7c6f64", accent: "#b57614",
    ok: "#3f7a4e", warn: "#a86f12", err: "#b3261e", userCard: "#ebdbb2",
  },
  "catppuccin-latte": {
    paper: "#eff1f5", surface: "#ffffff", line: "#bcc0cc", lineStrong: "#acb0be",
    ink: "#4c4f69", inkSoft: "#5c5f77", muted: "#8c8fa1", accent: "#1e66f5",
    ok: "#40a02b", warn: "#df8e1d", err: "#d20f39", userCard: "#e6e9ef",
  },
  "ayu-dark": {
    paper: "#10141c", surface: "#1f2430", line: "#2d333d", lineStrong: "#3d4552",
    ink: "#bfbdb6", inkSoft: "#cccac2", muted: "#8a9199", accent: "#e6b450",
    ok: "#aad94c", warn: "#e6b450", err: "#f07178", userCard: "#1f2430",
  },
  "material-dark": {
    paper: "#1c1b1f", surface: "#211f26", line: "#49454f", lineStrong: "#938f99",
    ink: "#e6e0e9", inkSoft: "#cac4d0", muted: "#938f99", accent: "#d0bcff",
    ok: "#a5d6a7", warn: "#ffd18c", err: "#ffb4ab", userCard: "#4a4458",
  },
};

export const THEME_NAMES = Object.keys(PALETTES);

// Syntax-highlight colors per theme (comment / keyword / string / number /
// function). Chosen to read on each theme's own background; "mono" stays
// monochrome by design.
const SYN = {
  paper: { com: "#8a8271", kw: "#9a3b1f", str: "#3f7a4e", num: "#a86f12", fn: "#1f5f8b" },
  midnight: { com: "#8d94a6", kw: "#d97a4e", str: "#7fc98f", num: "#e0b256", fn: "#82aaff" },
  solar: { com: "#97896b", kw: "#b58900", str: "#4a7a3f", num: "#a86f12", fn: "#268bd2" },
  nord: { com: "#616e88", kw: "#81a1c1", str: "#a3be8c", num: "#b48ead", fn: "#88c0d0" },
  dracula: { com: "#6272a4", kw: "#ff79c6", str: "#f1fa8c", num: "#bd93f9", fn: "#8be9fd" },
  gruvbox: { com: "#928374", kw: "#fb4934", str: "#b8bb26", num: "#d3869b", fn: "#83a598" },
  tokyonight: { com: "#565f89", kw: "#bb9af7", str: "#9ece6a", num: "#ff9e64", fn: "#7aa2f7" },
  "catppuccin-mocha": { com: "#7f849c", kw: "#cba6f7", str: "#a6e3a1", num: "#fab387", fn: "#89b4fa" },
  "night-owl": { com: "#5f7a9e", kw: "#82aaff", str: "#addcaa", num: "#f78c6c", fn: "#7fdbca" },
  "rose-pine": { com: "#6e6a86", kw: "#c4a7e7", str: "#9ccfd8", num: "#f6c177", fn: "#ebbcba" },
  oled: { com: "#8a8a8a", kw: "#22d3ee", str: "#6ee7b7", num: "#fcd34d", fn: "#67e8f9" },
  mono: { com: "#969696", kw: "#eaeaea", str: "#eaeaea", num: "#eaeaea", fn: "#eaeaea" },
  "gruvbox-light": { com: "#928374", kw: "#9d0006", str: "#79740e", num: "#b57614", fn: "#076678" },
  "catppuccin-latte": { com: "#9ca0b0", kw: "#8839ef", str: "#40a02b", num: "#fe640b", fn: "#1e66f5" },
  "ayu-dark": { com: "#626a73", kw: "#ff8f40", str: "#aad94c", num: "#d2a6ff", fn: "#ffb454" },
  "material-dark": { com: "#938f99", kw: "#d0bcff", str: "#9bd7a8", num: "#ffd18c", fn: "#82d3e0" },
};

// Fenced-code-block surface, per theme — a tint set slightly apart from the
// page so a code block reads as its own block (the web's .code-block surface).
const CODEBG = {
  paper: "#f2ecdf",
  midnight: "#1b1f29",
  solar: "#f6eeda",
  nord: "#353c4d",
  dracula: "#2d303e",
  gruvbox: "#32302f",
  tokyonight: "#1f2130",
  "catppuccin-mocha": "#26263a",
  "night-owl": "#042a45",
  "rose-pine": "#1f1d2e",
  oled: "#0c0c0c",
  mono: "#161616",
  "gruvbox-light": "#f2e5bc",
  "catppuccin-latte": "#e6e9ef",
  "ayu-dark": "#1a1f29",
  "material-dark": "#211f26",
};

export const T = {};
let currentPalette = PALETTES.midnight;
let iconsEnabled = true;

export function setIcons(on) {
  iconsEnabled = on !== false;
}
export function iconsOn() {
  return iconsEnabled;
}

function st(text, opts) {
  return styleText(text, opts, getTerminalColorMode());
}

export function applyTheme(name) {
  const p = PALETTES[name] || PALETTES.midnight;
  currentPalette = p;
  const fg = (hex, extra = {}) => ({ fg: parseColor(hex), ...extra });
  T.accent = (s) => st(s, fg(p.accent, { bold: true }));
  T.user = (s) => st(s, fg(p.ink, { bold: true }));
  T.assistant = (s) => st(s, fg(p.accent, { bold: true }));
  T.ink = (s) => st(s, fg(p.ink));
  T.inkSoft = (s) => st(s, fg(p.inkSoft));
  T.muted = (s) => st(s, fg(p.muted));
  T.ok = (s) => st(s, fg(p.ok, { bold: true }));
  T.warn = (s) => st(s, fg(p.warn, { bold: true }));
  T.err = (s) => st(s, fg(p.err, { bold: true }));
  T.reasoning = (s) => st(s, fg(p.inkSoft, { dim: true }));
  T.code = (s) => st(s, fg(p.accent));
  T.link = (s) => st(s, fg(p.accent, { underline: true }));
  T.border = (s) => st(s, fg(p.lineStrong));
  T.bold = (s) => st(s, { bold: true });
  T.dim = (s) => st(s, { dim: true });
  T.italic = (s) => st(s, { italic: true });
  T.underline = (s) => st(s, { underline: true });
  T.strike = (s) => st(s, { strikethrough: true });
  T.inverse = (s) => st(s, { inverse: true });
  // Card + panel backgrounds (the web's user-card / surface tokens).
  T.card = (s) => st(s, { bg: parseColor(p.userCard) });
  T.panelBg = (s) => st(s, { bg: parseColor(p.surface) });
  T.codeBlock = (s) => st(s, { bg: parseColor(CODEBG[name] || p.surface) });
  // Syntax-highlight roles for fenced code blocks.
  const syn = SYN[name] || SYN.midnight;
  T.com = (s) => st(s, fg(syn.com, { dim: true, italic: true }));
  T.kw = (s) => st(s, fg(syn.kw, { bold: true }));
  T.str = (s) => st(s, fg(syn.str));
  T.num = (s) => st(s, fg(syn.num));
  T.fn = (s) => st(s, fg(syn.fn));
  // Nerd Font glyphs live in the Private Use Area; without a patched font they
  // render as boxes, so omit them entirely when icons are off. Standard Unicode
  // (chevron ▾, caret ▌, bar ▏, bullets) needs no nerd font and always stays.
  T.icon = (name) => {
    const glyph = ICONS[name] || "";
    if (!glyph) return "";
    const cp = glyph.codePointAt(0);
    if (!iconsEnabled && cp >= 0xe000 && cp <= 0xf8ff) return "";
    return glyph;
  };
  T.iconOf = (name, color) => {
    const glyph = T.icon(name);
    if (!glyph) return "";
    return color ? color(glyph) : glyph;
  };
  // Icon plus its trailing space, but nothing at all when icons are off — so
  // omitting a glyph never leaves a stray or doubled space behind.
  T.iconGap = (name, color) => {
    const g = T.iconOf(name, color);
    return g ? g + " " : "";
  };
}

applyTheme("midnight");

export function editorTheme() {
  return {
    borderColor: (s) => T.border(s),
    selectList: selectListTheme(),
  };
}

export function selectListTheme() {
  return {
    selectedPrefix: (s) => T.accent(s),
    selectedText: (s) => T.bold(T.accent(s)),
    description: (s) => T.muted(s),
    scrollInfo: (s) => T.muted(s),
    noMatch: (s) => T.muted(s),
  };
}

export function settingsListTheme() {
  return {
    label: (s) => T.bold(s),
    value: (s) => T.accent(s),
    description: (s) => T.muted(s),
    cursor: "› ",
    hint: (s) => T.muted(s),
  };
}

export function markdownTheme() {
  return {
    heading: (s) => T.bold(T.accent(s)),
    link: (s) => T.link(s),
    linkUrl: (s) => T.muted(s),
    code: (s) => T.code(s),
    codeBlock: (s) => s,
    // Opening fence becomes a language header on the code surface; the closing
    // fence a thin surface bar, so the block reads as one tinted region.
    codeBlockBorder: (s) => {
      const m = /^```(\S*)/.exec(String(s || ""));
      const lang = m && m[1] ? m[1] : "";
      return T.codeBlock(lang ? " " + T.muted(lang.toUpperCase()) + " " : " ");
    },
    codeBlockIndent: "  ",
    highlightCode: (code, lang) => {
      const lines = highlightLines(code, lang, { com: T.com, kw: T.kw, str: T.str, num: T.num, fn: T.fn });
      const w = lines.reduce((a, l) => Math.max(a, visibleWidth(l)), 0);
      return lines.map((l) => T.codeBlock(l + " ".repeat(Math.max(0, w - visibleWidth(l)))));
    },
    quote: (s) => T.italic(s),
    quoteBorder: (s) => T.muted(s),
    hr: (s) => T.muted(s),
    listBullet: (s) => T.accent(s),
    bold: (s) => T.bold(s),
    italic: (s) => T.italic(s),
    strikethrough: (s) => T.strike(s),
    underline: (s) => T.underline(s),
  };
}
