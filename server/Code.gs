/**
 * Magmafy Sales · نظام المتابعة المستقل (Google Sheet + Apps Script لوحده، مش مربوط بالـ CRM).
 *
 * الشيت = قاعدة البيانات. السكريبت ده = السيرفر اللي بيكلمه:
 *   - مركز المبيعات (GitHub Pages / تطبيق على الموبايل): POST {action:'api', fn, args, token}
 *   - صفحة الحجز (book.magmafyogp.com على Cloudflare Pages): GET ?action=fslots · POST {action:'fbook', ...}
 * الدخول: اسم مستخدم + رقم سري (PIN) من تبويب «المستخدمين». الـ PIN بيتخزن مشفّر (SHA-256) أول ما حد يدخل بيه.
 *
 * أول مرة: من قايمة «ماجمافاي» في الشيت ← «① تجهيز النظام» (بيعمل التابات ويضيفك مستخدم)، وبعدها «② استيراد الليدز من الـ CRM».
 * Deploy: Deploy ← New deployment ← Web app ← Execute as: Me ← Who has access: Anyone.
 */

const TZ_ = 'Asia/Riyadh';
const FU_SHEET_ = 'الليدز';
const FU_TPL_SHEET_ = 'رسائل المتابعة';
const FU_OBJ_SHEET_ = 'ردود الاعتراضات';
const FU_LOG_SHEET_ = 'سجل المتابعة';
const USERS_SHEET_ = 'المستخدمين';
const BOOK_SHEET_ = 'الحجوزات';
const ERR_SHEET_ = 'سجل الأخطاء';
const CRM_SHEET_ID_DEFAULT_ = '1q5gqGvjYKYY1QM0pan_N8rWdqHPHJiYs4GEdvbD_mbs';
const SESSION_DAYS_ = 30;
let CURRENT_ = { name: '', user: '' };

/* =========================================================================
 * 1. Helpers
 * ========================================================================= */

function ss_() { return SpreadsheetApp.getActive(); }
function prop_(k, d) { const v = PropertiesService.getScriptProperties().getProperty(k); return v == null ? (d == null ? '' : d) : v; }
function setProp_(k, v) { PropertiesService.getScriptProperties().setProperty(k, String(v)); }
function clean_(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max || 500); }
function safeCell_(v) { return typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? "'" + v : v; }
function yesv_(v) { return v === true || /^(نعم|yes|true|1)$/i.test(String(v == null ? '' : v).trim()); }
function toDate_(v) { if (!v) return null; const d = v instanceof Date ? v : new Date(v); return isNaN(d) ? null : d; }
function ser_(v) {
  if (v instanceof Date) return isNaN(v) ? '' : v.toISOString();
  if (Array.isArray(v)) return v.map(ser_);
  if (v && typeof v === 'object') { const o = {}; Object.keys(v).forEach((k) => { if (k !== '_row') o[k] = ser_(v[k]); }); return o; }
  return v;
}
function sha_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8)
    .map((b) => ('0' + ((b + 256) % 256).toString(16)).slice(-2)).join('');
}
function normPhone_(raw) {
  let digits = String(raw || '').replace(/[٠-٩]/g, (c) => '٠١٢٣٤٥٦٧٨٩'.indexOf(c)).replace(/[۰-۹]/g, (c) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(c)).replace(/\D/g, '');
  if (digits.indexOf('00') === 0) digits = digits.slice(2);
  else if (/^05\d{8}$/.test(digits)) digits = '966' + digits.slice(1);
  else if (/^5\d{8}$/.test(digits)) digits = '966' + digits;
  return digits ? '+' + digits.slice(0, 15) : '';
}
function styleHeader_(sh, n) {
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 1, n).setBackground('#1a0f27').setFontColor('#fff4fa').setFontWeight('bold').setVerticalAlignment('middle').setWrap(true);
  sh.setRowHeight(1, 36);
}
function withLock_(fn) {
  const lock = LockService.getScriptLock();
  try { lock.waitLock(20000); } catch (_) { throw new Error('السيرفر مشغول دلوقتي، جرّب تاني بعد ثواني'); }
  try { return fn(); } finally { lock.releaseLock(); }
}
function logError_(where, err, payload) {
  try {
    const sh = fuTab_(ERR_SHEET_, [['date', 'التاريخ', 140, 'yyyy-mm-dd hh:mm'], ['where', 'المكان', 140], ['message', 'الخطأ', 420], ['payload', 'البيانات', 420]]);
    sh.appendRow([new Date(), where, String((err && err.stack) || err).slice(0, 1500), JSON.stringify(payload || {}).slice(0, 1500)]);
  } catch (_) { /* nothing left to do */ }
}
function json_(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }
function riyadhToUtc_(ymd, hm) {
  const p = ymd.split('-').map(Number), q = hm.split(':').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2], q[0] - 3, q[1])); // Saudi Arabia is UTC+3 all year
}
function eventBlocks_(ev) {
  if (ev.getMyStatus && ev.getMyStatus() === CalendarApp.GuestStatus.NO) return false;
  if (ev.isAllDayEvent() && !/إجازة|اجازة|عطلة|\b(off|vacation|holiday)\b/i.test(ev.getTitle())) return false;
  return true;
}

/* =========================================================================
 * 2. Menu, setup, users
 * ========================================================================= */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('ماجمافاي')
    .addItem('① تجهيز النظام', 'setupSales')
    .addItem('② استيراد الليدز من الـ CRM', 'importFromCrm')
    .addItem('➕ إضافة مستخدم', 'addUserPrompt')
    .addItem('❌ إلغاء حجز', 'cancelBookingPrompt')
    .addItem('🎥 رابط زوم للمكالمات', 'setZoomLinkPrompt')
    .addItem('✏️ تصحيح اسم ماجمافاي في الشيت', 'fixBrandName')
    .addItem('🔄 استيراد كل ساعة (تشغيل)', 'enableHourlyImport')
    .addItem('⏸ إيقاف الاستيراد كل ساعة', 'disableHourlyImport')
    .addToUi();
}

const USER_COLS_ = [['user', 'اسم المستخدم', 140], ['pin', 'الرقم السري (PIN)', 220, '@'], ['name', 'الاسم', 140], ['active', 'نشط', 70], ['lastLogin', 'آخر دخول', 140, 'yyyy-mm-dd hh:mm']];
const BOOK_COLS_ = [['id', 'ID', 80], ['created', 'تاريخ الحجز', 130, 'yyyy-mm-dd hh:mm'], ['fuId', 'ID الليد', 80], ['name', 'الاسم', 140], ['business', 'المعرض', 170],
  ['phone', 'الجوال', 140, '@'], ['email', 'البريد', 190], ['start', 'الموعد', 140, 'yyyy-mm-dd hh:mm'], ['startIso', 'Start (UTC)', 170, '@'], ['meetLink', 'رابط الاجتماع', 220],
  ['eventId', 'Calendar Event', 120, '@'], ['status', 'الحالة', 100], ['answers', 'إجاباته', 320]];

function setupSales() {
  try { ss_().setSpreadsheetTimeZone(TZ_); } catch (_) { /* sim */ }
  fuSeed_();
  fuTab_(FU_SHEET_, FU_COLS_);
  fuTab_(USERS_SHEET_, USER_COLS_);
  fuTab_(BOOK_SHEET_, BOOK_COLS_);
  if (!prop_('CRM_SHEET_ID')) setProp_('CRM_SHEET_ID', CRM_SHEET_ID_DEFAULT_);
  if (!prop_('TEAM_EMAIL')) { try { setProp_('TEAM_EMAIL', Session.getEffectiveUser().getEmail()); } catch (_) { /* no email scope */ } }
  const sheet1 = ss_().getSheetByName('Sheet1') || ss_().getSheetByName('ورقة1');
  if (sheet1 && sheet1.getLastRow() === 0 && ss_().getSheets().length > 1) ss_().deleteSheet(sheet1);
  if (!fuTable_(USERS_SHEET_, USER_COLS_, 'user').rows.length) {
    try { addUserPrompt(); } catch (_) { /* no UI (trigger / test) */ }
  }
}

function addUserPrompt() {
  const ui = SpreadsheetApp.getUi();
  const u = ui.prompt('مستخدم جديد', 'اسم المستخدم (إنجليزي من غير مسافات، مثلًا ahmad):', ui.ButtonSet.OK_CANCEL);
  if (u.getSelectedButton() !== ui.Button.OK) return;
  const p = ui.prompt('الرقم السري', 'رقم سري من 4 لـ 6 أرقام:', ui.ButtonSet.OK_CANCEL);
  if (p.getSelectedButton() !== ui.Button.OK) return;
  const n = ui.prompt('الاسم', 'الاسم اللي يظهر في الرسايل (مثلًا أحمد):', ui.ButtonSet.OK_CANCEL);
  addUser_(u.getResponseText(), p.getResponseText(), n.getResponseText());
  ui.alert('اتضاف ✅ تقدر تدخل بيه دلوقتي.');
}

function addUser_(user, pin, name) {
  user = String(user || '').trim().toLowerCase();
  pin = String(pin || '').replace(/[٠-٩]/g, (c) => '٠١٢٣٤٥٦٧٨٩'.indexOf(c)).trim();
  if (!/^[a-z0-9._-]{2,30}$/.test(user)) throw new Error('اسم المستخدم لازم يكون حروف إنجليزي أو أرقام من غير مسافات');
  if (!/^\d{4,6}$/.test(pin)) throw new Error('الرقم السري لازم يكون من 4 لـ 6 أرقام');
  const t = fuTable_(USERS_SHEET_, USER_COLS_, 'user');
  const row = { user: user, pin: pinHash_(user, pin), name: clean_(name, 60) || user, active: 'نعم' };
  const old = t.rows.filter((r) => String(r.user).toLowerCase() === user)[0];
  if (old) t.update(old._row, row); else t.append(row);
}
function pinHash_(user, pin) {
  let salt = prop_('PIN_SALT');
  if (!salt) { salt = Utilities.getUuid(); setProp_('PIN_SALT', salt); }
  return 'h:' + sha_(salt + ':' + user + ':' + pin);
}

/* =========================================================================
 * 3. Sign-in: username + PIN → a 30-day session token
 * ========================================================================= */

function login_(user, pin) {
  user = String(user || '').trim().toLowerCase();
  pin = String(pin || '').replace(/[٠-٩]/g, (c) => '٠١٢٣٤٥٦٧٨٩'.indexOf(c)).replace(/\D/g, '');
  const cache = CacheService.getScriptCache();
  const failKey = 'fail:' + user;
  const fails = Number(cache.get(failKey) || 0);
  if (fails >= 5) throw new Error('محاولات كتير غلط، استنى 15 دقيقة');
  const t = fuTable_(USERS_SHEET_, USER_COLS_, 'user');
  const r = t.rows.filter((x) => String(x.user).trim().toLowerCase() === user && (x.active === '' || yesv_(x.active)))[0];
  let ok = false;
  if (r) {
    const stored = String(r.pin || '').trim();
    if (stored.indexOf('h:') === 0) ok = stored === pinHash_(user, pin);
    else if (/^\d{4,6}$/.test(stored) && stored === pin) { ok = true; t.update(r._row, { pin: pinHash_(user, pin) }); } // typed by hand in the sheet: hash it now
  }
  if (!ok) { cache.put(failKey, String(fails + 1), 900); throw new Error('اسم المستخدم أو الرقم السري غلط'); }
  cache.remove(failKey);
  t.update(r._row, { lastLogin: new Date() });
  const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  const sess = { user: user, name: String(r.name || user), exp: Date.now() + SESSION_DAYS_ * 86400e3 };
  setProp_('S_' + sha_(token).slice(0, 40), JSON.stringify(sess));
  return { token: token, name: sess.name, user: user };
}

function session_(token) {
  if (!token) return null;
  const key = 'S_' + sha_(token).slice(0, 40);
  const raw = prop_(key);
  if (!raw) return null;
  let s = null;
  try { s = JSON.parse(raw); } catch (_) { return null; }
  if (!s || s.exp < Date.now()) { PropertiesService.getScriptProperties().deleteProperty(key); return null; }
  const u = fuTable_(USERS_SHEET_, USER_COLS_, 'user').rows.filter((x) => String(x.user).trim().toLowerCase() === s.user)[0];
  if (!u || !(u.active === '' || yesv_(u.active))) { PropertiesService.getScriptProperties().deleteProperty(key); return null; }
  return { user: s.user, name: String(u.name || s.name), key: key };
}

function requireMember_() {
  if (!CURRENT_.user) throw new Error('SESSION_EXPIRED');
  return CURRENT_;
}

/* =========================================================================
 * 4. Web endpoints
 * ========================================================================= */

function doGet(e) {
  const p = (e && e.parameter) || {};
  try {
    if (p.action === 'fslots' || p.action === 'slots') return json_(fuSlots_());
    return json_({ ok: true, service: 'Magmafy Sales', version: 1 });
  } catch (err) { logError_('doGet', err, p); return json_({ ok: false, error: 'server' }); }
}

function doPost(e) {
  let body = {};
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (_) { return json_({ ok: false, error: 'bad_json' }); }
  if (body.action === 'api' || body.action === 'crm') return json_(api_(body));
  try {
    if (body.website) return json_({ ok: true }); // honeypot
    if (body.action === 'fbook' || body.action === 'book') return json_(fuBook_(body));
    return json_({ ok: false, error: 'unknown_action' });
  } catch (err) { logError_('doPost:' + body.action, err, { action: body.action }); return json_({ ok: false, error: 'server' }); }
}

const API_ = {
  crmFuBoard: () => { fixBrandNameOnce_(); return crmFuBoard(); }, crmFuSave: crmFuSave, crmFuStatus: crmFuStatus, crmFuSent: crmFuSent, crmFuAdd: crmFuAdd,
  crmFuSaveTemplate: crmFuSaveTemplate, crmFuConfig: crmFuConfig, crmFuSaveCall: crmFuSaveCall, crmFuImport: () => { requireMember_(); return { ok: true, added: importFromCrm() }; }
};

function api_(body) {
  const fn = String(body.fn || '');
  const args = Array.isArray(body.args) ? body.args : [];
  try {
    if (fn === 'login') return { ok: true, data: login_(args[0], args[1]) };
    if (fn === 'logout') { const s = session_(body.token); if (s) PropertiesService.getScriptProperties().deleteProperty(s.key); return { ok: true, data: { ok: true } }; }
    const s = session_(body.token);
    if (!s) return { ok: false, code: 'SESSION_EXPIRED', error: 'سجّل دخول تاني' };
    CURRENT_ = { user: s.user, name: s.name };
    if (!API_[fn]) return { ok: false, code: 'UNKNOWN_FUNCTION', error: 'unknown_function' };
    return { ok: true, data: API_[fn].apply(null, args) };
  } catch (err) {
    const msg = String((err && err.message) || err);
    if (msg === 'SESSION_EXPIRED') return { ok: false, code: 'SESSION_EXPIRED', error: 'سجّل دخول تاني' };
    if (/[؀-ۿ]/.test(msg)) return { ok: false, code: 'APP_ERROR', error: msg };
    logError_('api:' + fn, err, {});
    return { ok: false, code: 'SERVER', error: 'حصلت مشكلة في السيرفر، جرّب تاني' };
  }
}

/* =========================================================================
 * 5. Import from the Magmafy CRM sheet (read only: nothing is ever written there)
 * ========================================================================= */

function enableHourlyImport() {
  disableHourlyImport();
  ScriptApp.newTrigger('importFromCrm').timeBased().everyHours(1).create();
  try { SpreadsheetApp.getUi().alert('تمام: الليدز الجديدة هتتسحب من الـ CRM كل ساعة.'); } catch (_) { /* trigger */ }
}
function disableHourlyImport() {
  ScriptApp.getProjectTriggers().forEach((t) => { if (t.getHandlerFunction() === 'importFromCrm') ScriptApp.deleteTrigger(t); });
}

function crmRows_(ss, name) {
  const sh = ss.getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  const v = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
  const h = v[0].map(String);
  return v.slice(1).filter((r) => r.some((c) => c !== '' && c != null)).map((r) => { const o = {}; h.forEach((k, i) => { o[k] = r[i]; }); return o; });
}

/** Adds every lead of «العملاء» and «جلب العملاء» that is not here yet. Rows already here keep their status (this system owns it). */
function importFromCrm() {
  const id = prop_('CRM_SHEET_ID', CRM_SHEET_ID_DEFAULT_);
  let crm;
  try { crm = SpreadsheetApp.openById(id); } catch (err) { throw new Error('مش قادر أفتح شيت الـ CRM: اتأكد إن الحساب ده عنده صلاحية عليه'); }
  return withLock_(() => {
    fuSeed_();
    const fu = fuTable_(FU_SHEET_, FU_COLS_);
    const byKey = {};
    const remember = (o) => {
      if (o.leadId) byKey['L:' + o.leadId] = o;
      if (o.outId) byKey['O:' + o.outId] = o;
      const d = fuDigits_(o.phone); if (d.length >= 8) byKey['P:' + d] = o;
      const ig = fuInsta_(o.instagram).toLowerCase(); if (ig) byKey['I:' + ig] = o;
    };
    fu.rows.forEach(remember);
    const find = (leadId, outId, phone, ig) => byKey['L:' + leadId] || byKey['O:' + outId] || (fuDigits_(phone).length >= 8 && byKey['P:' + fuDigits_(phone)]) || (ig && byKey['I:' + ig.toLowerCase()]) || null;
    let n = fu.rows.reduce((m, r) => Math.max(m, Number(String(r.id).replace(/\D/g, '')) || 0), 0);
    const newId = () => 'F-' + ('000' + (++n)).slice(-4);
    const now = new Date();
    const adds = [];
    const outs = crmRows_(crm, 'جلب العملاء');
    const outByLead = {};
    outs.forEach((o) => { if (o['ID العميل']) outByLead[o['ID العميل']] = o; });
    const sentOf = (o) => ['متابعة 2 اتبعتت', 'متابعة 1 اتبعتت', 'متابعة نفس اليوم اتبعتت', 'الأولى اتبعتت'].map((k) => toDate_(o && o[k])).filter(Boolean);
    const sentCount = (o) => ['الأولى اتبعتت', 'متابعة نفس اليوم اتبعتت', 'متابعة 1 اتبعتت', 'متابعة 2 اتبعتت'].filter((k) => toDate_(o && o[k])).length;

    crmRows_(crm, 'العملاء').forEach((l) => {
      const id = l['ID'];
      if (!id || yesv_(l['تجريبي'])) return;
      const o = outByLead[id] || null;
      const ch = fuChannels_(l['الموقع / إنستجرام'], o && o['إنستجرام'] ? 'instagram.com/' + o['إنستجرام'] : '', o && o['الموقع'], l['ملاحظات']);
      const phone = l['الجوال / واتساب'] || (o && o['الجوال']) || '';
      if (find(id, o && o['ID'], phone, ch.instagram)) return;
      const dnc = yesv_(l['ممنوع التواصل']);
      let status = dnc ? 'غير مهتم' : fuFromCrmStage_(l['المرحلة'], l['النوع']);
      if (!dnc && o) { const s2 = fuFromOutStatus_(o['الحالة']); if (s2 === 'رد' || s2 === 'حجز ميتنج' || s2 === 'اشترك') status = s2; }
      const sent = sentOf(o);
      const row = {
        id: newId(), leadId: id, outId: o ? o['ID'] : '', created: now, arrived: toDate_(l['تاريخ الإضافة']) || now, source: l['المصدر'] || '',
        how: fuHow_(l['المصدر'], l['UTM Source'], l['UTM Campaign']), business: l['اسم النشاط'] || l['الاسم'] || '', name: l['الاسم'] || (o && o['صاحب القرار']) || '',
        phone: phone ? normPhone_(phone) : '', instagram: ch.instagram, snapchat: ch.snapchat, tiktok: ch.tiktok, website: ch.website, city: l['المدينة'] || '',
        status: status, touches: Math.max(sentCount(o), Number(l['محاولات التواصل']) || 0), lastMsg: sent.length ? 'رسالة من النظام القديم' : '',
        lastMsgAt: sent[0] || toDate_(l['آخر تواصل']) || '', lastReply: toDate_(o && o['رد يوم']) || '', personal: l['السطر الشخصي'] || (o && o['الملاحظة +']) || '',
        objection: dnc ? 'ممنوع التواصل' : '', notes: clean_((o && o['ملاحظات']) || '', 2000),
        nextAt: FU_CLOSED_.indexOf(status) >= 0 ? '' : now, updated: now
      };
      adds.push(row); remember(row);
    });
    outs.forEach((o) => {
      if (['مستبعد', 'مرفوض'].indexOf(o['الحالة']) >= 0) return;
      const ch = fuChannels_(o['إنستجرام'] ? 'instagram.com/' + o['إنستجرام'] : '', o['الموقع']);
      const phone = o['الجوال'] || '';
      if (!fuDigits_(phone) && !ch.instagram) return;
      if (find(o['ID العميل'], o['ID'], phone, ch.instagram)) return;
      const status = fuFromOutStatus_(o['الحالة']);
      const sent = sentOf(o);
      const row = {
        id: newId(), leadId: o['ID العميل'] || '', outId: o['ID'], created: now, arrived: toDate_(o['تاريخ الإضافة']) || now, source: 'جلب العملاء', how: fuHow_('Outreach'),
        business: o['المعرض'] || '', name: o['صاحب القرار'] || '', phone: phone ? normPhone_(phone) : '', instagram: ch.instagram, snapchat: ch.snapchat, tiktok: ch.tiktok,
        website: ch.website, city: o['المدينة'] || '', status: status, touches: sentCount(o), lastMsg: sent.length ? 'رسالة من النظام القديم' : '', lastMsgAt: sent[0] || '',
        lastReply: toDate_(o['رد يوم']) || '', personal: o['الملاحظة +'] || '', notes: clean_(o['ملاحظات'] || '', 2000), nextAt: FU_CLOSED_.indexOf(status) >= 0 ? '' : now, updated: now
      };
      adds.push(row); remember(row);
    });
    fu.appendMany(adds);
    try { if (adds.length) SpreadsheetApp.getUi().alert('اتضاف ' + adds.length + ' ليد ✅'); } catch (_) { /* trigger or API */ }
    return adds.length;
  });
}

/* =========================================================================
 * 6. Follow-up (the sales board)
 * ========================================================================= */

const FU_COLS_ = [
  ['id', 'ID', 80], ['leadId', 'ID العميل', 80], ['outId', 'ID جلب العملاء', 90], ['created', 'تاريخ الإضافة للمتابعة', 130, 'yyyy-mm-dd hh:mm'],
  ['arrived', 'تاريخ الوصول', 130, 'yyyy-mm-dd hh:mm'], ['source', 'مصدر الليد', 140], ['how', 'طريقة الوصول', 220],
  ['business', 'المعرض', 180], ['name', 'الاسم', 140], ['phone', 'الجوال / واتساب', 140, '@'], ['instagram', 'إنستجرام', 150], ['snapchat', 'سناب شات', 140], ['tiktok', 'تيك توك', 140], ['website', 'الموقع', 180], ['city', 'المدينة', 90],
  ['status', 'الحالة', 120], ['step', 'آخر خطوة', 80], ['touches', 'عدد الرسايل', 80, '0'], ['lastMsg', 'آخر رسالة اتبعتت', 200],
  ['lastMsgAt', 'تاريخ آخر رسالة', 130, 'yyyy-mm-dd hh:mm'], ['lastReply', 'آخر تفاعل منه', 130, 'yyyy-mm-dd hh:mm'],
  ['nextAt', 'المتابعة الجاية', 130, 'yyyy-mm-dd hh:mm'], ['video', 'رابط الفيديو', 200], ['videoSent', 'الفيديو اتبعت', 130, 'yyyy-mm-dd hh:mm'],
  ['watched', 'شاف الفيديو', 80], ['personal', 'سطر شخصي عن المعرض', 260], ['clientsNow', 'عملاء بالشهر الحين', 90], ['ticket', 'متوسط الفاتورة', 90],
  ['target', 'هدف 90 يوم', 90], ['reason', 'سبب الحجز', 220], ['objection', 'الاعتراض', 160], ['call', 'تحضير المكالمة', 300, '@'],
  ['recording', 'تسجيل المكالمة', 200], ['deposit', 'العربون', 90], ['notes', 'ملاحظات', 260], ['updated', 'آخر تحديث', 130, 'yyyy-mm-dd hh:mm']
];
const FU_TPL_COLS_ = [
  ['id', 'ID', 60], ['kind', 'النوع', 70], ['order', 'الترتيب', 60, '0'], ['title', 'العنوان', 200], ['afterHours', 'بعد كام ساعة', 80, '0'],
  ['touch', 'نوع اللمسة', 80], ['trigger', 'يُستخدم لما', 180], ['body', 'النص', 460], ['voice', 'نص الفويس', 360], ['tip', 'ملاحظة لك', 300],
  ['loop', 'تتكرر', 60], ['active', 'نشط', 60]
];
const FU_OBJ_COLS_ = [
  ['id', 'ID', 60], ['title', 'الاعتراض', 200], ['keywords', 'كلمات البحث', 200], ['body', 'الرد', 460], ['close', 'سؤال الإقفال', 260], ['tip', 'ملاحظة لك', 300]
];
const FU_LOG_COLS_ = [
  ['date', 'التاريخ', 130, 'yyyy-mm-dd hh:mm'], ['fuId', 'ID المتابعة', 80], ['leadId', 'ID العميل', 80], ['business', 'المعرض', 170],
  ['kind', 'النوع', 90], ['title', 'الرسالة', 200], ['channel', 'القناة', 80], ['text', 'النص', 420], ['by', 'بواسطة', 110]
];

const FU_STATUSES_ = ['جديد', 'اتواصلنا قبل كده', 'اتبعت الفيديو', 'شاف الفيديو', 'رد', 'طلب توضيح', 'على تواصل', 'سكرتير', 'سأل عن السعر',
  'حجز ميتنج', 'الميتنج اتعمل', 'دفع عربون', 'اشترك', 'ارجعله بعدين', 'غير مهتم', 'مفيش رد', 'رقم غلط'];
/** The video + follow-up sequence runs only while the lead is silent. */
/** «اتواصلنا قبل كده» = got the old outreach messages and never replied: the new flow starts again from the video. */
const FU_SEQUENCE_ = ['جديد', 'اتواصلنا قبل كده', 'اتبعت الفيديو', 'شاف الفيديو'];
/** A conversation is going on: a nudge every 24h, with the matching reply suggested. */
const FU_TALKING_ = ['رد', 'طلب توضيح', 'على تواصل', 'سكرتير', 'سأل عن السعر'];
const FU_CLOSED_ = ['اشترك', 'غير مهتم', 'مفيش رد', 'رقم غلط'];
/** Statuses that come only from moving forward with a booking; a CRM stage can push the row up this ladder, never down. */
const FU_LADDER_ = ['حجز ميتنج', 'الميتنج اتعمل', 'دفع عربون', 'اشترك'];

const FU_DEFAULT_CFG_ = {
  sender: 'أحمد',
  bookingUrl: 'https://book.magmafyogp.com',
  dailyGoal: 15,
  hours: 24,                                   // the coach: a follow-up never waits more than 24 hours
  schedule: { weekday: ['18:30', '22:30'], saturday: ['17:30', '22:30'], friday: ['14:00', '22:00'], grid: ['10:00', '23:00'], days: 2, leadHours: 2, step: 60 }, // first and last start time; one hour between meetings
  offer: null, packages: null                  // null = the ones in FollowupContent.gs
};

/* ---------- storage ---------- */

function fuTab_(name, cols) {
  const ss = ss_();
  let sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); if (sh.setRightToLeft) sh.setRightToLeft(true); }
  const have = sh.getLastColumn() ? sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].filter(String) : [];
  const missing = cols.filter((c) => have.indexOf(c[1]) < 0);
  if (missing.length) {
    sh.getRange(1, have.length + 1, 1, missing.length).setValues([missing.map((c) => c[1])]);
    styleHeader_(sh, have.length + missing.length);
    missing.forEach((c, i) => {
      const col = have.length + 1 + i;
      sh.setColumnWidth(col, c[2]);
      if (c[3] && sh.getMaxRows() > 1) sh.getRange(2, col, sh.getMaxRows() - 1, 1).setNumberFormat(c[3]);
    });
  }
  return sh;
}

/** A tab as objects, read by header text (the columns can be moved by hand). */
function fuTable_(name, cols, keyField) {
  const sh = fuTab_(name, cols);
  const lastCol = Math.max(1, sh.getLastColumn());
  const headers = sh.getRange(1, 1, 1, lastCol).getValues()[0];
  const lastRow = sh.getLastRow();
  const values = lastRow > 1 ? sh.getRange(2, 1, lastRow - 1, lastCol).getValues() : [];
  const idx = {};
  cols.forEach((c) => { const i = headers.indexOf(c[1]); if (i >= 0) idx[c[0]] = i; });
  const key = keyField || 'id';
  const rows = values.map((v, i) => { const o = { _row: i + 2 }; Object.keys(idx).forEach((k) => { o[k] = v[idx[k]]; }); return o; })
    .filter((o) => String(o[key] == null ? '' : o[key]) !== '');
  const toRow = (obj) => { const row = new Array(lastCol).fill(''); Object.keys(obj).forEach((k) => { if (idx[k] != null) row[idx[k]] = safeCell_(obj[k]); }); return row; };
  return {
    sheet: sh, rows: rows,
    append: (obj) => { sh.appendRow(toRow(obj)); },
    appendMany: (list) => { if (list.length) sh.getRange(sh.getLastRow() + 1, 1, list.length, lastCol).setValues(list.map(toRow)); },
    update: (rowNum, patch) => { Object.keys(patch).forEach((k) => { if (idx[k] != null) sh.getRange(rowNum, idx[k] + 1).setValue(safeCell_(patch[k])); }); }
  };
}

function fuCfg_() {
  let c = {};
  try { c = JSON.parse(PropertiesService.getScriptProperties().getProperty('FU_CFG') || '{}'); } catch (_) { c = {}; }
  const out = Object.assign({}, FU_DEFAULT_CFG_, c);
  out.schedule = Object.assign({}, FU_DEFAULT_CFG_.schedule, c.schedule || {});
  return out;
}

function fuAdmin_() { return requireMember_(); }

/* ---------- seeding the editable texts ---------- */

function fuSeed_() {
  const tpl = fuTable_(FU_TPL_SHEET_, FU_TPL_COLS_);
  if (!tpl.rows.length) {
    const list = [];
    FU_CONTENT_.steps.forEach((s) => list.push({ id: s.id, kind: 'خطوة', order: s.order, title: s.title, afterHours: s.afterHours, touch: s.kind, body: s.body, voice: s.voice || '', tip: s.tip || '', loop: s.loop ? 'نعم' : '', active: 'نعم' }));
    FU_CONTENT_.replies.forEach((r, i) => list.push({ id: r.id, kind: 'رد', order: i + 1, title: r.title, trigger: r.trigger, touch: 'نص', body: r.body, tip: r.tip || '', active: 'نعم' }));
    tpl.appendMany(list);
  }
  const obj = fuTable_(FU_OBJ_SHEET_, FU_OBJ_COLS_);
  if (!obj.rows.length) obj.appendMany(FU_CONTENT_.objections.map((o) => ({ id: o.id, title: o.title, keywords: o.keywords, body: o.body, close: o.close || '', tip: o.tip || '' })));
  fuTab_(FU_LOG_SHEET_, FU_LOG_COLS_);
}

/* ---------- gathering every lead ---------- */

function fuDigits_(p) { return String(p || '').replace(/\D/g, ''); }
function fuInsta_(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  const m = s.match(/instagram\.com\/([A-Za-z0-9._]+)/i);
  if (m) return m[1];
  if (/^@?[A-Za-z0-9._]{2,30}$/.test(s)) return s.replace(/^@/, '');
  return '';
}

/**
 * Splits whatever links we have about a lead (the CRM «الموقع / إنستجرام» cell, outreach columns, notes) into channels.
 * Returns handles for Instagram, Snapchat and TikTok, and a full URL for the website.
 */
function fuChannels_() {
  const out = { instagram: '', snapchat: '', tiktok: '', website: '' };
  Array.prototype.slice.call(arguments).forEach((v) => {
    String(v || '').split(/[\s,،|]+/).forEach((tok) => {
      const t = tok.trim();
      if (!t) return;
      let m;
      if ((m = t.match(/instagram\.com\/([A-Za-z0-9._]+)/i))) { if (!out.instagram) out.instagram = m[1]; return; }
      if ((m = t.match(/snapchat\.com\/(?:add\/|@)?([A-Za-z0-9._-]+)/i))) { if (!out.snapchat) out.snapchat = m[1]; return; }
      if ((m = t.match(/tiktok\.com\/@?([A-Za-z0-9._]+)/i))) { if (!out.tiktok) out.tiktok = m[1]; return; }
      if (/^(https?:\/\/|www\.)[^\s]+\.[a-z]{2,}/i.test(t) && !/wa\.me|whatsapp|google\.[a-z]+\/maps|goo\.gl/i.test(t)) { if (!out.website) out.website = /^https?:/i.test(t) ? t : 'https://' + t; }
    });
  });
  return out;
}
function fuHandle_(v, site) {
  const s = String(v || '').trim();
  if (!s) return '';
  const ch = fuChannels_(s);
  if (ch[site]) return ch[site];
  return /^@?[A-Za-z0-9._-]{2,40}$/.test(s) ? s.replace(/^@/, '') : '';
}

/** How the lead reached us, in words (for the «طريقة الوصول» column). */
function fuHow_(source, utmSource, utmCampaign) {
  const s = String(source || '');
  if (/Outreach|جلب/.test(s)) return 'إحنا اللي تواصلنا معاه (جلب العملاء من خرائط جوجل / إنستجرام)';
  if (utmSource) return 'إعلان أو رابط متتبع: ' + utmSource + (utmCampaign ? ' · ' + utmCampaign : '');
  if (/حجز/.test(s)) return 'حجز مكالمة بنفسه من الموقع';
  if (/فحص/.test(s)) return 'عمل فحص الجاهزية على الموقع';
  if (/الموقع/.test(s)) return 'بعت طلب تواصل من الموقع';
  if (/واتساب|إنستجرام|تيك توك|سناب/.test(s)) return 'كلمنا مباشرة على ' + s;
  if (/ترشيح/.test(s)) return 'ترشيح من حد';
  return s ? s : 'اتضاف يدوي';
}

function fuFromCrmStage_(stage, type) {
  if (type === 'حالي') return 'اشترك';
  return ({
    'جديد': 'جديد', 'تم التواصل': 'اتواصلنا قبل كده', 'متفاعل': 'على تواصل', 'اجتماع محجوز': 'حجز ميتنج', 'تم الاجتماع': 'الميتنج اتعمل',
    'عرض مرسل': 'سأل عن السعر', 'تفاوض': 'سأل عن السعر', 'عقد وتحصيل': 'دفع عربون', 'فترة تجريبية': 'اشترك', 'عميل نشط': 'اشترك',
    'مؤجل': 'ارجعله بعدين', 'خسرناه': 'غير مهتم', 'غير مؤهل': 'غير مهتم', 'ملغي': 'غير مهتم'
  })[stage] || 'جديد';
}
function fuFromOutStatus_(status) {
  return ({
    'مرشح': 'جديد', 'ناقص ملاحظة': 'جديد', 'مسودة': 'جديد', 'جاهزة': 'جديد', 'أُرسلت': 'اتواصلنا قبل كده', 'متابعة سريعة': 'اتواصلنا قبل كده',
    'متابعة 1': 'اتواصلنا قبل كده', 'متابعة 2': 'اتواصلنا قبل كده', 'رد': 'رد', 'مكالمة': 'حجز ميتنج', 'عقد': 'اشترك',
    'لا': 'غير مهتم', 'بلا رد': 'مفيش رد', 'لاحقًا': 'ارجعله بعدين', 'رقم خطأ': 'رقم غلط'
  })[status] || 'جديد';
}


/* ---------- reading the board ---------- */

function fuTemplates_() {
  let t = fuTable_(FU_TPL_SHEET_, FU_TPL_COLS_);
  if (!t.rows.length) { fuSeed_(); t = fuTable_(FU_TPL_SHEET_, FU_TPL_COLS_); }
  return t.rows.filter((t) => t.active === '' || yesv_(t.active))
    .map((t) => ({ id: String(t.id), kind: String(t.kind), order: Number(t.order) || 0, title: String(t.title || ''), afterHours: Number(t.afterHours) || 0,
      touch: String(t.touch || 'نص'), trigger: String(t.trigger || ''), body: String(t.body || ''), voice: String(t.voice || ''), tip: String(t.tip || ''), loop: yesv_(t.loop) }));
}

/** The step to send next: the sequence in order, then the «keep in touch» loop forever (the coach: until they block you). */
function fuNextStep_(templates, lastStep) {
  const steps = templates.filter((t) => t.kind === 'خطوة').sort((a, b) => a.order - b.order);
  if (!steps.length) return null;
  if (!lastStep) return steps[0];
  const i = steps.findIndex((t) => t.id === lastStep);
  if (i < 0) return steps[0];
  if (i + 1 < steps.length) return steps[i + 1];
  const loop = steps.filter((t) => t.loop);
  return loop.length ? loop[0] : null;
}

function crmFuBoard() {
  fuAdmin_();
  return withLock_(() => {
    fuSeed_();
    const added = 0;
    const cfg = fuCfg_();
    const templates = fuTemplates_();
    const rows = fuTable_(FU_SHEET_, FU_COLS_).rows.map((r) => {
      const o = ser_(r);
      const next = FU_SEQUENCE_.indexOf(r.status) >= 0 ? fuNextStep_(templates, String(r.step || '')) : null;
      o.nextStep = next ? next.id : '';
      return o;
    });
    const objections = fuTable_(FU_OBJ_SHEET_, FU_OBJ_COLS_).rows.map((o) => ser_(o));
    const log = fuTable_(FU_LOG_SHEET_, FU_LOG_COLS_, 'date').rows.slice(-400).map((l) => ser_(l));
    return {
      added: added, rows: rows, templates: templates, objections: objections, log: log, statuses: FU_STATUSES_,
      call: FU_CONTENT_.call, packages: cfg.packages || FU_CONTENT_.packages, offer: cfg.offer || FU_CONTENT_.offer,
      config: { sender: cfg.sender, bookingUrl: cfg.bookingUrl, dailyGoal: cfg.dailyGoal, hours: cfg.hours, schedule: cfg.schedule }, me: CURRENT_.name,
      now: new Date().toISOString()
    };
  });
}

/* ---------- changing a lead ---------- */

const FU_EDITABLE_ = ['business', 'name', 'phone', 'instagram', 'snapchat', 'tiktok', 'website', 'city', 'video', 'watched', 'personal', 'clientsNow', 'ticket', 'target',
  'reason', 'objection', 'recording', 'deposit', 'notes', 'nextAt', 'source'];

function fuFind_(t, id) { const r = t.rows.filter((x) => x.id === id)[0]; if (!r) throw new Error('الليد مش موجود في المتابعة'); return r; }

function fuClean_(k, v) {
  if (k === 'nextAt') { const d = toDate_(v); return d || ''; }
  if (k === 'instagram') return fuHandle_(v, 'instagram') || clean_(v, 120);
  if (k === 'snapchat' || k === 'tiktok') return fuHandle_(v, k) || clean_(v, 120);
  if (k === 'website') { const w = clean_(v, 300); return !w || /^https?:/i.test(w) ? w : 'https://' + w; }
  if (k === 'phone') return normPhone_(v);
  return clean_(v, k === 'notes' || k === 'personal' || k === 'reason' ? 2000 : 300);
}

function crmFuSave(id, patch) {
  fuAdmin_();
  return withLock_(() => {
    const t = fuTable_(FU_SHEET_, FU_COLS_);
    const r = fuFind_(t, id);
    const p = {};
    Object.keys(patch || {}).forEach((k) => { if (FU_EDITABLE_.indexOf(k) >= 0) p[k] = fuClean_(k, patch[k]); });
    if (p.watched && yesv_(p.watched) && r.status === 'اتبعت الفيديو') p.status = 'شاف الفيديو';
    p.updated = new Date();
    t.update(r._row, p);
    return { ok: true, row: ser_(Object.assign(r, p)) };
  });
}

/** Status change. A reply stops the video sequence; a conversation gets a 24h nudge; «ارجعله بعدين» needs the date. */
function crmFuStatus(id, status, extra) {
  const me = fuAdmin_();
  if (FU_STATUSES_.indexOf(status) < 0) throw new Error('حالة غير معروفة');
  return withLock_(() => {
    const t = fuTable_(FU_SHEET_, FU_COLS_);
    const r = fuFind_(t, id);
    const cfg = fuCfg_();
    const now = new Date();
    const p = { status: status, updated: now };
    if (FU_TALKING_.indexOf(status) >= 0) { p.lastReply = now; p.nextAt = new Date(now.getTime() + cfg.hours * 3600e3); }
    else if (status === 'شاف الفيديو') { p.watched = 'نعم'; if (!r.nextAt) p.nextAt = new Date(now.getTime() + cfg.hours * 3600e3); }
    else if (status === 'ارجعله بعدين') { const d = toDate_(extra && extra.nextAt); if (!d) throw new Error('اختار تاريخ ترجعله فيه'); p.nextAt = d; }
    else if (status === 'حجز ميتنج') { const d = toDate_(extra && extra.nextAt); p.nextAt = d || ''; }
    else if (FU_CLOSED_.indexOf(status) >= 0 || status === 'الميتنج اتعمل' || status === 'دفع عربون') p.nextAt = status === 'الميتنج اتعمل' ? new Date(now.getTime() + cfg.hours * 3600e3) : '';
    if (extra && extra.objection) p.objection = clean_(extra.objection, 300);
    if (extra && extra.deposit) p.deposit = clean_(extra.deposit, 60);
    t.update(r._row, p);
    fuLog_(r, 'حالة', 'الحالة: ' + status, '', '', me.name);
    return { ok: true, row: ser_(Object.assign(r, p)) };
  });
}

function fuLog_(r, kind, title, channel, text, by) {
  try {
    fuTable_(FU_LOG_SHEET_, FU_LOG_COLS_, 'date').append({ date: new Date(), fuId: r.id, leadId: r.leadId || '', business: r.business || '', kind: kind, title: title, channel: channel || '', text: text || '', by: by || '' });
  } catch (err) { logError_('fu:log', err, { id: r.id }); }
}

/** «بعتها»: the message went out by hand. Logs it, counts it, and books the next follow-up 24h later. */
function crmFuSent(id, data) {
  const me = fuAdmin_();
  data = data || {};
  return withLock_(() => {
    const t = fuTable_(FU_SHEET_, FU_COLS_);
    const r = fuFind_(t, id);
    const cfg = fuCfg_();
    const templates = fuTemplates_();
    const tpl = templates.filter((x) => x.id === String(data.templateId || ''))[0] || null;
    const now = new Date();
    const p = { touches: (Number(r.touches) || 0) + 1, lastMsgAt: now, updated: now, lastMsg: tpl ? tpl.title : clean_(data.title || 'رسالة', 200) };
    if (tpl && tpl.kind === 'خطوة') {
      p.step = tpl.id;
      if (tpl.touch === 'فيديو' && !r.videoSent) p.videoSent = now;
      if (r.status === 'جديد' || r.status === 'اتواصلنا قبل كده') p.status = 'اتبعت الفيديو';
      const next = fuNextStep_(templates, tpl.id);
      p.nextAt = next ? new Date(now.getTime() + (next.afterHours || cfg.hours) * 3600e3) : '';
    } else if (FU_TALKING_.indexOf(r.status) >= 0 || r.status === 'الميتنج اتعمل') {
      p.nextAt = new Date(now.getTime() + cfg.hours * 3600e3);
    }
    t.update(r._row, p);
    const channel = clean_(data.channel || 'واتساب', 30);
    fuLog_(r, tpl ? tpl.kind : 'رسالة', p.lastMsg, channel, clean_(data.text, 4000), me.name);
    return { ok: true, row: ser_(Object.assign(r, p)) };
  });
}

function crmFuAdd(data) {
  const me = fuAdmin_();
  data = data || {};
  const business = clean_(data.business, 180);
  const phone = normPhone_(data.phone), instagram = fuInsta_(data.instagram);
  if (!business) throw new Error('اكتب اسم المعرض');
  if (fuDigits_(phone).length < 8 && !instagram) throw new Error('محتاج رقم واتساب أو حساب إنستجرام');
  return withLock_(() => {
    const t = fuTable_(FU_SHEET_, FU_COLS_);
    const d = fuDigits_(phone);
    const dup = t.rows.filter((r) => (d.length >= 8 && fuDigits_(r.phone) === d) || (instagram && fuInsta_(r.instagram).toLowerCase() === instagram.toLowerCase()))[0];
    if (dup) throw new Error('الليد ده موجود قبل كده: ' + dup.business);
    const n = t.rows.reduce((m, r) => Math.max(m, Number(String(r.id).replace(/\D/g, '')) || 0), 0) + 1;
    const now = new Date();
    const row = {
      id: 'F-' + String(n).padStart(4, '0'), created: now, arrived: now, source: clean_(data.source || 'إضافة يدوية', 80), how: fuHow_(data.source || ''),
      business: business, name: clean_(data.name, 140), phone: phone, instagram: instagram, city: clean_(data.city, 80), status: 'جديد',
      personal: clean_(data.personal, 2000), notes: clean_(data.notes, 2000), nextAt: now, touches: 0, updated: now,
      snapchat: fuHandle_(data.snapchat, 'snapchat'), tiktok: fuHandle_(data.tiktok, 'tiktok'), website: fuClean_('website', data.website)
    };
    t.append(row);
    fuLog_(row, 'حالة', 'اتضاف للمتابعة', '', '', me.name);
    return { ok: true, row: ser_(row) };
  });
}

function crmFuSaveTemplate(kind, data) {
  fuAdmin_();
  data = data || {};
  return withLock_(() => {
    if (kind === 'objection') {
      const t = fuTable_(FU_OBJ_SHEET_, FU_OBJ_COLS_);
      const p = { title: clean_(data.title, 200), keywords: clean_(data.keywords, 300), body: clean_(data.body, 4000), close: clean_(data.close, 600), tip: clean_(data.tip, 1000) };
      const r = t.rows.filter((x) => x.id === data.id)[0];
      if (r) t.update(r._row, p); else t.append(Object.assign({ id: 'O' + (t.rows.length + 1) + '-' + Date.now().toString(36).slice(-3) }, p));
      return { ok: true };
    }
    const t = fuTable_(FU_TPL_SHEET_, FU_TPL_COLS_);
    const r = t.rows.filter((x) => x.id === data.id)[0];
    if (!r) throw new Error('الرسالة مش موجودة');
    const p = {};
    ['title', 'body', 'voice', 'tip', 'trigger'].forEach((k) => { if (data[k] != null) p[k] = clean_(data[k], 4000); });
    if (data.afterHours != null) p.afterHours = Math.max(1, Math.min(240, Number(data.afterHours) || 24));
    t.update(r._row, p);
    return { ok: true };
  });
}

function crmFuConfig(patch) {
  fuAdmin_();
  const cur = fuCfg_();
  const p = patch || {};
  const next = { sender: clean_(p.sender != null ? p.sender : cur.sender, 40), bookingUrl: clean_(p.bookingUrl != null ? p.bookingUrl : cur.bookingUrl, 300),
    dailyGoal: Math.max(1, Math.min(200, Number(p.dailyGoal != null ? p.dailyGoal : cur.dailyGoal) || 15)),
    hours: Math.max(1, Math.min(240, Number(p.hours != null ? p.hours : cur.hours) || 24)), schedule: cur.schedule, offer: cur.offer, packages: cur.packages };
  if (p.offer && Array.isArray(p.offer.lines)) next.offer = { title: clean_(p.offer.title || 'العرض الحالي', 80), lines: p.offer.lines.map((l) => clean_(l, 300)).filter(String).slice(0, 8) };
  PropertiesService.getScriptProperties().setProperty('FU_CFG', JSON.stringify(next));
  return { ok: true, config: next };
}

function crmFuSaveCall(id, call) {
  fuAdmin_();
  return withLock_(() => {
    const t = fuTable_(FU_SHEET_, FU_COLS_);
    const r = fuFind_(t, id);
    const c = call || {};
    const json = JSON.stringify(c).slice(0, 45000);
    const p = { call: json, updated: new Date() };
    ['clientsNow', 'ticket', 'target', 'objection', 'recording', 'deposit'].forEach((k) => { if (c[k] != null && String(c[k]) !== '') p[k] = clean_(c[k], 300); });
    t.update(r._row, p);
    return { ok: true, row: ser_(Object.assign(r, p)) };
  });
}


/* =========================================================================
 * 7. The booking page (public)
 * ========================================================================= */

function fuHm_(s) { const q = String(s).split(':').map(Number); return q[0] * 60 + (q[1] || 0); }
function fuHmStr_(m) { return ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + (m % 60)).slice(-2); }
function meetingMinutes_() { return Number(prop_('MEETING_MINUTES', '30')) || 30; }

/**
 * The next `days` days that still have a free slot (today included, at least `leadHours` ahead). Every day shows the full
 * grid: hours outside the team's time (before 18:30 on work days, before 14:00 on Friday) appear as «محجوز».
 */
function fuSlots_() {
  const sc = fuCfg_().schedule;
  const minutes = meetingMinutes_();
  const now = new Date();
  const earliest = now.getTime() + (Number(sc.leadHours) || 2) * 3600e3;
  const horizon = new Date(now.getTime() + 9 * 86400e3);
  const busy = [];
  fuTable_(BOOK_SHEET_, BOOK_COLS_).rows.forEach((r) => { if (r.startIso && r.status !== 'ملغي') busy.push(new Date(r.startIso).getTime()); });
  let events = [];
  try {
    const cal = CalendarApp.getCalendarById(prop_('CALENDAR_ID', 'primary')) || CalendarApp.getDefaultCalendar();
    events = cal.getEvents(now, horizon).filter(eventBlocks_).map((ev) => [ev.getStartTime().getTime(), ev.getEndTime().getTime()]);
  } catch (err) { /* no calendar access yet: bookings tab only */ }
  const grid = [fuHm_(sc.grid[0]), fuHm_(sc.grid[1])];
  const step = Number(sc.step) || 60;
  const span = Math.max(minutes, step) * 60000; // a meeting keeps the whole hour free around it
  const out = [];
  for (let i = 0; i < 9 && out.length < (Number(sc.days) || 2); i++) {
    const ymd = Utilities.formatDate(new Date(now.getTime() + i * 86400e3), TZ_, 'yyyy-MM-dd');
    const dow = new Date(ymd + 'T12:00:00Z').getUTCDay(); // 5 = Friday, 6 = Saturday
    const open = dow === 5 ? sc.friday : dow === 6 && sc.saturday ? sc.saturday : sc.weekday;
    const from = open ? fuHm_(open[0]) : 99999, to = open ? fuHm_(open[1]) : -1;
    // The day's grid is lined up on its first open time, so «محجوز» hours and free hours share one rhythm.
    let first = open ? from : grid[0];
    while (first - step >= grid[0]) first -= step;
    const slots = [];
    let free = 0;
    for (let m = first; m <= grid[1]; m += step) {
      const st = riyadhToUtc_(ymd, fuHmStr_(m));
      const a = st.getTime(), b = a + span;
      const ok = m >= from && m <= to && a >= earliest && !busy.some((x) => x < b && x + span > a) && !events.some((e) => e[0] < b && e[1] > a);
      if (ok) free++;
      slots.push({ t: fuHmStr_(m), iso: st.toISOString(), free: ok });
    }
    if (free) out.push({ date: ymd, dow: dow, slots: slots });
  }
  return { ok: true, days: out, minutes: minutes };
}

function fuBook_(b) {
  const d = { name: clean_(b.name, 100), business: clean_(b.business, 150), phone: normPhone_(b.phone), email: clean_(b.email, 254).toLowerCase(), link: clean_(b.link, 300) };
  if (!d.name || !d.business || fuDigits_(d.phone).length < 9 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(d.email)) return { ok: false, error: 'invalid' };
  const start = new Date(b.meeting_start_utc);
  if (isNaN(start)) return { ok: false, error: 'bad_slot' };
  const cache = CacheService.getScriptCache();
  const rateKey = 'bk:' + fuDigits_(d.phone), hourKey = 'bk_all:' + Utilities.formatDate(new Date(), 'UTC', 'yyyyMMddHH');
  if (cache.get(rateKey)) return { ok: false, error: 'too_fast' };
  if (Number(cache.get(hourKey) || 0) >= 20) return { ok: false, error: 'too_many' };
  const q = b.answers || {};
  const notes = [q.reason ? 'سبب الحجز: ' + clean_(q.reason, 600) : '', q.clients ? 'عملاء جدد بالشهر الحين: ' + clean_(q.clients, 60) : '',
    q.city ? 'المدينة / الموقع: ' + clean_(q.city, 120) : '', q.channel ? 'بيجيب عملاء من: ' + clean_(q.channel, 200) : ''].filter(String).join('\n');
  let row, booking;
  const res = withLock_(() => {
    const free = fuSlots_().days.some((x) => x.slots.some((s) => s.free && s.iso === start.toISOString()));
    if (!free) return { ok: false, error: 'slot_taken' };
    fuSeed_();
    const fu = fuTable_(FU_SHEET_, FU_COLS_);
    const ch = fuChannels_(d.link);
    if (!ch.instagram && !ch.snapchat && !ch.tiktok && !ch.website) ch.instagram = fuHandle_(d.link, 'instagram');
    row = fu.rows.filter((r) => fuDigits_(r.phone) === fuDigits_(d.phone))[0];
    const now = new Date();
    const patch = { status: 'حجز ميتنج', nextAt: start, reason: clean_(q.reason, 600), lastReply: now, updated: now };
    if (q.clients) patch.clientsNow = clean_(q.clients, 60);
    if (row) {
      ['instagram', 'snapchat', 'tiktok', 'website'].forEach((k) => { if (!row[k] && ch[k]) patch[k] = ch[k]; });
      if (!row.city && q.city) patch.city = clean_(q.city, 80);
      fu.update(row._row, patch); Object.assign(row, patch);
    } else {
      const n = fu.rows.reduce((m, r) => Math.max(m, Number(String(r.id).replace(/\D/g, '')) || 0), 0) + 1;
      row = Object.assign({ id: 'F-' + ('000' + n).slice(-4), created: now, arrived: now, source: 'صفحة الحجز', how: 'حجز مكالمة بنفسه من صفحة الحجز', business: d.business,
        name: d.name, phone: d.phone, instagram: ch.instagram, snapchat: ch.snapchat, tiktok: ch.tiktok, website: ch.website, city: clean_(q.city, 80), touches: 0 }, patch);
      fu.append(row);
    }
    const bt = fuTable_(BOOK_SHEET_, BOOK_COLS_);
    booking = { id: 'B-' + ('000' + (bt.rows.length + 1)).slice(-4), created: now, fuId: row.id, name: d.name, business: d.business, phone: d.phone, email: d.email,
      start: start, startIso: start.toISOString(), status: 'مؤكد', answers: notes };
    bt.append(booking);
    fuLog_(row, 'حالة', 'حجز مكالمة من صفحة الحجز', '', notes, 'صفحة الحجز');
    cache.put(rateKey, '1', 60);
    cache.put(hourKey, String(Number(cache.get(hourKey) || 0) + 1), 3600);
    return { ok: true };
  });
  if (!res.ok) return res;
  let meetLink = '';
  try {
    const ev = createMeeting_(booking, d, notes);
    meetLink = ev.link;
    const bt = fuTable_(BOOK_SHEET_, BOOK_COLS_);
    const r = bt.rows.filter((x) => x.id === booking.id)[0];
    if (r) bt.update(r._row, { meetLink: meetLink, eventId: ev.id });
  } catch (err) { logError_('book:calendar', err, { id: booking.id }); }
  try {
    const team = prop_('TEAM_EMAIL');
    if (team) MailApp.sendEmail({ to: team, subject: '📅 حجز جديد: ' + d.business + ' · ' + Utilities.formatDate(start, TZ_, 'EEE d MMM HH:mm'),
      body: [d.name + ' · ' + d.business, d.phone + ' · ' + d.email, d.link, '', notes, '', meetLink ? 'رابط الاجتماع: ' + meetLink : ''].filter((x) => x !== undefined).join('\n') });
  } catch (err) { logError_('book:mail', err, { id: booking.id }); }
  return { ok: true, bookingId: booking.id, meetLink: meetLink || zoomLink_() };
}

/** Cancels a booking: status «ملغي» (frees the slot) and deletes its calendar event. removeLead: also deletes the lead row (for test bookings). */
function cancelBooking_(id, removeLead) {
  return withLock_(() => {
    const bt = fuTable_(BOOK_SHEET_, BOOK_COLS_);
    const b = id ? bt.rows.filter((r) => String(r.id) === String(id))[0] : bt.rows.filter((r) => r.status !== 'ملغي').slice(-1)[0];
    if (!b) throw new Error('الحجز مش موجود');
    bt.update(b._row, { status: 'ملغي' });
    if (b.eventId) {
      try { const cal = CalendarApp.getCalendarById(prop_('CALENDAR_ID', 'primary')) || CalendarApp.getDefaultCalendar(); const ev = cal.getEventById(String(b.eventId)); if (ev) ev.deleteEvent(); }
      catch (err) { logError_('cancel:calendar', err, { id: b.id }); }
    }
    if (removeLead && b.fuId) {
      const fu = fuTable_(FU_SHEET_, FU_COLS_);
      const r = fu.rows.filter((x) => x.id === b.fuId)[0];
      if (r) fu.sheet.deleteRow(r._row);
    }
    return b.id;
  });
}
function cancelBookingPrompt() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('إلغاء حجز', 'اكتب ID الحجز من تبويب «الحجوزات» (مثلًا B-0001). لو فاضي: آخر حجز.', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const del = ui.alert('حجز تجريبي؟', 'تمسح كمان الليد بتاعه من تبويب «الليدز»؟', ui.ButtonSet.YES_NO) === ui.Button.YES;
  ui.alert('اتلغى ' + cancelBooking_(r.getResponseText().trim(), del) + ' ✅ والميعاد بقى متاح تاني.');
}
/**
 * Corrects the agency name everywhere in this spreadsheet (templates, replies, objections, leads, log).
 * Catches the old misspellings of the name (Arabic and English).
 */
function fixBrandName() {
  const ss = ss_();
  let n = 0;
  n += ss.createTextFinder('ما[جغ]ن[يى]ف[اآ][يى]').useRegularExpression(true).replaceAllWith('ماجمافاي');
  n += ss.createTextFinder('[Mm]agnif(ai|y|i)\\b').useRegularExpression(true).matchCase(false).replaceAllWith('Magmafy');
  setProp_('BRAND_FIX_V1', new Date().toISOString());
  return n;
}
function fixBrandNameOnce_() { if (!prop_('BRAND_FIX_V1', '')) { try { fixBrandName(); } catch (e) {} } }
/** One-off: cancels the most recent booking and deletes its test lead. Run it from the Apps Script editor. */
function cancelLastTestBooking() { return cancelBooking_('', true); }

/** Zoom room link used for every booking. Empty = Google Meet, as before. */
function zoomLink_() { return prop_('ZOOM_LINK').trim(); }
function isZoomLink_(v) { return /^https:\/\/([a-z0-9-]+\.)*zoom\.us\/\S+$/i.test(v); }
function setZoomLinkPrompt() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('رابط زوم', 'الصق رابط غرفة زوم اللي هتتبعت مع كل حجز (بيبدأ بـ https://). لو فاضي: نرجع لجوجل ميت.', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const v = r.getResponseText().trim();
  if (v && !isZoomLink_(v)) { ui.alert('الرابط ده مش رابط زوم صحيح. انسخه من تطبيق زوم وجرّب تاني.'); return; }
  setProp_('ZOOM_LINK', v);
  ui.alert(v ? 'تمام، كل حجز جديد هيطلع برابط زوم.' : 'تمام، رجعنا لجوجل ميت.');
}

/** Calendar event with the Zoom link, or with a Meet link when no Zoom link is set (Meet needs the «Google Calendar API» service added in Apps Script; without it: an event, no Meet link). */
function createMeeting_(booking, d, notes) {
  const calId = prop_('CALENDAR_ID', 'primary');
  const end = new Date(booking.start.getTime() + meetingMinutes_() * 60000);
  const summary = 'ماجمافاي × ' + d.business;
  const zoom = zoomLink_();
  const description = [zoom ? 'رابط الاجتماع (زوم): ' + zoom : '', d.name + ' · ' + d.business, d.phone + ' · ' + d.email, d.link ? 'حساب المعرض: ' + d.link : '', '', notes].filter(String).join('\n');
  if (typeof Calendar !== 'undefined' && Calendar.Events) {
    const event = {
      summary: summary, description: description,
      start: { dateTime: booking.start.toISOString(), timeZone: TZ_ }, end: { dateTime: end.toISOString(), timeZone: TZ_ },
      attendees: [{ email: d.email, displayName: d.name }],
      reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 15 }, { method: 'email', minutes: 60 }] }
    };
    if (zoom) event.location = zoom;
    else event.conferenceData = { createRequest: { requestId: booking.id + '-' + Date.now(), conferenceSolutionKey: { type: 'hangoutsMeet' } } };
    const ev = Calendar.Events.insert(event, calId, { conferenceDataVersion: 1, sendUpdates: 'all' });
    return { id: ev.id, link: zoom || ev.hangoutLink || '' };
  }
  const cal = CalendarApp.getCalendarById(calId) || CalendarApp.getDefaultCalendar();
  const ev = cal.createEvent(summary, booking.start, end, { description: description, location: zoom, guests: d.email, sendInvites: true });
  return { id: ev.getId(), link: zoom };
}

// GENERATED from sales-kit/content.json by sales-kit/build.mjs. Do not edit by hand.
const FU_CONTENT_ = {
  "version": 1,
  "vars": [
    "{{الاسم}}",
    "{{المعرض}}",
    "{{المدينة}}",
    "{{ملاحظة}}",
    "{{المرسل}}",
    "{{رابط_الحجز}}"
  ],
  "steps": [
    {
      "id": "S1",
      "order": 1,
      "kind": "فيديو",
      "afterHours": 0,
      "title": "اللمسة الأولى: فويس + الفيديو",
      "body": "هلا {{الاسم}} 👋\nمعك {{المرسل}} من ماجمافاي، شغلنا كله مع معارض الأثاث.\n{{ملاحظة}}\nسويت لك فيديو قصير خاص بـ {{المعرض}}، شوفه على راحتك وقولي رأيك بصراحة 👇",
      "voice": "هلا {{الاسم}}، معك {{المرسل}} من ماجمافاي. أنا شغلي بس مع معارض الأثاث، ولفت نظري {{المعرض}}. سويت لك فيديو دقيقتين أوريك فيه طريقة نجيب فيها عملاء للمعرض من تيك توك وسناب. شوفه على راحتك، ويهمني رأيك.",
      "tip": "ابدأ بالفويس، وبعده الفيديو من عندك، وبعده النص ده. ماتقولش كلمة «رابط». الفيديو عنوانه: «فيديو قيمة لـ {{المعرض}}» وصورته صفحة المعرض."
    },
    {
      "id": "S2",
      "order": 2,
      "kind": "نص",
      "afterHours": 24,
      "title": "متابعة 1: شفت الفيديو؟",
      "body": "{{الاسم}} شفت الفيديو؟ 🙏\nودي أسمع رأيك بصراحة، حتى لو حسيت إنه ما يناسبكم.",
      "tip": "لو شاف الفيديو ومردش: يا الفيديو مش قوي، يا عنده اعتراض. الرسالة الجاية بتفتحله باب يقوله."
    },
    {
      "id": "S3",
      "order": 3,
      "kind": "نص",
      "afterHours": 24,
      "title": "متابعة 2: سؤال عن الوضع",
      "body": "سؤال سريع {{الاسم}}:\nكم عميل جديد يدخل {{المعرض}} بالشهر تقريبًا؟ وكم ودّك توصل خلال الـ 3 شهور الجاية؟",
      "tip": "سؤال قصير له بداية ونهاية. أي رقم يقوله اكتبه في كارت العميل، هتحتاجه في المكالمة."
    },
    {
      "id": "S4",
      "order": 4,
      "kind": "فويس",
      "afterHours": 24,
      "title": "متابعة 3: فويس قصير",
      "body": "(فويس 20 ثانية)",
      "voice": "هلا {{الاسم}}، أعرف إن المعرض ياخذ وقتك كله. باختصار: إحنا ما نسوي إعلانات وبس، إحنا نجيب عملاء يدخلون المعرض. ودي أخذ منك 20 دقيقة زوم أفهم فيها شغلكم، وأقولك بصراحة إذا نقدر نساعدكم أو لا.",
      "tip": "الفويس بيحسسه إنك بني آدم مش رسالة منسوخة."
    },
    {
      "id": "S5",
      "order": 5,
      "kind": "نص",
      "afterHours": 24,
      "title": "متابعة 4: جدول الحجز",
      "body": "عشان ما أطوّل عليك {{الاسم}}، اختر الوقت اللي يناسبك لمكالمة 20 دقيقة من هنا 👇\n{{رابط_الحجز}}\nوإذا تفضّل أتصل عليك مباشرة، قولي الوقت المناسب.",
      "tip": "رسالة جدول الحجز بتبيع المكالمة، مش الخدمة."
    },
    {
      "id": "S6",
      "order": 6,
      "kind": "نص",
      "afterHours": 24,
      "title": "متابعة 5: فكرة للمعرض",
      "body": "{{الاسم}}، فكرة صغيرة تخص {{المعرض}}:\nأغلب اللي يدورون أثاث في {{المدينة}} يشوفون المعرض على تيك توك وسناب قبل ما يزورونه. إحنا نوصّل المعرض لهالناس بالذات ونخليهم يجون يزورونكم.\nتحب أوريك كيف في 20 دقيقة؟",
      "tip": "زاوية جديدة كل مرة، ماتكررش نفس الكلام."
    },
    {
      "id": "S7",
      "order": 7,
      "kind": "نص",
      "afterHours": 24,
      "title": "متابعة 6: الباب مفتوح",
      "body": "{{الاسم}}، ما أبي أزعجك 🙏\nبس إذا زيادة عملاء المعرض شي يهمك هالفترة، أنا موجود. كلمة وحدة منك وأرتب معك مكالمة قصيرة.",
      "tip": "المدرب: «ابعت لحد ما تاخد بلوك». بعد الرسالة دي النظام بيلف على رسايل «الحفاظ على التواصل» كل 24 ساعة لحد ما يرد أو تقفله انت."
    },
    {
      "id": "K1",
      "order": 8,
      "kind": "نص",
      "afterHours": 24,
      "loop": true,
      "title": "حفاظ على التواصل 1",
      "body": "صباح الخير {{الاسم}} ☀️\nإن شاء الله الشغل في {{المعرض}} ماشي تمام. لو حاب نتكلم عن جلب عملاء أكثر للمعرض، أنا موجود.",
      "tip": "رسالة خفيفة، من غير ضغط."
    },
    {
      "id": "K2",
      "order": 9,
      "kind": "نص",
      "afterHours": 24,
      "loop": true,
      "title": "حفاظ على التواصل 2",
      "body": "{{الاسم}}، سؤال صريح: إيش أكثر شي يوقفك تزيد عملاء {{المعرض}} الحين؟ الوقت؟ الميزانية؟ ولا ما لقيت أحد تثق فيه؟",
      "tip": "السؤال ده بيطلّع الاعتراض الحقيقي. أي إجابة يقولها، روح لتاب الاعتراضات."
    },
    {
      "id": "K3",
      "order": 10,
      "kind": "نص",
      "afterHours": 24,
      "loop": true,
      "title": "حفاظ على التواصل 3",
      "body": "{{الاسم}}، فاضي عندي مكالمتين هالأسبوع لمعارض جديدة. إذا ودك تحجز وحدة منها:\n{{رابط_الحجز}}",
      "tip": "ماتقولش أرقام أو نتائج مش حقيقية. كلمة «فاضي مكالمتين» لازم تكون صح."
    }
  ],
  "replies": [
    {
      "id": "R1",
      "trigger": "ايوه / ابعت / مهتم / تفضل",
      "title": "رد إيجابي: احجز المكالمة على طول",
      "body": "تسلم {{الاسم}} 🙏\nباختصار: نجيب للمعرض عملاء من تيك توك وسناب، ونخليهم يوصلون لكم على الواتساب أو يزورون المعرض.\nأسهل نتكلم 20 دقيقة زوم أفهم فيها شغلكم. يناسبك بكرة ولا بعده؟\n{{رابط_الحجز}}",
      "tip": "ماتبعتش 5 رسايل طويلة وملف. 3 سطور وسؤال عن موعد."
    },
    {
      "id": "R2",
      "trigger": "كم السعر؟ / بكم؟",
      "title": "سؤال عن السعر: اربطه بالنتيجة",
      "body": "سؤال في محله {{الاسم}} 👌\nالسعر يعتمد على كم عميل جديد تبي توصله، وكم مبيعات تبي تحققها، وإن شاء الله ما يصير إلا الخير.\nعشان أعطيك رقم واضح لازم أفهم تفاصيل المعرض أول، وأعرف إذا أقدر أساعدك أصلًا. 20 دقيقة زوم تكفي. يناسبك بكرة؟",
      "tip": "ممنوع تبعت أسعار في الرسايل. السعر بيتقال في المكالمة بس، بعد ما يقول هو رقمه."
    },
    {
      "id": "R3",
      "trigger": "ابعتلي التفاصيل / عرض",
      "title": "ابعتلي التفاصيل",
      "body": "أكيد {{الاسم}}، بس بصراحة ما عندي عرض جاهز أرسله للكل، لأن كل معرض وضعه غير.\nأحتاج أفهم شغلكم 20 دقيقة عشان أعرف إذا أقدر أساعدكم، وبعدها أرسل لك كل شي مكتوب. متى يناسبك؟",
      "tip": "لو قال صراحة مفيش وقت لمكالمة خالص: ابعتله العرض التقديمي على الواتساب (رد R6)."
    },
    {
      "id": "R4",
      "trigger": "مين معي؟ / من وين جبت رقمي؟",
      "title": "مين معي؟",
      "body": "معك {{المرسل}} من ماجمافاي 👋 لقيت رقمكم على صفحة {{المعرض}}.\nشغلنا كله مع معارض الأثاث: نجيب لهم عملاء من تيك توك وسناب. حبيت أسألك سؤال واحد إذا تسمح لي.",
      "tip": "ده حذر طبيعي، مش رفض."
    },
    {
      "id": "R5",
      "trigger": "رد موظف / سكرتير",
      "title": "البوابة (السكرتير أو الموظف)",
      "body": "يعطيك العافية 🙏 واضح إنك ماسك شغل كثير في المعرض.\nأنا {{المرسل}} من ماجمافاي، نستخدم الذكاء الاصطناعي عشان نشيل عنكم الرد على كل العملاء، ونخليكم تركزون على العملاء الجادين بس.\nمين أقدر أكلمه بخصوص زيادة عملاء المعرض؟ وأكون شاكر لك لو وصلته رسالتي.",
      "tip": "خليه يحس إن له قيمة ومهم. هدفك تعدّيه لصاحب القرار، مش تبيعله."
    },
    {
      "id": "R6",
      "trigger": "ما عندي وقت لمكالمة",
      "title": "مفيش وقت للمكالمة: العرض التقديمي",
      "body": "ولا يهمك {{الاسم}}، أعرف إن وقتك ضيق.\nأرسلت لك عرض قصير يوضح الطريقة، تقدر تشوفه في 3 دقايق. وإذا عجبك، نتكلم 10 دقايق بس في الوقت اللي تختاره.",
      "tip": "ابعت العرض التقديمي بعد الرسالة. وبعد 24 ساعة اسأله: «شفته؟ إيش أكثر نقطة لفتتك؟»"
    },
    {
      "id": "R7",
      "trigger": "شاف الفيديو ومردش",
      "title": "شاف الفيديو وسكت",
      "body": "{{الاسم}} شفت إنك فتحت الفيديو 🙏\nإيش أكثر شي ما اقتنعت فيه؟ قولها بصراحة، يمكن أقدر أوضحها، ويمكن فعلًا ما نناسبكم وما في مشكلة.",
      "tip": "المدرب: لو شافه ومردش يا الفيديو ضعيف يا عنده اعتراض. اسأل عن الاعتراض، وبعدها اعرض مكالمة زوم."
    },
    {
      "id": "R8",
      "trigger": "بعدين / الشهر الجاي",
      "title": "التوقيت مش مناسب",
      "body": "أكيد {{الاسم}}. متى يناسبك أرجع أكلمك بالضبط؟\nوعلى فكرة، التجهيز عندنا ياخذ شهر تقريبًا، فلو ودك تبدأ الشهر الجاي، الحين هو الوقت المناسب نتكلم.",
      "tip": "اكتب التاريخ في الكارت (حالة «ارجعله بعدين») وارجعله في نفس اليوم."
    },
    {
      "id": "R9",
      "trigger": "مش مهتم / لا شكرًا",
      "title": "مش مهتم",
      "body": "ولا يهمك {{الاسم}}، شكرًا على وقتك 🙏 وبالتوفيق لـ {{المعرض}}.\nوإذا احتجتوا عملاء أكثر في أي وقت، أنا موجود على هالرقم.",
      "tip": "«لا» يعني «لا». ماتناقشش. غيّر الحالة لـ «غير مهتم»."
    },
    {
      "id": "R10",
      "trigger": "بعد ما يحجز",
      "title": "تأكيد الحجز وتجهيز المكالمة",
      "body": "تم الحجز {{الاسم}} 🙌\nعشان نستفيد من الـ 20 دقيقة، أرسل لي حساب {{المعرض}} على تيك توك أو إنستجرام، وأكثر شي تبي تحسّنه.\nونشوفك في الموعد إن شاء الله.",
      "tip": "ابعتها على طول بعد الحجز. وقبل الموعد بساعة ابعت تذكير برابط الاجتماع."
    }
  ],
  "objections": [
    {
      "id": "O1",
      "title": "السعر غالي",
      "keywords": "غالي سعر كثير مكلف فلوس ميزانية",
      "body": "فاهمك {{الاسم}}. خلني أسألك: كم عميل جديد قلت ودك توصل له؟ وكم متوسط فاتورة العميل عندكم؟\n(احسبها معاه بالحاسبة)\nيعني المشكلة دي مخسّرتكم تقريبًا (الرقم) ريال بالشهر. ما تبي تدفع 1,000 دولار عشان تحل مشكلة مخسّرتك هالمبلغ؟\nهذا مو مصروف، هذا استثمار في البزنس.",
      "close": "تبي نبدأ من الشهر هذا ولا الجاي؟",
      "tip": "أي رقم انت شايفه كبير، هو كبير عليك انت مش على العميل. قوله وانت عادي، واسكت بعده."
    },
    {
      "id": "O2",
      "title": "أبي أجرب بسعر رمزي / ببلاش",
      "keywords": "تجربة ببلاش مجانا رمزي نجرب",
      "body": "سؤال صريح {{الاسم}}: انت تبي تجرّب، ولا تبي تحقق نتائج؟\nلو بتشتري بيت، ما بتجربه الأول، بتشتريه عشان تسكن فيه.\nأنا ما جيت أجرب بفلوسك، أنا جيت أحل المشكلة.",
      "close": "فإذا الهدف نتائج فعلًا، خلنا نبدأ صح. يناسبك نبدأ الأسبوع الجاي؟",
      "tip": "المدرب: ماتبدأش ببلاش أبدًا. لازم يدفع حاجة، عشان يدي الموضوع طاقته ومايبقاش شغل جانبي عنده."
    },
    {
      "id": "O3",
      "title": "إزاي أثق فيك وانت لوحدك؟ مش شركة كبيرة",
      "keywords": "ثقة لوحدك شركة صغيرة فرد ضمان مين انت",
      "body": "سؤال مهم {{الاسم}}، وهو بالضبط ميزتنا.\nأنا أتعامل شخصيًا مع كل عميل. لو رحت لشركة كبيرة، بتتعامل مع موظف مبتدئ، ومديرهم ما بيعرف اسم معرضك.\nأنا وقتي كله لعملائي، عشان أتأكد 100% إننا نحقق نتائج لكل واحد فيهم.",
      "close": "وعلى فكرة، الحسابات الإعلانية كلها تكون باسمك انت، يعني كل شي ملكك من أول يوم.",
      "tip": "ده من الدفتر حرفيًا. قوله بثقة، مش بدفاع."
    },
    {
      "id": "O4",
      "title": "جربنا وكالات قبل وما نفع",
      "keywords": "وكالة قبل جربنا ما نفع فاشل لايكات",
      "body": "مقدّر هالشي {{الاسم}}. إيش كانوا يسوون بالضبط؟\n(اسمعه للآخر، وكرر كلامه)\nغالبًا كانوا يجيبون لايكات ومشاهدات، وما كانوا متخصصين في الأثاث. إحنا الفرق إننا شغلنا بس مع معارض الأثاث، ونركز على تيك توك وسناب، وهدفنا عملاء يدخلون المعرض، مو أرقام على الشاشة.",
      "close": "لو كانت النتيجة عملاء فعلًا، كان هذا يفرق معك؟",
      "tip": "خليه هو اللي يقول الوجع. انت ماتنتقدش الوكالة اللي قبلك، خليه هو يحكي."
    },
    {
      "id": "O5",
      "title": "عندنا أحد / عندنا وكالة",
      "keywords": "عندنا وكالة موظف شركة حد ماسك",
      "body": "ممتاز {{الاسم}}، يعني عارفين قيمة الموضوع.\nما أبي آخذ مكان أحد. بس سؤال: راضي عن عدد العملاء اللي يدخلون المعرض الحين؟ لو 10 من 10، ما عندي شي أضيفه.",
      "close": "وإذا أقل من 10، تحب تسمع رأي ثاني في 20 دقيقة وتقارن؟",
      "tip": "لو قال راضي جدًا: اشكره وحط تذكير بعد 3 شهور."
    },
    {
      "id": "O6",
      "title": "ما عندي وقت",
      "keywords": "وقت مشغول ما عندي وقت",
      "body": "عشان كذا بالضبط إحنا موجودين {{الاسم}}. انت مشغول في المعرض، وإحنا نشيل عنك جلب العملاء والرد عليهم.\nكل اللي نحتاجه منك 3-4 فيديوهات و1-2 صور في البداية، والباقي علينا.",
      "close": "20 دقيقة بس عشان أفهم المعرض. الصبح ولا المسا يناسبك أكثر؟",
      "tip": "لو مفيش وقت لمكالمة خالص: ابعت العرض التقديمي (رد R6)."
    },
    {
      "id": "O7",
      "title": "مش محتاج / الشغل ماشي تمام",
      "keywords": "مش محتاج ماشي تمام زين ما نحتاج",
      "body": "الله يبارك {{الاسم}}، ومن الطبيعي إنه ماشي، عشان كذا كلمتك.\nسؤال: لو المعرض يدخله 5 عملاء زيادة كل شهر، إيش يفرق معك؟",
      "close": "إذا الجواب يفرق، خلنا نشوف في 20 دقيقة إذا نقدر نوصلها.",
      "tip": "ماتقولش إن شغله ضعيف. اتكلم عن الفرصة."
    },
    {
      "id": "O8",
      "title": "أنا متأكد من خطتي الحالية",
      "keywords": "خطتي الحالية متأكد عندي طريقة",
      "body": "جميل {{الاسم}}، وأحترم هالشي.\nالسؤال الوحيد: الطريقة الحالية بتوصلك للرقم اللي تبيه خلال 90 يوم؟\nإذا نعم، كمّل عليها. وإذا حاسس إنها محتاجة تعديلات بسيطة، هنا نقدر نساعد.",
      "close": "تتوقع إن الطريقة الحالية هتوصلك لـ 100 ألف بالشهر؟ ولا حاسس إن فيه تعديلات بسيطة لازم تتعمل؟",
      "tip": "السؤال ده من الدفتر. خليه هو يقنع نفسه."
    },
    {
      "id": "O9",
      "title": "خلني أفكر / أرد عليك",
      "keywords": "أفكر ارد عليك بعدين اشوف",
      "body": "أكيد {{الاسم}}، خذ وقتك. بس عشان أساعدك تفكر صح: إيش أكثر نقطة محتاج تفكر فيها؟ السعر؟ الثقة؟ ولا التوقيت؟",
      "close": "(بعد ما يجاوب، روح للاعتراض اللي قاله)",
      "tip": "«أفكر» غالبًا وراها اعتراض مخفي. طلّعه."
    },
    {
      "id": "O10",
      "title": "لازم أشاور شريكي",
      "keywords": "شريك أشاور الإدارة أخوي الوالد",
      "body": "طبيعي جدًا {{الاسم}}. لو انت لوحدك، هتبدأ؟\n(لو قال آه)\nممتاز، إيش ودك نوضح لشريكك؟ وإذا تبي، نحجز 15 دقيقة نتكلم فيها كلنا سوا.",
      "close": "متى يناسب شريكك؟ بكرة ولا بعده؟",
      "tip": "حاول تخلي الشريك ييجي المكالمة التانية."
    },
    {
      "id": "O11",
      "title": "فيه ضمان؟",
      "keywords": "ضمان مضمون نتيجة",
      "body": "سؤال مهم {{الاسم}}. بكون معك صريح: أكيد نقدر نوصل لـ (الرقم)، بس في أول 3 شهور صعب جدًا. هنبدأ نطوّر في الطريقة شهر بعد شهر لحد ما نوصله.\nواللي أضمنه لك إني متابع معك بنفسي، وتشوف الأرقام كل أسبوع.",
      "close": "يناسبك نبدأ على هالأساس؟",
      "tip": "المدرب: «لازم تبيع إنك واقعي». نزّل التوقعات، بس وضّح هتوصل للمرحلة اللي بعدها إزاي."
    },
    {
      "id": "O12",
      "title": "تيك توك ما يجيب عملاء للأثاث",
      "keywords": "تيك توك سناب ما يجيب ما ينفع الأثاث",
      "body": "كثير يقولون كذا {{الاسم}}. بس اللي يدور غرفة نوم أو كنب في {{المدينة}}، أول شي يسويه يفتح تيك توك وسناب يشوف الأشكال والأسعار قبل ما يزور.\nالسؤال مو هل الناس هناك، السؤال مين يوصلهم لمعرضك قبل المنافس.",
      "close": "تحب أوريك كيف نوصلهم في المكالمة؟",
      "tip": "لو عنده تجربة سيئة قبل كده مع تيك توك، اسأله: مين كان شغال عليه، وكان الهدف إيه؟"
    }
  ],
  "call": {
    "before": [
      "شغّل التسجيل (فاذوم). المدرب: لازم تسجل كل المكالمات.",
      "افتح صفحة المعرض وحسابه على تيك توك وسناب قبل المكالمة بـ 5 دقايق.",
      "اقرا ملاحظات الكارت: كام عميل قال، وإيه السبب اللي كتبه في الحجز.",
      "جهّز شاشة شرح النظام (لوم أو العرض التقديمي)."
    ],
    "steps": [
      {
        "n": 0,
        "title": "الافتتاح: وضّح التوقعات",
        "say": [
          "أهلًا {{الاسم}}، شكرًا على وقتك. المكالمة 20 دقيقة: أسألك كم سؤال أفهم فيهم المعرض، وبعدها أوريك طريقتنا، وفي الآخر تقرر بنفسك إذا تناسبك أو لا. تمام؟"
        ],
        "ask": [
          "إيش السبب الأساسي اللي خلاك تحجز المكالمة؟"
        ],
        "tip": "أول سؤال هو أهم سؤال. لو عايز تقنعه بحاجة، خليه هو اللي يقولها في أول إجابة. «أنا عارف إنك عايز عملاء أكتر، بس إيه الحاجة اللي خلتك تحجز؟»"
      },
      {
        "n": 1,
        "title": "تحليل عميق للمعرض",
        "say": [
          "خلني أفهم المعرض أكثر."
        ],
        "ask": [
          "إيش تسوون الحين عشان تجيبون عملاء؟",
          "كم عميل جديد يدخل المعرض بالشهر؟",
          "كم متوسط فاتورة العميل؟",
          "كم ودك توصل خلال 90 يوم؟",
          "لو زاد العدد 50%، يعني كم عميل زيادة؟ وإيش يفرق معك؟"
        ],
        "tip": "اسأل أسئلة توضيحية عشان تعرف نوع الوجع. كرر كلماته هو. خليه هو اللي يقول الوجع مش انت، عشان مايحسش إنك بتنتقده."
      },
      {
        "n": 2,
        "title": "اشرح النظام",
        "say": [
          "إحنا ما نسوي إعلانات وبس، إحنا نجيب عملاء. نوصّل المعرض للناس اللي يدورون أثاث في {{المدينة}} على تيك توك وسناب، ونخليهم يوصلونكم على الواتساب أو يزورون المعرض، ونستخدم الذكاء الاصطناعي عشان نرد على كل العملاء ونفرز لك الجادين."
        ],
        "ask": [],
        "tip": "اشرح بلغة النتيجة: عملاء، زيارات، رسايل. مش بلغة الأدوات. ماتقولش الكلمات الممنوعة."
      },
      {
        "n": 3,
        "title": "اقفل الشاشة واسأله رأيه",
        "say": [
          "(اقفل مشاركة الشاشة)"
        ],
        "ask": [
          "إيش رأيك؟",
          "شايف إنه سهل نوصل للرقم اللي قلته خلال 90 يوم بهالطريقة؟"
        ],
        "tip": "اسكت وخليه يقنع نفسه."
      },
      {
        "n": 4,
        "title": "اسأله عن عيوب النظام",
        "say": [],
        "ask": [
          "لو فيه شي ما عجبك في الطريقة أو حاسس إنه ناقص، إيش هو؟"
        ],
        "tip": "عشان تتعلم، وعشان تطلّع الاعتراض بدري قبل السعر."
      },
      {
        "n": 5,
        "title": "تقدر تبدأ إمتى؟ (قبل السعر)",
        "say": [],
        "ask": [
          "تقدر تبدأ إمتى؟"
        ],
        "tip": "لو قال «الشهر الجاي»: «ممتاز، التجهيز عندنا ياخذ شهر»، عشان يدفع في المكالمة. وعشان نبدأ الإعلانات محتاجين 3-4 فيديوهات و1-2 صور."
      },
      {
        "n": 6,
        "title": "تجربته مع الوكالات اللي قبلك",
        "say": [],
        "ask": [
          "اشتغلت مع وكالة قبل؟ إيش كانوا يسوون بالضبط؟"
        ],
        "tip": "اعرف كل اللي عملوه. غالبًا: كانوا بيعملوا لايكات، ومش متخصصين في الأثاث. إحنا بنركز على تيك توك وسناب."
      },
      {
        "n": 7,
        "title": "التقييم والسعر",
        "say": [
          "بناءً على اللي قلته، أنصحك بباقة (اسم الباقة)، الاشتراك (السعر)."
        ],
        "ask": [
          "عندك أي سؤال ثاني، ولا جاهز نبدأ؟"
        ],
        "tip": "بعد ما تقول السعر: اسكت تمامًا (ولا كلمة) وابتسم. أول واحد يتكلم يخسر. ولا رقم كبير، انت بتقوله عادي."
      },
      {
        "n": 8,
        "title": "الإقفال: العربون",
        "say": [
          "ممتاز، عشان نحجز لك مكانك ونبدأ التجهيز، نحتاج العربون اليوم، والباقي في مكالمة الانطلاق."
        ],
        "ask": [],
        "tip": "المكالمة الأولى: عربون. المكالمة التانية (الانطلاق): الدفع كامل ومعالجة باقي الاعتراضات. الدفعة التانية بعد شهر من إطلاق الحملات."
      }
    ],
    "forbidden": [
      "تسويق",
      "خطة",
      "استراتيجية",
      "تفاعل",
      "لايكات",
      "متابعين",
      "انتشار",
      "وعي بالعلامة"
    ],
    "use": [
      "عملاء",
      "زيارات للمعرض",
      "رسايل واتساب",
      "مبيعات",
      "نتائج",
      "نجيب عملاء"
    ],
    "golden": [
      "إحنا مش بنعمل إعلانات، إحنا بنجيب عملاء.",
      "إحنا شركاء نمو، مش مقدمين خدمات تسويق.",
      "بعد السعر: اسكت وابتسم.",
      "خليه هو اللي يقول الوجع، مش انت.",
      "لازم تبيع إنك واقعي.",
      "أي رقم شايفه كبير، هو كبير عليك مش على العميل."
    ]
  },
  "packages": [
    {
      "id": "flow",
      "name": "تدفق",
      "en": "Flow",
      "desc": "إعلانات تيك توك وسناب توصل لرسايل وزيارات للمعرض.",
      "price": "1,000$ / شهر"
    },
    {
      "id": "volcano",
      "name": "بركان",
      "en": "Volcano",
      "desc": "تدفق + موقع احترافي للمعرض.",
      "price": "حسب العرض"
    },
    {
      "id": "eruption",
      "name": "ثوران",
      "en": "Eruption",
      "desc": "بركان + معرض 3D + أتمتة الرسايل والرد بالذكاء الاصطناعي + خدمات أخرى.",
      "price": "حسب العرض"
    }
  ],
  "offer": {
    "title": "العرض الحالي",
    "lines": [
      "الاشتراك 1,000$ بالشهر، ورسوم التجهيز 300$ (أو 99$).",
      "عرض الباقة: من غير رسوم تجهيز + شهرين + شهر مجاني.",
      "الدفع: باي بال أو وايز."
    ]
  }
};
