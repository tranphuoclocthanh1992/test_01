'use strict';
// Kiểm thử toàn bộ quy trình bằng kịch bản mẫu: môi trường → quyền API → phân tích → tạo audio thật → cache → phiên bản → ghép/xuất.
// Mỗi bước tự đo và báo đạt/cảnh báo/lỗi. Chạy nền, có thể theo dõi tiến độ.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { ROOT, DATA_DIR } = require('./config');
const store = require('./store');
const voices = require('./voices');
const lines = require('./lines');
const tts = require('./tts');
const gen = require('./generate');
const mixer = require('./mixer');
const usage = require('./usage');

const SAMPLE = path.join(ROOT, 'samples', 'kich_ban_mau.txt');
let current = null;

function plan() {
  const text = fs.readFileSync(SAMPLE, 'utf8');
  const parsed = require('./parser').parseScript(text, { voices: voices.list(), settings: store.getSettings() });
  const est = tts.estimate(parsed.lines.map(l => ({ text: l.text, modelKey: l.model })));
  const ff = spawnSync('ffmpeg', ['-version']).status === 0;
  return { lines: parsed.lines.length, scenes: parsed.scenes.length, characters: parsed.lines.reduce((n, l) => n + l.text.length, 0),
    estimate: est, apiCallsExpected: parsed.lines.length + 1, ffmpeg: ff, apiKeyConfigured: !!process.env.GEMINI_API_KEY, maxLinesPerBatch: store.getSettings().maxLinesPerBatch };
}

function lastTailDb(file) {   // mức âm 50ms cuối (dB) – phát hiện "cú nổ" ở đuôi
  const w = fs.readFileSync(file).subarray(44), n = Math.min(w.length / 2, 1200); let s = 0;
  for (let i = w.length / 2 - n; i < w.length / 2; i++) { const x = w.readInt16LE(i * 2) / 32768; s += x * x; }
  return 10 * Math.log10(s / n + 1e-12);
}
function ff(args) { return spawnSync('ffmpeg', ['-hide_banner', '-nostdin', ...args], { encoding: 'utf8' }).stderr || ''; }
function measure(file) {
  const j = ff(['-i', file, '-af', 'loudnorm=print_format=json,volumedetect', '-f', 'null', '-']);
  const lu = j.match(/"input_i"\s*:\s*"(-?[\d.]+|-inf)"/), pk = j.match(/max_volume: (-?[\d.]+) dB/);
  return { lufs: lu && lu[1] !== '-inf' ? +lu[1] : null, peakDb: pk ? +pk[1] : null };
}

async function start({ confirm }) {
  if (confirm !== true) throw store.httpError(400, 'Cần xác nhận trước khi chạy (bước này gọi API Gemini thật và có thể phát sinh chi phí nhỏ).');
  if (current && current.status === 'running') throw store.httpError(409, 'Bài kiểm thử đang chạy.');
  const run = current = { id: 'test_' + Date.now().toString(36), status: 'running', startedAt: new Date().toISOString(), steps: [], stop: false, projectId: null, summary: null };
  (async () => {
    const before = usage.load().totals;
    const step = async (name, fn) => {
      if (run.stop) throw Object.assign(new Error('Đã dừng'), { stopped: true });
      const s = { name, status: 'running', detail: '' }; run.steps.push(s);
      try { const r = await fn(); s.status = r.status || 'ok'; s.detail = r.detail || ''; if (s.status === 'fail') throw Object.assign(new Error(s.detail), { reported: true }); return r; }
      catch (e) { if (s.status === 'running' || s.status === 'ok') { s.status = e.stopped ? 'stopped' : 'fail'; s.detail = e.message; } throw Object.assign(e, { reported: true }); }
    };
    try {
      await step('Môi trường (FFmpeg)', async () => {
        const a = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8' }), b = spawnSync('ffprobe', ['-version'], { encoding: 'utf8' });
        return a.status === 0 && b.status === 0 ? { detail: a.stdout.split('\n')[0] } : { status: 'fail', detail: 'Chưa cài FFmpeg/ffprobe. Cài bằng: winget install Gyan.FFmpeg rồi mở lại ứng dụng.' };
      });
      await step('Khóa API và quyền truy cập model', async () => {
        const a = await tts.checkAccess();
        if (!a.apiKeyConfigured) return { status: 'fail', detail: 'Chưa có khóa API (vào Cài đặt).' };
        const bad = Object.values(a.models).filter(m => !m.available || !m.methods.includes('generateContent'));
        return bad.length ? { status: 'fail', detail: 'Model không dùng được: ' + bad.map(m => m.id).join(', ') + '. Model TTS bạn thấy được: ' + (a.similar || []).join(', ') } : { detail: Object.values(a.models).map(m => m.id).join(' + ') + ' đều khả dụng' };
      });
      let lineIds = [], notes = [];
      await step('Tạo dự án thử và phân tích kịch bản mẫu', async () => {
        const proj = store.createProject({ name: 'KIỂM THỬ ' + new Date().toLocaleString('vi-VN'), description: 'Tự tạo bởi bài kiểm thử' }); run.projectId = proj.id;
        store.saveScript(proj.id, fs.readFileSync(SAMPLE, 'utf8')); const sm = lines.parseProject(proj.id);
        const L = lines.load(proj.id), sp = new Set(L.lines.map(l => l.speaker)), emo = new Set(L.lines.map(l => l.emotion));
        const probs = []; if (sm.scenes !== 2) probs.push(`số cảnh ${sm.scenes} (mong đợi 2)`); if (sm.unknownSpeakers.length) probs.push('nhân vật lạ: ' + sm.unknownSpeakers.join(', '));
        if (sp.size < 3) probs.push('ít hơn 3 nhân vật'); if (emo.size < 4) probs.push('ít hơn 4 loại cảm xúc');
        // Giọng thu sẵn/nhân bản không tạo được bằng TTS → trong dự án thử, tạm đổi sang giọng có sẵn cùng giới tính để vẫn kiểm thử được toàn bộ quy trình
        const vs = voices.list(), ttsOk = vs.filter(v => v.type === 'builtin' || v.type === 'designed');
        for (const l of L.lines) { const v = vs.find(x => x.code === l.speaker);
          if (v && !ttsOk.includes(v)) { const alt = ttsOk.find(x => x.gender === v.gender) || ttsOk[0]; if (!alt) throw store.httpError(400, 'Không có giọng có sẵn nào để kiểm thử.');
            lines.patchLine(proj.id, l.id, { speaker: alt.code }); notes.push(`${v.code} (${v.type === 'recorded' ? 'thu sẵn' : 'nhân bản'}) → ${alt.code} trong bài thử`); } }
        lineIds = L.lines.map(l => l.id);
        return probs.length ? { status: 'warn', detail: probs.join('; ') } : { detail: `${sm.scenes} cảnh, ${sm.lines} câu, ${sp.size} nhân vật, ${emo.size} loại cảm xúc` + (notes.length ? ' · ' + [...new Set(notes)].join(', ') : '') };
      });
      const pid = run.projectId;
      await step('Ước tính chi phí và giới hạn', async () => {
        const pv = gen.preview(pid, { scope: 'all' });
        if (pv.overLimit) return { status: 'fail', detail: `Kịch bản mẫu ${pv.count} câu vượt giới hạn ${pv.maxLinesPerBatch} câu mỗi lần (đây là kiểm tra bảo vệ chi phí hoạt động đúng). Tăng giới hạn trong Cài đặt rồi chạy lại.` };
        return { detail: `${pv.count} câu · ~${pv.apiCalls} lượt gọi · ước tính $${pv.estimate.costUsd.toFixed(3)}` };
      });
      let total = 0, flagged = [], tails = [], trimmed = 0;
      await step('Tạo audio bằng Gemini TTS (thật)', async () => {
        for (const id of lineIds) {
          if (run.stop) throw Object.assign(new Error('Đã dừng'), { stopped: true });
          run.current = id; const l = await gen.generateLine(pid, id); const ln = lines.load(pid).lines.find(x => x.id === id), v = ln.versions[ln.versions.length - 1];
          total += v.durationSec; trimmed += v.trimmedMs || 0;
          const perChar = v.durationSec / ln.text.length, slack = ln.text.length < 30 ? 1.5 : 0;
          if (perChar < 0.04 || perChar > 0.16 + slack / ln.text.length) flagged.push(`${id}: ${v.durationSec.toFixed(1)}s cho ${ln.text.length} ký tự`);
          const tail = lastTailDb(path.join(store.projectDir(pid), 'audio_draft', v.file)); if (tail > -30) tails.push(`${id} (${tail.toFixed(0)}dB)`);
        }
        run.current = null;
        const warns = []; if (flagged.length) warns.push('Thời lượng bất thường (nghi đọc thừa chỉ dẫn hoặc đọc sót): ' + flagged.join('; ')); if (tails.length) warns.push('Đuôi câu còn to bất thường: ' + tails.join(', '));
        const detail = `${lineIds.length} câu, tổng ${total.toFixed(1)}s, tốc độ trung bình ${(lineIds.reduce((n, id) => n + lines.load(pid).lines.find(x => x.id === id).text.length, 0) / total).toFixed(1)} ký tự/giây` + (trimmed ? `, đã cắt ${trimmed}ms tiếng rè cuối câu` : '');
        return warns.length ? { status: 'warn', detail: detail + ' · ' + warns.join(' · ') } : { detail };
      });
      await step('Bộ nhớ đệm (không gọi API lại cho cùng nội dung)', async () => {
        const c0 = usage.load().totals.calls, L0 = lines.load(pid).lines[0];
        const v = voices.list().find(x => x.code === L0.speaker), r = await tts.synthesize({ text: L0.text, modelKey: L0.model, providerVoice: v.providerVoice, direction: require('./director').buildDirection(L0) });
        const c1 = usage.load().totals.calls; return r.cached && c1 === c0 ? { detail: 'Lấy từ bộ nhớ đệm, 0 lượt gọi thêm' } : { status: 'fail', detail: `Không dùng cache (cached=${r.cached}, gọi thêm ${c1 - c0})` };
      });
      await step('Phiên bản: tạo lại 1 câu, câu khác giữ nguyên', async () => {
        const L = lines.load(pid).lines, target = L[1].id, others = JSON.stringify(L.filter(l => l.id !== target));
        const l = await gen.generateLine(pid, target, { fresh: true });
        const after = JSON.stringify(lines.load(pid).lines.filter(x => x.id !== target)); const okFiles = l.versions.every(v => fs.existsSync(path.join(store.projectDir(pid), 'audio_draft', v.file)));
        gen.approve(pid, target, 1);
        return l.versions.length === 2 && others === after && okFiles ? { detail: `${target} có 2 phiên bản, đã duyệt bản v1, ${L.length - 1} câu khác không đổi` } : { status: 'fail', detail: 'Phiên bản/giữ nguyên không đúng' };
      });
      await step('Duyệt toàn bộ và ghép/xuất WAV + MP3', async () => {
        for (const l of lines.load(pid).lines) if (l.audioStatus !== 'đã duyệt') gen.approve(pid, l.id);
        const r = await mixer.exportAudio(pid, { formats: ['wav', 'mp3'], options: {} }), wavE = r.exports.find(e => e.format === 'wav'), mp3E = r.exports.find(e => e.format === 'mp3');
        const o = mixer.getOptions(pid), P = mixer.plan(pid), exp = mixer.buildTimeline(P.items, o).durationSec, m = measure(path.join(store.projectDir(pid), 'final', wavE.file));
        const probs = []; if (Math.abs(wavE.durationSec - exp) > 0.3) probs.push(`độ dài ${wavE.durationSec.toFixed(1)}s lệch dự kiến ${exp.toFixed(1)}s`);
        if (m.lufs === null || Math.abs(m.lufs - o.targetLufs) > 1.5) probs.push(`độ to ${m.lufs}LUFS lệch mục tiêu ${o.targetLufs}`); if (m.peakDb !== null && m.peakDb > -0.4) probs.push(`đỉnh âm ${m.peakDb}dB có nguy cơ rè`);
        if (Math.abs(mp3E.durationSec - wavE.durationSec) > 0.3) probs.push('MP3 lệch độ dài so với WAV');
        const sc = await mixer.exportAudio(pid, { kind: 'scene', sceneId: 'SC01', formats: ['wav'], options: {} });
        run.outputs = { wav: path.join(store.projectDir(pid), 'final', wavE.file), mp3: path.join(store.projectDir(pid), 'final', mp3E.file), scene: path.join(store.projectDir(pid), 'scenes', sc.exports[0].file) };
        const detail = `WAV ${wavE.durationSec.toFixed(1)}s (${m.lufs} LUFS, đỉnh ${m.peakDb} dB) · MP3 ${mp3E.durationSec.toFixed(1)}s · cảnh SC01 ${sc.exports[0].durationSec.toFixed(1)}s`;
        return probs.length ? { status: 'warn', detail: detail + ' · ' + probs.join('; ') } : { detail };
      });
      const after = usage.load().totals;
      run.summary = { apiCalls: after.calls - before.calls, cacheHits: after.cacheHits - before.cacheHits, inputTokens: after.inputTokens - before.inputTokens, outputTokens: after.outputTokens - before.outputTokens, costUsd: after.costUsd - before.costUsd, audioSeconds: total };
      run.status = run.steps.some(s => s.status === 'warn') ? 'warn' : 'done';
    } catch (e) {
      run.status = e.stopped ? 'stopped' : 'error'; run.error = e.message;
      const after = usage.load().totals; run.summary = { apiCalls: after.calls - before.calls, costUsd: after.costUsd - before.costUsd };
    } finally {
      run.finishedAt = new Date().toISOString(); run.current = null;
      try { store.writeJson(path.join(DATA_DIR, 'logs', `selftest_${run.id}.json`), run); } catch {}
    }
  })();
  return status();
}
const status = () => (current ? { id: current.id, status: current.status, steps: current.steps, projectId: current.projectId, summary: current.summary, error: current.error || null, current: current.current || null, outputs: current.outputs || null, stopRequested: current.stop } : { status: 'idle' });
function stop() { if (current && current.status === 'running') current.stop = true; return status(); }

module.exports = { plan, start, status, stop };
