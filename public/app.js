'use strict';
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDur = s => { s = Math.round(s); return `${Math.floor(s / 60)} phút ${s % 60} giây`; };

async function api(path, method = 'GET', body) {
  const r = await fetch('/api' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Lỗi không xác định');
  return j;
}
function toast(msg, kind = '') {
  const t = $('#toast'); t.textContent = msg; t.className = kind; t.style.display = 'block';
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.style.display = 'none'), 3500);
}
const ask = msg => new Promise(res => {
  const o = document.createElement('div'); o.className = 'ov';
  o.innerHTML = '<div class="dlg card"><p style="white-space:pre-wrap"></p><div class="row" style="margin-top:16px;justify-content:flex-end"><button class="sec">Hủy</button><button>Đồng ý</button></div></div>';
  o.querySelector('p').textContent = msg; document.body.appendChild(o);
  const [no, yes] = o.querySelectorAll('button'); const done = v => { o.remove(); res(v); };
  no.onclick = () => done(false); yes.onclick = () => done(true); yes.focus();
});
const guard = fn => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, 'bad'); } };

const views = {
  async dashboard(v) {
    const d = await api('/dashboard');
    v.innerHTML = `<h1>Tổng quan</h1><p class="sub">Tình hình sản xuất của bạn.</p>
    <div class="grid">
      ${[['Tổng số dự án', d.projectCount], ['Tổng thời lượng audio', fmtDur(d.totalAudioSeconds)], ['Số câu đã tạo', d.linesGenerated],
         ['Số câu chờ duyệt', d.linesPendingReview], ['Chi phí ước tính', '$' + d.estimatedCostUsd.toFixed(2)], ['Lượt gọi API', d.apiCalls]]
        .map(([k, val]) => `<div class="card stat"><span>${k}</span><b>${esc(val)}</b></div>`).join('')}
    </div>
    <div class="card"><h2>Tiến độ dự án</h2>
    ${d.projects.length ? d.projects.map(p => `<div class="row sp" style="margin-bottom:10px"><span style="width:240px">${esc(p.name)}</span><div class="bar" style="flex:1"><i style="width:${p.progress}%"></i></div><span class="tag">${p.approved}/${p.lineCount} câu · ${p.progress}%</span></div>`).join('')
      : '<div class="empty">Chưa có dự án. Vào mục <a href="#/projects">Dự án</a> để tạo dự án đầu tiên.</div>'}</div>`;
  },

  async projects(v) {
    const list = await api('/projects');
    v.innerHTML = `<h1>Dự án</h1><p class="sub">Mỗi dự án là một video. Dán kịch bản vào để bắt đầu.</p>
    <div class="card" style="margin-bottom:18px"><h2>Tạo dự án mới</h2>
      <label>Tên dự án / video</label><input id="pn" placeholder="Ví dụ: Mười năm chờ đợi">
      <label>Ghi chú (tùy chọn)</label><input id="pd">
      <div style="margin-top:12px"><button id="pc">Tạo dự án</button></div></div>
    <div class="card"><h2>Danh sách dự án</h2>
    ${list.length ? `<table><tr><th>Mã</th><th>Tên</th><th>Cập nhật</th><th></th></tr>${list.map(p => `<tr><td>${p.id}</td><td>${esc(p.name)}</td>
      <td>${new Date(p.updatedAt).toLocaleString('vi-VN')}</td><td class="row"><button class="sec" data-open="${p.id}">Mở</button><button class="danger" data-del="${p.id}">Xóa</button></td></tr>`).join('')}</table>`
      : '<div class="empty">Chưa có dự án nào.</div>'}</div>`;
    $('#pc').onclick = guard(async () => { const p = await api('/projects', 'POST', { name: $('#pn').value, description: $('#pd').value }); toast('Đã tạo ' + p.id, 'ok'); location.hash = '#/project/' + p.id; });
    v.querySelectorAll('[data-open]').forEach(b => b.onclick = () => (location.hash = '#/project/' + b.dataset.open));
    v.querySelectorAll('[data-del]').forEach(b => b.onclick = guard(async () => {
      if (!await ask('Xóa vĩnh viễn dự án ' + b.dataset.del + ' cùng toàn bộ audio của nó?')) return;
      await api('/projects/' + b.dataset.del, 'DELETE'); render();
    }));
  },

  async project(v, id) {
    const [p, vl] = await Promise.all([api('/projects/' + id), api('/voices')]);
    let L = await api(`/projects/${id}/lines`);
    const voiceOpts = sel => vl.voices.map(x => `<option value="${x.code}" ${x.code === sel ? 'selected' : ''}>${x.code} – ${esc(x.name)}</option>`).join('');
    const opt = (arr, sel) => arr.map(x => `<option ${x === sel ? 'selected' : ''}>${x}</option>`).join('');
    v.innerHTML = `<h1>${esc(p.name)}</h1><p class="sub">${p.id} · Dán hoặc nhập kịch bản, rồi bấm <b>Phân tích</b> để tách cảnh và câu thoại. Bước này không gọi API, không tốn phí.</p>
    <div class="card"><div class="row sp"><label style="margin:0">Kịch bản (nội dung được giữ nguyên, không bị viết lại)</label>
      <span class="row"><input type="file" id="sf" accept=".txt,.docx" style="display:none"><button class="sec" id="sfb">📄 Nhập file TXT / DOCX</button></span></div>
      <textarea id="sc" placeholder="Ví dụ:&#10;# Cảnh 1: Buổi tối cuối cùng&#10;Trời đã khuya, căn bếp chỉ còn ánh đèn vàng.&#10;NU01 (giọng run run): Em đã chờ anh suốt mười năm...&#10;NAM01: Anh xin lỗi.">${esc(p.script)}</textarea>
      <p class="sub" style="font-size:13px;margin:8px 0 0">Quy ước: dòng bắt đầu <code>#</code> hoặc <code>Cảnh 2:</code> hoặc <code>---</code> là cảnh mới · <code>Tên nhân vật: lời thoại</code> (tên hoặc mã như NU01) · <code>(chỉ dẫn)</code> đầu câu chỉ dùng để chọn cảm xúc và không bị đọc · dòng không có nhãn là lời dẫn chuyện.</p>
      <div class="row" style="margin-top:12px"><button id="ss" class="sec">Lưu kịch bản</button><button id="sp">🔎 Phân tích kịch bản</button><button class="sec" onclick="location.hash='#/projects'">← Danh sách dự án</button></div></div>
    <div id="res"></div>`;
    const save = async () => { await api(`/projects/${id}/script`, 'PUT', { text: $('#sc').value }); };
    $('#ss').onclick = guard(async () => { await save(); toast('Đã lưu kịch bản', 'ok'); });
    $('#sfb').onclick = () => $('#sf').click();
    $('#sf').onchange = guard(async e => {
      const f = e.target.files[0]; if (!f) return;
      if (f.size > 15e6) throw new Error('File quá lớn (tối đa 15MB)');
      const buf = new Uint8Array(await f.arrayBuffer()); let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      const r = await api(`/projects/${id}/script/import`, 'POST', { filename: f.name, data: btoa(bin) });
      $('#sc').value = r.text; toast(`Đã nhập ${f.name} (${r.characters} ký tự)`, 'ok'); e.target.value = '';
    });
    $('#sp').onclick = guard(async () => {
      await save();
      let replace = false;
      if (L.lines.length) {
        const approved = L.lines.some(l => ['chờ duyệt', 'đã duyệt'].includes(l.audioStatus));
        if (!await ask(approved ? 'CẢNH BÁO: có câu đã tạo/duyệt audio. Phân tích lại sẽ thay thế toàn bộ danh sách câu và các chỉnh sửa. Vẫn tiếp tục?' : 'Dự án đã có danh sách câu. Phân tích lại sẽ thay thế các chỉnh sửa hiện tại. Tiếp tục?')) return;
        replace = approved ? 'force' : true;
      }
      const sm = await api(`/projects/${id}/parse`, 'POST', { replace });
      toast(`Đã tách ${sm.scenes} cảnh, ${sm.lines} câu`, 'ok'); L = await api(`/projects/${id}/lines`); show();
    });

    function show() {
      const res = $('#res'); if (!L.lines.length) { res.innerHTML = ''; return; }
      const sm = L.summary, e = sm.estimate;
      res.innerHTML = `<div class="grid" style="margin-top:18px">${[['Số cảnh', sm.scenes], ['Số câu', sm.lines], ['Số ký tự', sm.characters.toLocaleString('vi-VN')],
        ['Thời lượng ước tính', fmtDur(e.approxSeconds)], ['Chi phí ước tính (tạo hết)', '$' + e.costUsd.toFixed(3)]].map(([k, x]) => `<div class="card stat"><span>${k}</span><b style="font-size:22px">${esc(x)}</b></div>`).join('')}</div>
      ${sm.warnings.length ? `<div class="card" style="margin-bottom:14px;border-color:var(--warn)"><h2>⚠️ Cần kiểm tra (${sm.warnings.length})</h2><div style="font-size:13px;color:var(--mute)">${sm.warnings.slice(0, 15).map(esc).join('<br>')}${sm.warnings.length > 15 ? '<br>…' : ''}</div></div>` : ''}
      ${L.scenes.map(sc => `<div class="card" style="margin-bottom:14px"><h2>${sc.id}${sc.title ? ' – ' + esc(sc.title) : ''} <span class="tag">${sc.lineIds.length} câu</span></h2>
        <table><tr><th>Mã</th><th>Nhân vật</th><th>Nội dung</th><th>Cảm xúc</th><th>Mạnh</th><th>Model</th><th>Tốc độ · Nghỉ</th></tr>
        ${L.lines.filter(l => l.scene === sc.id).map(l => `<tr data-l="${l.id}" ${l.flagged ? 'style="background:#3d322015"' : ''}>
          <td style="white-space:nowrap;font-size:12px">${l.id}<br><span class="tag">${l.audioStatus}</span></td>
          <td><select data-f="speaker" style="min-width:150px">${voiceOpts(l.speaker)}</select>${l.flagged ? '<div class="tag warn" style="margin-top:4px">chọn lại</div>' : ''}</td>
          <td style="min-width:280px"><textarea data-f="text" style="min-height:54px">${esc(l.text)}</textarea>${l.note ? `<div style="font-size:12px;color:var(--mute)">chỉ dẫn gốc: ${esc(l.note)}</div>` : ''}</td>
          <td><select data-f="emotion">${opt(L.emotions, l.emotion)}</select></td>
          <td><select data-f="intensity">${[1, 2, 3, 4, 5].map(n => `<option ${n === l.intensity ? 'selected' : ''}>${n}</option>`).join('')}</select></td>
          <td><select data-f="model"><option value="flash" ${l.model === 'flash' ? 'selected' : ''}>Flash</option><option value="flash-lite" ${l.model === 'flash-lite' ? 'selected' : ''}>Flash-Lite</option></select></td>
          <td style="font-size:12px;color:var(--mute);white-space:nowrap">×${l.speed} · ${l.pauseAfterMs}ms</td></tr>`).join('')}</table></div>`).join('')}
      <div class="row"><button onclick="location.hash='#/studio/${id}'">🎚 Mở Studio để tạo và duyệt audio →</button></div>`;
      res.querySelectorAll('[data-f]').forEach(el => el.onchange = guard(async () => {
        const tr = el.closest('tr'); const val = el.value;
        try { await api(`/projects/${id}/lines/${tr.dataset.l}`, 'PATCH', { [el.dataset.f]: val }); toast('Đã cập nhật', 'ok'); L = await api(`/projects/${id}/lines`); show(); }
        catch (err) { L = await api(`/projects/${id}/lines`); show(); throw err; }
      }));
    }
    show();
  },

  async voices(v) {
    const { voices, catalog } = await api('/voices');
    const TYPE = { builtin: 'Có sẵn', designed: 'Thiết kế', cloned: 'Nhân bản', recorded: 'Thu sẵn (giọng của bạn)' };
    const MODEL = { flash: 'Flash TTS (chất lượng)', 'flash-lite': 'Flash-Lite TTS (tiết kiệm)' };
    const G = { M: 'Nam', F: 'Nữ' };
    v.innerHTML = `<h1>Thư viện giọng</h1><p class="sub">7 hồ sơ nhân vật cố định. <b>Voice ID</b> là mã của ứng dụng và được giữ nguyên; <b>giọng nền</b> là giọng có sẵn của model gán cho nhân vật.</p>
    <div class="vgrid">${voices.map(x => `<div class="card vcard" data-c="${x.code}">
      <div class="row sp"><b>${x.code}</b><span class="tag ${x.type === 'cloned' ? 'warn' : ''}">${TYPE[x.type]}</span></div>
      <h2 style="margin:6px 0 2px">${esc(x.name)}</h2><div class="sub" style="margin:0 0 8px;font-size:13px">${G[x.gender]} · giọng nền: <b>${esc(x.providerVoice)}</b></div>
      <p style="font-size:13px;color:var(--mute);margin:0 0 10px">${esc(x.description)}</p>
      <div style="font-size:12px;color:var(--mute)">Voice ID: <code>${esc(x.voiceId)}</code><br>Model mặc định: ${MODEL[x.defaultModel]}</div>
      <div class="row" style="margin-top:12px"><button class="sec" data-edit="${x.code}">Chỉnh sửa</button>
      <button class="sec" data-prev="${x.code}" ${x.type === 'recorded' ? 'disabled title="Giọng thu sẵn: tải file thu âm ở Studio"' : ''}>▶ Nghe thử</button></div><audio controls style="width:100%;margin-top:10px;display:none" data-aud="${x.code}"></audio></div>`).join('')}</div>
    <div id="vedit"></div>`;
    v.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => edit(voices.find(x => x.code === b.dataset.edit)));
    v.querySelectorAll('[data-prev]').forEach(b => b.onclick = guard(async () => {
      const x = voices.find(y => y.code === b.dataset.prev);
      if (!await ask(`Nghe thử ${x.code} sẽ gọi API Gemini (${MODEL[x.defaultModel]}) cho 1 câu mẫu và có thể phát sinh chi phí nhỏ. Cùng cấu hình lần sau sẽ lấy từ bộ nhớ đệm, không tốn thêm. Tiếp tục?`)) return;
      b.disabled = true; b.textContent = '⏳ Đang tạo…';
      try {
        const r = await api(`/voices/${x.code}/preview`, 'POST', { confirm: true });
        const a = v.querySelector(`[data-aud=${x.code}]`); a.src = r.url; a.style.display = 'block'; a.play();
        toast(r.cached ? 'Lấy từ bộ nhớ đệm (không tốn phí)' : `Đã tạo ${r.durationSec.toFixed(1)} giây`, 'ok');
      } finally { b.disabled = false; b.textContent = '▶ Nghe thử'; }
    }));

    function edit(x) {
      const box = $('#vedit');
      box.innerHTML = `<div class="card" style="margin-top:18px"><h2>Chỉnh sửa ${x.code} – ${esc(x.name)}</h2>
      <div class="two"><div><label>Tên nhân vật</label><input id="vn" value="${esc(x.name)}"></div>
      <div><label>Giới tính</label><select id="vg">${['M', 'F'].map(g => `<option value="${g}" ${x.gender === g ? 'selected' : ''}>${G[g]}</option>`).join('')}</select></div>
      <div><label>Loại giọng</label><select id="vt">${Object.entries(TYPE).map(([k, t]) => `<option value="${k}" ${x.type === k ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div><label>Giọng nền (Gemini)</label><select id="vp">${catalog.map(c => `<option value="${c.name}" ${x.providerVoice === c.name ? 'selected' : ''}>${c.name} – ${G[c.gender]}, ${c.trait}</option>`).join('')}</select></div>
      <div><label>Model mặc định</label><select id="vm">${Object.entries(MODEL).map(([k, t]) => `<option value="${k}" ${x.defaultModel === k ? 'selected' : ''}>${t}</option>`).join('')}</select></div></div>
      <label>Mô tả</label><input id="vd" value="${esc(x.description)}">
      <label>Chỉ dẫn tính cách (dùng làm chỉ dẫn diễn xuất, không bị đọc thành tiếng)</label><textarea id="vs" style="min-height:70px">${esc(x.persona)}</textarea>
      <div id="vr" style="display:${x.type === 'recorded' ? 'block' : 'none'}"><div class="phase" style="margin-top:12px">🎤 Dùng giọng tự thu của bạn: ứng dụng <b>không</b> tạo audio bằng TTS cho nhân vật này. Ở <b>Studio</b>, mỗi câu của nhân vật này có nút <b>Tải audio thu sẵn</b>; file được đổi sang WAV, cắt khoảng lặng đầu/cuối rồi duyệt và ghép như thường. Chỉ tải audio bạn có quyền sử dụng. Không tốn phí API.</div></div>
      <div id="vc" style="display:${x.type === 'cloned' ? 'block' : 'none'}"><div class="phase" style="margin-top:12px">⚠️ Giọng nhân bản chỉ dùng khi bạn có sự cho phép hợp lệ của chủ giọng. Gemini TTS có sẵn có thể không hỗ trợ nhân bản; việc tạo audio sẽ được kiểm tra ở Giai đoạn 3.
        <label>Chủ sở hữu giọng</label><input id="co" value="${esc(x.consent?.owner || '')}">
        <label>Ghi chú về sự cho phép</label><input id="cn" value="${esc(x.consent?.note || '')}">
        <label style="color:var(--text)"><input type="checkbox" id="cc" style="width:auto" ${x.consent?.confirmed ? 'checked' : ''}> Tôi xác nhận đã được chủ giọng cho phép sử dụng</label></div></div>
      <div class="row" style="margin-top:14px"><button id="vsave">Lưu</button><button class="sec" id="vreset">Khôi phục hồ sơ mẫu</button>
        <button class="sec" id="vrot">Đổi voice ID…</button><button class="sec" id="vclose">Đóng</button></div>
      <h2 style="margin-top:20px">Lịch sử thay đổi</h2><div style="font-size:13px;color:var(--mute)">${[...x.history].reverse().map(h => `${new Date(h.at).toLocaleString('vi-VN')} – ${esc(h.change)}`).join('<br>')}</div></div>`;
      box.scrollIntoView({ behavior: 'smooth' });
      $('#vt').onchange = e => { $('#vc').style.display = e.target.value === 'cloned' ? 'block' : 'none'; $('#vr').style.display = e.target.value === 'recorded' ? 'block' : 'none'; };
      const save = patch => guard(async () => { await api('/voices/' + x.code, 'PATCH', patch); toast('Đã lưu', 'ok'); render(); });
      $('#vsave').onclick = () => {
        const patch = { name: $('#vn').value, gender: $('#vg').value, type: $('#vt').value, providerVoice: $('#vp').value, defaultModel: $('#vm').value, description: $('#vd').value, persona: $('#vs').value };
        if (patch.type === 'cloned') patch.consent = { confirmed: $('#cc').checked, owner: $('#co').value, note: $('#cn').value };
        save(patch)();
      };
      $('#vreset').onclick = guard(async () => { if (!await ask('Khôi phục ' + x.code + ' về hồ sơ mẫu? Voice ID được giữ nguyên.')) return; await api(`/voices/${x.code}/reset`, 'POST'); toast('Đã khôi phục', 'ok'); render(); });
      $('#vrot').onclick = async () => { if (await ask('Voice ID hiện tại sẽ bị thay bằng mã mới. Chỉ làm khi thật sự cần. Tiếp tục?')) save({ rotateVoiceId: true })(); };
      $('#vclose').onclick = () => (box.innerHTML = '');
    }
  },

  async studio(v, pid) {
    const projects = await api('/projects');
    if (!projects.length) { v.innerHTML = `<h1>Studio</h1><div class="phase">Chưa có dự án. Hãy <a href="#/projects">tạo dự án</a> và phân tích kịch bản trước.</div>`; return; }
    pid = pid || localStorage.vsProject; if (!projects.some(p => p.id === pid)) pid = projects[0].id; localStorage.vsProject = pid;
    let L = await api(`/projects/${pid}/lines`), vl = (await api('/voices')).voices, sel = localStorage.vsLine, dirty = false, pollT = null;
    const ST = { 'chưa tạo': '', 'đang tạo': 'warn', 'chờ duyệt': 'warn', 'đã duyệt': 'ok', 'bị từ chối': 'bad', 'lỗi': 'bad' };
    const lineBy = id => L.lines.find(l => l.id === id);
    if (!lineBy(sel)) sel = L.lines[0] && L.lines[0].id;
    v.innerHTML = `<div class="row sp"><div><h1>Studio</h1></div><div class="row"><label style="margin:0">Dự án</label><select id="sp" style="width:260px">${projects.map(p => `<option value="${p.id}" ${p.id === pid ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div></div>
    <div id="bar" class="card" style="margin-bottom:12px"></div>
    ${L.lines.length ? `<div class="studio2"><div class="card list2" id="ll"></div><div><div class="card" id="ed"></div><div class="card player" id="pl"></div></div></div>`
      : `<div class="phase">Dự án này chưa có câu thoại. Vào <a href="#/project/${pid}">trang dự án</a> để phân tích kịch bản.</div>`}
    <div id="modal"></div>`;
    $('#sp').onchange = e => (location.hash = '#/studio/' + e.target.value);
    if (!L.lines.length) return;

    const reload = async keep => { L = await api(`/projects/${pid}/lines`); dirty = false; drawList(); drawEditor(); drawPlayer(); drawBar(); };
    const modal = (html, onOk, okText = 'Xác nhận tạo', onCancel) => new Promise(res => {
      $('#modal').innerHTML = `<div class="ov"><div class="dlg card">${html}<div class="row" style="margin-top:16px;justify-content:flex-end"><button class="sec" id="mc">Hủy</button>${onOk ? `<button id="mo">${okText}</button>` : ''}</div></div></div>`;
      const close = () => ($('#modal').innerHTML = '');
      $('#mc').onclick = () => { close(); res(false); };
      if (onOk) $('#mo').onclick = guard(async () => { await onOk(); close(); res(true); });
    });
    const money = x => '$' + x.toFixed(3);
    // Hộp xác nhận chi phí trước khi gọi API
    async function confirmGen(opts, title) {
      const pv = await api(`/projects/${pid}/generate/preview`, 'POST', opts);
      if (!pv.count) { toast(`Không có câu nào cần tạo (đã duyệt: ${pv.skipped.approved}, chờ duyệt: ${pv.skipped.pending})`); return false; }
      const blocked = pv.overLimit || pv.errors.length;
      const html = `<h2>${title}</h2><table>
        <tr><td>Số câu sẽ tạo</td><td><b>${pv.count}</b></td></tr><tr><td>Số lượt gọi API</td><td><b>${pv.apiCalls}</b> (${pv.cached} câu lấy từ bộ nhớ đệm, miễn phí)</td></tr>
        <tr><td>Bỏ qua (giữ nguyên)</td><td>${pv.skipped.approved} đã duyệt · ${pv.skipped.pending} chờ duyệt${pv.skipped.recorded ? ' · ' + pv.skipped.recorded + ' giọng thu sẵn (bạn tự tải file)' : ''}</td></tr>
        <tr><td>Thời lượng ước tính</td><td>${fmtDur(pv.estimate.approxSeconds)}</td></tr><tr><td>Chi phí ước tính</td><td><b>${money(pv.estimate.costUsd)}</b> (giá tham khảo, có thể lệch)</td></tr></table>
        ${pv.overLimit ? `<p class="tag bad">Vượt giới hạn ${pv.maxLinesPerBatch} câu mỗi lần. Hãy tạo theo cảnh, hoặc tăng giới hạn trong Cài đặt.</p>` : ''}
        ${pv.errors.length ? `<p class="tag bad">${esc(pv.errors[0])}</p>` : ''}
        ${pv.overBudget ? `<p class="tag warn">Chi phí vượt ngưỡng cảnh báo $${pv.budgetLimitUsd}.</p>` : ''}
        <p class="sub" style="font-size:13px;margin:10px 0 0">Nếu gặp lỗi, tiến trình sẽ dừng ngay, không tự gọi lại liên tục.</p>`;
      return modal(html, blocked ? null : async () => {
        if (opts.scope === 'line') { const b = $('#mo'); b.disabled = true; b.textContent = '⏳ Đang tạo…'; await api(`/projects/${pid}/lines/${opts.lineId}/generate`, 'POST', { confirm: true, fresh: !!opts.fresh, allowApproved: !!opts.force }); await reload(); toast('Đã tạo audio', 'ok'); }
        else { const j = await api(`/projects/${pid}/generate/start`, 'POST', { ...opts, confirm: true }); poll(j.id); }
      });
    }
    function poll(id) {
      clearInterval(pollT);
      const tick = guard(async () => {
        const j = await api('/jobs/' + id); drawBar(j);
        if (j.status !== 'running') { clearInterval(pollT); await reload(); toast(j.status === 'done' ? `Hoàn tất ${j.done} câu` : j.status === 'stopped' ? `Đã dừng sau ${j.done} câu` : 'Dừng do lỗi: ' + j.error, j.status === 'done' ? 'ok' : 'bad'); }
        else if (j.done !== poll.last) { poll.last = j.done; L = await api(`/projects/${pid}/lines`); drawList(); }
      });
      pollT = setInterval(tick, 1500); tick();
    }
    function drawBar(j) {
      const cur = lineBy(sel), scene = cur && cur.scene;
      if (j && j.status === 'running') {
        $('#bar').innerHTML = `<div class="row sp"><span>⏳ Đang tạo ${j.done}/${j.total} câu${j.current ? ' (' + j.current + ')' : ''}${j.stopRequested ? ' – đang dừng…' : ''}</span><button class="danger" id="stop" ${j.stopRequested ? 'disabled' : ''}>⏹ Dừng</button></div><div class="bar" style="margin-top:8px"><i style="width:${Math.round(j.done / j.total * 100)}%"></i></div>`;
        $('#stop').onclick = guard(async () => { await api('/jobs/' + j.id + '/stop', 'POST'); });
        return;
      }
      const c = k => L.lines.filter(l => l.audioStatus === k).length;
      $('#bar').innerHTML = `<div class="row sp"><div class="row"><button class="sec" id="b1">🧪 Tạo thử 1 câu</button><button class="sec" id="b2">🎬 Tạo cả cảnh ${scene || ''}</button><button class="sec" id="b3">📚 Tạo toàn bộ</button></div>
        <span style="font-size:13px;color:var(--mute)">${c('đã duyệt')} đã duyệt · ${c('chờ duyệt')} chờ duyệt · ${c('chưa tạo')} chưa tạo · ${c('bị từ chối') + c('lỗi')} cần tạo lại</span></div>`;
      $('#b1').onclick = guard(() => confirmGen({ scope: 'all', limit: 1 }, 'Tạo thử 1 câu đầu tiên chưa có audio'));
      $('#b2').onclick = guard(() => confirmGen({ scope: 'scene', sceneId: scene }, 'Tạo audio cho cảnh ' + scene));
      $('#b3').onclick = guard(() => confirmGen({ scope: 'all' }, 'Tạo audio toàn bộ kịch bản'));
    }
    function drawList() {
      $('#ll').innerHTML = L.scenes.map(sc => `<div class="sc">${sc.id}${sc.title ? ' · ' + esc(sc.title) : ''}</div>` + L.lines.filter(l => l.scene === sc.id).map(l =>
        `<div class="li ${l.id === sel ? 'on' : ''}" data-id="${l.id}"><span class="dot ${ST[l.audioStatus]}" title="${l.audioStatus}"></span><b>${l.speaker}</b> <span>${esc(l.text.slice(0, 60))}${l.text.length > 60 ? '…' : ''}</span></div>`).join('')).join('');
      document.querySelectorAll('.li').forEach(el => el.onclick = async () => { if (dirty && !await ask('Bạn có chỉnh sửa chưa lưu. Bỏ qua?')) return; sel = localStorage.vsLine = el.dataset.id; dirty = false; drawList(); drawEditor(); drawPlayer(); drawBar(); });
    }
    function drawEditor() {
      const l = lineBy(sel); if (!l) return;
      const recV = (vl.find(x => x.code === l.speaker) || {}).type === 'recorded';
      const n = (id, lbl, val, min, max, step) => `<div><label>${lbl}</label><input id="${id}" type="number" min="${min}" max="${max}" step="${step}" value="${val}"></div>`;
      $('#ed').innerHTML = `<div class="row sp"><h2 style="margin:0">${l.id} <span class="tag ${ST[l.audioStatus]}">${l.audioStatus}</span>${l.approvedStale ? ' <span class="tag warn">bản đã duyệt cũ, nội dung đã đổi</span>' : ''}</h2><span class="sub" style="margin:0;font-size:13px">${l.speaker} · ${l.durationSec ? l.durationSec.toFixed(1) + ' giây' : 'chưa có audio'}</span></div>
        ${l.lastError ? `<p class="tag bad" style="margin:8px 0">${esc(l.lastError)}</p>` : ''}
        <label>Nội dung (${l.text.length} ký tự)</label><textarea id="et" style="min-height:90px">${esc(l.text)}</textarea>
        <div class="two"><div><label>Nhân vật / giọng</label><select id="es">${vl.map(x => `<option value="${x.code}" ${x.code === l.speaker ? 'selected' : ''}>${x.code} – ${esc(x.name)}</option>`).join('')}</select></div>
          <div><label>Cảm xúc</label><select id="ee">${L.emotions.map(x => `<option ${x === l.emotion ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
          <div><label>Model</label><select id="em"><option value="flash" ${l.model === 'flash' ? 'selected' : ''}>Flash TTS (chất lượng)</option><option value="flash-lite" ${l.model === 'flash-lite' ? 'selected' : ''}>Flash-Lite TTS (tiết kiệm)</option></select></div>
          ${n('ei', 'Cường độ cảm xúc (1–5)', l.intensity, 1, 5, 1)}${n('esp', 'Tốc độ đọc (0.7–1.3)', l.speed, 0.7, 1.3, 0.01)}${n('epi', 'Cao độ (-2 thấp … +2 cao)', l.pitch, -2, 2, 1)}
          ${n('eb', 'Nghỉ trước (ms)', l.pauseBeforeMs, 0, 5000, 50)}${n('ea', 'Nghỉ sau (ms)', l.pauseAfterMs, 0, 5000, 50)}</div>
        <p style="font-size:13px;color:var(--mute);margin:10px 0 0">Chỉ dẫn diễn xuất gửi kèm: <code>${l.direction ? esc(l.direction) : '(đọc bình thường, không gửi chỉ dẫn)'}</code></p>
        <div class="row" style="margin-top:14px"><button class="sec" id="esv">💾 Lưu chỉnh sửa</button>
          <button id="eg" ${recV ? 'disabled title="Nhân vật này dùng giọng thu sẵn"' : ''}>${(l.versions || []).length ? '🔁 Tạo lại' : '🎙 Tạo audio'}</button><button class="${recV ? '' : 'sec'}" id="erec">🎤 Tải audio thu sẵn</button><input type="file" id="erecf" accept=".wav,.mp3,.m4a,.ogg,.flac,.aac,.webm" style="display:none"><button id="eap" style="background:var(--ok)" ${(l.versions || []).length ? '' : 'disabled'}>✅ Duyệt</button><button class="danger" id="erj" ${(l.versions || []).length ? '' : 'disabled'}>❌ Từ chối</button></div>`;
      $('#ed').querySelectorAll('input,textarea,select').forEach(e => (e.oninput = () => (dirty = true)));
      const patch = () => ({ text: $('#et').value, speaker: $('#es').value, emotion: $('#ee').value, model: $('#em').value, intensity: $('#ei').value, speed: $('#esp').value, pitch: $('#epi').value, pauseBeforeMs: $('#eb').value, pauseAfterMs: $('#ea').value });
      const saveEd = async () => { if (!dirty) return; await api(`/projects/${pid}/lines/${l.id}`, 'PATCH', patch()); dirty = false; await reload(); };
      $('#esv').onclick = guard(async () => { dirty = true; await saveEd(); toast('Đã lưu', 'ok'); });
      $('#eg').onclick = guard(async () => { await saveEd(); const cur = lineBy(sel); const regen = (cur.versions || []).length > 0;
        await confirmGen({ scope: 'line', lineId: sel, fresh: regen, force: cur.audioStatus === 'đã duyệt' || cur.audioStatus === 'chờ duyệt' }, regen ? 'Tạo lại câu ' + sel + ' (phiên bản mới, giữ các bản cũ)' : 'Tạo audio câu ' + sel); });
      $('#erec').onclick = () => $('#erecf').click();
      $('#erecf').onchange = guard(async e => {
        const f = e.target.files[0]; if (!f) return; if (f.size > 40e6) throw new Error('File quá lớn (tối đa ~40MB)');
        await saveEd(); const buf = new Uint8Array(await f.arrayBuffer()); let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
        toast('Đang xử lý file thu âm…'); await api(`/projects/${pid}/lines/${sel}/recording`, 'POST', { filename: f.name, data: btoa(bin) }); toast('Đã nhập audio thu sẵn. Hãy nghe rồi Duyệt.', 'ok'); await reload();
      });
      $('#eap').onclick = guard(async () => { const ver = +($('#vsel') || {}).value || undefined; await api(`/projects/${pid}/lines/${l.id}/approve`, 'POST', { version: ver }); toast('Đã duyệt', 'ok'); await reload(); });
      $('#erj').onclick = guard(async () => { await api(`/projects/${pid}/lines/${l.id}/reject`, 'POST'); toast('Đã từ chối'); await reload(); });
    }
    function drawPlayer() {
      const l = lineBy(sel), vs = (l && l.versions) || [];
      if (!vs.length) { $('#pl').innerHTML = `<span class="sub" style="margin:0">Chưa có audio cho câu này. Bấm <b>Tạo audio</b> (sẽ hiện chi phí để bạn xác nhận).</span>`; return; }
      const cur = l.currentVersion || vs[vs.length - 1].v;
      $('#pl').innerHTML = `<div class="row"><label style="margin:0">Phiên bản</label><select id="vsel" style="width:auto">${vs.map(x => `<option value="${x.v}" ${x.v === cur ? 'selected' : ''}>v${x.v} · ${x.durationSec.toFixed(1)}s · ${x.source === 'recorded' ? '🎤 thu sẵn' : x.model === 'flash' ? 'Flash' : 'Flash-Lite'}${l.approvedVersion === x.v ? ' ✅ đã duyệt' : ''}</option>`).join('')}</select>
        <audio id="au" controls style="flex:1;min-width:260px" src="/api/projects/${pid}/audio/${l.id}/${cur}"></audio></div>`;
      $('#vsel').onchange = e => { $('#au').src = `/api/projects/${pid}/audio/${l.id}/${e.target.value}`; $('#au').play(); };
    }
    drawList(); drawEditor(); drawPlayer(); drawBar();
    api('/jobs/active').then(j => { if (j.id && j.projectId === pid) poll(j.id); });
    v._cleanup = () => clearInterval(pollT);
  },

  async export(v, pid) {
    const projects = await api('/projects');
    if (!projects.length) { v.innerHTML = `<h1>Xuất file</h1><div class="phase">Chưa có dự án.</div>`; return; }
    pid = pid || localStorage.vsProject; if (!projects.some(p => p.id === pid)) pid = projects[0].id; localStorage.vsProject = pid;
    const [X, Lx] = await Promise.all([api(`/projects/${pid}/export`), api(`/projects/${pid}/lines`)]);
    const o = X.options, mus = X.assets.filter(a => a.kind === 'music'), sfxA = X.assets.filter(a => a.kind === 'sfx');
    const fmtSize = b => b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.round(b / 1e3) + ' KB';
    const inp = (id, lbl, val, min, max, step) => `<div><label>${lbl}</label><input id="${id}" type="number" min="${min}" max="${max}" step="${step}" value="${val}"></div>`;
    const ready = X.missingApproved.length === 0 && X.totalLines > 0;
    v.innerHTML = `<div class="row sp"><div><h1>Xuất file</h1><p class="sub" style="margin:0">Ghép các câu đã duyệt theo đúng thứ tự, giữ khoảng nghỉ, chuẩn hóa âm thanh và xuất WAV/MP3.</p></div>
      <div class="row"><label style="margin:0">Dự án</label><select id="xp" style="width:260px">${projects.map(p => `<option value="${p.id}" ${p.id === pid ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div></div>
    <div class="grid" style="margin-top:18px">${[['Câu đã duyệt', `${X.approvedLines}/${X.totalLines}`], ['Thời lượng dự kiến', fmtDur(X.estimatedSeconds)], ['Bản nháp có thể dùng thay', X.draftAvailable], ['Đã xuất', X.history.length + ' file']]
      .map(([k, x]) => `<div class="card stat"><span>${k}</span><b style="font-size:22px">${esc(x)}</b></div>`).join('')}</div>
    ${X.totalLines === 0 ? `<div class="phase">Dự án chưa có câu thoại. Hãy <a href="#/project/${pid}">phân tích kịch bản</a> và tạo audio trong <a href="#/studio/${pid}">Studio</a>.</div>` : `
    ${!ready ? `<div class="card" style="border-color:var(--warn);margin-bottom:14px">⚠️ Còn <b>${X.missingApproved.length}</b> câu chưa có audio đã duyệt (${X.missingApproved.slice(0, 6).join(', ')}${X.missingApproved.length > 6 ? '…' : ''}). Hãy duyệt trong <a href="#/studio/${pid}">Studio</a>, hoặc tick "dùng cả bản nháp" bên dưới.</div>` : ''}
    ${X.stale.length ? `<div class="card" style="border-color:var(--warn);margin-bottom:14px">⚠️ ${X.stale.length} câu đã duyệt nhưng nội dung đã sửa sau đó; bản xuất vẫn dùng audio đã duyệt cũ: ${X.stale.slice(0, 5).join(', ')}</div>` : ''}
    <div class="card" style="margin-bottom:14px"><h2>Tùy chọn ghép</h2><div class="two">
      ${inp('xg', 'Nghỉ giữa các cảnh (ms)', o.sceneGapMs, 0, 10000, 100)}${inp('xl', 'Im lặng đầu file (ms)', o.leadInMs, 0, 10000, 100)}${inp('xt', 'Im lặng cuối file (ms)', o.tailMs, 0, 20000, 100)}
      ${inp('xv', 'Âm lượng giọng (dB)', o.gainDb, -30, 20, 0.5)}${inp('xfi', 'Fade in (ms)', o.fadeInMs, 0, 10000, 50)}${inp('xfo', 'Fade out (ms)', o.fadeOutMs, 0, 20000, 100)}
      <div><label>Chuẩn hóa âm lượng</label><select id="xn"><option value="1" ${o.normalize ? 'selected' : ''}>Bật (đo 2 lượt, chính xác)</option><option value="0" ${!o.normalize ? 'selected' : ''}>Tắt</option></select></div>
      ${inp('xlu', 'Mục tiêu độ to (LUFS, YouTube ≈ -14…-16)', o.targetLufs, -30, -9, 1)}
      <div><label>Kênh</label><select id="xs"><option value="1" ${o.stereo ? 'selected' : ''}>Stereo</option><option value="0" ${!o.stereo ? 'selected' : ''}>Mono</option></select></div>
      <div><label>Chất lượng MP3</label><select id="xk">${[128, 160, 192, 256, 320].map(k => `<option ${k === o.mp3Kbps ? 'selected' : ''}>${k}</option>`).join('')}</select></div></div></div>
    <div class="card" style="margin-bottom:14px"><h2>Nhạc nền <span class="tag">tùy chọn · mặc định không dùng</span></h2>
      <div class="row"><select id="xm" style="width:auto;min-width:260px"><option value="">Không dùng nhạc nền</option>${mus.map(a => `<option value="${a.assetId}" ${o.music && o.music.assetId === a.assetId ? 'selected' : ''}>${esc(a.name)} (${fmtDur(a.durationSec)})</option>`).join('')}</select>
        <input type="file" id="xmf" accept=".wav,.mp3,.m4a,.ogg,.flac" style="display:none"><button class="sec" id="xmb">⬆ Tải nhạc lên</button>${o.music ? `<button class="sec" data-delasset="${o.music.assetId}">Xóa file nhạc</button>` : ''}</div>
      <div class="two" style="margin-top:6px">${inp('xmv', 'Âm lượng nhạc so với gốc (dB)', o.music ? o.music.volumeDb : -20, -50, 0, 1)}
        <div><label>Tự hạ nhạc khi có giọng</label><select id="xmd"><option value="1" ${!o.music || o.music.duck ? 'selected' : ''}>Bật</option><option value="0" ${o.music && !o.music.duck ? 'selected' : ''}>Tắt</option></select></div>
        ${inp('xmfi', 'Nhạc fade in (ms)', o.music ? o.music.fadeInMs : 2000, 0, 20000, 100)}${inp('xmfo', 'Nhạc fade out (ms)', o.music ? o.music.fadeOutMs : 3000, 0, 20000, 100)}</div>
      <p class="sub" style="font-size:13px;margin:6px 0 0">Nhạc tự lặp nếu ngắn hơn video. Chỉ dùng nhạc bạn có quyền sử dụng. Nhạc chỉ vào bản hoàn chỉnh, không vào file từng cảnh.</p></div>
    <div class="card" style="margin-bottom:14px"><h2>Hiệu ứng âm thanh <span class="tag">tùy chọn</span></h2>
      <div class="row"><input type="file" id="xsf" accept=".wav,.mp3,.m4a,.ogg,.flac" style="display:none"><button class="sec" id="xsb">⬆ Tải hiệu ứng lên</button>
        ${sfxA.map(a => `<span class="tag">${esc(a.name)} <a href="#" data-delasset="${a.assetId}" style="color:var(--bad)">✕</a></span>`).join(' ')}</div>
      <div id="sfxl" style="margin-top:10px"></div>
      ${sfxA.length ? `<div class="row" style="margin-top:8px"><button class="sec" id="xsa">＋ Thêm vị trí hiệu ứng</button></div>` : '<p class="sub" style="font-size:13px;margin:8px 0 0">Tải một file hiệu ứng lên để đặt vào đầu file, đầu một cảnh, hoặc một câu.</p>'}</div>
    <div class="card" style="margin-bottom:14px"><h2>Xuất bản hoàn chỉnh</h2><div class="row">
      <label style="margin:0;color:var(--text)"><input type="checkbox" id="xfw" checked style="width:auto"> WAV</label><label style="margin:0;color:var(--text)"><input type="checkbox" id="xfm" style="width:auto"> MP3</label>
      <label style="margin:0;color:var(--text)"><input type="checkbox" id="xdr" style="width:auto" ${ready ? '' : 'checked'}> Dùng cả bản nháp chưa duyệt</label>
      <button id="xgo" ${X.approvedLines + (X.draftAvailable) ? '' : 'disabled'}>🎬 Ghép và xuất</button><span id="xst" class="sub" style="margin:0"></span></div></div>
    <div class="card" style="margin-bottom:14px"><h2>Xuất riêng từng cảnh</h2><table><tr><th>Cảnh</th><th>Đã duyệt</th><th></th></tr>
      ${X.scenes.map(sc => `<tr><td>${sc.id}${sc.title ? ' · ' + esc(sc.title) : ''}</td><td>${sc.approved}/${sc.lines}</td><td><button class="sec" data-scene="${sc.id}">Xuất cảnh này</button></td></tr>`).join('')}</table></div>
    <div class="card" style="margin-bottom:14px"><h2>File đã xuất (${X.history.length})</h2>${X.history.length ? `<table><tr><th>File</th><th>Loại</th><th>Dài</th><th>Dung lượng</th><th>Nghe / tải</th></tr>
      ${X.history.slice(0, 30).map(h => `<tr><td style="font-size:12px;word-break:break-all">${esc(h.file)}${h.withMusic ? ' 🎵' : ''}${h.usedDrafts ? ' <span class="tag warn">có bản nháp</span>' : ''}</td><td>${h.kind === 'scene' ? 'Cảnh ' + h.scene : 'Hoàn chỉnh'} · ${h.format.toUpperCase()}</td><td>${fmtDur(h.durationSec)}</td><td>${fmtSize(h.sizeBytes)}</td>
        <td><audio controls preload="none" style="height:32px;width:220px" src="/api/projects/${pid}/export/file/${h.file}?inline=1"></audio> <a href="/api/projects/${pid}/export/file/${h.file}" download>⬇ Tải</a></td></tr>`).join('')}</table>` : '<div class="empty">Chưa xuất file nào.</div>'}</div>
    <div class="card"><h2>Tải riêng từng đoạn (từng câu)</h2><details><summary style="cursor:pointer;color:var(--mute)">Hiện ${Lx.lines.filter(l => (l.versions || []).length).length} câu đã có audio</summary><table style="margin-top:8px">
      ${Lx.lines.filter(l => (l.versions || []).length).map(l => `<tr><td style="font-size:12px">${l.id}</td><td>${l.speaker}</td><td style="color:var(--mute)">${esc(l.text.slice(0, 70))}</td><td><span class="tag ${l.audioStatus === 'đã duyệt' ? 'ok' : 'warn'}">${l.audioStatus}</span></td><td><a href="/api/projects/${pid}/export/line/${l.id}" download>⬇ WAV</a></td></tr>`).join('')}</table></details></div>`}`;

    $('#xp').onchange = e => (location.hash = '#/export/' + e.target.value);
    if (!X.totalLines) return;
    let sfx = o.sfx.map(x => ({ ...x }));
    const sceneOpts = X.scenes.map(sc => `scene:${sc.id}`), lineOpts = Lx.lines.map(l => `line:${l.id}`);
    const drawSfx = () => { $('#sfxl').innerHTML = sfx.map((s, i) => `<div class="row" style="margin-bottom:6px" data-i="${i}">
      <select data-k="assetId" style="width:auto">${sfxA.map(a => `<option value="${a.assetId}" ${a.assetId === s.assetId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>
      <select data-k="at" style="width:auto"><option value="start" ${s.at === 'start' ? 'selected' : ''}>Đầu file</option>${X.scenes.map(sc => `<option value="scene:${sc.id}" ${s.at === 'scene:' + sc.id ? 'selected' : ''}>Đầu cảnh ${sc.id}</option>`).join('')}${Lx.lines.map(l => `<option value="line:${l.id}" ${s.at === 'line:' + l.id ? 'selected' : ''}>Câu ${l.id}</option>`).join('')}</select>
      <input data-k="offsetMs" type="number" value="${s.offsetMs}" style="width:110px" title="Lệch (ms), âm = sớm hơn"> ms <input data-k="volumeDb" type="number" value="${s.volumeDb}" style="width:90px" title="Âm lượng dB"> dB <button class="sec" data-rm="${i}">✕</button></div>`).join('');
      $('#sfxl').querySelectorAll('[data-k]').forEach(el => el.onchange = () => { const i = +el.closest('[data-i]').dataset.i; sfx[i][el.dataset.k] = ['offsetMs', 'volumeDb'].includes(el.dataset.k) ? +el.value : el.value; });
      $('#sfxl').querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { sfx.splice(+b.dataset.rm, 1); drawSfx(); }); };
    drawSfx(); if ($('#xsa')) $('#xsa').onclick = () => { sfx.push({ assetId: sfxA[0].assetId, at: 'start', offsetMs: 0, volumeDb: -6 }); drawSfx(); };
    const collect = () => ({ sceneGapMs: +$('#xg').value, leadInMs: +$('#xl').value, tailMs: +$('#xt').value, gainDb: +$('#xv').value, fadeInMs: +$('#xfi').value, fadeOutMs: +$('#xfo').value,
      normalize: $('#xn').value === '1', targetLufs: +$('#xlu').value, stereo: $('#xs').value === '1', mp3Kbps: +$('#xk').value, sfx,
      music: $('#xm').value ? { assetId: $('#xm').value, volumeDb: +$('#xmv').value, duck: $('#xmd').value === '1', fadeInMs: +$('#xmfi').value, fadeOutMs: +$('#xmfo').value } : null });
    const upload = (kind, inputId) => guard(async e => {
      const f = e.target.files[0]; if (!f) return; if (f.size > 40e6) throw new Error('File quá lớn (tối đa ~40MB). Hãy dùng MP3.');
      const buf = new Uint8Array(await f.arrayBuffer()); let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      toast('Đang tải lên…'); await api(`/projects/${pid}/assets`, 'POST', { kind, filename: f.name, data: btoa(bin) }); await api(`/projects/${pid}/export/options`, 'PUT', collect()); toast('Đã tải lên ' + f.name, 'ok'); render();
    });
    $('#xmb').onclick = () => $('#xmf').click(); $('#xmf').onchange = upload('music'); $('#xsb').onclick = () => $('#xsf').click(); $('#xsf').onchange = upload('sfx');
    v.querySelectorAll('[data-delasset]').forEach(b => b.onclick = guard(async e => { e.preventDefault(); if (!await ask('Xóa file này khỏi dự án?')) return; await api(`/projects/${pid}/assets/${b.dataset.delasset}`, 'DELETE'); render(); }));
    const exportRun = guard(async body => {
      const st = $('#xst'); st.textContent = '⏳ Đang ghép bằng FFmpeg…'; document.querySelectorAll('#xgo,[data-scene]').forEach(b => (b.disabled = true));
      try { await api(`/projects/${pid}/export/options`, 'PUT', collect()); const r = await api(`/projects/${pid}/export/run`, 'POST', body);
        toast(`Đã xuất ${r.exports.map(e => e.file).join(', ')}${r.warnings.length ? ' – ' + r.warnings[0] : ''}`, r.warnings.length ? '' : 'ok'); render(); }
      finally { st.textContent = ''; document.querySelectorAll('#xgo,[data-scene]').forEach(b => (b.disabled = false)); }
    });
    $('#xgo').onclick = () => { const formats = [$('#xfw').checked && 'wav', $('#xfm').checked && 'mp3'].filter(Boolean); exportRun({ kind: 'final', formats, includeDrafts: $('#xdr').checked }); };
    v.querySelectorAll('[data-scene]').forEach(b => b.onclick = () => { const formats = [$('#xfw').checked && 'wav', $('#xfm').checked && 'mp3'].filter(Boolean); exportRun({ kind: 'scene', sceneId: b.dataset.scene, formats, includeDrafts: $('#xdr').checked }); });
  },

  async settings(v) {
    const [s, sys] = await Promise.all([api('/settings'), api('/system')]);
    v.innerHTML = `<h1>Cài đặt</h1><p class="sub">Kết nối Gemini TTS và bảo vệ chi phí.</p>
    <div class="card" style="margin-bottom:18px"><h2>Khóa API Gemini ${s.apiKeyConfigured ? '<span class="tag ok">Đã cấu hình</span>' : '<span class="tag bad">Chưa có</span>'}</h2>
      <p class="sub" style="margin-bottom:6px">Khóa được lưu trong file <code>.env</code> trên máy bạn và chỉ backend sử dụng; trình duyệt không bao giờ nhận lại khóa.
      Lấy khóa tại <b>aistudio.google.com/apikey</b>.</p>
      <input id="ak" type="password" placeholder="Dán khóa API vào đây" autocomplete="off">
      <div class="row" style="margin-top:12px"><button id="aks">Lưu khóa</button>${s.apiKeyConfigured ? '<button class="sec" id="akd">Xóa khóa</button>' : ''}</div>
      <h2 style="margin-top:20px">Model TTS</h2>
      <label>Model chất lượng – hội thoại, cảm xúc (Flash TTS)</label><input id="m1" value="${esc(s.models.flash)}">
      <label>Model tiết kiệm – dẫn chuyện (Flash-Lite TTS)</label><input id="m2" value="${esc(s.models['flash-lite'])}">
      <div class="two"><div><label>Giá tham khảo Flash: nhập (USD/1M token)</label><input id="p1" type="number" step="0.01" value="${s.pricing.flash.inputPerM}"></div>
      <div><label>Flash: xuất audio (USD/1M token)</label><input id="p2" type="number" step="0.01" value="${s.pricing.flash.outputPerM}"></div>
      <div><label>Flash-Lite: nhập</label><input id="p3" type="number" step="0.01" value="${s.pricing['flash-lite'].inputPerM}"></div>
      <div><label>Flash-Lite: xuất audio</label><input id="p4" type="number" step="0.01" value="${s.pricing['flash-lite'].outputPerM}"></div>
      <div><label>Khoảng cách tối thiểu giữa 2 lần gọi (ms)</label><input id="mi" type="number" value="${s.minIntervalMs}"></div>
      <div><label>Số lần thử lại khi lỗi (0–5)</label><input id="mr" type="number" min="0" max="5" value="${s.maxRetries}"></div></div>
      <p class="sub" style="margin:8px 0 0;font-size:13px">⚠️ Giá ở trên chỉ là số tham khảo chưa xác minh; hãy sửa theo bảng giá Google của bạn để ước tính chi phí đúng.</p>
      <div class="row" style="margin-top:12px"><button class="sec" id="chk" ${s.apiKeyConfigured ? '' : 'disabled'}>🔍 Kiểm tra quyền truy cập model</button><span class="sub" style="margin:0;font-size:13px">Chỉ lấy danh sách model, không tạo audio, không tốn phí.</span></div>
      <div id="chkres" style="margin-top:12px"></div></div>
    <div class="card" style="margin-bottom:18px"><h2>Thống kê API</h2><div id="usage">Đang tải…</div></div>
    <div class="card" style="margin-bottom:18px"><h2>Bảo vệ chi phí</h2>
      <label>Giới hạn số câu mỗi lần tạo hàng loạt</label><input id="ml" type="number" min="1" max="500" value="${s.maxLinesPerBatch}">
      <label>Ngưỡng cảnh báo chi phí (USD)</label><input id="bl" type="number" min="0" step="1" value="${s.budgetLimitUsd}">
      <label>Chế độ chọn model mặc định</label><select id="mm">${[['auto', 'Tự động theo loại câu'], ['quality', 'Chất lượng (Flash TTS)'], ['economy', 'Tiết kiệm (Flash-Lite TTS)']].map(([k, t]) => `<option value="${k}" ${s.defaultModelMode === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <div style="margin-top:12px"><button id="ps">Lưu cài đặt</button></div></div>
    <div class="card" style="margin-bottom:18px"><h2>🧪 Kiểm thử toàn bộ bằng kịch bản mẫu</h2>
      <p class="sub" style="font-size:13px;margin:0 0 10px">Chạy thử cả quy trình với một kịch bản tiếng Việt mẫu: kiểm tra FFmpeg và quyền model, phân tích kịch bản, <b>tạo audio thật bằng Gemini</b>, bộ nhớ đệm, phiên bản, ghép và xuất WAV/MP3; tự đo thời lượng, độ to, tiếng rè cuối câu. Tạo một dự án thử riêng, không đụng vào dự án của bạn.</p>
      <div id="stinfo" class="sub" style="font-size:13px;margin:0 0 10px">Đang tải…</div>
      <div class="row"><button id="stgo">▶ Chạy kiểm thử</button><button class="danger" id="ststop" style="display:none">⏹ Dừng</button></div><div id="stres" style="margin-top:12px"></div></div>
    <div class="card"><h2>Hệ thống</h2><table>
      <tr><td>Node.js</td><td>${esc(sys.node)}</td></tr><tr><td>FFmpeg</td><td>${sys.ffmpeg ? esc(sys.ffmpeg) : '<span class="tag bad">Chưa cài – cần cho Giai đoạn 6</span>'}</td></tr>
      <tr><td>Thư mục dữ liệu</td><td><code>${esc(sys.dataDir)}</code></td></tr></table></div>`;
    $('#aks').onclick = guard(async () => { await api('/settings/api-key', 'PUT', { key: $('#ak').value }); toast('Đã lưu khóa API', 'ok'); render(); });
    const d = $('#akd'); if (d) d.onclick = guard(async () => { await api('/settings/api-key', 'DELETE'); toast('Đã xóa khóa'); render(); });
    $('#ps').onclick = guard(async () => { await api('/settings', 'PUT', { maxLinesPerBatch: $('#ml').value, budgetLimitUsd: $('#bl').value, defaultModelMode: $('#mm').value,
      models: { flash: $('#m1').value, 'flash-lite': $('#m2').value }, minIntervalMs: $('#mi').value, maxRetries: $('#mr').value,
      pricing: { flash: { inputPerM: $('#p1').value, outputPerM: $('#p2').value }, 'flash-lite': { inputPerM: $('#p3').value, outputPerM: $('#p4').value } } }); toast('Đã lưu cài đặt', 'ok'); });
    $('#chk').onclick = guard(async () => {
      $('#chkres').textContent = 'Đang kiểm tra…';
      try {
        const a = await api('/tts/access');
        $('#chkres').innerHTML = Object.entries(a.models).map(([k, m]) => `<div>${m.available ? '✅' : '❌'} <code>${esc(m.id)}</code> – ${m.available ? (m.methods.includes('generateContent') ? 'có quyền, hỗ trợ tạo audio' : 'có model nhưng không thấy generateContent') : 'KHÔNG có trong tài khoản của bạn'}</div>`).join('')
          + (Object.values(a.models).some(m => !m.available) ? `<div class="sub" style="margin-top:8px">Các model TTS tài khoản bạn thấy được: ${a.similar.length ? a.similar.map(n => `<code>${esc(n)}</code>`).join(' ') : '(không có)'}. Sửa Model ID ở trên cho khớp rồi lưu.</div>` : '');
      } catch (e) { $('#chkres').innerHTML = `<span class="tag bad">Lỗi</span> ${esc(e.message)}`; }
    });
    const stIcon = { ok: '✅', warn: '⚠️', fail: '❌', running: '⏳', stopped: '⏹' };
    const drawSt = r => {
      if (!r || r.status === 'idle') { $('#stres').innerHTML = ''; return; }
      const run = r.status === 'running';
      $('#stgo').disabled = run; $('#ststop').style.display = run ? '' : 'none';
      const out = r.outputs, base = f => f.split(/[\\/]/).pop();
      $('#stres').innerHTML = `<table>${r.steps.map(x => `<tr><td style="width:34px">${stIcon[x.status] || ''}</td><td style="width:34%"><b>${esc(x.name)}</b></td><td style="font-size:13px;color:var(--mute)">${esc(x.detail || '')}${x.status === 'running' && r.current ? ' (' + r.current + ')' : ''}</td></tr>`).join('')}</table>
        ${r.status === 'running' ? '<p class="sub" style="font-size:13px">⏳ Đang chạy, có thể mất 1–3 phút…</p>' : `<p style="margin:10px 0 0"><span class="tag ${r.status === 'done' ? 'ok' : r.status === 'warn' ? 'warn' : 'bad'}">${{ done: 'ĐẠT', warn: 'ĐẠT, CÓ CẢNH BÁO', error: 'KHÔNG ĐẠT', stopped: 'ĐÃ DỪNG' }[r.status]}</span> ${r.error ? esc(r.error) : ''}
        ${r.summary ? `<span class="sub" style="font-size:13px"> · ${r.summary.apiCalls} lượt gọi API · chi phí ước tính $${(r.summary.costUsd || 0).toFixed(4)}</span>` : ''}</p>`}
        ${out && r.projectId ? `<p class="sub" style="font-size:13px;margin:10px 0 4px">Nghe kết quả bằng tai để đánh giá chất lượng giọng:</p><audio controls src="/api/projects/${r.projectId}/export/file/${base(out.wav)}?inline=1" style="width:100%"></audio><p style="font-size:13px"><a href="#/export/${r.projectId}">Mở màn Xuất file của dự án thử →</a></p>` : ''}`;
    };
    let stT; const stPoll = () => { clearInterval(stT); stT = setInterval(guard(async () => { const r = await api('/selftest/status'); drawSt(r); if (r.status !== 'running') clearInterval(stT); }), 1500); };
    api('/selftest/plan').then(p => { $('#stinfo').innerHTML = `Kịch bản mẫu: <b>${p.scenes} cảnh, ${p.lines} câu, ${p.characters} ký tự</b> · dự kiến ~${p.apiCallsExpected} lượt gọi API · chi phí ước tính <b>$${p.estimate.costUsd.toFixed(3)}</b> (giá tham khảo) · FFmpeg ${p.ffmpeg ? '✅' : '❌'} · Khóa API ${p.apiKeyConfigured ? '✅' : '❌ chưa có'}`; if (!p.ffmpeg || !p.apiKeyConfigured) $('#stgo').disabled = true; window._stplan = p; });
    api('/selftest/status').then(r => { drawSt(r); if (r.status === 'running') stPoll(); });
    $('#stgo').onclick = guard(async () => { const p = window._stplan; if (!await ask(`Bài kiểm thử sẽ gọi API Gemini thật khoảng ${p.apiCallsExpected} lần cho ${p.lines} câu, chi phí ước tính khoảng $${p.estimate.costUsd.toFixed(3)} (có thể lệch). Tiếp tục?`)) return; drawSt(await api('/selftest/start', 'POST', { confirm: true })); stPoll(); });
    $('#ststop').onclick = guard(async () => { drawSt(await api('/selftest/stop', 'POST')); });
    v._cleanup = () => clearInterval(stT);
    api('/tts/usage').then(u => { const t = u.totals; $('#usage').innerHTML = `<table><tr><td>Lượt gọi API</td><td>${t.calls}</td><td>Lấy từ bộ nhớ đệm</td><td>${t.cacheHits}</td></tr>
      <tr><td>Token nhập</td><td>${t.inputTokens}</td><td>Token audio xuất</td><td>${t.outputTokens}</td></tr>
      <tr><td>Lỗi</td><td>${t.errors}</td><td>Chi phí ước tính</td><td>$${t.costUsd.toFixed(4)}</td></tr></table>`; });
  },
};

async function render() {
  const [route, arg] = (location.hash.replace(/^#\//, '') || 'dashboard').split('/');
  document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('active', a.dataset.r === route || (route === 'project' && a.dataset.r === 'projects')));
  const v = $('#view'); if (v._cleanup) { v._cleanup(); v._cleanup = null; }
  try { await (views[route] || views.dashboard)(v, arg); } catch (e) { v.innerHTML = `<div class="card"><span class="tag bad">Lỗi</span> ${esc(e.message)}</div>`; }
}
addEventListener('hashchange', render);
render();
api('/system').then(s => { $('#sysinfo').innerHTML = `FFmpeg: ${s.ffmpeg ? '✅' : '❌'}<br>Khóa API: ${s.apiKeyConfigured ? '✅' : '⚠️ chưa cấu hình'}`; });
