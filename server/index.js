'use strict';
const express = require('express');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const cfg = require('./config');
const store = require('./store');
const voices = require('./voices');
const tts = require('./tts');
const usage = require('./usage');
const lines = require('./lines');
const gen = require('./generate');
const mixer = require('./mixer');
const selftest = require('./selftest');

const app = express();
app.use(express.json({ limit: '60mb' }));
app.use(express.static(path.join(cfg.ROOT, 'public')));

const wrap = fn => (req, res) => {
  try { const r = fn(req, res); if (r !== undefined) res.json(r); }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
};

const wrapAsync = fn => async (req, res) => { try { res.json(await fn(req, res)); } catch (e) { res.status(e.status || 500).json({ error: e.message }); } };

// ---- Dự án ----
app.get('/api/projects', wrap(() => store.listProjects()));
app.post('/api/projects', wrap(req => store.createProject(req.body || {})));
app.get('/api/projects/:id', wrap(req => ({ ...store.getProject(req.params.id), script: store.loadScript(req.params.id) })));
app.patch('/api/projects/:id', wrap(req => store.updateProject(req.params.id, req.body || {})));
app.put('/api/projects/:id/script', wrap(req => { store.saveScript(req.params.id, (req.body || {}).text || ''); return { ok: true }; }));
app.delete('/api/projects/:id', wrap(req => { store.deleteProject(req.params.id); return { ok: true }; }));

// ---- Kịch bản & câu thoại ----
app.post('/api/projects/:id/script/import', wrapAsync(async req => {
  const { filename, data } = req.body || {};
  const text = await lines.extractText(filename, data);
  store.saveScript(req.params.id, text);
  return { text, characters: text.length };
}));
app.post('/api/projects/:id/parse', wrap(req => lines.parseProject(req.params.id, { replace: (req.body || {}).replace === 'force' ? 'force' : !!(req.body || {}).replace })));
app.get('/api/projects/:id/lines', wrap(req => lines.get(req.params.id)));
app.patch('/api/projects/:id/lines/:lineId', wrap(req => lines.patchLine(req.params.id, req.params.lineId, req.body || {})));

// ---- Tạo audio / duyệt ----
const P = '/api/projects/:id';
app.post(P + '/generate/preview', wrap(req => gen.preview(req.params.id, req.body || {})));
app.post(P + '/generate/start', wrap(req => gen.startJob(req.params.id, req.body || {})));
app.get('/api/jobs/active', wrap(() => gen.activeJob() || {}));
app.get('/api/jobs/:job', wrap(req => gen.getJob(req.params.job)));
app.post('/api/jobs/:job/stop', wrap(req => gen.stopJob(req.params.job)));
// Tạo lại 1 câu (bản mới thật sự, không dùng cache) – bắt buộc confirm
app.post(P + '/lines/:lineId/generate', wrapAsync(async req => {
  const b = req.body || {};
  if (b.confirm !== true) throw store.httpError(400, 'Cần xác nhận trước khi gọi API (có thể phát sinh chi phí).');
  const cur = lines.load(req.params.id).lines.find(l => l.id === req.params.lineId);
  if (cur && cur.audioStatus === 'đã duyệt' && b.allowApproved !== true) throw store.httpError(409, 'Câu đã duyệt. Cần xác nhận rõ ràng nếu muốn tạo lại (file đã duyệt vẫn được giữ).');
  return gen.generateLine(req.params.id, req.params.lineId, { fresh: b.fresh === true });
}));
app.post(P + '/lines/:lineId/recording', wrapAsync(req => gen.addRecording(req.params.id, req.params.lineId, req.body || {})));
app.post(P + '/lines/:lineId/approve', wrap(req => gen.approve(req.params.id, req.params.lineId, (req.body || {}).version)));
app.post(P + '/lines/:lineId/reject', wrap(req => gen.reject(req.params.id, req.params.lineId)));
app.get(P + '/audio/:lineId/:version', (req, res) => { try { res.sendFile(gen.audioFile(req.params.id, req.params.lineId, req.params.version)); } catch (e) { res.status(e.status || 500).json({ error: e.message }); } });

// ---- Ghép & xuất ----
app.get(P + '/export', wrap(req => mixer.overview(req.params.id)));
app.put(P + '/export/options', wrap(req => mixer.saveOptions(req.params.id, req.body || {})));
app.post(P + '/assets', wrapAsync(req => mixer.addAsset(req.params.id, req.body || {})));
app.delete(P + '/assets/:assetId', wrap(req => { mixer.removeAsset(req.params.id, req.params.assetId); return { ok: true }; }));
app.post(P + '/export/run', wrapAsync(req => mixer.exportAudio(req.params.id, req.body || {})));
app.get(P + '/export/file/:name', (req, res) => { try { const f = mixer.exportFile(req.params.id, req.params.name); req.query.inline ? res.sendFile(f) : res.download(f, req.params.name); } catch (e) { res.status(e.status || 500).json({ error: e.message }); } });
app.get(P + '/export/line/:lineId', (req, res) => { try { const r = mixer.lineFile(req.params.id, req.params.lineId); req.query.inline ? res.sendFile(r.file) : res.download(r.file, r.name); } catch (e) { res.status(e.status || 500).json({ error: e.message }); } });

// ---- Kiểm thử toàn bộ bằng kịch bản mẫu ----
app.get('/api/selftest/plan', wrap(() => selftest.plan()));
app.get('/api/selftest/status', wrap(() => selftest.status()));
app.post('/api/selftest/start', wrapAsync(req => selftest.start(req.body || {})));
app.post('/api/selftest/stop', wrap(() => selftest.stop()));

// ---- Thư viện giọng ----
app.get('/api/voices', wrap(() => ({ voices: voices.list(), catalog: voices.BUILTIN_CATALOG })));
app.get('/api/voices/:code', wrap(req => voices.get(req.params.code)));
app.patch('/api/voices/:code', wrap(req => voices.update(req.params.code, req.body || {})));
app.post('/api/voices/:code/reset', wrap(req => voices.reset(req.params.code)));

// ---- TTS ----
app.get('/api/tts/access', wrapAsync(() => tts.checkAccess()));
app.get('/api/tts/usage', wrap(() => usage.load()));
// Nghe thử giọng: BẮT BUỘC confirm:true vì có thể phát sinh chi phí
app.post('/api/voices/:code/preview', wrapAsync(async req => {
  const b = req.body || {};
  if (b.confirm !== true) throw store.httpError(400, 'Cần xác nhận trước khi gọi API (có thể phát sinh chi phí).');
  const v = voices.get(req.params.code);
  if (v.type === 'cloned') throw store.httpError(400, 'Giọng nhân bản chưa được hỗ trợ tạo audio bằng Gemini TTS.');
  const text = String(b.text || 'Em đã chờ anh suốt mười năm, vậy mà hôm nay anh lại nói chúng ta nên kết thúc.');
  const r = await tts.synthesize({ text, modelKey: b.model || v.defaultModel, providerVoice: v.providerVoice, direction: b.direction });
  return { url: `/api/audio/cache/${r.key}.wav`, cached: r.cached, durationSec: r.durationSec, usage: r.usage || null };
}));
app.post('/api/tts/estimate', wrap(req => tts.estimate((req.body || {}).items || [])));
app.get('/api/audio/cache/:key.wav', (req, res) => {
  if (!/^[a-f0-9]{32}$/.test(req.params.key)) return res.status(400).end();
  const f = tts.cachePath(req.params.key);
  fs.existsSync(f) ? res.sendFile(f) : res.status(404).end();
});

// ---- Dashboard (Giai đoạn 1: số liệu thật từ ổ đĩa; các số liệu audio = 0 cho đến Giai đoạn 5) ----
app.get('/api/dashboard', wrap(() => {
  const projects = store.listProjects().map(p => {
    const L = lines.load(p.id).lines, ok = L.filter(l => l.audioStatus === 'đã duyệt').length;
    return { ...p, lineCount: L.length, approved: ok, progress: L.length ? Math.round(ok / L.length * 100) : 0 };
  });
  let audioSec = 0, generated = 0, pending = 0;
  for (const p of projects) for (const l of lines.load(p.id).lines) {
    if ((l.versions || []).length) { generated++; audioSec += l.durationSec || 0; }
    if (l.audioStatus === 'chờ duyệt') pending++;
  }
  const t = usage.load().totals;
  return { projectCount: projects.length, totalAudioSeconds: audioSec, linesGenerated: generated, linesPendingReview: pending, estimatedCostUsd: t.costUsd, apiCalls: t.calls, projects };
}));


// ---- Cài đặt & cấu hình API (khóa chỉ lưu ở server, không bao giờ gửi về trình duyệt) ----
app.get('/api/settings', wrap(() => ({ ...store.getSettings(), apiKeyConfigured: !!process.env.GEMINI_API_KEY })));
app.put('/api/settings', wrap(req => ({ ...store.saveSettings(req.body || {}), apiKeyConfigured: !!process.env.GEMINI_API_KEY })));
app.put('/api/settings/api-key', wrap(req => {
  const key = String((req.body || {}).key || '').trim();
  if (key.length < 10 || key.length > 500) throw store.httpError(400, `Khóa API có độ dài bất thường (${key.length} ký tự). Hãy copy lại toàn bộ khóa.`);
  if (/[\s"'`<>]/.test(key)) throw store.httpError(400, 'Khóa API chứa khoảng trắng hoặc dấu ngoặc/nháy. Hãy copy lại đúng chuỗi khóa, không kèm ký tự thừa.');
  cfg.setEnvVar('GEMINI_API_KEY', key);
  return { apiKeyConfigured: true };
}));
app.delete('/api/settings/api-key', wrap(() => { cfg.setEnvVar('GEMINI_API_KEY', ''); return { apiKeyConfigured: false }; }));

// ---- Trạng thái hệ thống ----
app.get('/api/system', (req, res) => {
  execFile('ffmpeg', ['-version'], (err, out) => {
    res.json({
      node: process.version, platform: process.platform, dataDir: cfg.DATA_DIR,
      ffmpeg: err ? null : String(out).split('\n')[0],
      apiKeyConfigured: !!process.env.GEMINI_API_KEY,
    });
  });
});

if (require.main === module) {
  store.ensureBase();
  const server = app.listen(cfg.PORT, '127.0.0.1', () => console.log(`VOICE STUDIO chạy tại http://localhost:${cfg.PORT}`));
  server.on('error', e => {
    if (e.code === 'EADDRINUSE') console.error(`\nCổng ${cfg.PORT} đang bị chiếm: có lẽ VOICE STUDIO (bản cũ) vẫn đang chạy.\nCách xử lý:\n  1) Đóng cửa sổ đen cũ của VOICE STUDIO, hoặc\n  2) Gõ: taskkill /F /IM node.exe   rồi chạy lại start.bat\n  (Hoặc đổi cổng: thêm dòng PORT=3211 vào file .env)\n`);
    else console.error('Không khởi động được:', e.message);
    process.exit(1);
  });
}
module.exports = app;
