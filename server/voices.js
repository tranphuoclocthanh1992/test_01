'use strict';
// Thư viện giọng: 7 hồ sơ nhân vật cố định, lưu ở VOICE_STUDIO/voices/voices.json
const path = require('path');
const { DATA_DIR } = require('./config');
const store = require('./store');

// Danh mục giọng có sẵn của Gemini TTS (tên do Google đặt, KHÔNG phải voice ID của ứng dụng).
// Giới tính/đặc điểm lấy theo tài liệu công khai của Google; có thể cần cập nhật khi model đổi.
const BUILTIN_CATALOG = [
  ['Zephyr', 'F', 'Sáng'], ['Puck', 'M', 'Vui tươi'], ['Charon', 'M', 'Rõ ràng, thông tin'], ['Kore', 'F', 'Chắc chắn'],
  ['Fenrir', 'M', 'Hào hứng'], ['Leda', 'F', 'Trẻ trung'], ['Orus', 'M', 'Chắc chắn'], ['Aoede', 'F', 'Nhẹ nhàng'],
  ['Callirrhoe', 'F', 'Dễ chịu'], ['Autonoe', 'F', 'Sáng'], ['Enceladus', 'M', 'Hơi thở'], ['Iapetus', 'M', 'Rõ ràng'],
  ['Umbriel', 'M', 'Thoải mái'], ['Algieba', 'M', 'Mượt'], ['Despina', 'F', 'Mượt'], ['Erinome', 'F', 'Rõ ràng'],
  ['Algenib', 'M', 'Khàn'], ['Rasalgethi', 'M', 'Thông tin'], ['Laomedeia', 'F', 'Lạc quan'], ['Achernar', 'F', 'Mềm'],
  ['Alnilam', 'M', 'Chắc chắn'], ['Schedar', 'M', 'Đều'], ['Gacrux', 'F', 'Trưởng thành'], ['Pulcherrima', 'F', 'Thẳng thắn'],
  ['Achird', 'M', 'Thân thiện'], ['Zubenelgenubi', 'M', 'Đời thường'], ['Vindemiatrix', 'F', 'Dịu dàng'],
  ['Sadachbia', 'M', 'Sống động'], ['Sadaltager', 'M', 'Am hiểu'], ['Sulafat', 'F', 'Ấm'],
].map(([name, gender, trait]) => ({ name, gender, trait }));

const CATALOG_NAMES = new Set(BUILTIN_CATALOG.map(v => v.name));
const EMOTION_RANGE_NOTE = 'Tiếng Việt, giọng miền Bắc chuẩn, phát âm rõ dấu thanh.';

// 7 hồ sơ mẫu. voiceId là mã cố định của ứng dụng; providerVoice là giọng có sẵn của model được gán cho hồ sơ.
const DEFAULTS = [
  { code: 'VO01', name: 'Người dẫn chuyện', gender: 'M', providerVoice: 'Charon', defaultModel: 'flash-lite',
    description: 'Giọng trưởng thành, ấm, truyền cảm, có chiều sâu, kể chuyện như đang tâm sự.',
    persona: 'Người kể chuyện trưởng thành, giọng ấm, chậm rãi, tâm sự thân mật như đang kể cho một người bạn nghe.' },
  { code: 'NU01', name: 'Nữ chính', gender: 'F', providerVoice: 'Aoede', defaultModel: 'flash',
    description: 'Giọng nữ trẻ, tự nhiên, mềm mại; thể hiện được buồn, tủi thân, tổn thương, tức giận.',
    persona: 'Người phụ nữ trẻ, giọng mềm, tự nhiên; dễ nghẹn khi tổn thương, bùng lên khi bị oan ức.' },
  { code: 'NAM01', name: 'Nam chính', gender: 'M', providerVoice: 'Orus', defaultModel: 'flash',
    description: 'Giọng nam trưởng thành, trầm ấm, rõ lời; bình tĩnh, yêu thương, thất vọng, tức giận.',
    persona: 'Người đàn ông trưởng thành, trầm ấm, rõ lời, kiềm chế; tức giận thì nén xuống thay vì quát.' },
  { code: 'NU02', name: 'Mẹ chồng', gender: 'F', providerVoice: 'Gacrux', defaultModel: 'flash',
    description: 'Giọng nữ trung niên, sắc, có uy; khó chịu, trách móc, lạnh lùng.',
    persona: 'Người phụ nữ trung niên, giọng sắc và có uy, hay trách móc, lạnh lùng, hơi kẻ cả.' },
  { code: 'NAM02', name: 'Người cha', gender: 'M', providerVoice: 'Algenib', defaultModel: 'flash',
    description: 'Giọng nam trung niên, điềm đạm, chậm rãi, từng trải.',
    persona: 'Người đàn ông trung niên, điềm đạm, nói chậm, giọng từng trải, ít khi lên giọng.' },
  { code: 'NU03', name: 'Bạn thân nữ', gender: 'F', providerVoice: 'Leda', defaultModel: 'flash',
    description: 'Giọng nữ trẻ, gần gũi, tự nhiên, có cảm xúc.',
    persona: 'Cô gái trẻ, gần gũi, nói chuyện đời thường, thẳng thắn và giàu cảm xúc.' },
  { code: 'NAM03', name: 'Bạn thân nam', gender: 'M', providerVoice: 'Zubenelgenubi', defaultModel: 'flash',
    description: 'Giọng nam trẻ, thân thiện, tự nhiên, đời thường.',
    persona: 'Chàng trai trẻ, thân thiện, nói năng đời thường, tự nhiên, hơi hài hước.' },
];

const file = () => path.join(DATA_DIR, 'voices', 'voices.json');
const TYPES = ['builtin', 'designed', 'cloned', 'recorded'];   // recorded = dùng file thu âm của chính bạn, không gọi TTS
const MODELS = ['flash', 'flash-lite'];

function seed() {
  const now = new Date().toISOString();
  return DEFAULTS.map(d => ({
    code: d.code,
    voiceId: `voice_${d.code.toLowerCase()}`,   // cố định, không đổi khi chưa có yêu cầu rõ ràng
    name: d.name, gender: d.gender, description: d.description,
    type: 'builtin', providerVoice: d.providerVoice, persona: d.persona,
    defaultModel: d.defaultModel,
    consent: null, history: [{ at: now, change: 'Tạo hồ sơ mẫu' }],
    createdAt: now, updatedAt: now,
  }));
}

function list() {
  store.ensureBase();
  let v = store.readJson(file(), null);
  if (!Array.isArray(v) || !v.length) { v = seed(); store.writeJson(file(), v); }
  return v;
}

const bad = m => store.httpError(400, m);
const get = (code, voices = list()) => {
  const v = voices.find(x => x.code === code);
  if (!v) throw store.httpError(404, 'Không tìm thấy nhân vật');
  return v;
};

function update(code, patch) {
  const voices = list();
  const v = get(code, voices);
  const changes = [];
  const set = (k, val, label) => { if (v[k] !== val) { changes.push(`${label}: ${v[k]} → ${val}`); v[k] = val; } };

  if (patch.name !== undefined) { const n = String(patch.name).trim(); if (!n) throw bad('Tên nhân vật không được để trống'); set('name', n.slice(0, 60), 'Tên'); }
  if (patch.gender !== undefined) { if (!['M', 'F'].includes(patch.gender)) throw bad('Giới tính không hợp lệ'); set('gender', patch.gender, 'Giới tính'); }
  if (patch.description !== undefined) set('description', String(patch.description).slice(0, 400), 'Mô tả');
  if (patch.persona !== undefined) set('persona', String(patch.persona).slice(0, 600), 'Chỉ dẫn tính cách');
  if (patch.defaultModel !== undefined) { if (!MODELS.includes(patch.defaultModel)) throw bad('Model không hợp lệ'); set('defaultModel', patch.defaultModel, 'Model mặc định'); }

  if (patch.type !== undefined) {
    if (!TYPES.includes(patch.type)) throw bad('Loại giọng không hợp lệ');
    set('type', patch.type, 'Loại giọng');
  }
  if (patch.providerVoice !== undefined) {
    const pv = String(patch.providerVoice).trim();
    if (v.type !== 'cloned' && !CATALOG_NAMES.has(pv)) throw bad('Giọng này không có trong danh mục Gemini');
    if (!pv) throw bad('Chưa chọn giọng');
    set('providerVoice', pv, 'Giọng nền');
  }
  if (v.type === 'cloned') {
    const c = patch.consent;
    const cur = v.consent;
    if (c) {
      if (c.confirmed !== true || !String(c.owner || '').trim()) throw bad('Giọng nhân bản cần xác nhận đã được phép và ghi rõ chủ sở hữu giọng');
      v.consent = { confirmed: true, owner: String(c.owner).trim().slice(0, 120), note: String(c.note || '').slice(0, 300), at: new Date().toISOString() };
      changes.push('Cập nhật xác nhận quyền sử dụng giọng nhân bản');
    } else if (!cur) throw bad('Giọng nhân bản cần xác nhận đã được phép và ghi rõ chủ sở hữu giọng');
  } else if (v.consent) { v.consent = null; }

  // Đổi voiceId chỉ khi người dùng yêu cầu rõ ràng (rotateVoiceId: true)
  if (patch.rotateVoiceId === true) {
    const next = `voice_${code.toLowerCase()}_${Date.now().toString(36)}`;
    changes.push(`Voice ID: ${v.voiceId} → ${next}`); v.voiceId = next;
  }

  if (changes.length) {
    v.updatedAt = new Date().toISOString();
    v.history.push({ at: v.updatedAt, change: changes.join('; ') });
    store.writeJson(file(), voices);
  }
  return v;
}

function reset(code) {
  const voices = list();
  const i = voices.findIndex(x => x.code === code);
  if (i < 0) throw store.httpError(404, 'Không tìm thấy nhân vật');
  const d = seed().find(x => x.code === code);
  if (!d) throw bad('Chỉ khôi phục được 7 hồ sơ mẫu');
  d.history = [...voices[i].history, { at: new Date().toISOString(), change: 'Khôi phục về hồ sơ mẫu (voice ID giữ nguyên)' }];
  d.voiceId = voices[i].voiceId;
  voices[i] = d;
  store.writeJson(file(), voices);
  return d;
}

module.exports = { list, get: c => get(c), update, reset, BUILTIN_CATALOG, EMOTION_RANGE_NOTE };
