'use strict';
// Tạo audio theo câu/cảnh/toàn bộ, theo dõi phiên bản, duyệt/từ chối, tiến trình hàng loạt có thể dừng.
const fs = require('fs');
const path = require('path');
const store = require('./store');
const lines = require('./lines');
const voices = require('./voices');
const tts = require('./tts');
const director = require('./director');

const dir = (id, sub) => path.join(store.projectDir(id), sub);
const pad = n => String(n).padStart(3, '0');
const fname = (l, v) => `${l.id}_${l.speaker}_v${pad(v)}.wav`;     // ví dụ SC01_LINE001_NU01_v001.wav (mỗi lần tạo là một phiên bản mới, không ghi đè)

const ELIGIBLE = new Set(['chưa tạo', 'bị từ chối', 'lỗi']);
const needsAudio = l => ELIGIBLE.has(l.audioStatus);

function params(l, variant) {
  const v = voices.list().find(x => x.code === l.speaker);
  if (!v) throw store.httpError(400, `Nhân vật ${l.speaker} không tồn tại`);
  if (v.type === 'recorded') throw store.httpError(400, `${v.code} dùng giọng thu sẵn của bạn: hãy tải file thu âm cho câu ${l.id} (nút "Tải audio thu sẵn"), không tạo bằng TTS.`);
  if (v.type === 'cloned') throw store.httpError(400, `${v.code} là giọng nhân bản, Gemini TTS chưa hỗ trợ tạo audio.`);
  return { text: l.text, modelKey: l.model, providerVoice: v.providerVoice, direction: director.buildDirection(l), variant };
}

// Chọn các câu sẽ tạo. scope: line | scene | all | ids. Không bao giờ chọn câu đã duyệt/đang chờ duyệt (trừ khi chỉ định 1 câu với force).
function select(projectId, { scope, lineId, sceneId, ids, limit, force }) {
  const d = lines.load(projectId);
  let pool;
  if (scope === 'line') { pool = d.lines.filter(l => l.id === lineId); if (!pool.length) throw store.httpError(404, 'Không tìm thấy câu'); }
  else if (scope === 'scene') { pool = d.lines.filter(l => l.scene === sceneId); if (!pool.length) throw store.httpError(404, 'Không tìm thấy cảnh'); }
  else if (scope === 'ids') pool = d.lines.filter(l => (ids || []).includes(l.id));
  else if (scope === 'all') pool = d.lines;
  else throw store.httpError(400, 'Phạm vi không hợp lệ');
  const recordedCodes = new Set(voices.list().filter(v => v.type === 'recorded').map(v => v.code));
  const skipped = { approved: 0, pending: 0, recorded: 0 };
  let sel = pool.filter(l => {
    if (recordedCodes.has(l.speaker)) { skipped.recorded++; return false; }   // giọng thu sẵn: người dùng tự tải file
    if (scope === 'line' && force) return true;
    if (l.audioStatus === 'đã duyệt') { skipped.approved++; return false; }
    if (l.audioStatus === 'chờ duyệt') { skipped.pending++; return false; }
    return needsAudio(l);
  });
  if (limit) sel = sel.slice(0, Math.max(1, Math.floor(limit)));
  return { lines: sel, skipped };
}

function preview(projectId, opts) {
  const { lines: sel, skipped } = select(projectId, opts);
  const settings = store.getSettings();
  let cachedCount = 0; const toCall = [];
  for (const l of sel) {
    let p; try { p = params(l, opts.variant); } catch (e) { toCall.push({ text: l.text, modelKey: l.model, error: e.message }); continue; }
    if (!opts.variant && fs.existsSync(tts.cachePath(tts.cacheKey(p)))) cachedCount++; else toCall.push({ text: l.text, modelKey: l.model });
  }
  const est = tts.estimate(toCall.filter(x => !x.error));
  return { count: sel.length, apiCalls: toCall.length, cached: cachedCount, skipped, estimate: est, maxLinesPerBatch: settings.maxLinesPerBatch,
    overLimit: sel.length > settings.maxLinesPerBatch, errors: toCall.filter(x => x.error).map(x => x.error),
    budgetLimitUsd: settings.budgetLimitUsd, overBudget: est.costUsd > settings.budgetLimitUsd };
}

// Tạo audio cho 1 câu và ghi thành phiên bản mới
async function generateLine(projectId, lineId, { fresh = false } = {}) {
  const l0 = lines.load(projectId).lines.find(x => x.id === lineId);
  if (!l0) throw store.httpError(404, 'Không tìm thấy câu');
  lines.mutate(projectId, lineId, l => { l.audioStatus = 'đang tạo'; l.lastError = null; });
  try {
    const p = params(l0, fresh ? Date.now().toString(36) : undefined);
    const r = await tts.synthesize(p);
    return lines.mutate(projectId, lineId, l => {
      l.versions = l.versions || [];
      const v = (l.versions.reduce((m, x) => Math.max(m, x.v), 0)) + 1;
      fs.mkdirSync(dir(projectId, 'audio_draft'), { recursive: true });
      fs.copyFileSync(r.file, path.join(dir(projectId, 'audio_draft'), fname(l, v)));
      l.versions.push({ v, file: fname(l, v), createdAt: new Date().toISOString(), model: p.modelKey, providerVoice: p.providerVoice, voiceId: l.voiceId,
        direction: p.direction, durationSec: r.durationSec, cached: r.cached, trimmedMs: r.trimmedMs || 0, text: l.text });
      l.currentVersion = v; l.audioStatus = 'chờ duyệt'; l.durationSec = r.durationSec;
    });
  } catch (e) {
    lines.mutate(projectId, lineId, l => { l.audioStatus = 'lỗi'; l.lastError = e.message; });
    throw e;
  }
}

function approve(projectId, lineId, version) {
  return lines.mutate(projectId, lineId, l => {
    const v = (l.versions || []).find(x => x.v === (version || l.currentVersion));
    if (!v) throw store.httpError(400, 'Câu này chưa có audio để duyệt');
    const src = path.join(dir(projectId, 'audio_draft'), v.file);
    if (!fs.existsSync(src)) throw store.httpError(404, 'Không tìm thấy file audio nháp');
    fs.mkdirSync(dir(projectId, 'audio_approved'), { recursive: true });
    const dst = path.join(dir(projectId, 'audio_approved'), v.file);
    if (!fs.existsSync(dst)) fs.copyFileSync(src, dst);            // không ghi đè file đã duyệt trước đó
    l.approvedVersion = v.v; l.approvedStale = false; l.currentVersion = v.v; l.audioStatus = 'đã duyệt'; l.durationSec = v.durationSec;
  });
}
function reject(projectId, lineId) {
  return lines.mutate(projectId, lineId, l => {
    if (!(l.versions || []).length) throw store.httpError(400, 'Câu này chưa có audio');
    l.audioStatus = 'bị từ chối';   // file đã duyệt trước đó (nếu có) vẫn được giữ nguyên
  });
}
function audioFile(projectId, lineId, version) {
  const l = lines.load(projectId).lines.find(x => x.id === lineId);
  const v = l && (l.versions || []).find(x => x.v === Number(version));
  if (!v) throw store.httpError(404, 'Không có audio');
  const f = path.join(dir(projectId, 'audio_draft'), v.file);
  if (!fs.existsSync(f)) throw store.httpError(404, 'Không tìm thấy file');
  return f;
}

// ---- Tiến trình hàng loạt (một lúc chỉ một tiến trình) ----
const jobs = new Map(); let running = null;
function startJob(projectId, opts) {
  if (opts.confirm !== true) throw store.httpError(400, 'Cần xác nhận trước khi gọi API (có thể phát sinh chi phí).');
  if (running) throw store.httpError(409, 'Đang có một tiến trình tạo audio chạy. Hãy chờ hoặc bấm Dừng.');
  const pv = preview(projectId, opts);
  if (!pv.count) throw store.httpError(400, 'Không có câu nào cần tạo (câu đã duyệt/chờ duyệt được giữ nguyên).');
  if (pv.errors.length) throw store.httpError(400, pv.errors[0]);
  if (pv.overLimit) throw store.httpError(400, `Vượt giới hạn ${pv.maxLinesPerBatch} câu mỗi lần (đang chọn ${pv.count}). Hãy tạo theo từng cảnh hoặc tăng giới hạn trong Cài đặt.`);
  const sel = select(projectId, opts).lines.map(l => l.id);
  const job = { id: 'job_' + Date.now().toString(36), projectId, total: sel.length, done: 0, failed: 0, status: 'running', stop: false, current: null, error: null, startedAt: new Date().toISOString(), results: [] };
  jobs.set(job.id, job); running = job;
  (async () => {
    for (const id of sel) {
      if (job.stop) { job.status = 'stopped'; break; }
      job.current = id;
      try { const l = await generateLine(projectId, id, { fresh: !!opts.fresh }); job.results.push({ id, ok: true, durationSec: l.durationSec }); job.done++; }
      catch (e) { job.results.push({ id, ok: false, error: e.message }); job.failed++; job.error = e.message; job.status = 'error'; break; }   // gặp lỗi là dừng hẳn, không gọi tiếp
    }
    if (job.status === 'running') job.status = 'done';
    job.current = null; job.finishedAt = new Date().toISOString(); running = null;
  })();
  return publicJob(job);
}
const publicJob = j => ({ id: j.id, projectId: j.projectId, total: j.total, done: j.done, failed: j.failed, status: j.status, current: j.current, error: j.error, stopRequested: j.stop });
function getJob(id) { const j = jobs.get(id); if (!j) throw store.httpError(404, 'Không tìm thấy tiến trình'); return publicJob(j); }
function stopJob(id) { const j = jobs.get(id); if (!j) throw store.httpError(404, 'Không tìm thấy tiến trình'); j.stop = true; return publicJob(j); }
function activeJob() { return running ? publicJob(running) : null; }

// Nhập audio thu sẵn (giọng của chính người dùng) cho một câu: đổi sang WAV 24kHz mono, cắt khoảng lặng đầu/cuối; không gọi API, không tốn phí
const os = require('os'), { execFile } = require('child_process');
async function addRecording(projectId, lineId, { filename, data }) {
  const ext = path.extname(String(filename || '')).toLowerCase();
  if (!['.wav', '.mp3', '.m4a', '.ogg', '.flac', '.aac', '.webm'].includes(ext)) throw store.httpError(400, 'Chỉ hỗ trợ .wav .mp3 .m4a .ogg .flac .aac .webm');
  const buf = Buffer.from(String(data || ''), 'base64'); if (!buf.length) throw store.httpError(400, 'File rỗng');
  if (!lines.load(projectId).lines.find(l => l.id === lineId)) throw store.httpError(404, 'Không tìm thấy câu');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsrec-')), src = path.join(tmp, 'in' + ext), out = path.join(tmp, 'out.wav');
  try {
    fs.writeFileSync(src, buf);
    await new Promise((res, rej) => execFile('ffmpeg', ['-hide_banner', '-nostdin', '-y', '-i', src, '-af', 'silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.05,areverse,silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.05,areverse',
      '-ar', '24000', '-ac', '1', '-c:a', 'pcm_s16le', out], (e, so, se) => e ? rej(store.httpError(e.code === 'ENOENT' ? 500 : 400, e.code === 'ENOENT' ? 'Chưa cài FFmpeg.' : 'Không đọc được file âm thanh: ' + String(se).trim().split('\n').slice(-1)[0])) : res()));
    const size = fs.statSync(out).size; if (size < 4800) throw store.httpError(400, 'File âm thanh quá ngắn hoặc im lặng');
    const sec = (size - 44) / 48000;
    return lines.mutate(projectId, lineId, l => {
      l.versions = l.versions || [];
      const v = l.versions.reduce((m, x) => Math.max(m, x.v), 0) + 1;
      fs.mkdirSync(dir(projectId, 'audio_draft'), { recursive: true });
      fs.copyFileSync(out, path.join(dir(projectId, 'audio_draft'), fname(l, v)));
      l.versions.push({ v, file: fname(l, v), createdAt: new Date().toISOString(), source: 'recorded', originalName: path.basename(String(filename)).slice(0, 120), model: null, voiceId: l.voiceId, durationSec: sec, text: l.text });
      l.currentVersion = v; l.audioStatus = 'chờ duyệt'; l.durationSec = sec; l.lastError = null;
    });
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

module.exports = { addRecording, preview, generateLine, approve, reject, audioFile, startJob, getJob, stopJob, activeJob, select, fname };
