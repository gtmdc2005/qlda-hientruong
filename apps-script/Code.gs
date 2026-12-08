/**
 * QLDA – Cổng dữ liệu hiện trường (Google Apps Script)
 * Dữ liệu: Google Sheet chứa script này; ảnh và bản vẽ: thư mục Google Drive "QLDA hien truong".
 * Cài đặt: chạy hàm setup() một lần, rồi Triển khai > Ứng dụng web (Thực thi: Tôi; Ai có quyền: Bất kỳ ai).
 */

var VERSION = '1.0';
var TABLES = {
  Projects:    ['id', 'code', 'name', 'location', 'lat', 'lon', 'updated'],
  Users:       ['phone', 'name', 'role', 'pin_hash', 'projects', 'active'],
  Sessions:    ['token', 'phone', 'expires'],
  Week:        ['project_id', 'item_id', 'period', 'seq', 'level', 'is_summary', 'is_detail', 'wbs', 'name', 'start', 'finish',
                'actual_pct', 'crew', 'note', 'updated_by', 'updated_at'],
  Tasks:       ['project_id', 'id', 'title', 'item', 'person', 'phone', 'due', 'priority', 'status', 'note', 'updated_by', 'updated_at'],
  Drawings:    ['project_id', 'id', 'number', 'title', 'discipline', 'kind', 'rev', 'status', 'file_id', 'url'],
  Inspections: ['project_id', 'record_no', 'code', 'work', 'location', 'planned', 'source', 'result', 'actual', 'note', 'updated_by', 'updated_at'],
  Reports:     ['project_id', 'date', 'uid', 'data', 'updated_by', 'updated_at'],
  Photos:      ['project_id', 'date', 'file_id', 'name', 'hm', 'caption', 'uploaded_by', 'uploaded_at']
};

// ------------------------------------------------------------ cài đặt
function setup() {
  var ss = SpreadsheetApp.getActive();
  Object.keys(TABLES).forEach(function (n) {
    var sh = ss.getSheetByName(n) || ss.insertSheet(n);
    sh.getRange(1, 1, 1, TABLES[n].length).setValues([TABLES[n]]).setFontWeight('bold');
    sh.setFrozenRows(1);
  });
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('ADMIN_KEY')) props.setProperty('ADMIN_KEY', Utilities.getUuid().replace(/-/g, ''));
  if (!props.getProperty('ROOT_FOLDER')) props.setProperty('ROOT_FOLDER', DriveApp.createFolder('QLDA hien truong').getId());
  var cfg = ss.getSheetByName('Config') || ss.insertSheet('Config');
  cfg.getRange(1, 1, 3, 2).setValues([['ADMIN_KEY (dán vào phần mềm Windows → Cài đặt)', props.getProperty('ADMIN_KEY')],
                                      ['Thư mục Drive', props.getProperty('ROOT_FOLDER')], ['Phiên bản', VERSION]]);
  Logger.log('ADMIN_KEY: ' + props.getProperty('ADMIN_KEY'));
}

// ------------------------------------------------------------ bảng tính tiện ích
function sheet_(name) {
  var sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh) { setup(); sh = SpreadsheetApp.getActive().getSheetByName(name); }
  return sh;
}
function rows_(name) {
  var v = sheet_(name).getDataRange().getValues(), h = TABLES[name], out = [];
  for (var i = 1; i < v.length; i++) {
    var o = {};
    for (var j = 0; j < h.length; j++) o[h[j]] = v[i][j] === undefined ? '' : v[i][j];
    o._row = i + 1;
    out.push(o);
  }
  return out;
}
/** Chuỗi trông như số/ngày được ghi dạng văn bản (thêm dấu ') để Sheets không tự đổi thành ngày giờ hay mất số 0 đầu. */
function val_(o, k) {
  var v = o[k];
  if (v === undefined || v === null) return '';
  if (typeof v === 'string' && /^[0-9+\-][0-9\-\/\.:T Z,]*$/.test(v)) return "'" + v;
  return v;
}
function writeRow_(name, rowNo, o) {
  var h = TABLES[name];
  sheet_(name).getRange(rowNo, 1, 1, h.length).setValues([h.map(function (k) { return val_(o, k); })]);
}
function appendRows_(name, list) {
  if (!list.length) return;
  var h = TABLES[name], sh = sheet_(name);
  sh.getRange(sh.getLastRow() + 1, 1, list.length, h.length).setValues(list.map(function (o) { return h.map(function (k) { return val_(o, k); }); }));
}
/** Ghi đè toàn bộ các dòng của một dự án (dữ liệu do phần mềm Windows đẩy lên). */
function replaceProject_(name, pid, list) {
  var all = rows_(name).filter(function (r) { return String(r.project_id) !== String(pid); });
  var sh = sheet_(name), h = TABLES[name];
  var last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, h.length).clearContent();
  var keep = all.concat(list.map(function (o) { o.project_id = pid; return o; }));
  if (keep.length) sh.getRange(2, 1, keep.length, h.length).setValues(keep.map(function (o) { return h.map(function (k) { return val_(o, k); }); }));
}
function upsert_(name, keys, o) {
  var hit = rows_(name).filter(function (r) { return keys.every(function (k) { return String(r[k]) === String(o[k]); }); })[0];
  if (hit) { Object.keys(o).forEach(function (k) { hit[k] = o[k]; }); writeRow_(name, hit._row, hit); return hit; }
  appendRows_(name, [o]);
  return o;
}
function now_() { return new Date().toISOString(); }
function hash_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}
function normPhone_(p) { return String(p || '').replace(/\D/g, '').replace(/^84/, '0'); }
function folder_(path) {
  var f = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('ROOT_FOLDER'));
  path.forEach(function (name) {
    var it = f.getFoldersByName(name);
    f = it.hasNext() ? it.next() : f.createFolder(name);
  });
  return f;
}

// ------------------------------------------------------------ HTTP
function doGet() {
  return json_({ ok: true, service: 'QLDA hien truong', version: VERSION });
}
function doPost(e) {
  var req;
  try { req = JSON.parse(e.postData.contents); } catch (x) { return json_({ ok: false, error: 'Dữ liệu gửi lên không hợp lệ' }); }
  var lock = null;
  try {
    var user = null, admin = false;
    if (req.admin) {
      admin = req.admin === PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
      if (!admin) return json_({ ok: false, error: 'Sai ADMIN_KEY' });
    } else if (req.action !== 'login' && req.action !== 'ping') {
      user = auth_(req.token);
      if (!user) return json_({ ok: false, error: 'Phiên đăng nhập hết hạn, đăng nhập lại', relogin: true });
      if (req.project_id && user.projects.indexOf(String(req.project_id)) < 0) return json_({ ok: false, error: 'Không có quyền với dự án này' });
    }
    var fn = (admin ? ADMIN : API)[req.action];
    if (!fn) return json_({ ok: false, error: 'Không có chức năng ' + req.action });
    if (!/^(ping|pull|me|photo|adminPull|photoData)$/.test(req.action)) { lock = LockService.getScriptLock(); lock.waitLock(30000); }
    var res = fn(req, user) || {};
    res.ok = true;
    return json_(res);
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  } finally {
    if (lock) lock.releaseLock();
  }
}
function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function auth_(token) {
  if (!token) return null;
  var s = rows_('Sessions').filter(function (r) { return r.token === token; })[0];
  if (!s || new Date(s.expires) < new Date()) return null;
  var u = rows_('Users').filter(function (r) { return normPhone_(r.phone) === normPhone_(s.phone) && String(r.active) !== '0'; })[0];
  if (!u) return null;
  return { phone: normPhone_(u.phone), name: u.name, role: u.role, projects: String(u.projects).split(',').map(function (x) { return x.trim(); }) };
}

// ------------------------------------------------------------ chức năng cho người dùng web
var API = {
  ping: function () { return { version: VERSION }; },

  login: function (req) {
    var phone = normPhone_(req.phone);
    var u = rows_('Users').filter(function (r) { return normPhone_(r.phone) === phone && String(r.active) !== '0'; })[0];
    if (!u || u.pin_hash !== hash_(phone + ':' + String(req.pin))) throw new Error('Sai số điện thoại hoặc mã PIN');
    var token = Utilities.getUuid();
    var exp = new Date(Date.now() + 1000 * 3600 * 24 * 60).toISOString();      // 60 ngày
    var keep = rows_('Sessions').filter(function (r) { return new Date(r.expires) > new Date(); });
    replaceAll_('Sessions', keep.concat([{ token: token, phone: phone, expires: exp }]));
    return { token: token, user: { phone: phone, name: u.name, role: u.role } };
  },

  me: function (req, user) {
    var projects = rows_('Projects').filter(function (p) { return user.projects.indexOf(String(p.id)) >= 0; });
    return { user: user, projects: projects.map(strip_) };
  },

  /** Toàn bộ dữ liệu một dự án để làm việc ngoại tuyến. */
  pull: function (req) {
    var pid = String(req.project_id), since = new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10);
    var byP = function (n) { return rows_(n).filter(function (r) { return String(r.project_id) === pid; }).map(strip_); };
    return {
      project: rows_('Projects').filter(function (p) { return String(p.id) === pid; }).map(strip_)[0],
      week: byP('Week'), tasks: byP('Tasks'), drawings: byP('Drawings'), inspections: byP('Inspections'),
      reports: byP('Reports').filter(function (r) { return String(r.date) >= since; }),
      photos: byP('Photos').filter(function (r) { return String(r.date) >= since; }),
      people: rows_('Users').filter(function (u) { return String(u.projects).split(',').indexOf(pid) >= 0; })
        .map(function (u) { return { phone: normPhone_(u.phone), name: u.name, role: u.role }; }),
      server_time: now_()
    };
  },

  saveReport: function (req, user) {
    var o = { project_id: String(req.project_id), date: req.date, uid: req.uid || '', data: JSON.stringify(req.data || {}),
              updated_by: user.name, updated_at: now_() };
    upsert_('Reports', ['project_id', 'date'], o);
    return { updated_at: o.updated_at };
  },

  uploadPhoto: function (req, user) {
    var exists = rows_('Photos').filter(function (r) { return String(r.project_id) === String(req.project_id) && r.name === req.name && String(r.date) === req.date; })[0];
    if (exists) return { file_id: exists.file_id, duplicate: true };
    var p = rows_('Projects').filter(function (x) { return String(x.id) === String(req.project_id); })[0] || { code: req.project_id };
    var blob = Utilities.newBlob(Utilities.base64Decode(req.base64), req.mime || 'image/jpeg', req.name);
    var f = folder_([String(p.code || p.id), 'Anh', req.date]).createFile(blob);
    appendRows_('Photos', [{ project_id: String(req.project_id), date: req.date, file_id: f.getId(), name: req.name, hm: req.hm || '',
                             caption: req.caption || '', uploaded_by: user.name, uploaded_at: now_() }]);
    return { file_id: f.getId() };
  },

  updateWeek: function (req, user) {
    var all = rows_('Week'), n = 0;
    (req.items || []).forEach(function (it) {
      var r = all.filter(function (x) { return String(x.project_id) === String(req.project_id) && String(x.item_id) === String(it.item_id); })[0];
      if (!r) return;
      if (it.actual_pct !== undefined) r.actual_pct = it.actual_pct;
      if (it.note !== undefined) r.note = it.note;
      r.updated_by = user.name; r.updated_at = now_();
      writeRow_('Week', r._row, r); n++;
    });
    return { updated: n };
  },

  updateTask: function (req, user) {
    var r = rows_('Tasks').filter(function (x) { return String(x.project_id) === String(req.project_id) && String(x.id) === String(req.id); })[0];
    if (!r) throw new Error('Không tìm thấy nhiệm vụ');
    if (req.status) r.status = req.status;
    if (req.note !== undefined) r.note = req.note;
    r.updated_by = user.name; r.updated_at = now_();
    writeRow_('Tasks', r._row, r);
    return {};
  },

  recordInspection: function (req, user) {
    var o = { project_id: String(req.project_id), record_no: req.record_no, result: req.result, actual: req.actual, note: req.note || '',
              updated_by: user.name, updated_at: now_() };
    var r = rows_('Inspections').filter(function (x) { return String(x.project_id) === o.project_id && x.record_no === o.record_no; })[0];
    if (r) { Object.keys(o).forEach(function (k) { r[k] = o[k]; }); writeRow_('Inspections', r._row, r); }
    else { o.source = 'web'; o.work = req.work || ''; o.location = req.location || ''; appendRows_('Inspections', [o]); }
    return {};
  },

  photo: function (req) {      // ảnh thu nhỏ để xem lại trên web
    var f = DriveApp.getFileById(req.file_id);
    return { mime: f.getMimeType(), base64: Utilities.base64Encode(f.getBlob().getBytes()) };
  }
};
function strip_(o) { var c = {}; Object.keys(o).forEach(function (k) { if (k !== '_row') c[k] = o[k] instanceof Date ? o[k].toISOString() : o[k]; }); return c; }
function replaceAll_(name, list) {
  var sh = sheet_(name), h = TABLES[name], last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, h.length).clearContent();
  if (list.length) sh.getRange(2, 1, list.length, h.length).setValues(list.map(function (o) { return h.map(function (k) { return val_(o, k); }); }));
}

// ------------------------------------------------------------ chức năng cho phần mềm Windows (ADMIN_KEY)
var ADMIN = {
  ping: function () { return { version: VERSION, admin: true }; },

  /** Đẩy dữ liệu một dự án lên (ghi đè phần do Windows quản lý; giữ phần do hiện trường nhập). */
  pushProject: function (req) {
    var p = req.project, pid = String(p.id);
    p.updated = now_();
    upsert_('Projects', ['id'], p);
    // người dùng: cập nhật theo danh bạ, cộng/bớt dự án này
    var users = rows_('Users');
    (req.users || []).forEach(function (u) {
      var phone = normPhone_(u.phone), r = users.filter(function (x) { return normPhone_(x.phone) === phone; })[0];
      var o = { phone: phone, name: u.name, role: u.role || '', active: u.active ? 1 : 0, pin_hash: u.pin_hash || (r ? r.pin_hash : '') };
      var list = r ? String(r.projects).split(',').filter(function (x) { return x && x !== pid; }) : [];
      if (u.member) list.push(pid);
      o.projects = list.join(',');
      if (r) { Object.keys(o).forEach(function (k) { r[k] = o[k]; }); writeRow_('Users', r._row, r); } else appendRows_('Users', [o]);
    });
    // tiến độ tuần: giữ % thực tế / ghi chú hiện trường nhập sau lần đồng bộ trước
    var oldWeek = {};
    rows_('Week').filter(function (r) { return String(r.project_id) === pid; }).forEach(function (r) { oldWeek[String(r.item_id)] = r; });
    var week = (req.week || []).map(function (w) {
      var o = oldWeek[String(w.item_id)];
      if (o && o.updated_at && (!w.updated_at || String(o.updated_at) > String(w.updated_at))) { w.actual_pct = o.actual_pct; w.note = o.note; w.updated_by = o.updated_by; w.updated_at = o.updated_at; }
      return w;
    });
    replaceProject_('Week', pid, week);
    var oldTask = {};
    rows_('Tasks').filter(function (r) { return String(r.project_id) === pid; }).forEach(function (r) { oldTask[String(r.id)] = r; });
    replaceProject_('Tasks', pid, (req.tasks || []).map(function (t) {
      var o = oldTask[String(t.id)];
      if (o && o.updated_at && (!t.updated_at || String(o.updated_at) > String(t.updated_at))) { t.status = o.status; t.note = o.note; t.updated_by = o.updated_by; t.updated_at = o.updated_at; }
      return t;
    }));
    // bản vẽ: giữ file_id đã tải lên
    var oldDw = {};
    rows_('Drawings').filter(function (r) { return String(r.project_id) === pid; }).forEach(function (r) { oldDw[String(r.id)] = r; });
    replaceProject_('Drawings', pid, (req.drawings || []).map(function (d) {
      var o = oldDw[String(d.id)];
      if (o && o.file_id && !d.file_id) { d.file_id = o.file_id; d.url = o.url; }
      return d;
    }));
    // nghiệm thu: thêm/cập nhật danh sách kế hoạch, giữ kết quả hiện trường đã ghi
    var oldIn = {};
    rows_('Inspections').filter(function (r) { return String(r.project_id) === pid; }).forEach(function (r) { oldIn[r.record_no] = r; });
    var ins = (req.inspections || []).map(function (i) {
      var o = oldIn[i.record_no];
      if (o) { i.result = o.result || i.result; i.actual = o.actual || i.actual; i.note = o.note || i.note; i.updated_by = o.updated_by; i.updated_at = o.updated_at; }
      return i;
    });
    var listed = {};
    ins.forEach(function (i) { listed[i.record_no] = 1; });
    Object.keys(oldIn).forEach(function (k) { if (!listed[k] && oldIn[k].source === 'web') ins.push(strip_(oldIn[k])); });
    replaceProject_('Inspections', pid, ins);
    var need = rows_('Drawings').filter(function (r) { return String(r.project_id) === pid && !r.file_id; }).map(function (r) { return r.id; });
    return { need_drawings: need, server_time: now_() };
  },

  uploadDrawing: function (req) {
    var p = rows_('Projects').filter(function (x) { return String(x.id) === String(req.project_id); })[0] || { code: req.project_id };
    var blob = Utilities.newBlob(Utilities.base64Decode(req.base64), 'application/pdf', req.name);
    var f = folder_([String(p.code || p.id), 'Ban ve']).createFile(blob);
    f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    var r = rows_('Drawings').filter(function (x) { return String(x.project_id) === String(req.project_id) && String(x.id) === String(req.id); })[0];
    if (r) { r.file_id = f.getId(); r.url = 'https://drive.google.com/file/d/' + f.getId() + '/view'; writeRow_('Drawings', r._row, r); }
    return { file_id: f.getId() };
  },

  /** Lấy về những gì hiện trường nhập sau thời điểm since. */
  adminPull: function (req) {
    var pid = String(req.project_id), since = String(req.since || '');
    var newer = function (r) { return String(r.project_id) === pid && String(r.updated_at || r.uploaded_at || '') > since; };
    return {
      reports: rows_('Reports').filter(newer).map(strip_),
      photos: rows_('Photos').filter(newer).map(strip_),
      week: rows_('Week').filter(newer).map(strip_),
      tasks: rows_('Tasks').filter(newer).map(strip_),
      inspections: rows_('Inspections').filter(newer).map(strip_),
      server_time: now_()
    };
  },

  photoData: function (req) {
    var f = DriveApp.getFileById(req.file_id);
    return { mime: f.getMimeType(), base64: Utilities.base64Encode(f.getBlob().getBytes()) };
  }
};
