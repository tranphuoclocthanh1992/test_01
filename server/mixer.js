'use strict';
// Ghép audio: dòng thời gian chính xác bằng code (WAV PCM 16-bit mono), xử lý/xuất bằng FFmpeg.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const store = require('./store');
const lines = require('./lines');
const { pcmToWav } = require('./wav');

const RATE = 24000;
const dir = (id, sub) => path.join(store.projectDir(id), sub);
const exportsFile = id => path.join(dir(id, 'metadata'), 'exports.json');
const optionsFile = id => path.join(dir(id, 'metadata'), 'export_options.json');
const assetsFile = id => path.join(dir(id, 'metadata'), 'assets.json');
const bad = m => store.httpError(400, m);

const DEFAULT_OPTIONS = {
  sceneGapMs: 1500, leadInMs: 500, tailMs: 1000,
  gainDb: 0, normalize: true, targetLufs: -16,
  fadeInMs: 300, fadeOutMs: 1500, stereo: true, mp3Kbps: 192,
  music: null,     // { assetId, volumeDb, duck, fadeInMs, fadeOutMs } – chỉ dùng khi người dùng chọn
  sfx: [],         // [{ assetId, at: 'start' | 'scene:SC01' | 'line:SC01_LINE001', offsetMs, volumeDb }]
};
const num = (v, lo, hi, d) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };

function getOptions(id) {
  store.getProject(id);
  return normalizeOptions({ ...DEFAULT_OPTIONS, ...store.readJson(optionsFile(id), {}) });
}
function normalizeOptions(o) {
  const out = { ...DEFAULT_OPTIONS };
  out.sceneGapMs = Math.round(num(o.sceneGapMs, 0, 10000, out.sceneGapMs)); out.leadInMs = Math.round(num(o.leadInMs, 0, 10000, out.leadInMs));
  out.tailMs = Math.round(num(o.tailMs, 0, 20000, out.tailMs)); out.gainDb = num(o.gainDb, -30, 20, 0);
  out.normalize = o.normalize !== false; out.targetLufs = num(o.targetLufs, -30, -9, -16);
  out.fadeInMs = Math.round(num(o.fadeInMs, 0, 10000, out.fadeInMs)); out.fadeOutMs = Math.round(num(o.fadeOutMs, 0, 20000, out.fadeOutMs));
  out.stereo = o.stereo !== false; out.mp3Kbps = [128, 160, 192, 256, 320].includes(+o.mp3Kbps) ? +o.mp3Kbps : 192;
  out.music = o.music && o.music.assetId ? { assetId: String(o.music.assetId), volumeDb: num(o.music.volumeDb, -50, 0, -20), duck: o.music.duck !== false,
    fadeInMs: Math.round(num(o.music.fadeInMs, 0, 20000, 2000)), fadeOutMs: Math.round(num(o.music.fadeOutMs, 0, 20000, 3000)) } : null;
  out.sfx = (Array.isArray(o.sfx) ? o.sfx : []).slice(0, 50).filter(s => s && s.assetId).map(s => ({
    assetId: String(s.assetId), at: /^(start|scene:SC\d+|line:SC\d+_LINE\d+)$/.test(s.at) ? s.at : 'start',
    offsetMs: Math.round(num(s.offsetMs, -5000, 60000, 0)), volumeDb: num(s.volumeDb, -50, 6, -6) }));
  return out;
}
function saveOptions(id, patch) { const o = normalizeOptions({ ...getOptions(id), ...patch }); store.writeJson(optionsFile(id), o); return o; }

// ---- Tài nguyên nhạc nền / hiệu ứng ----
const loadAssets = id => store.readJson(assetsFile(id), []);
function run(bin, args, opts = {}) {
  return new Promise((res, rej) => execFile(bin, args, { maxBuffer: 64 * 1024 * 1024, ...opts }, (e, so, se) => {
    if (e) return rej(e.code === 'ENOENT' ? store.httpError(500, `Chưa cài ${bin}. Hãy cài FFmpeg (winget install Gyan.FFmpeg) rồi khởi động lại ứng dụng.`) : Object.assign(new Error(`${bin} lỗi: ${String(se).trim().split('\n').slice(-4).join(' ')}`), { status: 500 }));
    res({ stdout: so, stderr: se });
  }));
}
async function probeDuration(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
  const d = parseFloat(stdout); if (!Number.isFinite(d) || d <= 0) throw bad('File audio không hợp lệ hoặc không đọc được'); return d;
}
async function addAsset(id, { kind, filename, data }) {
  store.getProject(id);
  if (!['music', 'sfx'].includes(kind)) throw bad('Loại tài nguyên không hợp lệ');
  const ext = path.extname(String(filename || '')).toLowerCase();
  if (!['.wav', '.mp3', '.m4a', '.ogg', '.flac'].includes(ext)) throw bad('Chỉ hỗ trợ .wav .mp3 .m4a .ogg .flac');
  const buf = Buffer.from(String(data || ''), 'base64'); if (!buf.length) throw bad('File rỗng');
  const assetId = 'asset_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const d = path.join(dir(id, 'metadata'), 'assets'); fs.mkdirSync(d, { recursive: true });
  const stored = assetId + ext, f = path.join(d, stored); fs.writeFileSync(f, buf);
  let durationSec; try { durationSec = await probeDuration(f); } catch (e) { fs.rmSync(f, { force: true }); throw e; }
  const a = { assetId, kind, name: path.basename(String(filename)).slice(0, 120), file: stored, durationSec, createdAt: new Date().toISOString() };
  store.writeJson(assetsFile(id), [...loadAssets(id), a]); return a;
}
function removeAsset(id, assetId) {
  const all = loadAssets(id), a = all.find(x => x.assetId === assetId); if (!a) throw store.httpError(404, 'Không tìm thấy tài nguyên');
  fs.rmSync(path.join(dir(id, 'metadata'), 'assets', a.file), { force: true });
  store.writeJson(assetsFile(id), all.filter(x => x.assetId !== assetId));
  const o = getOptions(id); if (o.music && o.music.assetId === assetId) o.music = null; o.sfx = o.sfx.filter(s => s.assetId !== assetId); store.writeJson(optionsFile(id), o);
}
const assetPath = (id, assetId) => { const a = loadAssets(id).find(x => x.assetId === assetId); if (!a) throw bad('Tài nguyên không còn tồn tại: ' + assetId); return { a, file: path.join(dir(id, 'metadata'), 'assets', a.file) }; };

// ---- Đọc WAV ----
function readWav(file) {
  const b = fs.readFileSync(file);
  if (b.length < 44 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw bad('Không phải file WAV: ' + path.basename(file));
  let o = 12, fmt = null, pcm = null;
  while (o + 8 <= b.length) { const id = b.toString('ascii', o, o + 4); let n = b.readUInt32LE(o + 4);
    if (id === 'fmt ') fmt = { ch: b.readUInt16LE(o + 10), rate: b.readUInt32LE(o + 12), bits: b.readUInt16LE(o + 22) };
    if (id === 'data') { n = Math.min(n, b.length - o - 8); pcm = b.subarray(o + 8, o + 8 + n); break; }
    o += 8 + n + (n % 2); }
  if (!fmt || !pcm) throw bad('File WAV hỏng: ' + path.basename(file));
  if (fmt.bits !== 16 || fmt.ch !== 1 || fmt.rate !== RATE) throw bad(`File ${path.basename(file)} có định dạng ${fmt.rate}Hz/${fmt.ch}ch/${fmt.bits}bit, cần 24000Hz mono 16-bit`);
  return pcm;
}

// ---- Kế hoạch ghép ----
function plan(id, { includeDrafts = false, sceneId } = {}) {
  const d = lines.load(id), items = [], missing = [], stale = [], drafts = [];
  for (const l of d.lines) {
    if (sceneId && l.scene !== sceneId) continue;
    const av = (l.versions || []).find(v => v.v === l.approvedVersion);
    let file = null, source = null, v = null;
    if (av && fs.existsSync(path.join(dir(id, 'audio_approved'), av.file))) { file = path.join(dir(id, 'audio_approved'), av.file); source = 'approved'; v = av; if (l.approvedStale) stale.push(l.id); }
    else if (includeDrafts) { const cv = (l.versions || []).find(x => x.v === l.currentVersion); if (cv && fs.existsSync(path.join(dir(id, 'audio_draft'), cv.file))) { file = path.join(dir(id, 'audio_draft'), cv.file); source = 'draft'; v = cv; drafts.push(l.id); } }
    if (!file) { missing.push(l.id); continue; }
    items.push({ line: l, file, source, durationSec: v.durationSec });
  }
  return { items, missing, stale, drafts, scenes: d.scenes };
}

// Dựng dòng thời gian: [lead-in][nghỉ trước + câu + nghỉ sau]… giữa các cảnh có sceneGapMs
function buildTimeline(items, o, { gaps = true } = {}) {
  const sil = ms => Buffer.alloc(Math.round(RATE * ms / 1000) * 2);
  const parts = [sil(o.leadInMs)]; let ms = o.leadInMs; const startMs = { lines: {}, scenes: {} }; let prevScene = null;
  const push = b => { parts.push(b); ms += b.length / 2 / RATE * 1000; };
  for (const it of items) {
    const l = it.line;
    if (prevScene !== null && l.scene !== prevScene && gaps) push(sil(o.sceneGapMs));
    if (l.scene !== prevScene) startMs.scenes[l.scene] = ms;
    prevScene = l.scene;
    push(sil(l.pauseBeforeMs || 0)); startMs.lines[l.id] = ms; push(readWav(it.file)); push(sil(l.pauseAfterMs || 0));
  }
  push(sil(o.tailMs));
  const pcm = Buffer.concat(parts); return { pcm, durationSec: pcm.length / 2 / RATE, startMs };
}

// ---- FFmpeg ----
function graph(o, { D, music, sfx }) {
  const f = []; const duck = !!(music && o.music.duck);
  f.push(`[0:a]volume=${o.gainDb}dB${duck ? ',asplit=2[vA][vB]' : '[vA]'}`);
  const mix = ['[vA]']; let k = 1;
  if (music) {
    f.push(`[${k}:a]atrim=0:${D.toFixed(3)},asetpts=PTS-STARTPTS,volume=${o.music.volumeDb}dB,afade=t=in:st=0:d=${(o.music.fadeInMs / 1000).toFixed(3)},afade=t=out:st=${Math.max(0, D - o.music.fadeOutMs / 1000).toFixed(3)}:d=${(o.music.fadeOutMs / 1000).toFixed(3)}[mu]`);
    if (duck) { f.push('[mu][vB]sidechaincompress=threshold=0.03:ratio=10:attack=30:release=600[md]'); mix.push('[md]'); } else mix.push('[mu]');
    k++;
  }
  for (const s of sfx) { f.push(`[${k}:a]volume=${s.volumeDb}dB,adelay=${Math.max(0, Math.round(s.atMs))}:all=1[s${k}]`); mix.push(`[s${k}]`); k++; }
  f.push(mix.length > 1 ? `${mix.join('')}amix=inputs=${mix.length}:duration=first:normalize=0:dropout_transition=0[mx]` : '[vA]anull[mx]');
  return f;
}
async function render({ wav, D, o, music, sfx, outFile, format }) {
  const inputs = ['-i', wav]; if (music) inputs.push('-stream_loop', '-1', '-i', music); for (const s of sfx) inputs.push('-i', s.file);
  const base = graph(o, { D, music: !!music, sfx });
  const tail = (ln) => `[mx]${ln ? ln + ',' : ''}aresample=48000,aformat=channel_layouts=${o.stereo ? 'stereo' : 'mono'},afade=t=in:st=0:d=${(o.fadeInMs / 1000).toFixed(3)},afade=t=out:st=${Math.max(0, D - o.fadeOutMs / 1000).toFixed(3)}:d=${(o.fadeOutMs / 1000).toFixed(3)},alimiter=limit=0.944[out]`;
  let ln = '';
  if (o.normalize) {
    const I = o.targetLufs, pre = [...base, `[mx]loudnorm=I=${I}:TP=-1.5:LRA=11:print_format=json[o]`];
    const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostdin', ...inputs, '-filter_complex', pre.join(';'), '-map', '[o]', '-f', 'null', '-']);
    const m = stderr.match(/\{[^{}]*"input_i"[^{}]*\}/); 
    if (m) { const j = JSON.parse(m[0]); if (Number.isFinite(+j.input_i)) ln = `loudnorm=I=${I}:TP=-1.5:LRA=11:measured_I=${j.input_i}:measured_TP=${j.input_tp}:measured_LRA=${j.input_lra}:measured_thresh=${j.input_thresh}:offset=${j.target_offset}:linear=true`; }
  }
  const codec = format === 'mp3' ? ['-c:a', 'libmp3lame', '-b:a', o.mp3Kbps + 'k'] : ['-c:a', 'pcm_s16le'];
  await run('ffmpeg', ['-hide_banner', '-nostdin', '-y', ...inputs, '-filter_complex', [...base, tail(ln)].join(';'), '-map', '[out]', ...codec, outFile]);
}

const slug = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'project';
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
let busy = false;

async function exportAudio(id, { kind = 'final', sceneId, formats = ['wav'], includeDrafts = false, options } = {}) {
  if (busy) throw store.httpError(409, 'Đang có một lần xuất khác. Hãy chờ xong.');
  const o = options ? normalizeOptions({ ...getOptions(id), ...options }) : getOptions(id);
  formats = [...new Set((formats || ['wav']).filter(f => ['wav', 'mp3'].includes(f)))]; if (!formats.length) throw bad('Chưa chọn định dạng (WAV/MP3)');
  const p = plan(id, { includeDrafts, sceneId: kind === 'scene' ? sceneId : undefined });
  if (kind === 'scene' && !p.items.length && !p.missing.length) throw store.httpError(404, 'Không tìm thấy cảnh');
  if (p.missing.length) throw bad(`Còn ${p.missing.length} câu chưa có audio đã duyệt (${p.missing.slice(0, 5).join(', ')}${p.missing.length > 5 ? '…' : ''}). Hãy duyệt hết, hoặc chọn "dùng cả bản nháp".`);
  if (!p.items.length) throw bad('Chưa có câu nào để ghép');
  busy = true; const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsmix-'));
  try {
    const isScene = kind === 'scene';
    const oo = isScene ? { ...o, music: null, sfx: [], leadInMs: Math.min(o.leadInMs, 300), tailMs: Math.min(o.tailMs, 500), fadeInMs: Math.min(o.fadeInMs, 100), fadeOutMs: Math.min(o.fadeOutMs, 300) } : o;
    const tl = buildTimeline(p.items, oo, { gaps: !isScene });
    const wav = path.join(tmp, 'timeline.wav'); fs.writeFileSync(wav, pcmToWav(tl.pcm, RATE));
    let music = null, sfx = [];
    if (oo.music) music = assetPath(id, oo.music.assetId).file;
    for (const s of oo.sfx) {
      const { file } = assetPath(id, s.assetId); let base = 0;
      if (s.at.startsWith('scene:')) { if (!(s.at.slice(6) in tl.startMs.scenes)) continue; base = tl.startMs.scenes[s.at.slice(6)]; }
      else if (s.at.startsWith('line:')) { if (!(s.at.slice(5) in tl.startMs.lines)) continue; base = tl.startMs.lines[s.at.slice(5)]; }
      sfx.push({ file, volumeDb: s.volumeDb, atMs: base + s.offsetMs });
    }
    const outDir = dir(id, isScene ? 'scenes' : 'final'); fs.mkdirSync(outDir, { recursive: true });
    const base = isScene ? `${sceneId}_${stamp()}` : `${slug(store.getProject(id).name)}_final_${stamp()}`;
    const results = [];
    for (const fmt of formats) {
      let name = `${base}.${fmt}`, n = 1;
      while (fs.existsSync(path.join(outDir, name))) name = `${base}_${++n}.${fmt}`;        // không bao giờ ghi đè file đã xuất
      const outFile = path.join(outDir, name);
      await render({ wav, D: tl.durationSec, o: oo, music, sfx, outFile, format: fmt });
      const rec = { id: 'exp_' + Date.now().toString(36) + fmt, kind, scene: isScene ? sceneId : null, file: name, dirName: isScene ? 'scenes' : 'final', format: fmt,
        durationSec: await probeDuration(outFile), sizeBytes: fs.statSync(outFile).size, createdAt: new Date().toISOString(), lines: p.items.length,
        usedDrafts: p.drafts.length, staleApproved: p.stale.length, withMusic: !!music, sfxCount: sfx.length, normalized: oo.normalize, targetLufs: oo.targetLufs };
      results.push(rec);
    }
    store.writeJson(exportsFile(id), [...store.readJson(exportsFile(id), []), ...results]);
    return { exports: results, warnings: [ ...(p.stale.length ? [`${p.stale.length} câu đã duyệt nhưng nội dung đã đổi sau đó (vẫn dùng bản đã duyệt): ${p.stale.slice(0, 5).join(', ')}`] : []),
      ...(p.drafts.length ? [`Đã dùng bản nháp chưa duyệt cho ${p.drafts.length} câu.`] : []) ] };
  } finally { busy = false; fs.rmSync(tmp, { recursive: true, force: true }); }
}

function overview(id) {
  const p = plan(id, { includeDrafts: true }), pa = plan(id), o = getOptions(id);
  const clip = pa.items.reduce((n, i) => n + i.durationSec, 0);
  const pauses = pa.items.reduce((n, i) => n + ((i.line.pauseBeforeMs || 0) + (i.line.pauseAfterMs || 0)) / 1000, 0);
  const sceneIds = pa.scenes.map(s => s.id);
  const gaps = Math.max(0, new Set(pa.items.map(i => i.line.scene)).size - 1) * o.sceneGapMs / 1000;
  const total = lines.load(id).lines.length;
  return { totalLines: total, approvedLines: pa.items.length, missingApproved: pa.missing, stale: pa.stale, draftAvailable: p.items.length - pa.items.length,
    estimatedSeconds: clip + pauses + gaps + (o.leadInMs + o.tailMs) / 1000,
    scenes: pa.scenes.map(s => ({ id: s.id, title: s.title, lines: s.lineIds.length, approved: pa.items.filter(i => i.line.scene === s.id).length })),
    options: o, assets: loadAssets(id), history: store.readJson(exportsFile(id), []).reverse(), sceneIds };
}
function exportFile(id, name) {
  if (!/^[A-Za-z0-9_\-]+\.(wav|mp3)$/.test(name)) throw bad('Tên file không hợp lệ');
  for (const sub of ['final', 'scenes']) { const f = path.join(dir(id, sub), name); if (fs.existsSync(f)) return f; }
  throw store.httpError(404, 'Không tìm thấy file');
}
function lineFile(id, lineId) {
  const l = lines.load(id).lines.find(x => x.id === lineId); if (!l) throw store.httpError(404, 'Không tìm thấy câu');
  const a = (l.versions || []).find(v => v.v === l.approvedVersion), c = (l.versions || []).find(v => v.v === l.currentVersion), v = a || c;
  if (!v) throw store.httpError(404, 'Câu này chưa có audio');
  return { file: path.join(dir(id, a ? 'audio_approved' : 'audio_draft'), v.file), name: v.file };
}

module.exports = { overview, getOptions, saveOptions, addAsset, removeAsset, exportAudio, exportFile, lineFile, plan, buildTimeline, readWav, DEFAULT_OPTIONS, probeDuration };
