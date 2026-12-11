/**
 * Magmafy OS · Follow-up («متابعة المبيعات») — the sales control centre behind sales.<domain> and book.<domain>.
 *
 * One row per lead in the tab «متابعة المبيعات», gathered from every place a lead lands in this sheet:
 *   «العملاء» (website bookings, readiness quiz, ads with UTM, hand-added leads) and «جلب العملاء» (outreach showrooms).
 * The flow follows the coach (his word wins over the course files): first touch = voice note + personal video,
 * then a follow-up every 24 hours until the lead replies, books, or says no. Nothing is ever sent automatically:
 * the site opens the WhatsApp / Instagram chat and Ahmad sends by hand, then presses «بعتها».
 *
 * Tabs (created on first use, safe to run again):
 *   «متابعة المبيعات»  the leads and their status        «رسائل المتابعة»  the follow-up steps + reply templates (editable)
 *   «ردود الاعتراضات»  objection answers (editable)       «سجل المتابعة»    every message sent from the site
 *
 * Admin API (crmApi_ in Api.gs): crmFuBoard crmFuSave crmFuStatus crmFuSent crmFuAdd crmFuSaveTemplate crmFuConfig crmFuSaveCall
 * Public: GET ?action=fslots (the next 2 days, off-hours shown as booked) · POST action=fbook (books through handleBooking_)
 */

const FU_SHEET_ = 'متابعة المبيعات';
const FU_TPL_SHEET_ = 'رسائل المتابعة';
const FU_OBJ_SHEET_ = 'ردود الاعتراضات';
const FU_LOG_SHEET_ = 'سجل المتابعة';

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
  schedule: { weekday: ['18:30', '22:00'], friday: ['14:00', '22:00'], grid: ['10:00', '22:00'], days: 2, leadHours: 2, step: 30 }, // first and last start time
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

function fuAdmin_() {
  const me = requireUser_();
  if (!me.isAdmin) throw new Error('صفحة المتابعة للأدمن بس');
  return me;
}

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

/**
 * Adds every lead that is not in «متابعة المبيعات» yet, and pushes rows up the booking ladder when the CRM moved
 * (a meeting booked from the website, a meeting marked done, a contract). Never moves a row backwards, never deletes.
 */
function fuSync_() {
  const fu = fuTable_(FU_SHEET_, FU_COLS_);
  const byLead = {}, byPhone = {}, byInsta = {}, byOut = {};
  fu.rows.forEach((r) => {
    if (r.leadId) byLead[r.leadId] = r;
    if (r.outId) byOut[r.outId] = r;
    const d = fuDigits_(r.phone); if (d.length >= 8) byPhone[d] = r;
    const ig = fuInsta_(r.instagram).toLowerCase(); if (ig) byInsta[ig] = r;
  });
  const now = new Date();
  const adds = [];
  let n = fu.rows.reduce((m, r) => Math.max(m, Number(String(r.id).replace(/\D/g, '')) || 0), 0);
  const newId = () => 'F-' + String(++n).padStart(4, '0');
  const remember = (o) => {
    if (o.leadId) byLead[o.leadId] = o;
    if (o.outId) byOut[o.outId] = o;
    const d = fuDigits_(o.phone); if (d.length >= 8) byPhone[d] = o;
    const ig = fuInsta_(o.instagram).toLowerCase(); if (ig) byInsta[ig] = o;
  };
  const meetings = {};
  try {
    table_('BOOKINGS').rows.forEach((b) => {
      if (b.status === 'ملغي' || b.status === 'أعيدت جدولته') return;
      const t = toDate_(b.startIso) || toDate_(b.start);
      if (t && (!meetings[b.leadId] || t > meetings[b.leadId].at)) meetings[b.leadId] = { at: t, notes: b.clientNotes };
    });
  } catch (_) { /* no bookings tab yet */ }

  // 1. «العملاء» (+ two columns the live sheet has beyond the repo schema: «السطر الشخصي» and «ممنوع التواصل»)
  let leads = [];
  try { leads = table_('LEADS').rows; } catch (_) { leads = []; }
  const extra = fuLeadExtras_();
  leads.forEach((l) => {
    if (!l.id || yesv_(l.isTest)) return;
    const ch = fuChannels_(l.link, l.notes);
    const d = fuDigits_(l.phone), ig = (ch.instagram || fuInsta_(l.link)).toLowerCase();
    const found = byLead[l.id] || (d.length >= 8 && byPhone[d]) || (ig && byInsta[ig]);
    const ex = extra[l.id] || {};
    const status = ex.dnc ? 'غير مهتم' : fuFromCrmStage_(l.stage, l.type);
    if (!found) {
      const meet = meetings[l.id];
      const o = {
        id: newId(), leadId: l.id, created: now, arrived: toDate_(l.created) || now, source: l.source || '', how: fuHow_(l.source, l.utmSource, l.utmCampaign),
        business: l.business || l.name || '', name: l.name || '', phone: l.phone || '', instagram: ch.instagram || fuInsta_(l.link), city: l.city || '',
        snapchat: ch.snapchat, tiktok: ch.tiktok, website: ch.website,
        status: status, touches: Number(l.attempts) || 0, lastMsgAt: toDate_(l.lastContact) || '', notes: l.notes || '',
        reason: meet && meet.notes ? String(meet.notes).slice(0, 500) : '', personal: ex.personal || '',
        objection: ex.dnc ? 'ممنوع التواصل' : '',
        nextAt: status === 'جديد' ? now : status === 'حجز ميتنج' && meet ? meet.at : FU_CLOSED_.indexOf(status) >= 0 ? '' : new Date(now.getTime() + 3600e3),
        updated: now
      };
      adds.push(o); remember(o);
      return;
    }
    if (found._row) {
      const patch = {};
      if (!found.leadId) patch.leadId = l.id;
      ['instagram', 'snapchat', 'tiktok', 'website'].forEach((k) => { if (!found[k] && ch[k]) patch[k] = ch[k]; });
      if (!found.phone && l.phone) patch.phone = l.phone;
      if (!found.personal && ex.personal) patch.personal = ex.personal;
      if (ex.dnc && found.status !== 'غير مهتم') { patch.status = 'غير مهتم'; patch.nextAt = ''; patch.objection = 'ممنوع التواصل'; }
      const cur = FU_LADDER_.indexOf(found.status), next = FU_LADDER_.indexOf(status);
      if (next >= 0 && next > cur && FU_CLOSED_.indexOf(found.status) < 0) {
        patch.status = status;
        const meet = meetings[l.id];
        if (status === 'حجز ميتنج' && meet) { patch.nextAt = meet.at; if (!found.reason && meet.notes) patch.reason = String(meet.notes).slice(0, 500); }
        else patch.nextAt = '';
      }
      if (Object.keys(patch).length) { patch.updated = now; fu.update(found._row, patch); Object.assign(found, patch); }
    }
  });

  // 2. «جلب العملاء» (only when the outreach tab exists: never create it from here)
  if (ss_().getSheetByName(OUT_SHEET_)) {
    outTable_().rows.forEach((o) => {
      if (['مرفوض', 'مستبعد'].indexOf(o.status) >= 0) return;
      const ch = fuChannels_(o.instagram, o.website);
      const d = fuDigits_(o.phone), ig = (ch.instagram || fuInsta_(o.instagram)).toLowerCase();
      if (!d && !ig) return;
      const found = byOut[o.id] || (o.leadId && byLead[o.leadId]) || (d.length >= 8 && byPhone[d]) || (ig && byInsta[ig]);
      if (found) {
        if (found._row) {
          const patch = {};
          if (!found.outId) patch.outId = o.id;
          ['instagram', 'snapchat', 'tiktok', 'website'].forEach((k) => { if (!found[k] && ch[k]) patch[k] = ch[k]; });
          if (!found.phone && o.phone) patch.phone = o.phone;
          if (Object.keys(patch).length) { fu.update(found._row, patch); Object.assign(found, patch); }
        }
        found.outId = o.id;
        return;
      }
      const status = fuFromOutStatus_(o.status);
      const sent = toDate_(o.sent3) || toDate_(o.sent2) || toDate_(o.sent0) || toDate_(o.sent1);
      const row = {
        id: newId(), leadId: o.leadId || '', outId: o.id, created: now, arrived: toDate_(o.created) || now, source: 'جلب العملاء',
        how: fuHow_('Outreach'), business: o.business || '', name: o.owner || '', phone: o.phone || '', instagram: ch.instagram || fuInsta_(o.instagram),
        snapchat: ch.snapchat, tiktok: ch.tiktok, website: ch.website,
        city: o.city || '', status: status, lastMsgAt: sent || '', lastReply: toDate_(o.replyAt) || '', personal: o.positive || '',
        nextAt: FU_CLOSED_.indexOf(status) >= 0 ? '' : now, notes: o.note || '', updated: now
      };
      adds.push(row); remember(row);
    });
  }
  fu.appendMany(adds);
  return adds.length;
}

/** Columns some sheets have on «العملاء» that the CRM schema does not list. Read by header text; missing = ignored. */
function fuLeadExtras_() {
  const out = {};
  try {
    const sh = ss_().getSheetByName(SHEET.LEADS);
    if (!sh || sh.getLastRow() < 2) return out;
    const h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    const iId = h.indexOf('ID'), iP = h.indexOf('السطر الشخصي'), iD = h.indexOf('ممنوع التواصل');
    if (iId < 0 || (iP < 0 && iD < 0)) return out;
    sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues().forEach((r) => {
      if (r[iId]) out[r[iId]] = { personal: iP >= 0 ? String(r[iP] || '') : '', dnc: iD >= 0 && yesv_(r[iD]) };
    });
  } catch (err) { logError_('fu:extras', err, {}); }
  return out;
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
    const added = fuSync_();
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
      config: { sender: cfg.sender, bookingUrl: cfg.bookingUrl, dailyGoal: cfg.dailyGoal, hours: cfg.hours, schedule: cfg.schedule },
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
    fuCrmMirror_(r, status, me);
    return { ok: true, row: ser_(Object.assign(r, p)) };
  });
}

/** Mirrors the big moves onto the CRM lead, so the main CRM stays right. Quiet when the lead is not in «العملاء». */
function fuCrmMirror_(r, status, me) {
  if (!r.leadId) return;
  const map = { 'رد': 'متفاعل', 'على تواصل': 'متفاعل', 'سأل عن السعر': 'متفاعل', 'حجز ميتنج': 'اجتماع محجوز', 'الميتنج اتعمل': 'تم الاجتماع', 'دفع عربون': 'عقد وتحصيل', 'اشترك': 'عميل نشط' };
  const stage = map[status];
  if (!stage) return;
  try {
    const leads = table_('LEADS');
    const lead = leads.rows.filter((l) => l.id === r.leadId)[0];
    if (!lead || isExit_(lead.stage) || stageRank_(lead.stage) >= stageRank_(stage)) return;
    leads.update(lead._row, leadRules_(lead, { stage: stage, updated: new Date() }, me.name));
    logActivity_(lead, 'نظام', 'داخلي', 'المتابعة: ' + status, 'من موقع المتابعة', me.name);
  } catch (err) { logError_('fu:mirror', err, { id: r.id }); }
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
    if (r.leadId) {
      try {
        const leads = table_('LEADS');
        const lead = leads.rows.filter((l) => l.id === r.leadId)[0];
        if (lead) {
          logActivity_(lead, channel === 'إنستجرام' ? 'إنستجرام' : 'واتساب', 'صادر', 'المتابعة: ' + p.lastMsg, clean_(data.text, 4000), me.name);
          leads.update(lead._row, Object.assign(touchLead_(lead, 'صادر', me.name), { attempts: (Number(lead.attempts) || 0) + 1 }));
        }
      } catch (err) { logError_('fu:sent-crm', err, { id: r.id }); }
    }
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

/* ---------- the booking page (public) ---------- */

function fuHm_(s) { const q = String(s).split(':').map(Number); return q[0] * 60 + (q[1] || 0); }
function fuHmStr_(m) { return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); }

/**
 * The next `days` days that still have a free slot (today included, at least `leadHours` ahead). Every day shows the full
 * grid: hours outside Ahmad's time (before 18:30 on work days, before 14:00 on Friday) appear as «محجوز» like real bookings.
 */
function fuSlots_() {
  const sc = fuCfg_().schedule;
  const minutes = Number(setting_('MEETING_MINUTES')) || 30;
  const now = new Date();
  const earliest = now.getTime() + (Number(sc.leadHours) || 2) * 3600e3;
  const horizon = new Date(now.getTime() + 9 * 86400e3);
  const busy = {};
  try {
    table_('BOOKINGS').rows.forEach((r) => {
      if (r.startIso && r.status !== 'ملغي' && r.status !== 'أعيدت جدولته') busy[new Date(r.startIso).toISOString()] = 1;
    });
  } catch (_) { /* no bookings yet */ }
  let events = [];
  if (yes_('CHECK_CALENDAR_BUSY')) {
    try {
      const cal = CalendarApp.getCalendarById(setting_('CALENDAR_ID') || 'primary') || CalendarApp.getDefaultCalendar();
      events = cal.getEvents(now, horizon).filter(eventBlocks_).map((ev) => [ev.getStartTime().getTime(), ev.getEndTime().getTime()]);
    } catch (err) { logError_('fslots:calendar', err, {}); }
  }
  const grid = [fuHm_(sc.grid[0]), fuHm_(sc.grid[1])];
  const out = [];
  for (let i = 0; i < 9 && out.length < (Number(sc.days) || 2); i++) {
    const ymd = Utilities.formatDate(new Date(now.getTime() + i * 86400e3), 'Asia/Riyadh', 'yyyy-MM-dd');
    const dow = new Date(ymd + 'T12:00:00Z').getUTCDay(); // 5 = Friday
    const open = dow === 5 ? sc.friday : sc.weekday;
    const from = open ? fuHm_(open[0]) : 99999, to = open ? fuHm_(open[1]) : -1;
    const slots = [];
    let free = 0;
    for (let m = grid[0]; m <= grid[1]; m += Number(sc.step) || 30) {
      const hm = fuHmStr_(m);
      const st = riyadhToUtc_(ymd, hm);
      const en = st.getTime() + minutes * 60000;
      const ok = m >= from && m <= to && st.getTime() >= earliest && !busy[st.toISOString()] &&
        !events.some((e) => e[0] < en && e[1] > st.getTime());
      if (ok) free++;
      slots.push({ t: hm, iso: st.toISOString(), free: ok });
    }
    if (free) out.push({ date: ymd, dow: dow, slots: slots });
  }
  return { ok: true, days: out, minutes: minutes };
}

function fuBook_(b) {
  const start = new Date(b.meeting_start_utc);
  if (isNaN(start)) return { ok: false, error: 'bad_slot' };
  const free = fuSlots_().days.some((d) => d.slots.some((s) => s.free && s.iso === start.toISOString()));
  if (!free) return { ok: false, error: 'slot_taken' };
  const q = b.answers || {};
  const notes = [
    q.reason ? 'سبب الحجز: ' + clean_(q.reason, 600) : '',
    q.clients ? 'عملاء جدد بالشهر الحين: ' + clean_(q.clients, 60) : '',
    q.city ? 'المدينة / الموقع: ' + clean_(q.city, 120) : '',
    q.channel ? 'بيجيب عملاء من: ' + clean_(q.channel, 200) : '',
    'الحجز من صفحة الحجز (book)'
  ].filter(String).join('\n');
  const res = handleBooking_(Object.assign({}, b, { topic: 'general', notes: notes, meeting_platform: 'Google Meet' }), { slotOk: true });
  if (!res || !res.ok) return res;
  try {
    withLock_(() => {
      fuSeed_();
      fuSync_();
      const t = fuTable_(FU_SHEET_, FU_COLS_);
      const r = t.rows.filter((x) => x.leadId === res.leadId)[0];
      if (r) {
        const p = { status: 'حجز ميتنج', nextAt: start, reason: clean_(q.reason, 600), updated: new Date() };
        if (q.clients) p.clientsNow = clean_(q.clients, 60);
        if (q.city && !r.city) p.city = clean_(q.city, 80);
        const ch = fuChannels_(b.link);
        ['instagram', 'snapchat', 'tiktok', 'website'].forEach((k) => { if (!r[k] && ch[k]) p[k] = ch[k]; });
        t.update(r._row, p);
        fuLog_(r, 'حالة', 'حجز مكالمة من صفحة الحجز', '', notes, 'صفحة الحجز');
      }
    });
  } catch (err) { logError_('fbook:fu', err, { lead: res.leadId }); }
  return res;
}
