'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
process.env.VOICE_STUDIO_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-'));
const voices = require('../voices');

test('tạo 7 nhân vật mẫu với voice ID cố định, không trùng', () => {
  const l = voices.list();
  assert.deepStrictEqual(l.map(v => v.code), ['VO01', 'NU01', 'NAM01', 'NU02', 'NAM02', 'NU03', 'NAM03']);
  assert.strictEqual(new Set(l.map(v => v.voiceId)).size, 7);
  assert.ok(l.every(v => !voices.BUILTIN_CATALOG.some(c => c.name === v.voiceId)), 'voice ID không được là tên giọng của model');
});
test('đổi giọng/tên không làm đổi voice ID, có ghi lịch sử', () => {
  const before = voices.get('NU01').voiceId;
  const v = voices.update('NU01', { name: 'Lan', providerVoice: 'Sulafat' });
  assert.strictEqual(v.voiceId, before); assert.strictEqual(v.providerVoice, 'Sulafat');
  assert.ok(v.history.length >= 2);
});
test('từ chối giọng ngoài danh mục và model sai', () => {
  assert.throws(() => voices.update('NU01', { providerVoice: 'Bậy' }), /danh mục/);
  assert.throws(() => voices.update('NU01', { defaultModel: 'x' }), /Model/);
});
test('giọng nhân bản bắt buộc xác nhận quyền', () => {
  assert.throws(() => voices.update('NU03', { type: 'cloned' }), /xác nhận/);
  const v = voices.update('NU03', { type: 'cloned', consent: { confirmed: true, owner: 'Chính tôi' } });
  assert.strictEqual(v.consent.confirmed, true);
  assert.strictEqual(voices.update('NU03', { type: 'designed' }).consent, null);
});
test('chỉ đổi voice ID khi yêu cầu rõ ràng; khôi phục giữ voice ID', () => {
  const a = voices.get('NAM01').voiceId;
  const b = voices.update('NAM01', { rotateVoiceId: true }).voiceId;
  assert.notStrictEqual(a, b);
  assert.strictEqual(voices.reset('NAM01').voiceId, b);
});
