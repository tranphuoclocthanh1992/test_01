'use strict';
// Đóng gói PCM 16-bit mono thành WAV
function pcmToWav(pcm, sampleRate = 24000, channels = 1) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(sampleRate, 24); h.writeUInt32LE(sampleRate * channels * 2, 28);
  h.writeUInt16LE(channels * 2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
module.exports = { pcmToWav };

// Gemini TTS đôi khi thêm một "cú nổ" to ở cuối audio (sau một đoạn im lặng) → nghe như tiếng rè.
// Nhận diện: sau khoảng im ≥60ms có đoạn ngắn (≤0,5s) chạm gần mức tối đa và to hơn hẳn lời nói → cắt bỏ.
function trimTailArtifact(pcm, rate = 24000) {
  const win = Math.round(rate * 0.01), n = Math.floor(pcm.length / 2 / win);
  if (n < 30) return { pcm, trimmedMs: 0 };
  const db = [], peak = [];
  for (let w = 0; w < n; w++) {
    let sum = 0, pk = 0;
    for (let i = 0; i < win; i++) { const s = pcm.readInt16LE((w * win + i) * 2) / 32768; sum += s * s; pk = Math.max(pk, Math.abs(s)); }
    db.push(10 * Math.log10(sum / win + 1e-12)); peak.push(pk);
  }
  let end = n - 1, burstPeak = 0, burstDb = 0, burstLen = 0;
  while (end >= 0 && (db[end] > -40 || db[end] < -100) && n - end <= 80) {   // im tuyệt đối (<-100dB) xen giữa vẫn thuộc cú nổ
    if (db[end] > -40) { burstPeak = Math.max(burstPeak, peak[end]); burstDb += db[end]; burstLen++; }
    end--;
  }
  if (burstLen < 1 || burstLen > 50 || burstPeak < 0.97) return { pcm, trimmedMs: 0 };
  let silent = 0; while (end >= 0 && db[end] < -40) { silent++; end--; }
  if (silent < 6 || end < 20) return { pcm, trimmedMs: 0 };
  let sp = 0, sc = 0; for (let w = end; w >= 0 && sc < 50; w--) if (db[w] > -40) { sp += db[w]; sc++; }
  if (!sc || burstDb / burstLen < sp / sc + 3) return { pcm, trimmedMs: 0 };       // phải to hơn lời nói ≥3 dB
  const keep = (end + 1 + 5) * win * 2;                                           // giữ lại 50ms im lặng
  return { pcm: pcm.subarray(0, keep), trimmedMs: Math.round((pcm.length - keep) / 2 / rate * 1000) };
}
// Giảm dần ~20ms cuối để không bị tiếng "tách"
function fadeOut(pcm, rate = 24000, ms = 20) {
  const out = Buffer.from(pcm), k = Math.min(Math.round(rate * ms / 1000), out.length / 2);
  for (let i = 0; i < k; i++) { const o = out.length - (k - i) * 2; out.writeInt16LE(Math.round(out.readInt16LE(o) * (1 - i / k)), o); }
  return out;
}
module.exports.trimTailArtifact = trimTailArtifact;
module.exports.fadeOut = fadeOut;
