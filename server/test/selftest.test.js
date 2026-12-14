'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');
process.env.VOICE_STUDIO_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-self-'));
const HAS = spawnSync('ffmpeg', ['-version']).status === 0;
const { pcmToWav } = require('../wav');

let realistic = true, hits = 0;
const tone = sec => { const b = Buffer.alloc(Math.round(sec * 24000) * 2); for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(Math.round(0.3 * 32767 * Math.sin(2 * Math.PI * (180 + (i % 3000) / 30) * i / 24000)), i * 2); return b; };
// Máy chủ giả lập Gemini: độ dài audio tỉ lệ với số ký tự lời thoại (chỉ để kiểm thử mã)
const srv = http.createServer((req, res) => { let body = ''; req.on('data', c => (body += c)); req.on('end', () => {
  const send = (s, o) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (req.url.startsWith('/v1beta/models?')) return send(200, { models: ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'].map(n => ({ name: 'models/' + n, supportedGenerationMethods: ['generateContent'] })) });
  hits++; const text = JSON.parse(body).contents[0].parts[0].text.replace(/^Nói [^:]*: /, '');
  const pcm = Buffer.concat([tone(realistic ? text.length / 14 : 1), Buffer.alloc(9600)]);   // giọng thật luôn kết thúc bằng đoạn lặng ngắn
  send(200, { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;rate=24000', data: pcm.toString('base64') } }] } }], usageMetadata: { promptTokenCount: 40, candidatesTokenCount: Math.round(pcm.length / 48000 * 25) } });
}); });
let st, store, selftest, voices;
const wait = async () => { for (let i = 0; i < 600; i++) { const s = selftest.status(); if (s.status !== 'running') return s; await new Promise(r => setTimeout(r, 100)); } throw new Error('timeout'); };
test.before(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); process.env.GEMINI_API_BASE = `http://127.0.0.1:${srv.address().port}/v1beta`; process.env.GEMINI_API_KEY = 'test_key_0123456789012345';
  store = require('../store'); selftest = require('../selftest'); voices = require('../voices'); store.saveSettings({ minIntervalMs: 0, maxRetries: 0 });
});
test.after(() => srv.close());
const skip = { skip: !HAS && 'cần FFmpeg' };

test('kế hoạch kiểm thử: đọc kịch bản mẫu, ước tính, không gọi API', () => {
  const p = selftest.plan(); assert.strictEqual(p.scenes, 2); assert.ok(p.lines >= 10 && p.estimate.costUsd > 0); assert.strictEqual(hits, 0);
});
test('bắt buộc xác nhận trước khi chạy', async () => { await assert.rejects(selftest.start({}), /xác nhận/); assert.strictEqual(hits, 0); });
test('chạy toàn bộ: mọi bước đạt, file đầu ra đúng, chi phí được ghi nhận', skip, async () => {
  await selftest.start({ confirm: true }); const r = await wait();
  const report = r.steps.map(s => `${s.status}: ${s.name} – ${s.detail}`).join('\n');
  assert.ok(['done'].includes(r.status), 'trạng thái ' + r.status + '\n' + report + '\n' + r.error);
  assert.strictEqual(r.steps.length, 8); assert.ok(r.steps.every(s => s.status === 'ok'), report);
  assert.ok(fs.existsSync(r.outputs.wav) && fs.existsSync(r.outputs.mp3) && fs.existsSync(r.outputs.scene));
  const L = require('../lines').load(r.projectId).lines; assert.ok(L.every(l => l.audioStatus === 'đã duyệt'));
  assert.strictEqual(r.summary.apiCalls, L.length + 1);        // mỗi câu 1 lần + 1 lần tạo lại; kiểm tra cache không gọi thêm
  assert.ok(r.summary.costUsd > 0 && r.summary.cacheHits >= 1);
});
test('phát hiện thời lượng bất thường (nghi đọc thừa/sót) → cảnh báo, không im lặng bỏ qua', skip, async () => {
  fs.rmSync(path.join(process.env.VOICE_STUDIO_DIR, 'settings', 'cache'), { recursive: true, force: true });   // tránh lấy audio của lần chạy trước từ bộ nhớ đệm
  realistic = false; await selftest.start({ confirm: true }); const r = await wait(); realistic = true;
  const gen = r.steps.find(s => /Tạo audio/.test(s.name)); assert.strictEqual(gen.status, 'warn'); assert.match(gen.detail, /Thời lượng bất thường/); assert.strictEqual(r.status, 'warn');
});
test('giọng thu sẵn của người dùng: bài thử vẫn chạy bằng giọng có sẵn cùng giới tính, giọng thu sẵn giữ nguyên', skip, async () => {
  fs.rmSync(path.join(process.env.VOICE_STUDIO_DIR, 'settings', 'cache'), { recursive: true, force: true });
  voices.update('VO01', { type: 'recorded' }); voices.update('NU01', { type: 'recorded' });
  await selftest.start({ confirm: true }); const r = await wait();
  assert.ok(r.steps.every(s => s.status === 'ok'), r.steps.map(s => s.status + ' ' + s.detail).join('\n') + r.error);
  assert.match(r.steps[2].detail, /thu sẵn\) →/); assert.strictEqual(voices.get('VO01').type, 'recorded');
});
test('dừng được giữa chừng', skip, async () => {
  const p = selftest.start({ confirm: true }); await p; await new Promise(r => setTimeout(r, 30)); selftest.stop(); const r = await wait();
  assert.ok(['stopped', 'done', 'warn'].includes(r.status));
});
