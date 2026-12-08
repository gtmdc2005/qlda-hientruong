/* QLDA – Hiện trường: ứng dụng web ngoại tuyến cho iPad / iPhone.
   Dữ liệu lưu trên máy (IndexedDB); thay đổi xếp vào hàng chờ và tự gửi lên Google Apps Script khi có mạng. */
'use strict';

// Máy chủ mặc định (cổng Google Apps Script của Thiên Sơn) – kỹ sư không phải nhập
const DEFAULT_SERVER = 'https://script.google.com/macros/s/AKfycbz_h-qm0pfp5EA49gopLgl1_27Zym0Eg_5xF1IhDnIykFmhya5NEF7K93FRLTgbtJ0f/exec';

const QUESTIONS = ['Có xảy ra tai nạn lao động trong ngày không?', 'Có công tác nào bị trễ tiến độ không?',
  'Thi công có bị ảnh hưởng thời tiết không?', 'Có khách quan trọng đến thăm dự án không?',
  'Có công việc nào không thi công được không?', 'Có cần hỗ trợ gì từ BGĐ, công ty không?'];
const LABOR = ['Công nhật', 'Đội khoán', 'Cơ giới + công nhật', 'Thầu phụ', 'Kỹ thuật'];
const TASK_STATUS = ['Chưa làm', 'Đang làm', 'Hoàn thành', 'Tạm dừng', 'Hủy'];
const HOURS = [7, 11, 13, 17];
const WMO = { 0: ['Nắng, trời quang', 'nang'], 1: ['Nắng, ít mây', 'nang'], 2: ['Có mây', 'nang'], 3: ['Nhiều mây, âm u', 'nang'], 45: ['Sương mù', 'nang'], 48: ['Sương mù', 'nang'],
  51: ['Mưa phùn nhẹ', 'mua'], 53: ['Mưa phùn', 'mua'], 55: ['Mưa phùn dày', 'mua'], 61: ['Mưa nhỏ', 'mua'], 63: ['Mưa vừa', 'mua'], 65: ['Mưa to', 'mua'],
  80: ['Mưa rào nhẹ', 'mua'], 81: ['Mưa rào', 'mua'], 82: ['Mưa rào rất to', 'mua'], 95: ['Dông', 'bao'], 96: ['Dông kèm mưa đá', 'bao'], 99: ['Dông mạnh, mưa đá', 'bao'] };

// ------------------------------------------------------------ IndexedDB
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('qlda-hientruong', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('outbox', { keyPath: 'id', autoIncrement: true }); };
      r.onsuccess = () => { DB.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  tx(store, mode, fn) {
    return new Promise((res, rej) => {
      const t = DB.db.transaction(store, mode), s = t.objectStore(store);
      const out = fn(s);
      t.oncomplete = () => res(out instanceof IDBRequest ? out.result : out);
      t.onerror = () => rej(t.error);
    });
  },
  get: k => DB.tx('kv', 'readonly', s => s.get(k)),
  set: (k, v) => DB.tx('kv', 'readwrite', s => s.put(v, k)),
  outbox: () => DB.tx('outbox', 'readonly', s => s.getAll()),
  push: item => DB.tx('outbox', 'readwrite', s => s.add(item)),
  put: item => DB.tx('outbox', 'readwrite', s => s.put(item)),
  del: id => DB.tx('outbox', 'readwrite', s => s.delete(id)),
};

// ------------------------------------------------------------ trạng thái
const S = { server: '', token: '', user: null, projects: [], pid: null, data: null, tab: 'report', date: today(), syncing: false, lastError: '' };
const $ = (sel, el = document) => el.querySelector(sel);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function today(off = 0) { const d = new Date(Date.now() + off * 86400000); return d.toLocaleDateString('sv-SE'); }
function addDays(iso, n) { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); }
function vnDate(iso) { if (!iso) return ''; const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${d}/${m}/${y}`; }
function toast(msg, ms = 2500) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(t._h); t._h = setTimeout(() => t.hidden = true, ms); }
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

// ------------------------------------------------------------ gọi máy chủ
async function api(payload) {
  const r = await fetch(S.server, { method: 'POST', body: JSON.stringify(Object.assign({ token: S.token }, payload)), redirect: 'follow' });
  const j = await r.json();
  if (!j.ok) { const e = new Error(j.error || 'Lỗi máy chủ'); e.server = true; e.relogin = j.relogin; throw e; }
  return j;
}

async function enqueue(action, body, replaceKey) {
  if (replaceKey) {                          // chỉ giữ bản mới nhất (vd báo cáo cùng ngày)
    for (const it of await DB.outbox()) if (it.key === replaceKey) await DB.del(it.id);
  }
  await DB.push({ action, body, key: replaceKey || null, at: new Date().toISOString(), tries: 0 });
  updateBadge();
  sync();
}

async function updateBadge() {
  const n = (await DB.outbox()).length;
  $('#pending').textContent = n ? `${n} chờ gửi` : (S.lastError ? 'lỗi' : 'đã đồng bộ');
  const net = $('#net'); net.className = navigator.onLine ? 'on' : 'off';
}

async function sync(manual) {
  if (S.syncing || !S.token) return;
  if (!navigator.onLine) { updateBadge(); if (manual) toast('Đang mất mạng – dữ liệu đã lưu trên máy, sẽ gửi khi có mạng'); return; }
  S.syncing = true; S.lastError = '';
  $('#pending').textContent = 'đang gửi…';
  try {
    for (const it of await DB.outbox()) {
      try {
        const res = await api(Object.assign({ action: it.action }, it.body));
        if (it.action === 'uploadPhoto' && it.body.local_id) await markPhotoSent(it.body, res.file_id);
        await DB.del(it.id);
      } catch (e) {
        if (!e.server) throw e;               // mất mạng giữa chừng → dừng, thử lại sau
        if (e.relogin) { logout(true); return; }
        it.tries++; it.error = e.message; await DB.put(it);
        S.lastError = e.message;
        if (it.tries >= 5) { await DB.del(it.id); toast('Bỏ một thay đổi lỗi: ' + e.message, 5000); }
      }
    }
    if (S.pid) await pullProject();
    if (manual) toast(S.lastError ? 'Có lỗi: ' + S.lastError : 'Đã đồng bộ');
  } catch (e) {
    S.lastError = '';
    if (manual) toast('Chưa gửi được (mạng yếu) – sẽ thử lại');
  } finally {
    S.syncing = false; updateBadge();
  }
}

async function pullProject() {
  const d = await api({ action: 'pull', project_id: S.pid });
  const local = (await DB.get('p:' + S.pid)) || {};
  d.drafts = local.drafts || {};          // báo cáo đang soạn trên máy
  d.localWeek = local.localWeek || {};
  d.localTasks = local.localTasks || {};
  d.localInsp = local.localInsp || {};
  d.localPhotos = local.localPhotos || {};
  // bỏ bản nháp đã có trên máy chủ mới hơn
  for (const r of d.reports || []) { const dr = d.drafts[r.date]; if (dr && dr.saved_at && r.updated_at > dr.saved_at && !dr.dirty) delete d.drafts[r.date]; }
  await DB.set('p:' + S.pid, d);
  S.data = d;
  if (!document.querySelector('input:focus, textarea:focus')) render();
}

// ------------------------------------------------------------ đăng nhập
async function boot() {
  await DB.open();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  const q = new URLSearchParams(location.search);
  S.server = q.get('server') || (await DB.get('server')) || DEFAULT_SERVER;
  if (q.get('server')) { await DB.set('server', S.server); history.replaceState(null, '', location.pathname); }
  S.token = (await DB.get('token')) || '';
  S.user = (await DB.get('user')) || null;
  S.projects = (await DB.get('projects')) || [];
  window.addEventListener('online', () => { updateBadge(); sync(); });
  window.addEventListener('offline', updateBadge);
  setInterval(() => sync(), 90000);
  $('#syncBtn').onclick = () => sync(true);
  $('#back').onclick = () => { S.pid = null; S.data = null; render(); };
  document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => { S.tab = b.dataset.tab; render(); window.scrollTo(0, 0); });
  if (S.token) { render(); refreshProjects(); } else renderLogin();
  updateBadge();
}

async function refreshProjects() {
  if (!navigator.onLine) return;
  try { const me = await api({ action: 'me' }); S.projects = me.projects; await DB.set('projects', S.projects); if (!S.pid) render(); }
  catch (e) { if (e.relogin) logout(true); }
}

function renderLogin() {
  setHeader('QLDA – Hiện trường', 'Đăng nhập');
  $('#tabs').hidden = true; $('#back').hidden = true;
  $('#view').innerHTML = `
    <div class="card">
      <h3>Đăng nhập</h3>
      <label class="f">Số điện thoại</label><input id="ph" inputmode="tel" autocomplete="tel" placeholder="09xx xxx xxx">
      <label class="f">Mã PIN (6 số anh Giang cấp)</label><input id="pin" inputmode="numeric" maxlength="6" autocomplete="one-time-code" style="-webkit-text-security:disc">
      <details style="margin-top:10px"><summary class="muted" style="font-weight:400">Địa chỉ máy chủ (thường không cần sửa)</summary>
        <input id="srv" value="${esc(S.server)}" style="margin-top:6px"></details>
      <div style="margin-top:14px"><button class="primary" id="go" style="width:100%">Đăng nhập</button></div>
      <p class="muted">Sau khi đăng nhập, ứng dụng dùng được cả khi mất mạng. Trên iPhone/iPad: bấm nút Chia sẻ → <b>Thêm vào MH chính</b> để mở như một ứng dụng.</p>
    </div>`;
  $('#go').onclick = async () => {
    S.server = $('#srv').value.trim() || DEFAULT_SERVER;
    if (!/^https:\/\//.test(S.server) && !/^http:\/\/(localhost|127\.)/.test(S.server)) return toast('Địa chỉ máy chủ không hợp lệ');
    try {
      const r = await api({ action: 'login', phone: $('#ph').value, pin: $('#pin').value, token: '' });
      S.token = r.token; S.user = r.user;
      await DB.set('server', S.server); await DB.set('token', S.token); await DB.set('user', S.user);
      await refreshProjects(); render();
    } catch (e) { toast(e.server ? e.message : 'Không kết nối được máy chủ'); }
  };
}

async function logout(expired) {
  S.token = ''; await DB.set('token', '');
  if (expired) toast('Phiên đăng nhập hết hạn – đăng nhập lại (dữ liệu chờ gửi vẫn được giữ)', 4000);
  renderLogin();
}

function setHeader(t, sub) { $('#title').textContent = t; $('#subtitle').textContent = sub || ''; }

// ------------------------------------------------------------ màn hình
async function render() {
  if (!S.token) return renderLogin();
  if (!S.pid) return renderProjects();
  if (!S.data) S.data = await DB.get('p:' + S.pid);
  if (!S.data) { $('#view').innerHTML = '<div class="card">Đang tải dữ liệu dự án… (cần có mạng lần đầu)</div>'; return sync(); }
  const p = S.data.project || {};
  setHeader(p.name || 'Dự án', (S.user ? S.user.name : '') + (S.data.server_time ? ' · cập nhật ' + new Date(S.data.server_time).toLocaleString('vi-VN') : ''));
  $('#back').hidden = false; $('#tabs').hidden = false;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === S.tab));
  ({ report: viewReport, week: viewWeek, tasks: viewTasks, drawings: viewDrawings, insp: viewInsp })[S.tab]();
}

function renderProjects() {
  setHeader('Dự án của tôi', S.user ? S.user.name : '');
  $('#tabs').hidden = true; $('#back').hidden = true;
  $('#view').innerHTML = (S.projects.length ? S.projects.map(p =>
    `<button class="list-btn card" data-pid="${esc(p.id)}"><b>${esc(p.name)}</b><div class="muted">${esc(p.code || '')} ${esc(p.location || '')}</div></button>`).join('')
    : '<div class="card">Chưa được giao dự án nào. Liên hệ anh Giang để được thêm vào dự án.</div>') +
    `<div class="card"><button id="out" class="danger">Đăng xuất</button></div>`;
  document.querySelectorAll('[data-pid]').forEach(b => b.onclick = async () => { S.pid = b.dataset.pid; S.data = null; S.tab = 'report'; await render(); sync(); });
  $('#out').onclick = () => logout();
}

async function saveLocal() { await DB.set('p:' + S.pid, S.data); }

// ---------------- tiến độ tuần → công việc trong ngày
function weekRows() { return (S.data.week || []).slice().sort((a, b) => (+a.seq) - (+b.seq)); }
function inDay(r, d) { return r.start && r.finish && String(r.start).slice(0, 10) <= d && String(r.finish).slice(0, 10) >= d; }
function planPct(r, d) {
  const s = new Date(String(r.start).slice(0, 10)), f = new Date(String(r.finish).slice(0, 10)), x = new Date(d);
  if (x < s) return 0; if (x >= f) return 100; return Math.round(100 * ((x - s) / 86400000 + 1) / ((f - s) / 86400000 + 1));
}
function actualOf(r) { const l = S.data.localWeek[r.item_id]; return l !== undefined ? l : r.actual_pct; }
function rowsForDay(d) {
  const rows = weekRows(), hm = {}, stack = [];
  for (const r of rows) if (!+r.is_detail) {
    while (stack.length && +stack[stack.length - 1].level >= +r.level) stack.pop();
    hm[r.item_id] = stack.length ? stack[stack.length - 1].name : '';
    if (+r.is_summary) stack.push(r);
  }
  const parentOf = {};
  // việc chi tiết nằm ngay sau dòng cha trong thứ tự seq
  let lastParent = null;
  for (const r of rows) { if (!+r.is_detail) lastParent = r; else parentOf[r.item_id] = lastParent; }
  const out = [];
  for (const r of rows) {
    if (+r.is_summary || !inDay(r, d)) continue;
    if (!+r.is_detail && rows.some(x => +x.is_detail && parentOf[x.item_id] === r && inDay(x, d))) continue;
    const par = +r.is_detail ? parentOf[r.item_id] : r;
    const a = actualOf(r);
    out.push({ item_id: r.item_id, hm: par ? hm[par.item_id] || '' : '', name: r.name, kh: planPct(r, d) + '%', tt: a === '' || a == null ? '' : a + '%' });
  }
  return out;
}

// ---------------- BÁO CÁO NGÀY
function emptyReport() { return { weather: [], works: [], materials: [], equipment: [], plan: [], inspections: [], issues: QUESTIONS.map(() => [false, '']), notes: '', work_items: [] }; }
function currentReport() {
  const d = S.date, dr = S.data.drafts[d];
  if (dr) return dr.data;
  const srv = (S.data.reports || []).find(r => String(r.date).slice(0, 10) === d);
  if (srv) { try { return Object.assign(emptyReport(), JSON.parse(srv.data)); } catch (e) { /* bỏ qua */ } }
  // báo cáo mới: lấy kế hoạch hôm trước làm công tác hôm nay, máy móc giữ nguyên
  const rep = emptyReport();
  const prev = Object.keys(S.data.drafts).concat((S.data.reports || []).map(r => String(r.date).slice(0, 10))).filter(x => x < d).sort().pop();
  if (prev) {
    const pr = S.data.drafts[prev] ? S.data.drafts[prev].data : JSON.parse(((S.data.reports || []).find(r => String(r.date).slice(0, 10) === prev) || {}).data || '{}');
    rep.equipment = (pr.equipment || []).map(x => x.slice());
  }
  return rep;
}
function setDraft(rep, dirty = true) { S.data.drafts[S.date] = { data: rep, saved_at: new Date().toISOString(), dirty }; saveLocal(); }

function viewReport() {
  const rep = currentReport(), d = S.date;
  const photos = Object.values(S.data.localPhotos).filter(p => p.date === d)
    .concat((S.data.photos || []).filter(p => String(p.date).slice(0, 10) === d && !Object.values(S.data.localPhotos).some(l => l.file_id === p.file_id)));
  const hmList = [...new Set(weekRows().filter(r => +r.is_summary).map(r => r.name).concat(rep.works.map(w => w[0])).filter(Boolean))];
  const wx = rep.weather.length ? rep.weather : HOURS.map(h => ({ hour: h, desc: '', group: 'nang', temp: '', rain: '', wind: '', hum: '' }));
  $('#view').innerHTML = `
  <div class="card"><div class="row"><label class="grow">Ngày báo cáo<input type="date" id="rdate" value="${d}"></label>
    <div class="muted">${S.data.drafts[d] && S.data.drafts[d].dirty ? '<span class="pill amber">bản nháp chưa gửi</span>' : ''}</div></div></div>

  <div class="card"><h3>Thời tiết <button class="small" id="getwx">🌤 Lấy thời tiết</button></h3>
    <table class="wx"><tr><th>Giờ</th><th>Thời tiết</th><th>°C</th><th>Mưa mm</th><th>Gió</th></tr>
    ${wx.map((w, i) => `<tr><td>${w.hour}h</td><td><select data-wx="${i}" data-k="group">${[['nang', 'Nắng/mây'], ['mua', 'Mưa'], ['bao', 'Bão/dông']].map(([k, t]) =>
      `<option value="${k}" ${w.group === k ? 'selected' : ''}>${t}</option>`).join('')}</select><div class="muted">${esc(w.desc)}</div></td>
      <td><input data-wx="${i}" data-k="temp" value="${esc(w.temp)}" inputmode="decimal"></td><td><input data-wx="${i}" data-k="rain" value="${esc(w.rain)}" inputmode="decimal"></td>
      <td><input data-wx="${i}" data-k="wind" value="${esc(w.wind)}" inputmode="decimal"></td></tr>`).join('')}</table></div>

  <div class="card"><h3>Công tác trong ngày <span><button class="small" id="fromweek">📅 Từ tiến độ tuần</button> <button class="small" id="addwork">＋</button></span></h3>
    ${rep.works.length ? '' : '<div class="muted">Bấm “Từ tiến độ tuần” để lấy các việc trong ngày.</div>'}
    ${rep.works.map((w, i) => `<div class="item">
      <div class="row"><input class="grow" data-w="${i}" data-c="1" value="${esc(w[1])}" placeholder="Tên công tác"><button class="small danger" data-delw="${i}">✕</button></div>
      <div class="grid2" style="margin-top:6px"><input data-w="${i}" data-c="0" value="${esc(w[0])}" placeholder="Hạng mục" list="hmlist">
        <select data-w="${i}" data-c="2"><option value="">Loại nhân lực</option>${LABOR.map(l => `<option ${w[2] === l ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="grid3" style="margin-top:6px"><label>% KH<input value="${esc(w[3])}" disabled></label><label>% thực tế<input data-w="${i}" data-c="4" value="${esc(String(w[4] || '').replace('%', ''))}" inputmode="decimal"></label>
        <label>NL KH / TT<div class="row"><input data-w="${i}" data-c="5" value="${esc(w[5])}" inputmode="numeric" style="width:48%"><input data-w="${i}" data-c="6" value="${esc(w[6])}" inputmode="numeric" style="width:48%"></div></label></div>
      <input data-w="${i}" data-c="7" value="${esc(w[7])}" placeholder="Ghi chú" style="margin-top:6px"></div>`).join('')}
    <datalist id="hmlist">${hmList.map(h => `<option value="${esc(h)}">`).join('')}</datalist></div>

  <div class="card"><h3>Ảnh thi công <label class="small" style="border:1px solid var(--line);border-radius:10px;padding:6px 10px;background:#fff">📷 Chụp / chọn ảnh
      <input type="file" id="pick" accept="image/*" multiple hidden></label></h3>
    <div class="row" style="margin-bottom:8px"><select id="phm" class="grow"><option value="Tổng thể">Tổng thể</option>${hmList.map(h => `<option>${esc(h)}</option>`).join('')}</select>
      <input id="pcap" class="grow" placeholder="Chú thích (vd Treo đá trục 1-4)"></div>
    <div class="photos">${photos.map(p => `<div class="photo">${p.thumb ? `<img src="${p.thumb}">` : '<div style="height:110px;display:flex;align-items:center;justify-content:center" class="muted">☁ đã lưu</div>'}
      <div class="meta"><b>${esc(p.hm)}</b> ${esc(p.caption)}<br>${p.file_id ? '<span class="pill green">đã gửi</span>' : '<span class="pill amber">chờ gửi</span>'}</div></div>`).join('') || '<div class="muted">Chưa có ảnh.</div>'}</div></div>

  <div class="card"><h3>Vật tư nhập về <button class="small" id="addmat">＋</button></h3>
    ${rep.materials.map((m, i) => `<div class="item"><div class="row"><input class="grow" data-m="${i}" data-c="2" value="${esc(m[2])}" placeholder="Tên vật tư"><button class="small danger" data-delm="${i}">✕</button></div>
      <div class="grid3" style="margin-top:6px"><input data-m="${i}" data-c="4" value="${esc(m[4])}" placeholder="Khối lượng" inputmode="decimal"><input data-m="${i}" data-c="3" value="${esc(m[3])}" placeholder="Đơn vị">
      <input data-m="${i}" data-c="1" value="${esc(m[1])}" placeholder="Hạng mục" list="hmlist"></div></div>`).join('') || '<div class="muted">Không có.</div>'}</div>

  <div class="card"><h3>Máy móc thiết bị <button class="small" id="addeq">＋</button></h3>
    ${rep.equipment.map((m, i) => `<div class="row item"><input class="grow" data-e="${i}" data-c="0" value="${esc(m[0])}" placeholder="Thiết bị">
      <input data-e="${i}" data-c="2" value="${esc(m[2])}" placeholder="SL" style="width:70px" inputmode="numeric"><input data-e="${i}" data-c="1" value="${esc(m[1])}" placeholder="ĐV" style="width:80px">
      <button class="small danger" data-dele="${i}">✕</button></div>`).join('') || '<div class="muted">Không có.</div>'}</div>

  <div class="card"><h3>Kế hoạch ngày mai <span><button class="small" id="plannext">📅 Từ tiến độ tuần</button> <button class="small" id="addplan">＋</button></span></h3>
    ${rep.plan.map((w, i) => `<div class="item"><div class="row"><input class="grow" data-p="${i}" data-c="1" value="${esc(w[1])}" placeholder="Tên công tác"><button class="small danger" data-delp="${i}">✕</button></div>
      <div class="grid3" style="margin-top:6px"><input data-p="${i}" data-c="0" value="${esc(w[0])}" placeholder="Hạng mục" list="hmlist">
      <select data-p="${i}" data-c="2"><option value="">Nhân lực</option>${LABOR.map(l => `<option ${w[2] === l ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <input data-p="${i}" data-c="3" value="${esc(w[3])}" placeholder="NL KH" inputmode="numeric"></div></div>`).join('') || '<div class="muted">Chưa có.</div>'}</div>

  <div class="card"><h3>Khó khăn vướng mắc</h3>
    ${QUESTIONS.map((q, i) => `<div class="item"><label class="row"><input type="checkbox" data-q="${i}" ${rep.issues[i] && rep.issues[i][0] ? 'checked' : ''}> <span class="grow">${q}</span></label>
      ${rep.issues[i] && rep.issues[i][0] ? `<input data-qd="${i}" value="${esc(rep.issues[i][1])}" placeholder="Mô tả" style="margin-top:6px">` : ''}</div>`).join('')}
    <label class="f">Ghi chú khác</label><textarea id="notes">${esc(rep.notes)}</textarea></div>

  <div class="sticky-save"><button class="primary" id="saverep">💾 Lưu & gửi báo cáo</button></div>`;

  const v = $('#view');
  const upd = () => setDraft(rep);
  $('#rdate').onchange = e => { S.date = e.target.value || today(); render(); };
  v.querySelectorAll('[data-wx]').forEach(el => el.onchange = () => { rep.weather = wx; wx[+el.dataset.wx][el.dataset.k] = el.dataset.k === 'group' ? el.value : (el.value === '' ? '' : +el.value.replace(',', '.')); upd(); });
  const bind = (attr, arr) => v.querySelectorAll(`[data-${attr}]`).forEach(el => el.onchange = () => { arr[+el.dataset[attr]][+el.dataset.c] = el.value; upd(); });
  bind('w', rep.works); bind('m', rep.materials); bind('e', rep.equipment); bind('p', rep.plan);
  const del = (attr, arr) => v.querySelectorAll(`[data-del${attr}]`).forEach(el => el.onclick = () => { arr.splice(+el.dataset['del' + attr], 1); upd(); render(); });
  del('w', rep.works); del('m', rep.materials); del('e', rep.equipment); del('p', rep.plan);
  v.querySelectorAll('[data-q]').forEach(el => el.onchange = () => { rep.issues[+el.dataset.q] = [el.checked, (rep.issues[+el.dataset.q] || [])[1] || '']; upd(); render(); });
  v.querySelectorAll('[data-qd]').forEach(el => el.onchange = () => { rep.issues[+el.dataset.qd][1] = el.value; upd(); });
  $('#notes').onchange = e => { rep.notes = e.target.value; upd(); };
  $('#addwork').onclick = () => { rep.works.push(['', '', '', '', '', '', '', '']); upd(); render(); };
  $('#addmat').onclick = () => { rep.materials.push([vnDate(d), '', '', '', '', '']); upd(); render(); };
  $('#addeq').onclick = () => { rep.equipment.push(['', 'chiếc', '', '']); upd(); render(); };
  $('#addplan').onclick = () => { rep.plan.push(['', '', '', '', '']); upd(); render(); };
  $('#fromweek').onclick = () => {
    const have = new Set(rep.works.map(w => w[1]));
    const add = rowsForDay(d).filter(r => !have.has(r.name));
    add.forEach(r => { rep.works.push([r.hm, r.name, '', r.kh, String(r.tt).replace('%', ''), '', '', '']); rep.work_items.push([r.name, r.item_id]); });
    upd(); render(); toast(add.length ? `Đã thêm ${add.length} công tác` : 'Tiến độ tuần không có việc mới trong ngày này');
  };
  $('#plannext').onclick = () => {
    const have = new Set(rep.plan.map(w => w[1]));
    rowsForDay(addDays(d, 1)).filter(r => !have.has(r.name)).forEach(r => rep.plan.push([r.hm, r.name, '', '', '']));
    upd(); render();
  };
  $('#getwx').onclick = () => getWeather(rep);
  $('#pick').onchange = e => addPhotos(e.target.files, $('#phm').value, $('#pcap').value.trim());
  $('#saverep').onclick = async () => {
    rep.inspections = Object.values(S.data.localInsp).filter(x => x.actual === d).map(x => [x.record_no, x.work, x.location, x.result])
      .concat((S.data.inspections || []).filter(x => String(x.actual).slice(0, 10) === d && !S.data.localInsp[x.record_no]).map(x => [x.record_no, x.work, x.location, x.result]));
    setDraft(rep, false);
    await enqueue('saveReport', { project_id: S.pid, date: d, uid: uid(), data: rep }, 'rep:' + S.pid + ':' + d);
    // % thực tế → tiến độ tuần
    const map = new Map(rep.work_items || []);
    const items = [];
    rep.works.forEach(w => { const id = map.get(w[1]) || (weekRows().find(r => r.name === w[1]) || {}).item_id; if (id && String(w[4]).trim() !== '') { items.push({ item_id: id, actual_pct: +String(w[4]).replace('%', '').replace(',', '.') }); S.data.localWeek[id] = items[items.length - 1].actual_pct; } });
    if (items.length) await enqueue('updateWeek', { project_id: S.pid, items });
    await saveLocal();
    toast(navigator.onLine ? 'Đã lưu – đang gửi' : 'Đã lưu trên máy – sẽ gửi khi có mạng');
    render();
  };
}

async function getWeather(rep) {
  const p = S.data.project || {};
  if (!p.lat || !p.lon) return toast('Dự án chưa có tọa độ – nhờ anh Giang nhập trong phần mềm Windows');
  if (!navigator.onLine) return toast('Cần có mạng để lấy thời tiết – có thể nhập tay');
  try {
    const old = (new Date() - new Date(S.date)) / 86400000 > 60;
    const url = `https://${old ? 'archive-api' : 'api'}.open-meteo.com/v1/${old ? 'archive' : 'forecast'}?latitude=${p.lat}&longitude=${p.lon}` +
      `&hourly=temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m&timezone=Asia%2FBangkok&start_date=${S.date}&end_date=${S.date}`;
    const h = (await (await fetch(url)).json()).hourly;
    rep.weather = HOURS.map(hr => {
      const i = h.time.findIndex(t => t.endsWith(`T${String(hr).padStart(2, '0')}:00`));
      const [desc, group] = WMO[h.weather_code[i]] || ['', 'nang'];
      return { hour: hr, desc, group, temp: h.temperature_2m[i], rain: h.precipitation[i], wind: h.wind_speed_10m[i], hum: h.relative_humidity_2m[i] };
    });
    setDraft(rep); render(); toast('Đã lấy thời tiết');
  } catch (e) { toast('Không lấy được thời tiết'); }
}

// nén ảnh về cạnh dài 1600 px, JPEG ~0.72
function compress(file) {
  return new Promise((res, rej) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const full = c.toDataURL('image/jpeg', 0.72);
      const t = document.createElement('canvas'), tk = 280 / Math.max(c.width, c.height); t.width = c.width * tk; t.height = c.height * tk;
      t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
      URL.revokeObjectURL(url);
      res({ full, thumb: t.toDataURL('image/jpeg', 0.6) });
    };
    img.onerror = rej; img.src = url;
  });
}

async function addPhotos(files, hm, caption) {
  let n = 0;
  for (const f of files) {
    try {
      const { full, thumb } = await compress(f);
      const id = uid(), time = new Date().toTimeString().slice(0, 5).replace(':', 'h');
      const safe = s => (s || '').replace(/[\\/:*?"<>|]/g, ' ').trim();
      const name = `${safe(hm) || 'Thi công'} - ${safe(caption) || 'Ảnh'} ${time} ${id.slice(-4)}.jpg`;
      S.data.localPhotos[id] = { local_id: id, date: S.date, hm, caption, name, thumb, file_id: '' };
      await saveLocal();
      await enqueue('uploadPhoto', { project_id: S.pid, date: S.date, name, hm, caption, mime: 'image/jpeg', base64: full.split(',')[1], local_id: id });
      n++;
    } catch (e) { toast('Không đọc được ảnh ' + f.name); }
  }
  render(); if (n) toast(`Đã thêm ${n} ảnh`);
}
async function markPhotoSent(body, fileId) {
  const d = (await DB.get('p:' + body.project_id)) || S.data;
  if (d && d.localPhotos && d.localPhotos[body.local_id]) { d.localPhotos[body.local_id].file_id = fileId; await DB.set('p:' + body.project_id, d); }
  if (S.data && S.data.localPhotos && S.data.localPhotos[body.local_id]) S.data.localPhotos[body.local_id].file_id = fileId;
}

// ---------------- TIẾN ĐỘ TUẦN
function viewWeek() {
  const rows = weekRows(), d = today();
  if (!rows.length) { $('#view').innerHTML = '<div class="card">Chưa có tiến độ tuần. Anh Giang trích tiến độ tuần trong phần mềm Windows rồi bấm Đồng bộ.</div>'; return; }
  $('#view').innerHTML = `<div class="card"><h3>Tiến độ tuần <span class="muted">${esc(rows[0].period ? 'tuần bắt đầu ' + vnDate(rows[0].period) : '')}</span></h3>
    <div class="muted">Nhập % thực tế cho từng việc rồi bấm Lưu. Chữ xanh là việc chi tiết.</div>
    ${rows.map(r => +r.is_summary ? `<div class="summary-row">${esc(r.name)}</div>` :
      `<div class="item ${+r.is_detail ? 'detail' : ''}"><div class="row"><div class="grow"><b style="${+r.is_detail ? 'color:var(--navy);font-style:italic' : ''}">${esc(r.name)}</b>
        <div class="muted">${vnDate(r.start)} → ${vnDate(r.finish)} · KH hôm nay ${planPct(r, d)}%</div></div>
        <input data-act="${esc(r.item_id)}" value="${esc(actualOf(r))}" placeholder="%TT" inputmode="decimal" style="width:80px"></div></div>`).join('')}
    <div class="sticky-save"><button class="primary" id="savewk">💾 Lưu % thực tế</button></div></div>`;
  $('#savewk').onclick = async () => {
    const items = [];
    document.querySelectorAll('[data-act]').forEach(el => {
      const id = el.dataset.act, r = rows.find(x => String(x.item_id) === id), v = el.value.trim();
      if (v !== '' && String(v) !== String(actualOf(r))) { items.push({ item_id: id, actual_pct: +v.replace(',', '.') }); S.data.localWeek[id] = +v.replace(',', '.'); }
    });
    if (!items.length) return toast('Không có thay đổi');
    await saveLocal(); await enqueue('updateWeek', { project_id: S.pid, items });
    toast(`Đã lưu ${items.length} việc`); render();
  };
}

// ---------------- NHIỆM VỤ
function viewTasks() {
  const me = S.user ? String(S.user.phone) : '';
  const all = (S.data.tasks || []).map(t => Object.assign({}, t, S.data.localTasks[t.id] || {}));
  const mine = S.tasksAll ? all : all.filter(t => String(t.phone).replace(/\D/g, '').replace(/^84/, '0') === me);
  const td = today();
  $('#view').innerHTML = `<div class="card"><div class="row"><button class="small ${S.tasksAll ? '' : 'primary'}" id="tm">Của tôi</button><button class="small ${S.tasksAll ? 'primary' : ''}" id="ta">Tất cả</button></div></div>
    ${mine.length ? mine.map(t => { const late = t.due && String(t.due).slice(0, 10) < td && !/Hoàn thành|Hủy/.test(t.status);
      return `<div class="card"><b>${esc(t.title)}</b><div class="muted">${esc(t.person || '')} · Hạn ${vnDate(t.due) || '—'} ${late ? '<span class="pill red">quá hạn</span>' : ''} ${t.item ? '· ' + esc(t.item) : ''}</div>
        <div class="grid2" style="margin-top:8px"><select data-ts="${esc(t.id)}">${TASK_STATUS.map(s => `<option ${t.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
        <input data-tn="${esc(t.id)}" value="${esc(t.note)}" placeholder="Ghi chú"></div></div>`; }).join('') : '<div class="card muted">Không có nhiệm vụ.</div>'}`;
  $('#tm').onclick = () => { S.tasksAll = false; render(); }; $('#ta').onclick = () => { S.tasksAll = true; render(); };
  const save = async id => {
    const st = $(`[data-ts="${id}"]`).value, note = $(`[data-tn="${id}"]`).value;
    S.data.localTasks[id] = { status: st, note }; await saveLocal();
    await enqueue('updateTask', { project_id: S.pid, id, status: st, note }, 'task:' + S.pid + ':' + id); toast('Đã cập nhật');
  };
  document.querySelectorAll('[data-ts],[data-tn]').forEach(el => el.onchange = () => save(el.dataset.ts || el.dataset.tn));
}

// ---------------- BẢN VẼ
function viewDrawings() {
  const q = (S.dwgQ || '').toLowerCase();
  const list = (S.data.drawings || []).filter(x => !q || (x.number + ' ' + x.title + ' ' + x.discipline).toLowerCase().includes(q));
  $('#view').innerHTML = `<div class="card"><input id="dq" placeholder="Tìm số / tên bản vẽ" value="${esc(S.dwgQ || '')}"></div>
    ${list.map(x => `<div class="card"><div class="row"><div class="grow"><b>${esc(x.number)}</b> <span class="pill">rev ${esc(x.rev)}</span><div>${esc(x.title)}</div>
      <div class="muted">${esc(x.discipline || '')} · ${esc(x.kind || '')} · ${esc(x.status || '')}</div></div>
      ${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener"><button class="small primary">Mở PDF</button></a>` : '<span class="muted">chưa có file</span>'}</div></div>`).join('') || '<div class="card muted">Không có bản vẽ.</div>'}
    <p class="muted">Mở PDF cần có mạng (file nằm trên Google Drive).</p>`;
  $('#dq').oninput = e => { S.dwgQ = e.target.value; const pos = e.target.selectionStart; viewDrawings(); const n = $('#dq'); n.focus(); n.setSelectionRange(pos, pos); };
}

// ---------------- NGHIỆM THU
function viewInsp() {
  const all = (S.data.inspections || []).map(x => Object.assign({}, x, S.data.localInsp[x.record_no] || {}));
  Object.values(S.data.localInsp).forEach(l => { if (!all.some(x => x.record_no === l.record_no)) all.push(l); });
  const pend = all.filter(x => !x.result), done = all.filter(x => x.result);
  const card = x => `<div class="card"><b>${esc(x.record_no)}</b> ${x.result ? `<span class="pill ${x.result === 'Đạt' ? 'green' : 'red'}">${esc(x.result)} ${vnDate(x.actual)}</span>` : `<span class="pill">KH ${vnDate(x.planned) || '—'}</span>`}
    <div>${esc(x.work)}</div><div class="muted">${esc(x.location)}</div>
    <div class="row" style="margin-top:8px"><button class="small primary" data-ok="${esc(x.record_no)}">✔ Đạt</button><button class="small danger" data-ng="${esc(x.record_no)}">✘ Không đạt</button>
    <input class="grow" data-in="${esc(x.record_no)}" value="${esc(x.note)}" placeholder="Ghi chú"></div></div>`;
  $('#view').innerHTML = `<div class="card"><h3>Ghi nhận nghiệm thu <button class="small" id="newin">＋ Khác</button></h3>
    <div class="muted">Danh sách lấy từ control sheet hồ sơ chất lượng. Bấm Đạt / Không đạt khi nghiệm thu xong (ngày thực tế = hôm nay).</div></div>
    <h3>Chờ nghiệm thu (${pend.length})</h3>${pend.map(card).join('') || '<div class="card muted">Không có.</div>'}
    <details><summary>Đã nghiệm thu (${done.length})</summary>${done.map(card).join('')}</details>`;
  const rec = async (no, result) => {
    const x = all.find(i => i.record_no === no), note = $(`[data-in="${CSS.escape(no)}"]`).value;
    const o = { record_no: no, work: x.work, location: x.location, result, actual: today(), note };
    S.data.localInsp[no] = o; await saveLocal();
    await enqueue('recordInspection', Object.assign({ project_id: S.pid }, o), 'insp:' + S.pid + ':' + no); toast('Đã ghi nhận'); render();
  };
  document.querySelectorAll('[data-ok]').forEach(b => b.onclick = () => rec(b.dataset.ok, 'Đạt'));
  document.querySelectorAll('[data-ng]').forEach(b => b.onclick = () => rec(b.dataset.ng, 'Không đạt'));
  $('#newin').onclick = () => {
    const work = prompt('Công việc nghiệm thu:'); if (!work) return;
    const loc = prompt('Vị trí:') || '';
    const no = 'WEB-' + today().replace(/-/g, '') + '-' + uid().slice(-4).toUpperCase();
    S.data.localInsp[no] = { record_no: no, work, location: loc, result: '', planned: today(), note: '' }; saveLocal(); render();
  };
}

boot();
