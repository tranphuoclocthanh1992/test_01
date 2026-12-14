'use strict';
// Bộ chỉ dẫn diễn xuất: chuyển cảm xúc/cường độ/tốc độ/cao độ thành một cụm chỉ dẫn NGẮN gửi qua API.
// Chỉ dẫn không được trộn vào lời thoại và phải ngắn (khối dài từng bị model đọc thành tiếng).
const EMOTIONS = ['Bình thường', 'Buồn', 'Nghẹn ngào', 'Khóc', 'Tức giận', 'Trách móc', 'Thất vọng', 'Hạnh phúc', 'Dịu dàng',
  'Lạnh lùng', 'Mỉa mai', 'Lo lắng', 'Ngạc nhiên', 'Tâm sự', 'Cao trào'];

// phrase: cách diễn đạt; speed/pitch/pause: giá trị mặc định gợi ý theo cảm xúc
const PROFILE = {
  'Bình thường': { phrase: '', speed: 1, pitch: 0 },
  'Buồn': { phrase: 'buồn, nhẹ, trầm lắng', speed: 0.92, pitch: -1 },
  'Nghẹn ngào': { phrase: 'nghẹn ngào, run run như sắp khóc', speed: 0.85, pitch: -1 },
  'Khóc': { phrase: 'khóc nức nở, đứt quãng', speed: 0.85, pitch: 0 },
  'Tức giận': { phrase: 'tức giận, dồn nén', speed: 1.08, pitch: 1 },
  'Trách móc': { phrase: 'trách móc, đau lòng', speed: 0.97, pitch: 0 },
  'Thất vọng': { phrase: 'thất vọng, chán nản', speed: 0.9, pitch: -1 },
  'Hạnh phúc': { phrase: 'vui vẻ, ấm áp', speed: 1.03, pitch: 1 },
  'Dịu dàng': { phrase: 'dịu dàng, êm ái', speed: 0.95, pitch: 0 },
  'Lạnh lùng': { phrase: 'lạnh lùng, dửng dưng', speed: 0.95, pitch: -1 },
  'Mỉa mai': { phrase: 'mỉa mai, giễu cợt', speed: 1, pitch: 0 },
  'Lo lắng': { phrase: 'lo lắng, hơi gấp', speed: 1.05, pitch: 1 },
  'Ngạc nhiên': { phrase: 'ngạc nhiên', speed: 1.03, pitch: 1 },
  'Tâm sự': { phrase: 'thủ thỉ, tâm sự', speed: 0.95, pitch: 0 },
  'Cao trào': { phrase: 'căng thẳng, dồn dập, cao trào', speed: 1.05, pitch: 1 },
};

function defaults(emotion) { const p = PROFILE[emotion] || PROFILE['Bình thường']; return { speed: p.speed, pitch: p.pitch }; }

// Trả về cụm như "bằng giọng nghẹn ngào, run run như sắp khóc, đọc chậm, hạ giọng" (rỗng nếu đọc bình thường)
function buildDirection({ emotion = 'Bình thường', intensity = 3, speed = 1, pitch = 0 } = {}) {
  const p = PROFILE[emotion] || PROFILE['Bình thường'];
  const parts = [];
  if (p.phrase) parts.push((intensity <= 2 ? 'hơi ' : intensity >= 5 ? 'rất ' : '') + p.phrase);
  if (speed <= 0.88) parts.push('đọc chậm rãi'); else if (speed < 0.97) parts.push('đọc chậm');
  else if (speed >= 1.08) parts.push('đọc nhanh'); else if (speed > 1.03) parts.push('đọc hơi nhanh');
  if (pitch < 0) parts.push('hạ giọng'); else if (pitch > 0) parts.push('cao giọng hơn');
  if (!parts.length) return '';
  return ('bằng giọng ' + parts.join(', ')).slice(0, 120);
}

module.exports = { EMOTIONS, PROFILE, defaults, buildDirection };
