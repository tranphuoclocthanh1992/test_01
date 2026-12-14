'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
process.env.VOICE_STUDIO_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-tts-'));

// Máy chủ giả lập API Gemini (chỉ dùng để kiểm thử mã, không phải audio minh họa cho người dùng)
let hits = [], mode = 'ok';
const pcm = Buffer.alloc(48000); // 1 giây @24kHz 16-bit
const srv = http.createServer((req, res) => {
  let body = ''; req.on('data', c => (body += c)); req.on('end', () => {
    hits.push({ url: req.url, key: req.headers['x-goog-api-key'], body: body && JSON.parse(body) });
    const send = (s, o) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url.startsWith('/v1beta/models?')) return send(200, { models: [{ name: 'models/gemini-3.8-flash-tts', supportedGenerationMethods: ['generateContent'] }] });
    if (mode === '403') return send(403, { error: { message: 'no access' } });
    if (mode === '500x1' && hits.filter(h => h.body).length === 1) return send(500, { error: { message: 'boom' } });
    send(200, { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: pcm.toString('base64') } }] } }],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 25 } });
  });
});
let tts, store, usage;
test.before(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  process.env.GEMINI_API_BASE = `http://127.0.0.1:${srv.address().port}/v1beta`;
  process.env.GEMINI_API_KEY = 'test_key_0123456789012345';
  store = require('../store'); store.saveSettings({ minIntervalMs: 0 });
  tts = require('../tts'); usage = require('../usage');
});
test.after(() => srv.close());

const P = { text: 'Em đã chờ anh.', modelKey: 'flash', providerVoice: 'Aoede', direction: 'bằng giọng buồn, chậm' };

test('kiểm tra quyền truy cập: thấy model có, model thiếu báo không có', async () => {
  const a = await tts.checkAccess();
  assert.strictEqual(a.reachable, true);
  assert.strictEqual(a.models.flash.available, true);
  assert.strictEqual(a.models['flash-lite'].available, false);
});
test('tạo audio: WAV hợp lệ, khóa gửi qua header, chỉ dẫn tách khỏi lời thoại', async () => {
  const r = await tts.synthesize(P);
  const wav = fs.readFileSync(r.file);
  assert.strictEqual(wav.slice(0, 4).toString(), 'RIFF'); assert.strictEqual(wav.length, 44 + 48000);
  assert.ok(Math.abs(r.durationSec - 1) < 0.01);
  const h = hits.find(x => x.body); assert.strictEqual(h.key, process.env.GEMINI_API_KEY);
  assert.ok(!h.url.includes('key='), 'khóa không nằm trong URL');
  const sent = h.body.contents[0].parts[0].text;
  assert.strictEqual(sent, 'Nói bằng giọng buồn, chậm: Em đã chờ anh.');
  assert.ok(!h.body.systemInstruction);
  assert.strictEqual(h.body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Aoede');
});
test('cache: cùng nội dung + cấu hình không gọi API lại; đổi giọng thì gọi', async () => {
  const n = hits.filter(h => h.body).length;
  assert.strictEqual((await tts.synthesize(P)).cached, true);
  assert.strictEqual(hits.filter(h => h.body).length, n);
  assert.strictEqual((await tts.synthesize({ ...P, providerVoice: 'Kore' })).cached, false);
});
test('thống kê dùng token thực tế và chi phí', () => {
  const u = usage.load();
  assert.strictEqual(u.totals.calls, 2); assert.strictEqual(u.totals.cacheHits, 1);
  assert.strictEqual(u.totals.inputTokens, 200); assert.ok(u.totals.costUsd > 0);
});
test('lỗi 500 được thử lại có giới hạn rồi thành công', async () => {
  mode = '500x1'; hits = []; store.saveSettings({ maxRetries: 2 });
  await tts.synthesize({ ...P, text: 'Câu khác để tránh cache.' });
  assert.strictEqual(hits.length, 2); mode = 'ok';
});
test('lỗi 403 không thử lại, báo tiếng Việt', async () => {
  mode = '403'; hits = [];
  await assert.rejects(tts.synthesize({ ...P, text: 'Câu thứ ba.' }), /không có quyền/);
  assert.strictEqual(hits.length, 1); mode = 'ok';
});
test('từ chối câu quá dài, câu trống, thiếu khóa', async () => {
  await assert.rejects(tts.synthesize({ ...P, text: 'a'.repeat(1600) }), /quá dài/);
  await assert.rejects(tts.synthesize({ ...P, text: '  ' }), /trống/);
  const k = process.env.GEMINI_API_KEY; process.env.GEMINI_API_KEY = '';
  await assert.rejects(tts.synthesize({ ...P, text: 'Chưa có khóa' }), /khóa API/);
  process.env.GEMINI_API_KEY = k;
});
