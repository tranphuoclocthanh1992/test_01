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
    ${d.projects.length ? d.projects.map(p => `<div class="row sp" style="margin-bottom:10px"><span style="width:240px">${esc(p.name)}</span><div class="bar" style="flex:1"><i style="width:0%"></i></div><span class="tag">0%</span></div>`).join('')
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
      if (!confirm('Xóa vĩnh viễn dự án ' + b.dataset.del + ' cùng toàn bộ audio của nó?')) return;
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
        if (!confirm(approved ? 'CẢNH BÁO: có câu đã tạo/duyệt audio. Phân tích lại sẽ thay thế toàn bộ danh sách câu và các chỉnh sửa. Vẫn tiếp tục?' : 'Dự án đã có danh sách câu. Phân tích lại sẽ thay thế các chỉnh sửa hiện tại. Tiếp tục?')) return;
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
      <p class="sub">Việc tạo audio, nghe thử và duyệt từng câu sẽ có ở Giai đoạn 5.</p>`;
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
    const TYPE = { builtin: 'Có sẵn', designed: 'Thiết kế', cloned: 'Nhân bản' };
    const MODEL = { flash: 'Flash TTS (chất lượng)', 'flash-lite': 'Flash-Lite TTS (tiết kiệm)' };
    const G = { M: 'Nam', F: 'Nữ' };
    v.innerHTML = `<h1>Thư viện giọng</h1><p class="sub">7 hồ sơ nhân vật cố định. <b>Voice ID</b> là mã của ứng dụng và được giữ nguyên; <b>giọng nền</b> là giọng có sẵn của model gán cho nhân vật.</p>
    <div class="vgrid">${voices.map(x => `<div class="card vcard" data-c="${x.code}">
      <div class="row sp"><b>${x.code}</b><span class="tag ${x.type === 'cloned' ? 'warn' : ''}">${TYPE[x.type]}</span></div>
      <h2 style="margin:6px 0 2px">${esc(x.name)}</h2><div class="sub" style="margin:0 0 8px;font-size:13px">${G[x.gender]} · giọng nền: <b>${esc(x.providerVoice)}</b></div>
      <p style="font-size:13px;color:var(--mute);margin:0 0 10px">${esc(x.description)}</p>
      <div style="font-size:12px;color:var(--mute)">Voice ID: <code>${esc(x.voiceId)}</code><br>Model mặc định: ${MODEL[x.defaultModel]}</div>
      <div class="row" style="margin-top:12px"><button class="sec" data-edit="${x.code}">Chỉnh sửa</button>
      <button class="sec" data-prev="${x.code}">▶ Nghe thử</button></div><audio controls style="width:100%;margin-top:10px;display:none" data-aud="${x.code}"></audio></div>`).join('')}</div>
    <div id="vedit"></div>`;
    v.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => edit(voices.find(x => x.code === b.dataset.edit)));
    v.querySelectorAll('[data-prev]').forEach(b => b.onclick = guard(async () => {
      const x = voices.find(y => y.code === b.dataset.prev);
      if (!confirm(`Nghe thử ${x.code} sẽ gọi API Gemini (${MODEL[x.defaultModel]}) cho 1 câu mẫu và có thể phát sinh chi phí nhỏ. Cùng cấu hình lần sau sẽ lấy từ bộ nhớ đệm, không tốn thêm. Tiếp tục?`)) return;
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
      <div id="vc" style="display:${x.type === 'cloned' ? 'block' : 'none'}"><div class="phase" style="margin-top:12px">⚠️ Giọng nhân bản chỉ dùng khi bạn có sự cho phép hợp lệ của chủ giọng. Gemini TTS có sẵn có thể không hỗ trợ nhân bản; việc tạo audio sẽ được kiểm tra ở Giai đoạn 3.
        <label>Chủ sở hữu giọng</label><input id="co" value="${esc(x.consent?.owner || '')}">
        <label>Ghi chú về sự cho phép</label><input id="cn" value="${esc(x.consent?.note || '')}">
        <label style="color:var(--text)"><input type="checkbox" id="cc" style="width:auto" ${x.consent?.confirmed ? 'checked' : ''}> Tôi xác nhận đã được chủ giọng cho phép sử dụng</label></div></div>
      <div class="row" style="margin-top:14px"><button id="vsave">Lưu</button><button class="sec" id="vreset">Khôi phục hồ sơ mẫu</button>
        <button class="sec" id="vrot">Đổi voice ID…</button><button class="sec" id="vclose">Đóng</button></div>
      <h2 style="margin-top:20px">Lịch sử thay đổi</h2><div style="font-size:13px;color:var(--mute)">${[...x.history].reverse().map(h => `${new Date(h.at).toLocaleString('vi-VN')} – ${esc(h.change)}`).join('<br>')}</div></div>`;
      box.scrollIntoView({ behavior: 'smooth' });
      $('#vt').onchange = e => ($('#vc').style.display = e.target.value === 'cloned' ? 'block' : 'none');
      const save = patch => guard(async () => { await api('/voices/' + x.code, 'PATCH', patch); toast('Đã lưu', 'ok'); render(); });
      $('#vsave').onclick = () => {
        const patch = { name: $('#vn').value, gender: $('#vg').value, type: $('#vt').value, providerVoice: $('#vp').value, defaultModel: $('#vm').value, description: $('#vd').value, persona: $('#vs').value };
        if (patch.type === 'cloned') patch.consent = { confirmed: $('#cc').checked, owner: $('#co').value, note: $('#cn').value };
        save(patch)();
      };
      $('#vreset').onclick = guard(async () => { if (!confirm('Khôi phục ' + x.code + ' về hồ sơ mẫu? Voice ID được giữ nguyên.')) return; await api(`/voices/${x.code}/reset`, 'POST'); toast('Đã khôi phục', 'ok'); render(); });
      $('#vrot').onclick = () => { if (confirm('Voice ID hiện tại sẽ bị thay bằng mã mới. Chỉ làm khi thật sự cần. Tiếp tục?')) save({ rotateVoiceId: true })(); };
      $('#vclose').onclick = () => (box.innerHTML = '');
    }
  },

  studio(v) {
    v.innerHTML = `<h1>Studio</h1><p class="sub">Nghe, chỉnh, duyệt từng câu thoại.</p>
    <div class="studio"><div class="card list"><h2>Danh sách câu</h2><div class="empty">Chưa có câu thoại.<br>Cần Giai đoạn 4 (phân tích kịch bản).</div></div>
    <div class="card"><h2>Nội dung & diễn xuất</h2><div class="phase">Khu vực chỉnh cảm xúc, giọng, model và trình phát audio sẽ hoạt động ở <b>Giai đoạn 5</b>, sau khi tích hợp TTS (Giai đoạn 3).</div></div></div>`;
  },

  export(v) {
    v.innerHTML = `<h1>Xuất file</h1><p class="sub">Xuất từng cảnh hoặc audio hoàn chỉnh (WAV/MP3).</p>
    <div class="phase">🔧 Sẽ được xây dựng ở <b>Giai đoạn 6</b> bằng FFmpeg: ghép theo thứ tự, khoảng nghỉ, chuẩn hóa âm lượng, fade, nhạc nền tùy chọn.</div>`;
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
    api('/tts/usage').then(u => { const t = u.totals; $('#usage').innerHTML = `<table><tr><td>Lượt gọi API</td><td>${t.calls}</td><td>Lấy từ bộ nhớ đệm</td><td>${t.cacheHits}</td></tr>
      <tr><td>Token nhập</td><td>${t.inputTokens}</td><td>Token audio xuất</td><td>${t.outputTokens}</td></tr>
      <tr><td>Lỗi</td><td>${t.errors}</td><td>Chi phí ước tính</td><td>$${t.costUsd.toFixed(4)}</td></tr></table>`; });
  },
};

async function render() {
  const [route, arg] = (location.hash.replace(/^#\//, '') || 'dashboard').split('/');
  document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('active', a.dataset.r === route || (route === 'project' && a.dataset.r === 'projects')));
  const v = $('#view');
  try { await (views[route] || views.dashboard)(v, arg); } catch (e) { v.innerHTML = `<div class="card"><span class="tag bad">Lỗi</span> ${esc(e.message)}</div>`; }
}
addEventListener('hashchange', render);
render();
api('/system').then(s => { $('#sysinfo').innerHTML = `FFmpeg: ${s.ffmpeg ? '✅' : '❌'}<br>Khóa API: ${s.apiKeyConfigured ? '✅' : '⚠️ chưa cấu hình'}`; });
