'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
process.env.VOICE_STUDIO_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-gen-'));

let hits = 0, mode = 'ok', delay = 0;
const pcm = Buffer.alloc(48000);
const srv = http.createServer((req, res) => {
  req.resume(); req.on('end', () => setTimeout(() => {
    if (req.url.includes(':generateContent')) hits++;
    const send = (s, o) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (mode === '403') return send(403, { error: { message: 'no' } });
    send(200, { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;rate=24000', data: pcm.toString('base64') } }] } }], usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 25 } });
  }, delay));
});
let store, lines, gen, voices, P;
const sample = fs.readFileSync(path.join(__dirname, 'fixtures', 'sample.txt'), 'utf8');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const waitJob = async id => { for (let i = 0; i < 200; i++) { const j = gen.getJob(id); if (j.status !== 'running') return j; await sleep(25); } throw new Error('job timeout'); };

test.before(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  process.env.GEMINI_API_BASE = `http://127.0.0.1:${srv.address().port}/v1beta`; process.env.GEMINI_API_KEY = 'test_key_0123456789012345';
  store = require('../store'); voices = require('../voices'); lines = require('../lines'); gen = require('../generate');
  store.saveSettings({ minIntervalMs: 0, maxRetries: 0, maxLinesPerBatch: 6 });
  voices.update('NU01', { name: 'Lan' }); voices.update('NAM01', { name: 'Nam chính' });
  P = store.createProject({ name: 'G' }).id; store.saveScript(P, sample); lines.parseProject(P);
});
test.after(() => srv.close());
const L = id => lines.load(P).lines.find(l => l.id === id);

test('xem trước: đếm câu, ước tính, cảnh báo vượt giới hạn 6 câu', () => {
  const p = gen.preview(P, { scope: 'scene', sceneId: 'SC01' });
  assert.strictEqual(p.count, 5); assert.ok(p.estimate.costUsd > 0); assert.strictEqual(p.overLimit, false);
  assert.strictEqual(gen.preview(P, { scope: 'all' }).overLimit, true);
  assert.strictEqual(gen.preview(P, { scope: 'all', limit: 1 }).count, 1);   // chế độ tạo thử 1 câu
});
test('tạo 1 câu: file riêng đúng tên, ở audio_draft, trạng thái chờ duyệt', async () => {
  const l = await gen.generateLine(P, 'SC01_LINE001');
  assert.strictEqual(l.audioStatus, 'chờ duyệt'); assert.strictEqual(l.currentVersion, 1);
  assert.ok(fs.existsSync(path.join(store.projectDir(P), 'audio_draft', 'SC01_LINE001_VO01_v001.wav')));
  assert.strictEqual(hits, 1);
});
test('tạo lại (fresh) ra phiên bản mới, giữ phiên bản cũ; câu khác không đổi', async () => {
  const other = JSON.stringify(L('SC01_LINE002'));
  const l = await gen.generateLine(P, 'SC01_LINE001', { fresh: true });
  assert.strictEqual(l.versions.length, 2); assert.strictEqual(hits, 2);
  const d = path.join(store.projectDir(P), 'audio_draft');
  assert.ok(fs.existsSync(path.join(d, 'SC01_LINE001_VO01_v001.wav')) && fs.existsSync(path.join(d, 'SC01_LINE001_VO01_v002.wav')));
  assert.strictEqual(JSON.stringify(L('SC01_LINE002')), other);
});
test('duyệt: sao chép sang audio_approved, không ghi đè; sửa nội dung đánh dấu lỗi thời nhưng giữ file', () => {
  const l = gen.approve(P, 'SC01_LINE001', 1);
  assert.strictEqual(l.audioStatus, 'đã duyệt'); assert.strictEqual(l.approvedVersion, 1);
  const f = path.join(store.projectDir(P), 'audio_approved', 'SC01_LINE001_VO01_v001.wav'); assert.ok(fs.existsSync(f));
  const before = fs.statSync(f).mtimeMs;
  gen.approve(P, 'SC01_LINE001', 1); assert.strictEqual(fs.statSync(f).mtimeMs, before);
  const e = lines.patchLine(P, 'SC01_LINE001', { text: 'Trời đã khuya lắm rồi.' });
  assert.strictEqual(e.approvedStale, true); assert.ok(fs.existsSync(f));
  lines.patchLine(P, 'SC01_LINE001', { text: L('SC01_LINE001').text });
});
test('hàng loạt: bắt buộc xác nhận, bỏ qua câu đã duyệt/chờ duyệt', async () => {
  assert.throws(() => gen.startJob(P, { scope: 'scene', sceneId: 'SC01' }), /xác nhận/);
  gen.approve(P, 'SC01_LINE001', 2);
  const before = hits;
  const j = gen.startJob(P, { scope: 'scene', sceneId: 'SC01', confirm: true });
  assert.strictEqual(j.total, 4);                      // 5 câu trừ 1 câu đã duyệt
  const r = await waitJob(j.id);
  assert.strictEqual(r.status, 'done'); assert.strictEqual(r.done, 4); assert.strictEqual(hits - before, 4);
  assert.strictEqual(L('SC01_LINE001').audioStatus, 'đã duyệt');
});
test('vượt giới hạn câu mỗi lần bị từ chối', () => {
  store.saveSettings({ maxLinesPerBatch: 3 });
  const before = hits;
  assert.throws(() => gen.startJob(P, { scope: 'all', confirm: true }), /Vượt giới hạn 3 câu/);
  assert.strictEqual(hits, before, 'không gọi API khi bị từ chối');
  store.saveSettings({ maxLinesPerBatch: 6 });
});
test('gặp lỗi API thì dừng hẳn, không gọi tiếp', async () => {
  mode = '403'; const before = hits;
  const j = gen.startJob(P, { scope: 'scene', sceneId: 'SC02', confirm: true });
  const r = await waitJob(j.id);
  assert.strictEqual(r.status, 'error'); assert.strictEqual(hits - before, 1); assert.match(r.error, /không có quyền/);
  assert.strictEqual(L('SC02_LINE001').audioStatus, 'lỗi'); mode = 'ok';
});
test('có thể dừng giữa chừng; câu chưa chạy giữ nguyên "chưa tạo"', async () => {
  delay = 150; const before = hits;
  const j = gen.startJob(P, { scope: 'scene', sceneId: 'SC02', confirm: true });
  await sleep(60); gen.stopJob(j.id);
  const r = await waitJob(j.id); delay = 0;
  assert.strictEqual(r.status, 'stopped'); assert.ok(r.done >= 1 && r.done < r.total, `done=${r.done}/${r.total}`);
  assert.strictEqual(hits - before, r.done);
});
test('không chạy 2 tiến trình cùng lúc', async () => {
  delay = 100; const j = gen.startJob(P, { scope: 'scene', sceneId: 'SC02', confirm: true });
  assert.throws(() => gen.startJob(P, { scope: 'scene', sceneId: 'SC02', confirm: true }), /Đang có một tiến trình/);
  gen.stopJob(j.id); await waitJob(j.id); delay = 0;
});
test('giọng nhân bản bị từ chối khi tạo audio', async () => {
  voices.update('NU02', { type: 'cloned', consent: { confirmed: true, owner: 'Tôi' } });
  const l = lines.load(P).lines.find(x => x.speaker === 'NU02');
  await assert.rejects(gen.generateLine(P, l.id), /nhân bản/);
});
test('từ chối câu; xem file theo phiên bản; không tải được phiên bản không tồn tại', () => {
  const l = gen.reject(P, 'SC01_LINE002'); assert.strictEqual(l.audioStatus, 'bị từ chối');
  assert.ok(fs.existsSync(gen.audioFile(P, 'SC01_LINE002', 1)));
  assert.throws(() => gen.audioFile(P, 'SC01_LINE002', 99), /Không có audio/);
  assert.throws(() => gen.approve(P, 'SC02_LINE004', 1), /chưa có audio|Không tìm thấy/);
});

// ---- Giọng thu sẵn (file thu âm của chính người dùng) ----
const { spawnSync } = require('child_process');
const HAS_FF = spawnSync('ffmpeg', ['-version']).status === 0;
test('giọng "thu sẵn": bỏ qua khi tạo hàng loạt, báo lỗi rõ khi tạo trực tiếp', () => {
  voices.update('VO01', { type: 'recorded' });
  const p = gen.preview(P, { scope: 'all' });
  assert.ok(p.skipped.recorded >= 1);
  assert.ok(gen.select(P, { scope: 'all' }).lines.every(l => l.speaker !== 'VO01'));
});
test('tải audio thu sẵn: đổi sang WAV 24kHz mono, cắt lặng đầu/cuối, không gọi API', { skip: !HAS_FF && 'cần FFmpeg' }, async () => {
  const f = path.join(os.tmpdir(), 'rec-test.mp3');
  spawnSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=1,adelay=600|600,apad=pad_dur=0.6', '-ar', '44100', '-ac', '2', f]);
  const before = hits;
  const id = lines.load(P).lines.find(l => l.speaker === 'VO01' && l.audioStatus === 'chưa tạo' || l.speaker === 'VO01').id;
  const l = await gen.addRecording(P, id, { filename: 'giong-toi.mp3', data: fs.readFileSync(f).toString('base64') });
  const v = l.versions[l.versions.length - 1];
  assert.strictEqual(v.source, 'recorded'); assert.strictEqual(l.audioStatus, 'chờ duyệt'); assert.strictEqual(hits, before);
  assert.ok(Math.abs(v.durationSec - 1.0) < 0.25, 'đã cắt lặng: ' + v.durationSec);
  const w = fs.readFileSync(path.join(store.projectDir(P), 'audio_draft', v.file));
  assert.strictEqual(w.readUInt32LE(24), 24000); assert.strictEqual(w.readUInt16LE(22), 1); assert.strictEqual(w.readUInt16LE(34), 16);
  assert.strictEqual(gen.approve(P, id).audioStatus, 'đã duyệt');
  await assert.rejects(gen.addRecording(P, id, { filename: 'x.mp3', data: Buffer.from('không phải audio').toString('base64') }), /Không đọc được/);
  await assert.rejects(gen.addRecording(P, id, { filename: 'x.exe', data: 'QQ==' }), /Chỉ hỗ trợ/);
});
