'use strict';
// Phân tích kịch bản thành cảnh và câu thoại. Giữ nguyên nội dung câu thoại, không viết lại.
const director = require('./director');

const norm = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/\s+/g, ' ').trim();
const ALIASES = { VO01: ['dan chuyen', 'nguoi ke', 'narrator', 'dan', 'vo'], NU01: ['nu chinh'], NAM01: ['nam chinh'], NU02: ['me chong', 'me'],
  NAM02: ['nguoi cha', 'cha', 'bo'], NU03: ['ban than nu', 'ban nu'], NAM03: ['ban than nam', 'ban nam'] };

function buildSpeakerMap(voices) {
  const m = new Map();
  for (const v of voices) {
    m.set(norm(v.code), v.code); m.set(norm(v.name), v.code);
    for (const a of ALIASES[v.code] || []) if (!m.has(a)) m.set(a, v.code);
  }
  return m;
}
function resolveSpeaker(label, map) {
  const n = norm(label);
  if (map.has(n)) return map.get(n);
  for (const [k, code] of map) if (k.length >= 4 && n.startsWith(k + ' ')) return code;
  return null;
}
const looksLikeName = label => {
  const w = label.trim().split(/\s+/);
  return w.length <= 4 && w.every(x => /^[\p{Lu}]/u.test(x)) && !/[.!?…,]/.test(label);
};

// Cảm xúc: ưu tiên chỉ dẫn sân khấu (trong ngoặc), sau đó tín hiệu trong lời thoại
const STAGE = [
  [/nghẹn/, 'Nghẹn ngào'], [/khóc|nức nở|sụt sùi|rưng rưng/, 'Khóc'], [/giận|quát|hét|gắt|cáu/, 'Tức giận'], [/trách/, 'Trách móc'],
  [/thất vọng|chán/, 'Thất vọng'], [/lạnh lùng|lạnh nhạt|dửng dưng/, 'Lạnh lùng'], [/mỉa|châm biếm|giễu/, 'Mỉa mai'], [/lo lắng|hoảng|sợ|run/, 'Lo lắng'],
  [/ngạc nhiên|sững sờ|bất ngờ/, 'Ngạc nhiên'], [/thì thầm|tâm sự|thủ thỉ|nhỏ giọng/, 'Tâm sự'], [/vui|cười|hạnh phúc|mừng/, 'Hạnh phúc'],
  [/dịu dàng|nhẹ nhàng|âu yếm/, 'Dịu dàng'], [/buồn|chua xót|tủi/, 'Buồn'], [/cao trào|gào/, 'Cao trào'],
];
function detectEmotion(text, note, isNarration) {
  const hint = (note || '').toLowerCase();
  for (const [re, emo] of STAGE) if (hint && re.test(hint)) return { emotion: emo, intensity: /rất|gào|hét|quát|nức nở/.test(hint) ? 5 : 3, from: 'note' };
  const t = text.toLowerCase();
  const bang = (text.match(/!/g) || []).length;
  if (/\?!|!\?/.test(text)) return { emotion: 'Ngạc nhiên', intensity: 4, from: 'text' };
  if (bang >= 2) return { emotion: isNarration ? 'Cao trào' : 'Tức giận', intensity: 4, from: 'text' };
  if (/vậy mà|thế mà|sao anh|sao em|tại sao|đừng nói/.test(t) && /\.\.\.|…/.test(text)) return { emotion: 'Thất vọng', intensity: 3, from: 'text' };
  if (/tại sao|sao (anh|em|mẹ|con|bà|ông)|vì sao/.test(t) && /\?/.test(text)) return { emotion: 'Trách móc', intensity: 3, from: 'text' };
  if (/xin lỗi|nước mắt|đau lòng|đau quá|tan vỡ|cô đơn|một mình|nghẹn|khóc/.test(t)) return { emotion: isNarration ? 'Buồn' : 'Nghẹn ngào', intensity: 3, from: 'text' };
  if (/chờ anh|chờ em|nhớ|buồn|mất/.test(t) && /\.\.\.|…/.test(text)) return { emotion: 'Buồn', intensity: 3, from: 'text' };
  if (!isNarration && /yêu|thương|ôm|ấm áp/.test(t) && !/không yêu|hết yêu/.test(t)) return { emotion: 'Dịu dàng', intensity: 2, from: 'text' };
  if (/hạnh phúc|vui|mừng|cười/.test(t)) return { emotion: 'Hạnh phúc', intensity: 3, from: 'text' };
  if (/lo|sợ|hoảng/.test(t) && /\?|!/.test(text)) return { emotion: 'Lo lắng', intensity: 3, from: 'text' };
  return { emotion: 'Bình thường', intensity: isNarration ? 2 : 3, from: 'default' };
}

// Chia câu quá dài tại dấu kết câu, rồi tại dấu phẩy/chấm phẩy. Nội dung được giữ nguyên, chỉ cắt khoảng trắng ở điểm cắt.
function splitLong(text, max = 220) {
  text = text.trim();
  if (text.length <= max) return [text];
  const cut = (s, re) => { const out = []; let last = 0, m; re.lastIndex = 0;
    while ((m = re.exec(s))) { const end = m.index + m[0].length; out.push(s.slice(last, end)); last = end; }
    if (last < s.length) out.push(s.slice(last)); return out.map(x => x.trim()).filter(Boolean); };
  const pack = pieces => { const out = []; let cur = '';
    for (const p of pieces) { if (cur && (cur + ' ' + p).length > max) { out.push(cur); cur = p; } else cur = cur ? cur + ' ' + p : p; }
    if (cur) out.push(cur); return out; };
  let parts = pack(cut(text, /[^.!?…]+(?:[.!?…]+["”')\]]*|$)/g));
  parts = parts.flatMap(p => p.length <= max ? [p] : pack(cut(p, /[^,;:—–]+(?:[,;:—–]|$)/g)));
  return parts.flatMap(p => { if (p.length <= max) return [p]; const o = []; for (let i = 0; i < p.length; i += max) o.push(p.slice(i, i + max)); return o; }); // phương án cuối
}

const SCENE_RE = /^(?:#{1,3}\s*(.+)|(?:cảnh|canh|scene|màn)\s*(\d+)\s*[:\-–.]?\s*(.*))$/i;
const LABEL_RE = /^\[?([^\[\]:：()]{1,40}?)\]?\s*(?:\(([^)]{1,60})\))?\s*[:：]\s*(\S.*)$/;

function parseScript(text, { voices, settings = {}, maxChars = 220 }) {
  const map = buildSpeakerMap(voices), byCode = Object.fromEntries(voices.map(v => [v.code, v]));
  const warnings = [], scenes = [], lines = [];
  const unknown = new Set();
  let scene = null;
  // Cảnh chỉ được tạo khi có câu thoại đầu tiên → mã cảnh luôn liền mạch, không có cảnh rỗng
  let pending = null;
  const cleanTitle = t => String(t || '').replace(/^(?:cảnh|canh|scene|màn)\s*\d+\s*[:\-–.]?\s*/i, '').trim();
  const newScene = title => { pending = { title: cleanTitle(title) }; };
  const openScene = () => { if (scene && !pending) return; scene = { id: 'SC' + String(scenes.length + 1).padStart(2, '0'), title: (pending || {}).title || '', lineIds: [] }; scenes.push(scene); pending = null; };

  const raw = String(text || '').replace(/^﻿/, '').split(/\r?\n/);
  raw.forEach((ln, idx) => {
    let s = ln.trim();
    if (!s) return;
    if (/^[-=*_]{3,}$/.test(s)) { newScene(''); return; }
    const sm = s.match(SCENE_RE);
    if (sm && s.length <= 100) { newScene((sm[1] || sm[3] || '').trim()); return; }
    let speaker = 'VO01', note = '', body = s, flagged = false, isNarration = true;
    const lm = s.match(LABEL_RE);
    if (lm) {
      const code = resolveSpeaker(lm[1], map);
      if (code) { speaker = code; body = lm[3]; note = lm[2] || ''; isNarration = code === 'VO01'; }
      else if (looksLikeName(lm[1])) { unknown.add(lm[1].trim()); speaker = 'VO01'; body = lm[3]; note = lm[2] || ''; flagged = true; isNarration = false; warnings.push(`Dòng ${idx + 1}: không nhận ra nhân vật "${lm[1].trim()}", tạm gán cho người dẫn chuyện. Hãy chọn lại nhân vật.`); }
    } else if (/^[-–—]\s*\S/.test(s)) { body = s.replace(/^[-–—]\s*/, ''); isNarration = false; flagged = true; warnings.push(`Dòng ${idx + 1}: lời thoại gạch đầu dòng chưa rõ ai nói, tạm gán cho người dẫn chuyện.`); }
    const stage = body.match(/^[\(\[]([^)\]]{1,60})[\)\]]\s*(\S.*)$/);
    if (stage) { note = note ? note + '; ' + stage[1] : stage[1]; body = stage[2]; }
    body = body.trim();
    if (!body) return;
    openScene();

    for (const piece of splitLong(body, maxChars)) {
      const det = detectEmotion(piece, note, isNarration);
      const d = director.defaults(det.emotion);
      const v = byCode[speaker];
      const n = scene.lineIds.length + 1;
      const id = `${scene.id}_LINE${String(n).padStart(3, '0')}`;
      const dramatic = !isNarration && det.emotion !== 'Bình thường' || det.intensity >= 4;
      const mode = settings.defaultModelMode || 'auto';
      const model = mode === 'quality' ? 'flash' : mode === 'economy' ? 'flash-lite' : (dramatic ? 'flash' : (speaker === 'VO01' ? 'flash-lite' : v?.defaultModel || 'flash'));
      lines.push({
        id, scene: scene.id, index: lines.length + 1, source: idx + 1,
        speaker, voiceId: v ? v.voiceId : null, text: piece, note, flagged,
        emotion: det.emotion, emotionFrom: det.from, intensity: det.intensity, speed: d.speed, pitch: d.pitch,
        pauseBeforeMs: scene.lineIds.length === 0 ? 0 : 0,
        pauseAfterMs: (isNarration ? 500 : 350) + (/(\.\.\.|…)["”')]*$/.test(piece) ? 300 : 0),
        model, audioStatus: 'chưa tạo',
      });
      scene.lineIds.push(id);
    }
  });
  return { scenes, lines, warnings, unknownSpeakers: [...unknown] };
}

module.exports = { parseScript, splitLong, detectEmotion, norm };
