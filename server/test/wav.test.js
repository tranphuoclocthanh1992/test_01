'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const { trimTailArtifact } = require('../wav');
const R = 24000;
const tone = (sec, amp, f = 220) => { const b = Buffer.alloc(Math.round(sec * R) * 2); for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(Math.round(amp * 32767 * Math.sin(2 * Math.PI * f * i / R)), i * 2); return b; };
const sil = sec => Buffer.alloc(Math.round(sec * R) * 2);          // im tuyệt đối
const quiet = sec => tone(sec, 0.0006, 90);                       // nền rất nhỏ ~ -65dB như model thật

test('cắt cú nổ to ở cuối sau đoạn im lặng', () => {
  const pcm = Buffer.concat([tone(1.5, 0.18), quiet(0.15), tone(0.18, 1.0, 3000)]);
  const r = trimTailArtifact(pcm, R);
  assert.ok(r.trimmedMs >= 150 && r.trimmedMs <= 400, 'trimmedMs=' + r.trimmedMs);
  assert.ok(r.pcm.length < pcm.length);
});
test('không cắt khi cuối câu bình thường', () => {
  const pcm = Buffer.concat([tone(1.5, 0.18), quiet(0.1)]);
  assert.strictEqual(trimTailArtifact(pcm, R).trimmedMs, 0);
});
test('không cắt từ cuối bình thường sau quãng nghỉ (không chạm mức tối đa)', () => {
  const pcm = Buffer.concat([tone(1.5, 0.18), quiet(0.15), tone(0.3, 0.2)]);
  assert.strictEqual(trimTailArtifact(pcm, R).trimmedMs, 0);
});
test('cắt cả khi cú nổ có khoảng im tuyệt đối xen giữa', () => {
  const pcm = Buffer.concat([tone(1.5, 0.18), quiet(0.15), tone(0.05, 1.0, 3000), sil(0.03), tone(0.1, 1.0, 3000)]);
  assert.ok(trimTailArtifact(pcm, R).trimmedMs >= 150);
});
test('không cắt lời nói khi đuôi chỉ là số 0 đệm thêm', () => {
  const pcm = Buffer.concat([tone(1.5, 0.9), sil(0.5)]);
  assert.strictEqual(trimTailArtifact(pcm, R).trimmedMs, 0);
});
test('file thật có tiếng rè (nếu còn trong bộ nhớ đệm)', { skip: !fs.existsSync(process.env.REAL_WAV || '/nonexistent') }, () => {
  const w = fs.readFileSync(process.env.REAL_WAV), r = trimTailArtifact(w.subarray(44), R);
  assert.ok(r.trimmedMs > 100, 'trimmedMs=' + r.trimmedMs);
});
