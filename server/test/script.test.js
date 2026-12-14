'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
process.env.VOICE_STUDIO_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-script-'));
const voices = require('../voices'), parser = require('../parser'), director = require('../director'), store = require('../store'), lines = require('../lines');
const sample = fs.readFileSync(path.join(__dirname, 'fixtures', 'sample.txt'), 'utf8');
const parse = (t, o = {}) => parser.parseScript(t, { voices: voices.list(), settings: store.getSettings(), ...o });

test('tách cảnh, đánh số, nhận diện nhân vật', () => {
  const r = parse(sample);
  assert.strictEqual(r.scenes.length, 2);
  assert.deepStrictEqual(r.scenes.map(x => x.id), ['SC01', 'SC02']);
  assert.strictEqual(r.scenes[0].title, 'Buổi tối cuối cùng'); assert.strictEqual(r.scenes[1].title, 'Nhà người bạn');
  assert.strictEqual(r.lines[0].id, 'SC01_LINE001'); assert.strictEqual(r.lines[0].speaker, 'VO01');
  const bySpeaker = c => r.lines.filter(l => l.speaker === c).length;
  assert.ok(bySpeaker('NAM01') === 1 && bySpeaker('NU02') === 1 && bySpeaker('NU03') === 1);
  const first = r.lines.find(l => l.text.startsWith('Em đã chờ'));   // "Lan" chưa có trong thư viện → tạm gán người dẫn chuyện
  assert.strictEqual(first.speaker, 'VO01'); assert.strictEqual(first.flagged, true);
});
test('"Lan:" chưa có trong thư viện → cảnh báo; nhân vật lạ được gắn cờ', () => {
  const r = parse(sample);
  assert.ok(r.unknownSpeakers.includes('Lan') && r.unknownSpeakers.includes('Hùng'));
  assert.ok(r.lines.filter(l => l.flagged).length >= 3);   // Lan, Hùng, dòng gạch đầu dòng
});
test('đổi tên nhân vật trong thư viện thì nhận diện theo tên mới', () => {
  voices.update('NU01', { name: 'Lan' });
  const r = parse(sample);
  assert.ok(!r.unknownSpeakers.includes('Lan'));
  const l = r.lines.find(x => x.text.startsWith('Em đã chờ'));
  assert.strictEqual(l.speaker, 'NU01'); assert.strictEqual(l.voiceId, voices.get('NU01').voiceId);
  assert.strictEqual(l.note, 'giọng run run');
  assert.ok(!l.text.includes('run run'), 'chỉ dẫn sân khấu không nằm trong lời thoại');
});
test('giữ nguyên nội dung: câu thoại không bị viết lại', () => {
  const l = parse(sample).lines.find(x => x.text.startsWith('Em đã chờ'));
  assert.strictEqual(l.text, 'Em đã chờ anh suốt mười năm... vậy mà hôm nay anh lại nói chúng ta nên kết thúc.');
});
test('chia câu quá dài mà không mất chữ nào', () => {
  const r = parse(sample, { maxChars: 120 });
  const long = sample.split('\n').find(x => x.startsWith('Đó là một đêm'));
  const parts = r.lines.filter(l => long.includes(l.text.slice(0, 20)) || r.lines.indexOf(l) > r.lines.length - 8).map(l => l.text);
  const joined = parts.join(' ').replace(/\s+/g, ' ');
  assert.ok(r.lines.every(l => l.text.length <= 120), 'mỗi đoạn ≤120 ký tự');
  assert.ok(joined.includes('mọi thứ cô từng tin tưởng') && joined.includes('trong bóng tối của căn phòng nhỏ.'));
  const orig = long.replace(/\s+/g, ' ').trim();
  const got = r.lines.filter(l => orig.includes(l.text)).map(l => l.text).join(' ');
  assert.strictEqual(got, orig, 'ghép lại đúng bằng nguyên văn');
});
test('cảm xúc suy ra từ chỉ dẫn và dấu hiệu trong lời thoại', () => {
  const by = t => parse(sample).lines.find(l => l.text.startsWith(t));
  assert.strictEqual(by('Anh xin lỗi').emotion, 'Lạnh lùng');
  assert.strictEqual(by('Tại sao con').emotion, 'Trách móc');
  assert.strictEqual(by('Cậu ổn không').emotion, 'Ngạc nhiên');
  assert.strictEqual(by('Thôi đừng khóc').emotion, 'Nghẹn ngào');
  assert.strictEqual(by('Trời đã khuya').emotion, 'Bình thường');
});
test('chỉ dẫn diễn xuất ngắn, không chứa lời thoại, rỗng khi bình thường', () => {
  assert.strictEqual(director.buildDirection({}), '');
  const d = director.buildDirection({ emotion: 'Nghẹn ngào', intensity: 5, speed: 0.85, pitch: -1 });
  assert.ok(d.length <= 120 && d.startsWith('bằng giọng') && d.includes('đọc chậm rãi') && d.includes('hạ giọng'));
  for (const e of director.EMOTIONS) assert.ok(director.buildDirection({ emotion: e, ...director.defaults(e) }).length <= 120);
  assert.strictEqual(director.EMOTIONS.length, 15);
});
test('lưu, sửa câu, bảo vệ câu đã duyệt khi phân tích lại', () => {
  const p = store.createProject({ name: 'T' });
  store.saveScript(p.id, sample);
  const s = lines.parseProject(p.id);
  assert.strictEqual(s.scenes, 2); assert.ok(s.estimate.costUsd > 0);
  assert.throws(() => lines.parseProject(p.id), /thay thế/);
  const first = lines.load(p.id).lines[1];
  const u = lines.patchLine(p.id, first.id, { emotion: 'Buồn', model: 'flash' });
  assert.strictEqual(u.emotionFrom, 'user'); assert.strictEqual(u.audioStatus, 'chưa tạo');
  assert.throws(() => lines.patchLine(p.id, first.id, { emotion: 'Bậy' }), /Cảm xúc/);
  assert.throws(() => lines.patchLine(p.id, first.id, { speaker: 'XX' }), /không tồn tại/);
  const d = lines.load(p.id); d.lines[0].audioStatus = 'đã duyệt'; store.writeJson(path.join(store.projectDir(p.id), 'metadata', 'lines.json'), d);
  assert.throws(() => lines.parseProject(p.id, { replace: true }), /đã tạo\/duyệt/);
  assert.ok(lines.parseProject(p.id, { replace: 'force' }).lines > 0);
});
test('đọc file DOCX thật rồi phân tích', async () => {
  const t = await lines.extractText('sample.docx', fs.readFileSync(path.join(__dirname, 'fixtures', 'sample.docx')).toString('base64'));
  const r = parse(t);
  assert.strictEqual(r.lines.length, 2);
  assert.deepStrictEqual(r.lines.map(l => l.speaker), ['VO01', 'NU02']);
  assert.strictEqual(r.lines[1].text, 'Con đi đi!');
});
test('nhập DOCX và TXT', async () => {
  assert.strictEqual(await lines.extractText('a.txt', Buffer.from('﻿Xin chào').toString('base64')), 'Xin chào');
  await assert.rejects(lines.extractText('a.pdf', 'QQ=='), /\.txt và \.docx/);
  await assert.rejects(lines.extractText('a.docx', Buffer.from('không phải zip').toString('base64')), /DOCX không hợp lệ/);
});
