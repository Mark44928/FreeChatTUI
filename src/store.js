// Persistence for the TUI: config (keys, settings), chats, drafts.
// Files live under the XDG dirs (~/.config/freechat-tui, ~/.local/share/freechat-tui)
// and can be redirected with FREECHAT_TUI_CONFIG / FREECHAT_TUI_DATA (tests).
// Secret chats are never written to disk, matching the web app's invariant.

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { THEME_NAMES } from "./theme.js";
import { DEFAULT_BANDS, normalizeBands, normalizeClock } from "./timed-themes.js";

export function configDir() {
  return (
    process.env.FREECHAT_TUI_CONFIG ||
    path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "freechat-tui")
  );
}

export function dataDir() {
  return (
    process.env.FREECHAT_TUI_DATA ||
    path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), "freechat-tui")
  );
}

function xdgPicturesDir(home) {
  try {
    const r = spawnSync("xdg-user-dir", ["PICTURES"], { encoding: "utf8", timeout: 1000 });
    if (r && r.status === 0) {
      const dir = String(r.stdout || "").trim();
      if (dir && dir !== home && path.isAbsolute(dir)) return dir;
    }
  } catch {
    /* xdg-user-dir not installed */
  }
  return "";
}

function sharedPicturesRoot() {
  const forced = String(process.env.FREECHAT_TUI_PICTURES_DIR || "").trim();
  if (forced) {
    try {
      const real = fs.realpathSync(forced);
      if (fs.statSync(real).isDirectory()) return { root: real, forced: true, android: false };
    } catch {
      return null;
    }
  }
  const home = os.homedir();
  const prefix = String(process.env.PREFIX || "");
  const isTermux =
    process.platform === "android" ||
    prefix.includes("com.termux") ||
    fs.existsSync(path.join(home, "storage"));
  if (isTermux) {
    const candidates = [
      process.env.EXTERNAL_STORAGE ? path.join(process.env.EXTERNAL_STORAGE, "Pictures") : "",
      path.join(home, "storage", "pictures"),
      path.join(home, "storage", "shared", "Pictures"),
    ];
    for (const dir of candidates) {
      if (!dir) continue;
      try {
        const real = fs.realpathSync(dir);
        if (!fs.statSync(real).isDirectory()) continue;
        fs.accessSync(real, fs.constants.W_OK);
        return { root: real, forced: false, android: true };
      } catch {
        /* try next candidate */
      }
    }
    return null;
  }
  // Desktop platforms (Linux / macOS / Windows): use the user's Pictures
  // folder so file managers and photo apps can see generated images. Respect
  // XDG_PICTURES_DIR / xdg-user-dir; fall back to ~/Pictures and let the save
  // create it when its parent is writable.
  const candidates = [
    String(process.env.XDG_PICTURES_DIR || "").trim(),
    process.platform === "linux" ? xdgPicturesDir(home) : "",
    path.join(home, "Pictures"),
  ];
  for (const dir of candidates) {
    if (!dir) continue;
    const abs = path.resolve(dir);
    try {
      if (fs.existsSync(abs)) {
        const real = fs.realpathSync(abs);
        if (!fs.statSync(real).isDirectory()) continue;
        fs.accessSync(real, fs.constants.W_OK);
        return { root: real, forced: false, android: false };
      }
      const parent = path.dirname(abs);
      if (fs.statSync(parent).isDirectory()) {
        fs.accessSync(parent, fs.constants.W_OK);
        return { root: abs, forced: false, android: false };
      }
    } catch {
      /* try next candidate */
    }
  }
  return null;
}

export function sharedImagesDir() {
  const pictures = sharedPicturesRoot();
  return pictures ? path.join(pictures.root, "FreeChatTUI") : "";
}

export function imagesDir() {
  const override = String(process.env.FREECHAT_TUI_IMAGE_DIR || "").trim();
  if (override) return path.resolve(override);
  return sharedImagesDir() || path.join(dataDir(), "images");
}

export function imageStorageHint() {
  if (String(process.env.FREECHAT_TUI_IMAGE_DIR || "").trim()) return "";
  if (sharedPicturesRoot()) return "";
  const prefix = String(process.env.PREFIX || "");
  if (process.platform === "android" || prefix.includes("com.termux")) {
    return "Run termux-setup-storage to save images into Android Pictures.";
  }
  return "Pictures folder unavailable — saved in FreeChat's data folder.";
}

export const DEFAULT_CONFIG = {
  keys: {},
  prompts: [],
  miniapps: [],
  custom: { base: "", models: [] },
  github: { token: "", readonly: true },
  settings: {
    theme: "midnight",
    // Timed themes: an opt-in schedule that re-themes by time of day. Bands are
    // { hour: 0-23, theme }; sanitized against THEME_NAMES on load.
    timedThemes: { enabled: false, bands: DEFAULT_BANDS, clock: "24h" },
    showBanner: true,
    breakReminder: true,
    showReasoning: true,
    showPaid: false,
    hideKeyedNoKey: true,
    icons: true,
    powerline: true,
    powerlineStyle: "angled",
    powerlineCap: "match",
    yolo: false,
    autoRouteModel: false,
    effort: "",
    gateway: "",
    model: "",
    imageModel: "pollinations",
    imageRatio: "square",
    // 0 = auto: send the model's own output limit, omit max_tokens when the
    // catalog does not publish one (LibreChat/Open WebUI behavior). A positive
    // number is an explicit cap.
    maxTokens: 0,
    customInstructions: "",
    persona: "default",
    humanMode: true,
    // Opt-in sampling parameters sent with every request. null/"" = leave the
    // field off the wire so the server uses its own default; nothing here is
    // sent unless the user sets it.
    generation: {
      temperature: null,
      topP: null,
      topK: null,
      frequencyPenalty: null,
      presencePenalty: null,
      repeatPenalty: null,
      stop: "",
      seed: null,
      responseFormat: "text",
    },
  },
};

const ENV_KEYS = {
  nvidia: ["NVIDIA_API_KEY", "NVAPI_KEY"],
  sambanova: ["SAMBANOVA_API_KEY"],
  google: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
  openrouter: ["OPENROUTER_API_KEY"],
  requesty: ["REQUESTY_API_KEY"],
  hanzo: ["HANZO_API_KEY"],
  agnes: ["AGNES_API_KEY"],
  meganova: ["MEGANOVA_API_KEY"],
  cohere: ["COHERE_API_KEY"],
  aether: ["AETHERCOMPUTEE_API_KEY", "AETHER_API_KEY"],
  synap: ["SYNAP_API_KEY", "SYNAP402_API_KEY"],
  vaaya: ["VAAYA_API_KEY"],
  dlnew: ["DL_API_KEY", "DLNEW_API_KEY"],
  sandbase: ["SANDBASE_API_KEY"],
  cloudflare: ["FREECHAT_CLOUDFLARE_KEY", "CLOUDFLARE_API_TOKEN"],
  zai: ["ZAI_API_KEY", "Z_AI_API_KEY"],
  custom: ["FREECHAT_CUSTOM_KEY"],
};

export function envKeys(env = process.env) {
  const out = {};
  for (const [id, names] of Object.entries(ENV_KEYS)) {
    for (const n of names) {
      const v = String(env[n] || "").trim();
      if (v) {
        out[id] = v;
        break;
      }
    }
  }
  return out;
}

export function envGithubToken(env = process.env) {
  return String(env.FREECHAT_GITHUB_TOKEN || "").trim();
}

export function envHfToken(env = process.env) {
  return String(env.HF_TOKEN || "").trim();
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function writeJson(file, data, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode });
  fs.renameSync(tmp, file);
}

const configFile = () => path.join(configDir(), "config.json");
const chatsFile = () => path.join(dataDir(), "chats.json");
const draftsFile = () => path.join(dataDir(), "drafts.json");

// Coerce a saved generation block into the canonical shape, dropping anything
// malformed so a hand-edited config can't put garbage on the wire.
export function normalizeGeneration(raw) {
  const g = { ...DEFAULT_CONFIG.settings.generation };
  if (!raw || typeof raw !== "object") return g;
  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  g.temperature = num(raw.temperature);
  g.topP = num(raw.topP);
  g.topK = num(raw.topK);
  g.frequencyPenalty = num(raw.frequencyPenalty);
  g.presencePenalty = num(raw.presencePenalty);
  g.repeatPenalty = num(raw.repeatPenalty);
  g.seed = num(raw.seed);
  g.stop = typeof raw.stop === "string" ? raw.stop : "";
  g.responseFormat = raw.responseFormat === "json" ? "json" : "text";
  return g;
}

// Validate a persisted timedThemes blob: keep only bands whose theme still
// exists, and fall back to the default schedule when none survive.
function normalizeTimedThemes(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const valid = (t) => THEME_NAMES.includes(t);
  let bands = normalizeBands(src.bands, valid);
  if (!bands.length) bands = normalizeBands(DEFAULT_BANDS, valid);
  return { enabled: src.enabled === true, bands, clock: normalizeClock(src.clock) };
}

// Saved prompt library: {title, text} rows only, trimmed, deduped by body,
// capped. Malformed blobs read as [] — the same fail-closed shape as chats.
export const PROMPT_CAP = 50;
export function normalizePrompts(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const p of raw) {
    if (!p || typeof p !== "object") continue;
    const title = String(p.title || "").replace(/\s+/g, " ").trim().slice(0, 80);
    const text = String(p.text || "").trim().slice(0, 20000);
    if (!title || !text || seen.has(text)) continue;
    seen.add(text);
    out.push({ title, text });
    if (out.length >= PROMPT_CAP) break;
  }
  return out;
}

// Mini Apps library: the single-file HTML apps the model returns in ```html
// fences (see core.js instructions). Rows are validated on load; same-title
// updates keep the id and bump the version, like the web app's fc-miniapps.
export const MINIAPP_CAP = 30;
export function normalizeMiniApps(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const a of raw) {
    if (!a || typeof a !== "object") continue;
    const id = String(a.id || "").trim();
    const title = String(a.title || "").replace(/\s+/g, " ").trim().slice(0, 80);
    const code = String(a.code || "").trim().slice(0, 500000);
    const version = Number.isFinite(Number(a.version)) && Number(a.version) > 0 ? Math.floor(Number(a.version)) : 1;
    if (!id || !title || !code || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, title, code, version, ts: Number(a.ts) || 0 });
    if (out.length >= MINIAPP_CAP) break;
  }
  return out;
}
export function extractMiniAppBlocks(markdown) {
  const rows = String(markdown || "").split("\n");
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    const open = /^\s*(`{3,}|~{3,})\s*([^\s`]*)\s*$/.exec(rows[i]);
    if (!open) continue;
    const lang = open[2].toLowerCase();
    const fenceChar = open[1][0];
    const fenceLen = open[1].length;
    const closeRe = new RegExp("^\\s*" + (fenceChar === "`" ? "`" : "~") + "{" + fenceLen + ",}\\s*$");
    const body = [];
    let j = i + 1;
    while (j < rows.length && !closeRe.test(rows[j])) body.push(rows[j++]);
    i = j;
    if (!["html", "htm", "mini-app", "app"].includes(lang)) continue;
    const code = body.join("\n").trim();
    if (code) out.push(code);
  }
  return out;
}
export function miniAppTitle(code) {
  const src = String(code || "");
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(src);
  const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(src);
  const raw = (title && title[1]) || (h1 && h1[1]) || "";
  const clean = raw.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  return clean ? clean.slice(0, 60) : "Mini App";
}
export function saveMiniAppsFromText(cfg, text) {
  const blocks = extractMiniAppBlocks(text);
  if (!blocks.length || !cfg) return [];
  const apps = normalizeMiniApps(cfg.miniapps);
  const saved = [];
  for (const code of blocks) {
    const title = miniAppTitle(code);
    const existing = apps.find((a) => a.title.toLowerCase() === title.toLowerCase());
    if (existing && existing.code === code) {
      saved.push(existing);
      continue;
    }
    if (existing) {
      apps.splice(apps.indexOf(existing), 1);
      const entry = { ...existing, code, version: existing.version + 1, ts: Date.now() };
      apps.unshift(entry);
      saved.push(entry);
    } else {
      const entry = {
        id: "ma" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        title,
        code,
        version: 1,
        ts: Date.now(),
      };
      apps.unshift(entry);
      saved.push(entry);
    }
  }
  cfg.miniapps = apps.slice(0, MINIAPP_CAP);
  saveConfig(cfg);
  return saved;
}

export function loadConfig() {
  const saved = readJson(configFile());
  const cfg = structuredClone(DEFAULT_CONFIG);
  if (saved && typeof saved === "object") {
    if (saved.keys && typeof saved.keys === "object") {
      for (const [k, v] of Object.entries(saved.keys)) if (typeof v === "string") cfg.keys[k] = v;
    }
    cfg.prompts = normalizePrompts(saved.prompts);
    cfg.miniapps = normalizeMiniApps(saved.miniapps);
    if (saved.custom && typeof saved.custom === "object") {
      cfg.custom.base = String(saved.custom.base || "");
      cfg.custom.models = Array.isArray(saved.custom.models)
        ? saved.custom.models.map(String).filter(Boolean)
        : [];
    }
    if (saved.github && typeof saved.github === "object") {
      cfg.github.token = String(saved.github.token || "");
      cfg.github.readonly = saved.github.readonly !== false;
    }
    if (saved.settings && typeof saved.settings === "object") {
      for (const [k, v] of Object.entries(saved.settings)) {
        if (k in cfg.settings && typeof v === typeof cfg.settings[k]) cfg.settings[k] = v;
      }
      // generation is an object, so the generic loop copies it raw; re-coerce.
      cfg.settings.generation = normalizeGeneration(cfg.settings.generation);
      // timedThemes is an object too; re-validate bands against live themes.
      cfg.settings.timedThemes = normalizeTimedThemes(cfg.settings.timedThemes);
      // 2048 was the old hard default; 0 now means auto (model's own limit).
      // 2048 is no longer a selectable value, so this migration is unambiguous.
      if (cfg.settings.maxTokens === 2048) cfg.settings.maxTokens = 0;
    }
  }
  return cfg;
}

export function saveConfig(cfg) {
  writeJson(configFile(), cfg, 0o600);
}

// Keys actually used for requests: config values win, env vars fill gaps.
export function effectiveKeys(cfg, env = process.env) {
  return { ...envKeys(env), ...cfg.keys };
}

export function newChat(secret = false, model = "") {
  return {
    id: "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    title: secret ? "Secret chat" : "New chat",
    messages: [],
    model,
    custom: "",
    secret: !!secret,
    updated: Date.now(),
  };
}

export function loadChats() {
  const saved = readJson(chatsFile());
  const out = { activeId: "", chats: [] };
  if (!saved || typeof saved !== "object") return out;
  if (Array.isArray(saved.chats)) {
    for (const c of saved.chats) {
      if (!c || typeof c !== "object" || typeof c.id !== "string") continue;
      if (c.secret) continue; // secret chats never come back from disk
      out.chats.push({
        id: c.id,
        title: String(c.title || "New chat"),
        messages: Array.isArray(c.messages) ? c.messages : [],
        model: String(c.model || ""),
        custom: String(c.custom || ""),
        secret: false,
        pinned: c.pinned === true,
        updated: Number(c.updated) || Date.now(),
        servedBy: typeof c.servedBy === "string" ? c.servedBy : "",
      });
    }
  }
  out.activeId = out.chats.some((c) => c.id === saved.activeId) ? saved.activeId : "";
  return out;
}

export function saveChats(chats, activeId) {
  const storable = chats.filter((c) => c && !c.secret).map((c) => ({
    id: c.id,
    title: c.title,
    messages: c.messages || [],
    model: c.model || "",
    custom: c.custom || "",
    secret: false,
    pinned: c.pinned === true,
    updated: c.updated || Date.now(),
    servedBy: c.servedBy || "",
  }));
  const active = storable.some((c) => c.id === activeId) ? activeId : "";
  writeJson(chatsFile(), { activeId: active, chats: storable }, 0o600);
}

export function saveGeneratedImage(buffer, mime, prompt = "") {
  const override = String(process.env.FREECHAT_TUI_IMAGE_DIR || "").trim();
  const sharedRoot = sharedPicturesRoot();
  const shared = !override && !!sharedRoot;
  const dir = imagesDir();
  fs.mkdirSync(dir, { recursive: true });
  const base =
    String(prompt || "image")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50) || "image";
  const m = String(mime || "").toLowerCase();
  const ext = m.includes("jpeg") || m.includes("jpg") ? ".jpg" : m.includes("webp") ? ".webp" : m.includes("gif") ? ".gif" : ".png";
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.join(dir, `${stamp}-${base}${ext}`);
  fs.writeFileSync(file, buffer, { mode: shared ? 0o644 : 0o600 });
  if (shared) {
    try {
      fs.chmodSync(file, 0o644);
    } catch {
      /* shared FUSE may ignore chmod */
    }
    // Android MediaStore has to be told about files written from Termux before
    // Gallery/Photos shows them. Best effort: Files app already sees Pictures.
    if (sharedRoot.android && !sharedRoot.forced) {
      try {
        spawnSync("termux-media-scan", [file], { stdio: "ignore", timeout: 8000 });
      } catch {
        /* termux-api not installed or scan failed */
      }
    }
  }
  return file;
}

export function loadDrafts() {
  const saved = readJson(draftsFile());
  const out = {};
  if (saved && typeof saved === "object") {
    for (const [k, v] of Object.entries(saved)) if (typeof v === "string" && v.trim()) out[k] = v;
  }
  return out;
}

export function saveDrafts(mem, chats) {
  const out = {};
  for (const [id, text] of Object.entries(mem || {})) {
    if (!text || !text.trim()) continue;
    const c = (chats || []).find((x) => x.id === id);
    if (c && !c.secret) out[id] = text; // secret/unknown chats stay in memory
  }
  try {
    writeJson(draftsFile(), out, 0o600);
  } catch {
    /* a failed draft write never interrupts typing */
  }
}
