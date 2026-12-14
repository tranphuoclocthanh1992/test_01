'use strict';
// Lưu trữ dữ liệu trên ổ cứng theo cấu trúc VOICE_STUDIO/
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./config');

const PROJECT_SUBDIRS = ['script', 'audio_draft', 'audio_approved', 'scenes', 'final', 'metadata'];
const GLOBAL_DIRS = ['projects', 'voices', 'settings', 'logs'];

function ensureBase() {
  for (const d of GLOBAL_DIRS) fs.mkdirSync(path.join(DATA_DIR, d), { recursive: true });
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
// Ghi nguyên tử: ghi file tạm rồi đổi tên, tránh hỏng dữ liệu khi mất điện
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

const projectsDir = () => path.join(DATA_DIR, 'projects');
function projectDir(id) {
  if (!/^project_\d{3,}$/.test(id)) throw httpError(400, 'Mã dự án không hợp lệ');
  return path.join(projectsDir(), id);
}
function httpError(status, message) { const e = new Error(message); e.status = status; return e; }

function nextProjectId() {
  const nums = fs.readdirSync(projectsDir()).map(n => +(n.match(/^project_(\d+)$/) || [])[1]).filter(Boolean);
  return 'project_' + String((nums.length ? Math.max(...nums) : 0) + 1).padStart(3, '0');
}

function listProjects() {
  ensureBase();
  return fs.readdirSync(projectsDir())
    .filter(n => /^project_\d+$/.test(n))
    .map(n => readJson(path.join(projectsDir(), n, 'metadata', 'project.json'), null))
    .filter(Boolean)
    .sort((a, b) => a.id.localeCompare(b.id));
}

function createProject({ name, description }) {
  ensureBase();
  name = String(name || '').trim();
  if (!name) throw httpError(400, 'Vui lòng nhập tên dự án');
  const id = nextProjectId();
  const dir = projectDir(id);
  for (const s of PROJECT_SUBDIRS) fs.mkdirSync(path.join(dir, s), { recursive: true });
  const now = new Date().toISOString();
  const project = { id, name: name.slice(0, 120), description: String(description || '').slice(0, 500), createdAt: now, updatedAt: now };
  writeJson(path.join(dir, 'metadata', 'project.json'), project);
  return project;
}

function getProject(id) {
  const p = readJson(path.join(projectDir(id), 'metadata', 'project.json'), null);
  if (!p) throw httpError(404, 'Không tìm thấy dự án');
  return p;
}

function updateProject(id, patch) {
  const p = getProject(id);
  if (patch.name !== undefined) {
    const n = String(patch.name).trim();
    if (!n) throw httpError(400, 'Tên dự án không được để trống');
    p.name = n.slice(0, 120);
  }
  if (patch.description !== undefined) p.description = String(patch.description).slice(0, 500);
  p.updatedAt = new Date().toISOString();
  writeJson(path.join(projectDir(id), 'metadata', 'project.json'), p);
  return p;
}

function deleteProject(id) {
  getProject(id);
  fs.rmSync(projectDir(id), { recursive: true, force: true });
}

// Kịch bản gốc (Giai đoạn 4 sẽ phân tích thành cảnh/câu)
function saveScript(id, text) {
  getProject(id);
  const f = path.join(projectDir(id), 'script', 'script.txt');
  fs.writeFileSync(f, String(text));
  updateProject(id, {});
}
function loadScript(id) {
  getProject(id);
  const f = path.join(projectDir(id), 'script', 'script.txt');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
}

const settingsFile = () => path.join(DATA_DIR, 'settings', 'settings.json');
const DEFAULT_SETTINGS = {
  maxLinesPerBatch: 40,        // giới hạn số câu mỗi lần tạo hàng loạt
  budgetLimitUsd: 10,          // ngưỡng cảnh báo chi phí
  defaultModelMode: 'auto',    // auto | quality | economy
  models: { flash: 'gemini-3.8-flash-tts', 'flash-lite': 'gemini-3.8-flash-lite-tts' },
  // Giá THAM KHẢO (USD / 1 triệu token). CHƯA xác minh cho model của bạn – hãy chỉnh theo bảng giá Google.
  pricing: { flash: { inputPerM: 0.5, outputPerM: 10 }, 'flash-lite': { inputPerM: 0.25, outputPerM: 5 } },
  minIntervalMs: 1500,         // giới hạn tốc độ gọi API
  maxRetries: 2,               // số lần thử lại khi lỗi mạng/429/5xx (không thử lại vô hạn)
};
function getSettings() { return { ...DEFAULT_SETTINGS, ...readJson(settingsFile(), {}) }; }
function saveSettings(patch) {
  const s = getSettings();
  const n = (v, lo, hi, d) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
  if (patch.maxLinesPerBatch !== undefined) s.maxLinesPerBatch = Math.round(n(patch.maxLinesPerBatch, 1, 500, s.maxLinesPerBatch));
  if (patch.budgetLimitUsd !== undefined) s.budgetLimitUsd = n(patch.budgetLimitUsd, 0, 100000, s.budgetLimitUsd);
  if (['auto', 'quality', 'economy'].includes(patch.defaultModelMode)) s.defaultModelMode = patch.defaultModelMode;
  if (patch.models) for (const k of ['flash', 'flash-lite']) {
    const id = String(patch.models[k] ?? '').trim();
    if (id) { if (!/^[a-z0-9][a-z0-9.\-]{2,80}$/i.test(id)) throw httpError(400, 'Model ID không hợp lệ'); s.models = { ...s.models, [k]: id }; }
  }
  if (patch.pricing) for (const k of ['flash', 'flash-lite']) for (const f of ['inputPerM', 'outputPerM'])
    if (patch.pricing[k]?.[f] !== undefined) s.pricing = { ...s.pricing, [k]: { ...s.pricing[k], [f]: n(patch.pricing[k][f], 0, 1000, s.pricing[k][f]) } };
  if (patch.minIntervalMs !== undefined) s.minIntervalMs = Math.round(n(patch.minIntervalMs, 0, 60000, s.minIntervalMs));
  if (patch.maxRetries !== undefined) s.maxRetries = Math.round(n(patch.maxRetries, 0, 5, s.maxRetries));
  writeJson(settingsFile(), s);
  return s;
}

module.exports = { DATA_DIR, ensureBase, listProjects, createProject, getProject, updateProject, deleteProject,
  saveScript, loadScript, getSettings, saveSettings, readJson, writeJson, projectDir, httpError };
