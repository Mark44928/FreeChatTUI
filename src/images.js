// Free image generation providers ported from FreeChat web, talking directly
// to each provider from Node (no CORS relays). Provider list mirrors the web
// app: Pollinations, AI Horde, OVHcloud SDXL, Hugging Face Spaces (keyless
// Gradio demos) and Cloudflare Workers AI (keyed account_id:token).

import * as core from "./core.js";

export const IMAGE_RATIOS = {
  square: { w: 768, h: 768, cfW: 1024, cfH: 1024, hordeW: 768, hordeH: 768 },
  landscape: { w: 768, h: 432, cfW: 1024, cfH: 576, hordeW: 768, hordeH: 512 },
  portrait: { w: 432, h: 768, cfW: 576, cfH: 1024, hordeW: 512, hordeH: 768 },
};
export const RATIO_NAMES = Object.keys(IMAGE_RATIOS);

export function normalizeImageModel(id) {
  const raw = String(id || "").trim();
  if (raw === "pollinations" || raw === "horde" || raw === "ovh:sdxl") return raw;
  if (raw.startsWith("horde:")) return raw.slice(6).trim() ? raw : "horde";
  if (core.hfImageSpace(raw)) return raw;
  if (core.CF_IMAGE_MODELS.some((m) => m.id === raw)) return raw;
  return "";
}

export function imageProviderOptions() {
  return [
    { id: "pollinations", label: "Pollinations — keyless" },
    { id: "horde", label: "AI Horde — keyless, queue" },
    { id: "ovh:sdxl", label: "Stable Diffusion XL — free (OVHcloud)" },
    ...core.HF_IMAGE_SPACES.map((s) => ({ id: s.id, label: `${s.label}` })),
    ...core.CF_IMAGE_MODELS.map((m) => ({ id: m.id, label: `${m.label} — Cloudflare (needs account_id:token)` })),
  ];
}

export function imageModelIds() {
  return imageProviderOptions().map((p) => p.id);
}

export function imageModelLabel(id) {
  const raw = String(id || "");
  if (!raw || raw === "pollinations") return "Pollinations";
  if (raw === "horde") return "AI Horde";
  if (raw.startsWith("horde:")) return `AI Horde · ${raw.slice(6)}`;
  if (raw === "ovh:sdxl") return "OVHcloud SDXL";
  const hf = core.hfImageSpace(raw);
  if (hf) return hf.label;
  const found = core.CF_IMAGE_MODELS.find((m) => m.id === raw);
  return found ? found.label : raw;
}

export function imageModelNeedsKey(id) {
  return String(id || "").startsWith("@cf/");
}

export function imageRatioFor(value) {
  return IMAGE_RATIOS[value] ? value : "square";
}

export function imageDims(model, ratio = "square") {
  const picked = IMAGE_RATIOS[imageRatioFor(ratio)] || IMAGE_RATIOS.square;
  const id = normalizeImageModel(model) || "pollinations";
  if (id === "ovh:sdxl") return { w: IMAGE_RATIOS.square.w, h: IMAGE_RATIOS.square.h };
  if (core.cloudflareImageSquareOnly(id)) return { w: 1024, h: 1024 };
  if (id === "horde") return { w: picked.hordeW, h: picked.hordeH };
  if (core.CF_IMAGE_MODELS.some((m) => m.id === id) || core.hfImageSpace(id)) {
    return { w: picked.cfW, h: picked.cfH };
  }
  return { w: picked.w, h: picked.h };
}

export function mimeForBuffer(buffer) {
  if (!buffer || !buffer.length) return "image/png";
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return "image/png";
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  if (buffer.length >= 6) {
    const sig = buffer.subarray(0, 6).toString("ascii");
    if (sig === "GIF87a" || sig === "GIF89a") return "image/gif";
  }
  return "image/png";
}

export function extensionForMime(mime) {
  const m = String(mime || "").toLowerCase();
  if (m.includes("jpeg") || m.includes("jpg")) return ".jpg";
  if (m.includes("webp")) return ".webp";
  if (m.includes("gif")) return ".gif";
  return ".png";
}

function bytesFromDataUrl(value) {
  const raw = String(value || "");
  const m = raw.match(/^data:([^;,]+)?(?:;base64)?,([\s\S]*)$/);
  if (!m) return null;
  const mime = m[1] || "image/png";
  const buffer = m[2].startsWith("data:")
    ? Buffer.alloc(0)
    : /;base64/i.test(raw.slice(0, raw.indexOf(",")))
      ? Buffer.from(m[2].replace(/\s+/g, ""), "base64")
      : Buffer.from(decodeURIComponent(m[2]), "binary");
  return { buffer, mime };
}

function linkedSignal(signal, timeoutMs) {
  const ctrl = new AbortController();
  let timer = 0;
  const onAbort = () => {
    const err = signal && signal.reason
      ? signal.reason
      : Object.assign(new Error("Aborted"), { name: "AbortError" });
    ctrl.abort(err);
  };
  if (signal) {
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
  }
  if (timeoutMs > 0) {
    timer = setTimeout(() => {
      const err = new Error("Image generation timed out — try again.");
      err.name = "TimeoutError";
      ctrl.abort(err);
    }, timeoutMs);
  }
  return {
    signal: ctrl.signal,
    cleanup() {
      if (timer) clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
    },
  };
}

async function fetchBuffer(url, opts, timeoutMs, signal) {
  const link = linkedSignal(signal, timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: link.signal });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const text = await res.text();
        if (text) detail = text.slice(0, 300);
      } catch {
        /* keep HTTP status */
      }
      throw new Error(`Image request failed (${detail})`);
    }
    return Buffer.from(await res.arrayBuffer());
  } finally {
    link.cleanup();
  }
}

async function fetchJson(url, opts, timeoutMs, signal) {
  const link = linkedSignal(signal, timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: link.signal });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const text = await res.text();
        if (text) detail = text.slice(0, 300);
      } catch {
        /* keep HTTP status */
      }
      throw new Error(`Image request failed (${detail})`);
    }
    return await res.json();
  } finally {
    link.cleanup();
  }
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(signal.reason || Object.assign(new Error("Aborted"), { name: "AbortError" }));
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      cleanup();
      reject(signal && signal.reason ? signal.reason : Object.assign(new Error("Aborted"), { name: "AbortError" }));
    };
    const cleanup = () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
    };
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function requestPollinationsImage(prompt, width, height, seed, signal) {
  const url = core.imageUrl(prompt, { width, height, seed });
  if (!url) throw new Error("Describe an image first.");
  const buffer = await fetchBuffer(url, { headers: { Accept: "image/*" } }, 180000, signal);
  return { buffer, mime: mimeForBuffer(buffer) };
}

async function requestOvhImage(prompt, signal) {
  const url = "https://stable-diffusion-xl.endpoints.kepler.ai.cloud.ovh.net/api/text2image";
  const buffer = await fetchBuffer(
    url,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/octet-stream" },
      body: JSON.stringify({ prompt }),
    },
    120000,
    signal
  ).catch((err) => {
    if (/HTTP 429/.test(String(err && err.message))) {
      throw new Error("OVHcloud free SDXL is busy (anonymous rate limit) — try again in a minute.");
    }
    throw err;
  });
  return { buffer, mime: mimeForBuffer(buffer) };
}

async function requestHordeImage(prompt, seed, width, height, requestedModel = "", opts = {}) {
  const { signal, pollMs = 2000, timeoutMs = 150000 } = opts;
  const anonKey = "0000000000";
  const headers = {
    "Content-Type": "application/json",
    apikey: anonKey,
    "Client-Agent": "FreeChatTUI:1.0:github.com/Mark44928/FreeChatTUI",
  };
  const aborted = () => !!(signal && signal.aborted);
  const abortErr = () => (signal && signal.reason ? signal.reason : Object.assign(new Error("Aborted"), { name: "AbortError" }));
  let jobId = "";
  const cancelRemote = () => {
    if (!jobId) return;
    const id = jobId;
    jobId = "";
    try {
      fetch(`https://aihorde.net/api/v2/generate/status/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: { apikey: anonKey, "Client-Agent": headers["Client-Agent"] },
        keepalive: true,
      }).catch(() => {});
    } catch {
      /* ignore */
    }
  };
  if (signal) signal.addEventListener("abort", cancelRemote, { once: true });
  const started = Date.now();
  try {
    let hordeModel = String(requestedModel || "").trim();
    if (!hordeModel) {
      try {
        const list = await fetchJson(
          "https://aihorde.net/api/v2/status/models?type=image",
          { headers: { "Client-Agent": headers["Client-Agent"] } },
          15000,
          signal
        );
        const best = (Array.isArray(list) ? list : [])
          .filter((m) => m && m.name && (m.count || 0) > 0)
          .sort((a, b) => (b.count || 0) - (a.count || 0) || (b.performance || 0) - (a.performance || 0))[0];
        hordeModel = best ? best.name : "";
      } catch (err) {
        if (aborted()) throw abortErr();
        throw err;
      }
    }
    if (!hordeModel) throw new Error("AI Horde has no image workers online right now — try another image model.");
    const submit = await fetchJson(
      "https://aihorde.net/api/v2/generate/async",
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          prompt,
          params: {
            width: Math.max(512, Math.round(width / 64) * 64),
            height: Math.max(512, Math.round(height / 64) * 64),
            steps: 20,
            cfg_scale: 7,
            sampler_name: "k_euler",
            karras: true,
            seed: String(seed),
          },
          nsfw: false,
          censor_nsfw: true,
          models: [hordeModel],
          r2: true,
          shared: false,
        }),
      },
      30000,
      signal
    );
    jobId = String((submit && submit.id) || "");
    if (!jobId) throw new Error((submit && submit.message) || "AI Horde did not return a job id");
    if (aborted()) {
      cancelRemote();
      throw abortErr();
    }
    for (let i = 0; i < 60 && Date.now() - started < timeoutMs; i++) {
      await sleep(pollMs, signal);
      if (aborted()) throw abortErr();
      const chk = await fetchJson(
        `https://aihorde.net/api/v2/generate/check/${encodeURIComponent(jobId)}`,
        { headers: { apikey: anonKey, "Client-Agent": headers["Client-Agent"] } },
        15000,
        signal
      );
      if (chk && chk.faulted) throw new Error("AI Horde request faulted — try again.");
      if (chk && chk.is_possible === false) {
        throw new Error("No AI Horde image worker can satisfy this request right now — try another model.");
      }
      if (!chk || !chk.done) continue;
      const data = await fetchJson(
        `https://aihorde.net/api/v2/generate/status/${encodeURIComponent(jobId)}`,
        { headers: { apikey: anonKey, "Client-Agent": headers["Client-Agent"] } },
        20000,
        signal
      );
      const img = data && Array.isArray(data.generations) && data.generations[0] && data.generations[0].img;
      if (!img) throw new Error("AI Horde returned no image");
      jobId = "";
      const buffer = await fetchBuffer(img, {}, 60000, signal);
      return { buffer, mime: mimeForBuffer(buffer) };
    }
    throw new Error("AI Horde is busy — no worker took the image in time. Try again.");
  } finally {
    if (signal) signal.removeEventListener("abort", cancelRemote);
  }
}

async function requestCloudflareImage(model, prompt, key, seed, width, height, signal) {
  const target = core.cloudflareImageUrl(model, key);
  if (!target) throw new Error("Cloudflare key must be account_id:token");
  const headers = { Authorization: "Bearer " + core.cfCreds(key).token };
  let body;
  if (/^@cf\/black-forest-labs\/flux-2-/.test(model)) {
    const form = new FormData();
    form.set("prompt", prompt);
    form.set("width", String(width));
    form.set("height", String(height));
    form.set("seed", String(seed));
    body = form;
  } else {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(core.cloudflareImagePayload(model, { prompt, seed, width, height }));
  }
  const link = linkedSignal(signal, 60000);
  try {
    const res = await fetch(target, { method: "POST", headers, body, signal: link.signal });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const raw = await res.text();
        if (raw) {
          try {
            const data = JSON.parse(raw);
            const msg = (data?.errors && data.errors[0] && data.errors[0].message) || data?.error?.message || data?.message;
            detail = msg ? `${detail}: ${String(msg).slice(0, 300)}` : `${detail}: ${raw.trim().slice(0, 300)}`;
          } catch {
            detail = `${detail}: ${raw.trim().slice(0, 300)}`;
          }
        }
      } catch {
        /* keep status */
      }
      throw new Error(`Cloudflare image request failed (${detail})`);
    }
    const ctype = String(res.headers?.get?.("content-type") || "").toLowerCase();
    if (ctype.includes("application/json")) {
      const data = await res.json();
      const b64 = data?.result?.image || data?.image || data?.result?.images?.[0];
      if (!b64) throw new Error((data && data.errors && data.errors[0] && data.errors[0].message) || "No image returned");
      if (String(b64).startsWith("data:")) {
        const parsed = bytesFromDataUrl(String(b64));
        if (!parsed) throw new Error("Cloudflare returned an invalid image data URL");
        return { buffer: parsed.buffer, mime: parsed.mime };
      }
      const buffer = Buffer.from(String(b64).replace(/\s+/g, ""), "base64");
      return { buffer, mime: mimeForBuffer(buffer) };
    }
    const buffer = Buffer.from(await res.arrayBuffer());
    return { buffer, mime: mimeForBuffer(buffer) };
  } finally {
    link.cleanup();
  }
}

function gradioErrorMessage(raw) {
  const text = String(raw || "").trim();
  if (!text) return "Hugging Face Space failed";
  try {
    const v = JSON.parse(text);
    if (Array.isArray(v)) {
      const parts = v.map((x) => (typeof x === "string" ? x : x && x.message ? x.message : "")).filter(Boolean);
      if (parts.length) return parts.join(" ").slice(0, 500);
    }
    if (v && typeof v === "object" && v.message) return String(v.message).slice(0, 500);
    if (typeof v === "string" && v.trim()) return v.trim().slice(0, 500);
  } catch {
    /* plain text */
  }
  return text.slice(0, 500);
}

function parseGradioSse(body) {
  let event = "";
  let dataLines = [];
  let lastData = null;
  let error = "";
  const flush = () => {
    if (!event && !dataLines.length) return;
    const raw = dataLines.join("\n").trim();
    if (event === "error" && raw) error = gradioErrorMessage(raw);
    else if (raw && event !== "heartbeat") {
      try {
        const parsed = JSON.parse(raw);
        if (event === "complete" || lastData === null) lastData = parsed;
      } catch {
        /* ignore non-JSON keepalives */
      }
    }
    event = "";
    dataLines = [];
  };
  for (const line of String(body || "").split(/\r?\n/)) {
    if (!line) {
      flush();
      continue;
    }
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).replace(/^ /, ""));
  }
  flush();
  return { data: lastData, error };
}

function hfImageUrlFromData(data, host) {
  const find = (v) => {
    if (!v) return "";
    if (typeof v === "string") {
      if (/^https?:\/\//i.test(v)) return v;
      if (v.startsWith("/") && host) return `https://${host}${v}`;
      return "";
    }
    if (Array.isArray(v)) {
      for (const x of v) {
        const u = find(x);
        if (u) return u;
      }
      return "";
    }
    if (typeof v === "object") {
      if (typeof v.url === "string") {
        const u = find(v.url);
        if (u) return u;
      }
      for (const k of ["image", "images", "data", "path"]) {
        const u = find(v[k]);
        if (u) return u;
      }
    }
    return "";
  };
  return find(data);
}

async function requestHfSpaceImage(spaceId, prompt, seed, width, height, opts = {}) {
  const { signal, hfToken = "" } = opts;
  const space = core.hfImageSpace(spaceId);
  if (!space) throw new Error("Unknown Hugging Face image Space");
  const endpoint = `https://${space.host}/gradio_api/call/infer`;
  const headers = { "Content-Type": "application/json" };
  const streamHeaders = { Accept: "text/event-stream" };
  if (hfToken) {
    headers["X-HF-Authorization"] = `Bearer ${hfToken}`;
    streamHeaders["X-HF-Authorization"] = `Bearer ${hfToken}`;
  }
  const data = core.hfSpaceInferData(spaceId, prompt, { seed, width, height });
  const job = await fetchJson(
    endpoint,
    { method: "POST", headers, body: JSON.stringify({ data }) },
    30000,
    signal
  );
  const eventId = job && job.event_id;
  if (!eventId) {
    throw new Error(gradioErrorMessage(job && (job.error || job.message)) || "Hugging Face Space did not return an event id");
  }
  const link = linkedSignal(signal, 150000);
  let body = "";
  try {
    const streamRes = await fetch(`${endpoint}/${encodeURIComponent(eventId)}`, {
      headers: streamHeaders,
      signal: link.signal,
    });
    if (!streamRes.ok) throw new Error(`Hugging Face Space stream failed (HTTP ${streamRes.status})`);
    body = await streamRes.text();
  } finally {
    link.cleanup();
  }
  const parsed = parseGradioSse(body);
  if (parsed.error) throw new Error(parsed.error);
  const imageUrl = hfImageUrlFromData(parsed.data, space.host);
  if (!imageUrl) throw new Error("Hugging Face Space returned no image — the anonymous ZeroGPU quota may be used up.");
  const imgHeaders = hfToken ? { "X-HF-Authorization": `Bearer ${hfToken}` } : {};
  const buffer = await fetchBuffer(imageUrl, { headers: imgHeaders }, 60000, signal);
  return { buffer, mime: mimeForBuffer(buffer) };
}

export async function generateImage({
  model = "pollinations",
  prompt = "",
  seed = Math.floor(Math.random() * 1000000),
  ratio = "square",
  keys = {},
  signal,
  hfToken = "",
  hordeModel = "",
  hordePollMs = 2000,
} = {}) {
  const text = String(prompt || "").trim();
  if (!text) throw new Error("Describe the image you want first.");
  const id = normalizeImageModel(model) || "pollinations";
  const ratioKey = imageRatioFor(ratio);
  const dims = imageDims(id, ratioKey);
  if (id.startsWith("@cf/")) {
    const key = String(keys.cloudflare || "").trim();
    if (!core.cloudflareImageUrl(id, key)) {
      throw new Error("Cloudflare image models need your account_id:token key in API keys.");
    }
    const res = await requestCloudflareImage(id, text, key, seed, dims.w, dims.h, signal);
    return { ...res, model: id, width: dims.w, height: dims.h };
  }
  if (core.hfImageSpace(id)) {
    const res = await requestHfSpaceImage(id, text, seed, dims.w, dims.h, { signal, hfToken });
    return { ...res, model: id, width: dims.w, height: dims.h };
  }
  if (id.startsWith("horde")) {
    const pick = id.startsWith("horde:") ? id.slice(6) : hordeModel;
    const res = await requestHordeImage(text, seed, dims.w, dims.h, pick, { signal, pollMs: hordePollMs });
    return { ...res, model: id, width: dims.w, height: dims.h };
  }
  if (id === "ovh:sdxl") {
    const res = await requestOvhImage(text, signal);
    return { ...res, model: id, width: dims.w, height: dims.h };
  }
  const res = await requestPollinationsImage(text, dims.w, dims.h, seed, signal);
  return { ...res, model: id, width: dims.w, height: dims.h };
}

export const testHooks = { parseGradioSse, hfImageUrlFromData, gradioErrorMessage, mimeForBuffer, bytesFromDataUrl };
