'use strict';
// Tích hợp Gemini TTS (REST). Khóa API chỉ đọc từ biến môi trường trên server.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DATA_DIR } = require('./config');
const store = require('./store');
const usage = require('./usage');
const { pcmToWav, trimTailArtifact, fadeOut } = require('./wav');

const base = () => process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com/v1beta';
const cacheDir = () => path.join(DATA_DIR, 'settings', 'cache');
const MAX_CHARS = 1500;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const err = (status, msg) => store.httpError(status, msg);

function apiKey() {
  const k = process.env.GEMINI_API_KEY;
  if (!k) throw err(400, 'Chưa cấu hình khóa API. Vào Cài đặt để nhập khóa Gemini.');
  return k;
}

function modelId(modelKey) {
  const id = store.getSettings().models[modelKey];
  if (!id) throw err(400, 'Model không hợp lệ: ' + modelKey);
  return id;
}

// Giới hạn tốc độ: các lệnh gọi được xếp hàng, cách nhau tối thiểu minIntervalMs
let lastCall = 0, chain = Promise.resolve();
function throttled(fn) {
  const run = chain.then(async () => {
    const wait = lastCall + store.getSettings().minIntervalMs - Date.now();
    if (wait > 0) await sleep(wait);
    try { return await fn(); } finally { lastCall = Date.now(); }
  });
  chain = run.catch(() => {});
  return run;
}

function explain(status, body) {
  const m = (body && body.error && body.error.message) || '';
  if (status === 400 && /API key/i.test(m)) return 'Khóa API không hợp lệ.';
  if (status === 401 || status === 403) return `Khóa API không có quyền hoặc model chưa được cấp cho tài khoản (${status}). ${m}`.trim();
  if (status === 404) return `Không tìm thấy model (404). Kiểm tra lại Model ID trong Cài đặt. ${m}`.trim();
  if (status === 429) return 'Đã vượt giới hạn tốc độ/hạn mức của Google (429). Hãy chờ rồi thử lại.';
  return `Lỗi từ Gemini (${status}). ${m}`.trim();
}

async function request(method, url, body) {
  const { maxRetries } = store.getSettings();
  let last;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url, {
        method, headers: { 'x-goog-api-key': apiKey(), 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(120000),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) return json;
      last = err(res.status === 429 ? 429 : 502, explain(res.status, json));
      if (res.status !== 429 && res.status < 500) throw Object.assign(last, { fatal: true });
    } catch (e) {
      if (e.fatal || e.status === 400) throw e;
      last = e.status ? e : err(502, 'Lỗi mạng khi gọi Gemini: ' + (e.cause?.code || e.message));
    }
    if (attempt < maxRetries) await sleep(1000 * 2 ** attempt);   // 1s, 2s, 4s… rồi dừng, không lặp vô hạn
  }
  throw last;
}

// Kiểm tra quyền truy cập: chỉ gọi danh sách model (không tạo audio, không tốn phí)
async function checkAccess() {
  const models = store.getSettings().models;
  const out = { apiKeyConfigured: !!process.env.GEMINI_API_KEY, reachable: false, models: {} };
  if (!out.apiKeyConfigured) return out;
  let list = [], pageToken = '';
  do {
    const j = await request('GET', `${base()}/models?pageSize=1000${pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''}`);
    out.reachable = true;
    list = list.concat(j.models || []);
    pageToken = j.nextPageToken || '';
  } while (pageToken && list.length < 5000);
  for (const [k, id] of Object.entries(models)) {
    const m = list.find(x => x.name === 'models/' + id);
    out.models[k] = { id, available: !!m, methods: m ? m.supportedGenerationMethods || [] : [] };
  }
  out.similar = list.map(x => x.name.replace('models/', '')).filter(n => /tts/i.test(n));
  return out;
}

// Chỉ dẫn diễn xuất: model này KHÔNG hỗ trợ systemInstruction (đã thử: lỗi 400) và khối chỉ dẫn dài bị đọc thành tiếng
// (đo thực tế: câu 4,5s thành 22s). Vì vậy dùng một tiền tố RẤT NGẮN theo cách Google mô tả ("Nói ...: <lời thoại>").
function buildPrompt(text, direction) {
  direction = String(direction || '').replace(/[\r\n:]+/g, ' ').trim().slice(0, 120);
  return direction ? `Nói ${direction}: ${text}` : text;
}

function cacheKey(p) {
  return crypto.createHash('sha256').update(JSON.stringify([2 /* phiên bản xử lý audio */, p.modelKey, modelId(p.modelKey), p.providerVoice, p.text, p.direction || '', p.variant || ''])).digest('hex').slice(0, 32);
}
const cachePath = key => path.join(cacheDir(), key + '.wav');

// Tạo audio. Trả về { key, file, cached, durationSec, usage }. Cache theo nội dung + cấu hình.
async function synthesize({ text, modelKey, providerVoice, direction, variant }) {
  text = String(text || '').trim();
  if (!text) throw err(400, 'Nội dung trống');
  if (text.length > MAX_CHARS) throw err(400, `Câu quá dài (${text.length}/${MAX_CHARS} ký tự). Hãy chia nhỏ.`);
  if (!providerVoice) throw err(400, 'Chưa chọn giọng');
  const key = cacheKey({ modelKey, providerVoice, text, direction, variant });
  fs.mkdirSync(cacheDir(), { recursive: true });
  if (fs.existsSync(cachePath(key))) {
    usage.record({ kind: 'cache', model: modelId(modelKey) });
    return { key, file: cachePath(key), cached: true, durationSec: (fs.statSync(cachePath(key)).size - 44) / 48000 };
  }
  const id = modelId(modelKey);
  let j;
  try {
    j = await throttled(() => request('POST', `${base()}/models/${encodeURIComponent(id)}:generateContent`, {
      contents: [{ parts: [{ text: buildPrompt(text, direction) }] }],
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: providerVoice } } } },
    }));
  } catch (e) { usage.record({ kind: 'error', model: id, message: e.message }); throw e; }
  const part = j.candidates?.[0]?.content?.parts?.find(p => p.inlineData?.data);
  if (!part) {
    usage.record({ kind: 'error', model: id, message: 'Không có audio trong phản hồi' });
    throw err(502, 'Gemini không trả về audio' + (j.candidates?.[0]?.finishReason ? ` (lý do: ${j.candidates[0].finishReason})` : '') + '.');
  }
  const rate = +((part.inlineData.mimeType || '').match(/rate=(\d+)/) || [])[1] || 24000;
  const raw = Buffer.from(part.inlineData.data, 'base64');
  const { pcm: trimmed, trimmedMs } = trimTailArtifact(raw, rate);
  const pcm = fadeOut(trimmed, rate);
  const durationSec = pcm.length / (rate * 2);
  const um = j.usageMetadata || {};
  const inputTokens = um.promptTokenCount ?? Math.ceil(text.length / 3);
  const outputTokens = um.candidatesTokenCount ?? Math.round(durationSec * 25);   // ~25 token/giây audio nếu API không trả
  fs.writeFileSync(cachePath(key), pcmToWav(pcm, rate));
  usage.record({ kind: 'call', model: id, modelKey, inputTokens, outputTokens, audioSeconds: durationSec, tokensFromApi: um.promptTokenCount !== undefined });
  return { key, file: cachePath(key), cached: false, durationSec, trimmedMs, usage: { inputTokens, outputTokens } };
}

// Ước tính trước khi gọi (chưa gọi API)
function estimate(items) {
  let inT = 0, outT = 0, cost = 0;
  for (const it of items) {
    const i = Math.ceil(String(it.text).length / 3) + 60, o = Math.round(String(it.text).length / 14 * 25); // ~14 ký tự/giây
    inT += i; outT += o; cost += usage.estimateCost(it.modelKey, i, o);
  }
  return { inputTokens: inT, outputTokens: outT, costUsd: cost, approxSeconds: Math.round(outT / 25) };
}

module.exports = { checkAccess, synthesize, estimate, buildPrompt, cachePath, cacheKey, MAX_CHARS };
