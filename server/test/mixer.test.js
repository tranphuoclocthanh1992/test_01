'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync, spawnSync } = require('child_process');
process.env.VOICE_STUDIO_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-mix-'));
const HAS = spawnSync('ffmpeg', ['-version']).status === 0;
const store = require('../store'), mixer = require('../mixer'), { pcmToWav } = require('../wav');
const R = 24000;
const tone = (sec, amp, f = 220) => { const b = Buffer.alloc(Math.round(sec * R) * 2); for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(Math.round(amp * 32767 * Math.sin(2 * Math.PI * f * i / R)), i * 2); return b; };
const meanDb = (file, ss, t) => { const r = spawnSync('ffmpeg', ['-hide_banner', '-ss', String(ss), '-t', String(t), '-i', file, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }); const m = r.stderr.match(/mean_volume: (-?[\d.]+|-inf) dB/); return m ? (m[1] === '-inf' ? -120 : +m[1]) : -120; };
const probe = (file, e) => execFileSync('ffprobe', ['-v', 'error', '-show_entries', e, '-of', 'default=nw=1:nk=1', file], { encoding: 'utf8' }).trim();
const lufs = file => { const r = spawnSync('ffmpeg', ['-hide_banner', '-i', file, '-af', 'loudnorm=print_format=json', '-f', 'null', '-'], { encoding: 'utf8' }); return +r.stderr.match(/"input_i" : "(-?[\d.]+)"/)[1]; };

let P, D;
const mkLine = (id, scene, n, approved, extra = {}) => ({ id, scene, index: n, speaker: 'VO01', text: 't', pauseBeforeMs: 0, pauseAfterMs: 300, audioStatus: approved ? 'đã duyệt' : 'chưa tạo', versions: [], ...extra });
function addClip(l, sub, sec, amp = 0.3) {
  const name = `${l.id}_VO01_v001.wav`; fs.mkdirSync(path.join(D, sub), { recursive: true }); fs.writeFileSync(path.join(D, sub, name), pcmToWav(tone(sec, amp), R));
  l.versions = [{ v: 1, file: name, durationSec: sec }]; l.currentVersion = 1; if (sub === 'audio_approved') l.approvedVersion = 1;
}
test.before(() => {
  P = store.createProject({ name: 'Mười năm chờ đợi' }).id; D = store.projectDir(P);
  const L = [mkLine('SC01_LINE001', 'SC01', 1, 1), mkLine('SC01_LINE002', 'SC01', 2, 1), mkLine('SC02_LINE001', 'SC02', 3, 1)];
  L.forEach(l => addClip(l, 'audio_approved', 1.0));
  store.writeJson(path.join(D, 'metadata', 'lines.json'), { scenes: [{ id: 'SC01', title: 'A', lineIds: ['SC01_LINE001', 'SC01_LINE002'] }, { id: 'SC02', title: 'B', lineIds: ['SC02_LINE001'] }], lines: L });
});
const opt = o => ({ leadInMs: 0, tailMs: 0, fadeInMs: 0, fadeOutMs: 0, normalize: false, ...o });
const skip = { skip: !HAS && 'cần FFmpeg' };

test('dòng thời gian: đúng thứ tự, khoảng nghỉ câu và cảnh', skip, () => {
  const items = mixer.plan(P).items, o = { ...mixer.getOptions(P), leadInMs: 500, sceneGapMs: 1500, tailMs: 1000 };
  const tl = mixer.buildTimeline(items, o);
  assert.ok(Math.abs(tl.durationSec - 6.9) < 0.01, 'durationSec=' + tl.durationSec);   // 0.5 + 3×(1+0.3) + 1.5 + 1.0
  assert.strictEqual(Math.round(tl.startMs.lines.SC02_LINE001), 4600);
});
test('thiếu câu đã duyệt → báo lỗi rõ, không xuất', skip, async () => {
  const d = store.readJson(path.join(D, 'metadata', 'lines.json')); d.lines.push(mkLine('SC02_LINE002', 'SC02', 4, false)); d.scenes[1].lineIds.push('SC02_LINE002');
  store.writeJson(path.join(D, 'metadata', 'lines.json'), d);
  await assert.rejects(mixer.exportAudio(P, { options: opt({}) }), /Còn 1 câu chưa có audio đã duyệt \(SC02_LINE002\)/);
  d.lines = d.lines.slice(0, 3); d.scenes[1].lineIds.pop(); store.writeJson(path.join(D, 'metadata', 'lines.json'), d);
});
test('xuất WAV: thời lượng, 48kHz stereo, khoảng nghỉ giữa các cảnh im lặng, không có nhạc tự chèn', skip, async () => {
  const r = await mixer.exportAudio(P, { options: opt({ sceneGapMs: 1500 }) }); const f = path.join(D, 'final', r.exports[0].file);
  assert.ok(Math.abs(+probe(f, 'format=duration') - 5.4) < 0.1, probe(f, 'format=duration'));   // 3×1.3 + 1.5 = 5.4
  assert.strictEqual(probe(f, 'stream=sample_rate'), '48000'); assert.strictEqual(probe(f, 'stream=channels'), '2');
  assert.ok(meanDb(f, 0.2, 0.5) > -25, 'có tiếng ở câu 1');
  assert.ok(meanDb(f, 2.7, 1.3) < -70, 'khoảng nghỉ giữa cảnh im lặng: ' + meanDb(f, 2.7, 1.3));
  assert.strictEqual(r.exports[0].withMusic, false);
});
test('chuẩn hóa âm lượng về mục tiêu LUFS', skip, async () => {
  for (const target of [-16, -20]) {
    const r = await mixer.exportAudio(P, { options: opt({ normalize: true, targetLufs: target, leadInMs: 200, tailMs: 200 }) });
    const got = lufs(path.join(D, 'final', r.exports[0].file)); assert.ok(Math.abs(got - target) < 1.2, `mục tiêu ${target}, đo được ${got}`);
  }
});
test('fade in / fade out', skip, async () => {
  const r = await mixer.exportAudio(P, { options: opt({ fadeInMs: 400, fadeOutMs: 600 }) }); const f = path.join(D, 'final', r.exports[0].file);
  const dur = +probe(f, 'format=duration');
  assert.ok(meanDb(f, 0, 0.03) < -40, 'đầu nhỏ dần: ' + meanDb(f, 0, 0.03)); assert.ok(meanDb(f, 0.6, 0.2) > -25);
  assert.ok(meanDb(f, dur - 0.03, 0.03) < -35, 'cuối nhỏ dần');
});
test('chỉnh âm lượng giọng (gain) có tác dụng', skip, async () => {
  const a = await mixer.exportAudio(P, { options: opt({ gainDb: 0 }) }), b = await mixer.exportAudio(P, { options: opt({ gainDb: -12 }) });
  const d = meanDb(path.join(D, 'final', a.exports[0].file), 0.1, 0.5) - meanDb(path.join(D, 'final', b.exports[0].file), 0.1, 0.5);
  assert.ok(Math.abs(d - 12) < 1, 'chênh ' + d);
});
test('nhạc nền chỉ có khi được chọn; nhạc vào được khoảng nghỉ; tắt thì im lặng', skip, async () => {
  const music = await mixer.addAsset(P, { kind: 'music', filename: 'nhac.wav', data: pcmToWav(tone(2, 0.5, 440), R).toString('base64') });
  assert.ok(music.durationSec > 1.9);
  const off = await mixer.exportAudio(P, { options: opt({}) });
  assert.ok(meanDb(path.join(D, 'final', off.exports[0].file), 2.7, 1.3) < -70, 'chưa chọn nhạc → không có nhạc');
  const on = await mixer.exportAudio(P, { options: opt({ music: { assetId: music.assetId, volumeDb: -12, duck: false, fadeInMs: 0, fadeOutMs: 0 } }) });
  const f = path.join(D, 'final', on.exports[0].file); assert.strictEqual(on.exports[0].withMusic, true);
  assert.ok(meanDb(f, 2.7, 1.3) > -45, 'nhạc phát (lặp) trong khoảng nghỉ: ' + meanDb(f, 2.7, 1.3));
  const duck = await mixer.exportAudio(P, { options: opt({ music: { assetId: music.assetId, volumeDb: -12, duck: true, fadeInMs: 0, fadeOutMs: 0 } }) });
  const g = path.join(D, 'final', duck.exports[0].file);
  assert.ok(meanDb(g, 0.1, 0.8) < meanDb(f, 0.1, 0.8), 'ducking hạ nhạc khi có giọng: ' + meanDb(g, 0.1, 0.8) + ' vs ' + meanDb(f, 0.1, 0.8));
  assert.ok(meanDb(g, 2.7, 1.3) > -50, 'ducking vẫn để nhạc nổi lên ở khoảng nghỉ');
});
test('hiệu ứng âm thanh đặt đúng vị trí theo câu/cảnh', skip, async () => {
  const sfx = await mixer.addAsset(P, { kind: 'sfx', filename: 'ting.wav', data: pcmToWav(tone(0.3, 0.6, 1500), R).toString('base64') });
  const r = await mixer.exportAudio(P, { options: opt({ sfx: [{ assetId: sfx.assetId, at: 'scene:SC02', offsetMs: -1000, volumeDb: 0 }] }) });
  const f = path.join(D, 'final', r.exports[0].file);   // SC02 bắt đầu ở 4.1s (không lead-in) → SFX ở 3.1s
  assert.ok(meanDb(f, 3.15, 0.2) > -30, 'SFX vang lên đúng chỗ: ' + meanDb(f, 3.15, 0.2));
  assert.ok(meanDb(f, 3.55, 0.4) < -70, 'sau SFX im lặng trở lại');
  assert.strictEqual(r.exports[0].sfxCount, 1);
});
test('xuất MP3 và xuất riêng từng cảnh vào thư mục scenes', skip, async () => {
  const r = await mixer.exportAudio(P, { formats: ['wav', 'mp3'], options: opt({}) });
  assert.deepStrictEqual(r.exports.map(e => e.format), ['wav', 'mp3']);
  const mp3 = path.join(D, 'final', r.exports[1].file); assert.strictEqual(probe(mp3, 'stream=codec_name'), 'mp3');
  const s = await mixer.exportAudio(P, { kind: 'scene', sceneId: 'SC01', options: {} });
  assert.ok(fs.existsSync(path.join(D, 'scenes', s.exports[0].file)));
  assert.ok(Math.abs(+probe(path.join(D, 'scenes', s.exports[0].file), 'format=duration') - 3.4) < 0.15);   // 0.3 + 2×1.3 + 0.5
  assert.strictEqual(s.exports[0].lines, 2);
});
test('không ghi đè: hai lần xuất liên tiếp ra hai file khác nhau; lịch sử được lưu', skip, async () => {
  const a = await mixer.exportAudio(P, { options: opt({}) }); const b = await mixer.exportAudio(P, { options: opt({}) });
  assert.notStrictEqual(a.exports[0].file, b.exports[0].file);
  assert.ok(mixer.overview(P).history.length >= 10);
});
test('dùng bản nháp chỉ khi người dùng cho phép', skip, async () => {
  const d = store.readJson(path.join(D, 'metadata', 'lines.json')); const l = mkLine('SC02_LINE002', 'SC02', 4, false); addClip(l, 'audio_draft', 1.0, 0.3);
  l.audioStatus = 'chờ duyệt'; d.lines.push(l); d.scenes[1].lineIds.push(l.id); store.writeJson(path.join(D, 'metadata', 'lines.json'), d);
  await assert.rejects(mixer.exportAudio(P, { options: opt({}) }), /chưa có audio đã duyệt/);
  const r = await mixer.exportAudio(P, { includeDrafts: true, options: opt({}) });
  assert.strictEqual(r.exports[0].usedDrafts, 1); assert.match(r.warnings[0], /bản nháp/);
});
test('an toàn: tên file lạ bị từ chối; tùy chọn bị kẹp trong giới hạn; file hỏng bị từ chối', skip, async () => {
  assert.throws(() => mixer.exportFile(P, '../../etc/passwd'), /không hợp lệ/);
  assert.throws(() => mixer.exportFile(P, 'khong_ton_tai.wav'), /Không tìm thấy/);
  const o = mixer.saveOptions(P, { gainDb: 999, targetLufs: 5, sceneGapMs: -5, mp3Kbps: 7 });
  assert.strictEqual(o.gainDb, 20); assert.strictEqual(o.targetLufs, -9); assert.strictEqual(o.sceneGapMs, 0); assert.strictEqual(o.mp3Kbps, 192);
  await assert.rejects(mixer.addAsset(P, { kind: 'music', filename: 'x.mp3', data: Buffer.from('không phải audio').toString('base64') }), /không hợp lệ|lỗi/);
  await assert.rejects(mixer.addAsset(P, { kind: 'music', filename: 'x.exe', data: 'QQ==' }), /Chỉ hỗ trợ/);
});
