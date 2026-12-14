'use strict';
const express = require('express');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const cfg = require('./config');
const store = require('./store');
const voices = require('./voices');

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(cfg.ROOT, 'public')));

const wrap = fn => (req, res) => {
  try { const r = fn(req, res); if (r !== undefined) res.json(r); }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
};

// ---- Dự án ----
app.get('/api/projects', wrap(() => store.listProjects()));
app.post('/api/projects', wrap(req => store.createProject(req.body || {})));
app.get('/api/projects/:id', wrap(req => ({ ...store.getProject(req.params.id), script: store.loadScript(req.params.id) })));
app.patch('/api/projects/:id', wrap(req => store.updateProject(req.params.id, req.body || {})));
app.put('/api/projects/:id/script', wrap(req => { store.saveScript(req.params.id, (req.body || {}).text || ''); return { ok: true }; }));
app.delete('/api/projects/:id', wrap(req => { store.deleteProject(req.params.id); return { ok: true }; }));

// ---- Thư viện giọng ----
app.get('/api/voices', wrap(() => ({ voices: voices.list(), catalog: voices.BUILTIN_CATALOG })));
app.get('/api/voices/:code', wrap(req => voices.get(req.params.code)));
app.patch('/api/voices/:code', wrap(req => voices.update(req.params.code, req.body || {})));
app.post('/api/voices/:code/reset', wrap(req => voices.reset(req.params.code)));

// ---- Dashboard (Giai đoạn 1: số liệu thật từ ổ đĩa; các số liệu audio = 0 cho đến Giai đoạn 5) ----
app.get('/api/dashboard', wrap(() => {
  const projects = store.listProjects();
  return { projectCount: projects.length, totalAudioSeconds: 0, linesGenerated: 0, linesPendingReview: 0, estimatedCostUsd: 0, apiCalls: 0, projects };
}));

// ---- Cài đặt & cấu hình API (khóa chỉ lưu ở server, không bao giờ gửi về trình duyệt) ----
app.get('/api/settings', wrap(() => ({ ...store.getSettings(), apiKeyConfigured: !!process.env.GEMINI_API_KEY })));
app.put('/api/settings', wrap(req => ({ ...store.saveSettings(req.body || {}), apiKeyConfigured: !!process.env.GEMINI_API_KEY })));
app.put('/api/settings/api-key', wrap(req => {
  const key = String((req.body || {}).key || '').trim();
  if (!/^[A-Za-z0-9_\-]{20,200}$/.test(key)) throw store.httpError(400, 'Khóa API có định dạng không hợp lệ');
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
  app.listen(cfg.PORT, '127.0.0.1', () => console.log(`VOICE STUDIO chạy tại http://localhost:${cfg.PORT}`));
}
module.exports = app;
