'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const ENV_FILE = path.join(ROOT, '.env');

// Đọc .env thủ công (không cần thư viện ngoài)
function loadEnv() {
  if (!fs.existsSync(ENV_FILE)) return;
  for (const line of fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
}
loadEnv();

const DATA_DIR = path.resolve(process.env.VOICE_STUDIO_DIR || path.join(ROOT, 'VOICE_STUDIO'));

// Ghi/ cập nhật một biến trong .env và trong process.env (khóa chỉ nằm trên server)
function setEnvVar(name, value) {
  if (!/^[A-Z0-9_]+$/.test(name)) throw new Error('Tên biến không hợp lệ');
  if (/[\r\n]/.test(value)) throw new Error('Giá trị không hợp lệ');
  let lines = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/) : [];
  let found = false;
  lines = lines.map(l => (l.startsWith(name + '=') ? ((found = true), `${name}=${value}`) : l));
  if (!found) lines.push(`${name}=${value}`);
  fs.writeFileSync(ENV_FILE, lines.join('\n').replace(/\n*$/, '\n'), { mode: 0o600 });
  process.env[name] = value;
}

module.exports = { ROOT, DATA_DIR, PORT: Number(process.env.PORT) || 3210, setEnvVar };
