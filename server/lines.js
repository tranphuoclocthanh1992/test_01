'use strict';
// Lưu danh sách cảnh/câu của dự án tại metadata/lines.json
const fs = require('fs');
const path = require('path');
const store = require('./store');
const voices = require('./voices');
const parser = require('./parser');
const director = require('./director');
const tts = require('./tts');

const file = id => path.join(store.projectDir(id), 'metadata', 'lines.json');
const MODELS = ['flash', 'flash-lite'];
const STATUS = ['chưa tạo', 'đang tạo', 'chờ duyệt', 'đã duyệt', 'bị từ chối', 'lỗi'];

function load(id) { store.getProject(id); return store.readJson(file(id), { scenes: [], lines: [], parsedAt: null }); }
const save = (id, d) => store.writeJson(file(id), d);

function parseProject(id, { replace = false } = {}) {
  const text = store.loadScript(id);
  if (!text.trim()) throw store.httpError(400, 'Dự án chưa có kịch bản. Hãy dán hoặc nhập kịch bản trước.');
  const cur = load(id);
  if (cur.lines.length && !replace) throw store.httpError(409, 'Dự án đã có danh sách câu. Phân tích lại sẽ thay thế toàn bộ chỉnh sửa hiện tại.');
  if (cur.lines.some(l => ['chờ duyệt', 'đã duyệt'].includes(l.audioStatus)) && replace !== 'force')
    throw store.httpError(409, 'Có câu đã tạo/duyệt audio. Để tránh mất công, hãy xác nhận thay thế rõ ràng.');
  const r = parser.parseScript(text, { voices: voices.list(), settings: store.getSettings() });
  if (!r.lines.length) throw store.httpError(400, 'Không tìm thấy câu thoại nào trong kịch bản.');
  const data = { scenes: r.scenes, lines: r.lines, warnings: r.warnings, unknownSpeakers: r.unknownSpeakers, parsedAt: new Date().toISOString() };
  save(id, data);
  return summary(data);
}

function summary(d) {
  const chars = d.lines.reduce((n, l) => n + l.text.length, 0);
  const est = tts.estimate(d.lines.map(l => ({ text: l.text, modelKey: l.model })));
  return { scenes: d.scenes.length, lines: d.lines.length, characters: chars, warnings: d.warnings || [], unknownSpeakers: d.unknownSpeakers || [],
    estimate: est, longest: d.lines.reduce((m, l) => Math.max(m, l.text.length), 0) };
}

function get(id) { const d = load(id); d.lines.forEach(l => (l.direction = director.buildDirection(l))); return { ...d, summary: summary(d), emotions: director.EMOTIONS }; }

// Đọc-sửa-ghi một câu (đồng bộ nên không bị xen ngang giữa tiến trình tạo audio và thao tác của người dùng)
function mutate(id, lineId, fn) {
  const d = load(id), l = d.lines.find(x => x.id === lineId);
  if (!l) throw store.httpError(404, 'Không tìm thấy câu');
  const r = fn(l, d); save(id, d); return r === undefined ? l : r;
}

// Sửa một câu: chỉ cho phép các trường an toàn; đổi nội dung/cảm xúc/giọng/model sẽ đưa trạng thái về "chưa tạo" nếu chưa duyệt
function patchLine(id, lineId, patch) {
  const d = load(id), l = d.lines.find(x => x.id === lineId);
  if (!l) throw store.httpError(404, 'Không tìm thấy câu');
  const num = (v, lo, hi) => { v = Number(v); if (!Number.isFinite(v)) throw store.httpError(400, 'Giá trị số không hợp lệ'); return Math.min(hi, Math.max(lo, v)); };
  let touched = false;
  if (patch.text !== undefined) {
    const t = String(patch.text).trim();
    if (!t) throw store.httpError(400, 'Nội dung câu không được để trống');
    if (t.length > tts.MAX_CHARS) throw store.httpError(400, `Câu quá dài (${t.length}/${tts.MAX_CHARS}). Hãy chia nhỏ.`);
    if (t !== l.text) { l.text = t; touched = true; }
  }
  if (patch.speaker !== undefined) {
    const v = voices.list().find(x => x.code === patch.speaker);
    if (!v) throw store.httpError(400, 'Nhân vật không tồn tại');
    if (l.speaker !== v.code) { l.speaker = v.code; l.voiceId = v.voiceId; l.flagged = false; touched = true; }
  }
  if (patch.emotion !== undefined) {
    if (!director.EMOTIONS.includes(patch.emotion)) throw store.httpError(400, 'Cảm xúc không hợp lệ');
    if (l.emotion !== patch.emotion) { l.emotion = patch.emotion; l.emotionFrom = 'user'; touched = true;
      if (patch.speed === undefined && patch.pitch === undefined) Object.assign(l, director.defaults(patch.emotion)); }
  }
  if (patch.intensity !== undefined) { l.intensity = Math.round(num(patch.intensity, 1, 5)); touched = true; }
  if (patch.speed !== undefined) { l.speed = num(patch.speed, 0.7, 1.3); touched = true; }
  if (patch.pitch !== undefined) { l.pitch = Math.round(num(patch.pitch, -2, 2)); touched = true; }
  if (patch.pauseBeforeMs !== undefined) l.pauseBeforeMs = Math.round(num(patch.pauseBeforeMs, 0, 5000));
  if (patch.pauseAfterMs !== undefined) l.pauseAfterMs = Math.round(num(patch.pauseAfterMs, 0, 5000));
  if (patch.model !== undefined) { if (!MODELS.includes(patch.model)) throw store.httpError(400, 'Model không hợp lệ'); if (l.model !== patch.model) { l.model = patch.model; touched = true; } }
  if (touched) { l.audioStatus = 'chưa tạo'; if (l.approvedVersion) l.approvedStale = true; }   // file đã duyệt vẫn được giữ nguyên trên đĩa
  save(id, d);
  return l;
}

// Nhập file TXT/DOCX → văn bản thuần
async function extractText(filename, base64) {
  const buf = Buffer.from(String(base64 || ''), 'base64');
  if (!buf.length) throw store.httpError(400, 'File rỗng');
  if (buf.length > 15 * 1024 * 1024) throw store.httpError(400, 'File quá lớn (tối đa 15MB)');
  const ext = path.extname(String(filename || '')).toLowerCase();
  if (ext === '.txt') return buf.toString('utf8').replace(/^﻿/, '');
  if (ext === '.docx') {
    if (buf.slice(0, 2).toString() !== 'PK') throw store.httpError(400, 'File DOCX không hợp lệ');
    const r = await require('mammoth').extractRawText({ buffer: buf });
    return r.value;
  }
  throw store.httpError(400, 'Chỉ hỗ trợ file .txt và .docx');
}

module.exports = { mutate, load, parseProject, get, patchLine, extractText, summary, STATUS };
