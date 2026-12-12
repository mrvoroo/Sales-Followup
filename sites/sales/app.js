/* Magmafy · مركز المبيعات — vanilla JS, no build. Talks to the CRM Apps Script (Followup.gs) with the CRM sign-in code. */
(function () {
  'use strict';
  const C = window.FU_CONTENT;
  let API = (window.SALES_CONFIG && window.SALES_CONFIG.apiUrl) || '';
  try { API = API || JSON.parse(localStorage.getItem('fu-api') || '""'); } catch (_) { /* private mode */ }
  const DEMO = /[?&]demo\b/.test(location.search);
  const I = (n, c) => window.ICON(n, c);
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const LS = { get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* private mode */ } } };

  const S = { board: null, tab: LS.get('fu-tab', 'today'), filter: 'الكل', q: '', callLead: '', theme: LS.get('fu-theme', 'dark'), timer: null, timerStart: 0 };
  document.documentElement.dataset.theme = S.theme;

  /* ---------------- status groups ---------------- */
  const SEQ = ['جديد', 'اتواصلنا قبل كده', 'اتبعت الفيديو', 'شاف الفيديو'];
  const TALK = ['رد', 'طلب توضيح', 'على تواصل', 'سكرتير', 'سأل عن السعر'];
  const MEET = ['حجز ميتنج', 'الميتنج اتعمل', 'دفع عربون'];
  const CLOSED = ['اشترك', 'غير مهتم', 'مفيش رد', 'رقم غلط'];
  const pillClass = (s) => s === 'جديد' || s === 'اتواصلنا قبل كده' ? 's-new' : SEQ.includes(s) ? 's-seq' : TALK.includes(s) ? 's-talk' : MEET.includes(s) ? 's-meet' : s === 'اشترك' ? 's-won' : CLOSED.includes(s) ? 's-lost' : '';
  const isOpen = (r) => !CLOSED.includes(r.status);
  /** Which reply template fits a talking status. */
  const REPLY_FOR = { 'رد': 'R1', 'طلب توضيح': 'R3', 'على تواصل': 'R1', 'سكرتير': 'R5', 'سأل عن السعر': 'R2', 'الميتنج اتعمل': '', 'ارجعله بعدين': 'R8', 'حجز ميتنج': 'R10' };

  /* ---------------- time ---------------- */
  const now = () => Date.now();
  const ts = (v) => { const t = v ? new Date(v).getTime() : NaN; return isNaN(t) ? 0 : t; };
  const fmtDT = (v) => { const t = ts(v); if (!t) return '—'; return new Date(t).toLocaleString('ar-SA-u-nu-latn', { timeZone: 'Asia/Riyadh', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); };
  const fmtD = (v) => { const t = ts(v); if (!t) return '—'; return new Date(t).toLocaleDateString('ar-SA-u-nu-latn', { timeZone: 'Asia/Riyadh', day: 'numeric', month: 'short', year: 'numeric' }); };
  const rel = (v) => {
    const t = ts(v); if (!t) return '';
    const d = t - now(), a = Math.abs(d), m = Math.round(a / 60000), h = Math.round(a / 3600000), dd = Math.round(a / 86400000);
    const s = m < 60 ? m + ' دقيقة' : h <= 36 ? h + ' ساعة' : dd + ' يوم';
    return d >= 0 ? 'بعد ' + s : 'من ' + s;
  };
  const dayKey = (t) => new Date(t + 3 * 3600e3).toISOString().slice(0, 10);

  /* ---------------- API ---------------- */
  async function api(fn, ...args) {
    if (DEMO) return demo(fn, args);
    const token = LS.get('fu-token', '');
    let res;
    try {
      res = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'api', fn, args, token }) });
    } catch (_) { throw new Error('مفيش اتصال بالإنترنت، جرّب تاني'); }
    const j = await res.json().catch(() => ({ ok: false, error: 'رد غير مفهوم من السيرفر' }));
    if (!j.ok) {
      if (j.code === 'SESSION_EXPIRED') { LS.set('fu-token', ''); renderLogin(); throw new Error('سجّل دخول تاني'); }
      if (j.code === 'UNKNOWN_FUNCTION') throw Object.assign(new Error('السيرفر محتاج تحديث: الزق آخر نسخة من server/Code.gs واعمل Deploy جديد.'), { code: 'OLD' });
      throw new Error(j.error || 'حصلت مشكلة');
    }
    return j.data;
  }
  async function publicCall(fn, args) {
    const res = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'api', fn, args }) });
    const j = await res.json();
    if (!j.ok) throw new Error(j.error || 'حصلت مشكلة');
    return j.data;
  }

  /* ---------------- demo mode (sample data, saved in this browser only) ---------------- */
  function demoBoard() {
    const saved = LS.get('fu-demo', null);
    if (saved) return saved;
    const h = 3600e3, t = now();
    const mk = (i, o) => Object.assign({ id: 'F-' + String(i).padStart(4, '0'), leadId: 'L-' + (100 + i), touches: 0, step: '', created: new Date(t - 6 * 86400e3).toISOString(), updated: '' }, o);
    const templates = C.steps.map((s) => ({ id: s.id, kind: 'خطوة', order: s.order, title: s.title, afterHours: s.afterHours, touch: s.kind, trigger: '', body: s.body, voice: s.voice || '', tip: s.tip || '', loop: !!s.loop }))
      .concat(C.replies.map((r, i) => ({ id: r.id, kind: 'رد', order: i + 1, title: r.title, afterHours: 0, touch: 'نص', trigger: r.trigger, body: r.body, voice: '', tip: r.tip || '', loop: false })));
    const rows = [
      mk(1, { business: 'معرض الفخامة للأثاث', name: 'أبو فهد', phone: '+966551234567', instagram: 'alfakhama.furniture', snapchat: 'alfakhama_sa', tiktok: 'alfakhama.furniture', website: 'https://alfakhama.example', city: 'الرياض', source: 'حجز من الموقع', how: 'حجز مكالمة بنفسه من الموقع', arrived: new Date(t - 2 * 86400e3).toISOString(), status: 'حجز ميتنج', nextAt: new Date(t + 26 * h).toISOString(), reason: 'ودي أزيد الزيارات للمعرض الفرع الجديد', clientsNow: '25', touches: 2 }),
      mk(2, { business: 'دار الكنب', name: '', phone: '', instagram: 'darkanab', city: 'جدة', source: 'جلب العملاء', how: 'إحنا اللي تواصلنا معاه (جلب العملاء من خرائط جوجل / إنستجرام)', arrived: new Date(t - 4 * 86400e3).toISOString(), status: 'جديد', nextAt: new Date(t - 3 * h).toISOString(), personal: 'شفت تشكيلة الكنب المودرن الجديدة عندكم، ألوانها مميزة.' }),
      mk(3, { business: 'مفروشات الأمل', name: 'خالد', phone: '+966557776665', instagram: '', city: 'الرياض', source: 'جلب العملاء', how: 'إحنا اللي تواصلنا معاه (جلب العملاء من خرائط جوجل / إنستجرام)', arrived: new Date(t - 5 * 86400e3).toISOString(), status: 'اتبعت الفيديو', step: 'S1', touches: 1, lastMsg: 'اللمسة الأولى: فويس + الفيديو', lastMsgAt: new Date(t - 27 * h).toISOString(), nextAt: new Date(t - 3 * h).toISOString(), videoSent: new Date(t - 27 * h).toISOString(), personal: 'أغلب تقييماتكم تمدح سرعة التوصيل والتركيب.' }),
      mk(4, { business: 'بيت الديكور', name: 'أم سارة', phone: '+966553332221', city: 'الدمام', source: 'إنستجرام', how: 'كلمنا مباشرة على إنستجرام', arrived: new Date(t - 3 * 86400e3).toISOString(), status: 'سأل عن السعر', lastReply: new Date(t - 20 * h).toISOString(), nextAt: new Date(t + 4 * h).toISOString(), touches: 3, step: 'S3' }),
      mk(5, { business: 'معرض النخبة', name: '', phone: '+966559998887', instagram: 'nokhba_home', tiktok: 'nokhba.home', city: 'الرياض', source: 'تواصل مباشر (Outreach)', how: 'إحنا اللي تواصلنا معاه (جلب العملاء من خرائط جوجل / إنستجرام)', status: 'شاف الفيديو', watched: 'نعم', step: 'S2', touches: 2, lastMsgAt: new Date(t - 30 * h).toISOString(), nextAt: new Date(t - 6 * h).toISOString(), arrived: new Date(t - 6 * 86400e3).toISOString() }),
      mk(6, { business: 'أثاث المستقبل', name: 'سعد', phone: '+966554443332', city: 'مكة', source: 'الموقع', how: 'بعت طلب تواصل من الموقع', status: 'اشترك', arrived: new Date(t - 20 * 86400e3).toISOString(), touches: 9 }),
      mk(9, { business: 'دار الأثاث', name: '', phone: '+966507039090', instagram: 'ksafurniturehouse', city: 'الرياض', source: 'تواصل مباشر (Outreach)', how: 'إحنا اللي تواصلنا معاه (جلب العملاء من خرائط جوجل / إنستجرام)', status: 'اتواصلنا قبل كده', touches: 3, lastMsg: 'متابعة 1 (النظام القديم)', lastMsgAt: new Date(t - 13 * 86400e3).toISOString(), nextAt: new Date(t - 2 * h).toISOString(), arrived: new Date(t - 18 * 86400e3).toISOString(), personal: 'لفت نظري تركيزكم على التصاميم الإيطالية والإسبانية.' }),
      mk(7, { business: 'روائع المجالس', name: '', phone: '+966556667778', city: 'القصيم', source: 'جلب العملاء', how: 'إحنا اللي تواصلنا معاه (جلب العملاء من خرائط جوجل / إنستجرام)', status: 'غير مهتم', arrived: new Date(t - 9 * 86400e3).toISOString(), touches: 4 }),
      mk(8, { business: 'هوم ستايل', name: 'فيصل', phone: '+966558889990', instagram: 'homestyle.sa', snapchat: 'homestyle.sa', website: 'homestyle.example', city: 'الرياض', source: 'فحص الجاهزية', how: 'عمل فحص الجاهزية على الموقع', status: 'جديد', arrived: new Date(t - 1 * h).toISOString(), nextAt: new Date(t - 1 * h).toISOString() })
    ];
    const log = [];
    for (let d = 0; d < 12; d++) for (let k = 0; k < (d * 7 + 3) % 13; k++) log.push({ date: new Date(t - d * 86400e3 - k * h).toISOString(), fuId: 'F-0003', business: 'مفروشات الأمل', kind: 'خطوة', title: 'متابعة', channel: 'واتساب', text: '', by: 'أحمد' });
    return { rows, templates, objections: C.objections.map((o) => Object.assign({}, o)), log, statuses: SEQ.concat(TALK, MEET, ['اشترك', 'ارجعله بعدين', 'غير مهتم', 'مفيش رد', 'رقم غلط']),
      call: C.call, packages: C.packages, offer: C.offer, config: { sender: 'أحمد', bookingUrl: 'https://book.magmafyogp.com', dailyGoal: 15, hours: 24 }, me: 'أحمد', now: new Date().toISOString() };
  }
  function demo(fn, a) {
    const b = S.board || demoBoard();
    const find = (id) => b.rows.find((r) => r.id === id);
    const save = () => LS.set('fu-demo', b);
    const nowIso = new Date().toISOString();
    const nextStep = (last) => {
      const steps = b.templates.filter((t) => t.kind === 'خطوة').sort((x, y) => x.order - y.order);
      if (!last) return steps[0];
      const i = steps.findIndex((t) => t.id === last);
      return i >= 0 && i + 1 < steps.length ? steps[i + 1] : steps.filter((t) => t.loop)[0];
    };
    const deco = () => b.rows.forEach((r) => { const n = SEQ.includes(r.status) ? nextStep(r.step) : null; r.nextStep = n ? n.id : ''; });
    return new Promise((res) => setTimeout(() => {
      if (fn === 'crmFuBoard') { deco(); res(JSON.parse(JSON.stringify(b))); return; }
      const r = a[0] ? find(a[0]) : null;
      if (fn === 'crmFuSave') { Object.assign(r, a[1]); if (a[1].watched === 'نعم' && r.status === 'اتبعت الفيديو') r.status = 'شاف الفيديو'; }
      if (fn === 'crmFuStatus') {
        r.status = a[1];
        if (TALK.includes(a[1])) { r.lastReply = nowIso; r.nextAt = new Date(now() + 24 * 3600e3).toISOString(); }
        else if (a[1] === 'ارجعله بعدين' || a[1] === 'حجز ميتنج') r.nextAt = (a[2] && a[2].nextAt) || '';
        else if (CLOSED.includes(a[1])) r.nextAt = '';
        b.log.push({ date: nowIso, fuId: r.id, business: r.business, kind: 'حالة', title: 'الحالة: ' + a[1] });
      }
      if (fn === 'crmFuSent') {
        const t = b.templates.find((x) => x.id === (a[1] || {}).templateId);
        r.touches = (Number(r.touches) || 0) + 1; r.lastMsgAt = nowIso; r.lastMsg = t ? t.title : 'رسالة';
        if (t && t.kind === 'خطوة') { r.step = t.id; if (r.status === 'جديد' || r.status === 'اتواصلنا قبل كده') r.status = 'اتبعت الفيديو'; r.nextAt = new Date(now() + 24 * 3600e3).toISOString(); }
        else if (TALK.includes(r.status)) r.nextAt = new Date(now() + 24 * 3600e3).toISOString();
        b.log.push({ date: nowIso, fuId: r.id, business: r.business, kind: t ? t.kind : 'رسالة', title: r.lastMsg, channel: (a[1] || {}).channel, text: (a[1] || {}).text });
      }
      if (fn === 'crmFuAdd') { const n = { id: 'F-' + String(b.rows.length + 1).padStart(4, '0'), status: 'جديد', touches: 0, arrived: nowIso, created: nowIso, nextAt: nowIso, how: 'اتضاف يدوي', source: 'إضافة يدوية' }; Object.assign(n, a[0]); b.rows.push(n); }
      if (fn === 'crmFuSaveCall') { r.call = JSON.stringify(a[1]); ['clientsNow', 'ticket', 'target', 'objection', 'recording', 'deposit'].forEach((k) => { if (a[1][k]) r[k] = a[1][k]; }); }
      if (fn === 'crmFuSaveTemplate') { const list = a[0] === 'objection' ? b.objections : b.templates; const t = list.find((x) => x.id === a[1].id); if (t) Object.assign(t, a[1]); else list.push(a[1]); }
      if (fn === 'crmFuImport') { res({ ok: true, added: 0 }); return; }
      if (fn === 'crmFuConfig') { Object.assign(b.config, a[0]); if (a[0].offer) b.offer = a[0].offer; }
      deco(); save(); res({ ok: true, row: r ? JSON.parse(JSON.stringify(r)) : null });
    }, 120));
  }

  /* ---------------- helpers ---------------- */
  function toast(msg) { const t = $('#toast'); t.innerHTML = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 2600); }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); } catch (_) { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
    toast('اتنسخ ' + I('check') + '');
  }
  const waDigits = (p) => { let d = String(p || '').replace(/[٠-٩]/g, (c) => '٠١٢٣٤٥٦٧٨٩'.indexOf(c)).replace(/\D/g, ''); if (d.startsWith('00')) d = d.slice(2); if (/^05\d{8}$/.test(d)) d = '966' + d.slice(1); if (/^5\d{8}$/.test(d)) d = '966' + d; return d.length >= 8 ? d : ''; };
  // On Android the link goes straight to WhatsApp Business (package com.whatsapp.w4b); if it is not installed, Chrome falls back to wa.me.
  const IS_ANDROID = /Android/i.test(navigator.userAgent);
  const waLink = (r, text) => {
    const d = waDigits(r.phone); if (!d) return '';
    const web = 'https://wa.me/' + d + (text ? '?text=' + encodeURIComponent(text) : '');
    if (!IS_ANDROID) return web;
    return 'intent://send/?phone=' + d + (text ? '&text=' + encodeURIComponent(text) : '') + '#Intent;scheme=whatsapp;package=com.whatsapp.w4b;S.browser_fallback_url=' + encodeURIComponent(web) + ';end';
  };
  const openLink = (u) => { if (/^intent:/.test(u)) location.href = u; else window.open(u, '_blank', 'noopener'); };
  // iOS: hide the bottom bar while typing, and redraw after coming back from WhatsApp so the card is never left half-painted.
  const isField = (t) => t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
  document.addEventListener('focusin', (e) => { if (isField(e.target)) document.body.classList.add('typing'); });
  document.addEventListener('focusout', () => setTimeout(() => { if (!isField(document.activeElement)) document.body.classList.remove('typing'); }, 80));
  const repaint = () => {
    const y = window.scrollY;
    document.body.classList.add('rp');
    requestAnimationFrame(() => requestAnimationFrame(() => { document.body.classList.remove('rp'); window.scrollTo(window.scrollX, y); }));
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (isField(document.activeElement)) document.activeElement.blur(); document.body.classList.remove('typing'); }
    else repaint();
  });
  window.addEventListener('pageshow', repaint);
  window.addEventListener('focus', repaint);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', () => { if (!isField(document.activeElement)) document.body.classList.remove('typing'); });
  document.addEventListener('click', (e) => { const a = e.target.closest && e.target.closest('a[href^="intent:"]'); if (a) { e.preventDefault(); location.href = a.getAttribute('href'); } }, true);
  const igHandle = (r) => String(r.instagram || '').replace(/^@/, '').replace(/.*instagram\.com\//i, '').replace(/[/?#].*$/, '');
  const igLink = (r) => { const h = igHandle(r); return h ? 'https://ig.me/m/' + h : ''; };
  const igProfile = (r) => { const h = igHandle(r); return h ? 'https://www.instagram.com/' + h + '/' : ''; };
  const handleOf = (v, re) => { const s = String(v || '').trim(); const m = s.match(re); return (m ? m[1] : s).replace(/^@/, '').replace(/[/?#].*$/, ''); };
  const snapLink = (r) => { const h = handleOf(r.snapchat, /snapchat\.com\/(?:add\/|@)?([^/?#\s]+)/i); return h ? 'https://www.snapchat.com/add/' + h : ''; };
  const tiktokLink = (r) => { const h = handleOf(r.tiktok, /tiktok\.com\/@?([^/?#\s]+)/i); return h ? 'https://www.tiktok.com/@' + h : ''; };
  const siteLink = (r) => { const w = String(r.website || '').trim(); return !w ? '' : /^https?:/i.test(w) ? w : 'https://' + w; };
  /** Every channel of the lead, so Ahmad can study the showroom before he writes. Contact itself stays WhatsApp, else Instagram. */
  function channelsHtml(r) {
    const list = [['b-whatsapp', 'واتساب', waLink(r), 'wa'], ['b-instagram', 'إنستجرام', igProfile(r), 'ig'], ['b-snapchat', 'سناب', snapLink(r), 'snap'], ['b-tiktok', 'تيك توك', tiktokLink(r), 'tt'], ['globe', 'الموقع', siteLink(r), 'web']];
    return '<div class="chans">' + list.map((c) => c[2] ? '<a class="chan on ' + c[3] + '" href="' + esc(c[2]) + '" target="_blank" rel="noopener" data-stop>' + I(c[0]) + c[1] + '</a>' : '<span class="chan off" title="مش متسجل">' + I(c[0]) + c[1] + '</span>').join('') + '</div>';
  }
  function fill(text, r) {
    const cfg = (S.board && S.board.config) || {};
    const v = { 'الاسم': (r && r.name) || '', 'المعرض': (r && r.business) || 'المعرض', 'المدينة': (r && r.city) || 'مدينتكم', 'ملاحظة': (r && r.personal) || '', 'المرسل': (S.board && S.board.me) || cfg.sender || 'أحمد', 'رابط_الحجز': cfg.bookingUrl || '' };
    let s = String(text || '').replace(/\{\{([^}]+)\}\}/g, (_, k) => v[k.trim()] != null ? v[k.trim()] : '');
    return s.split('\n').map((l) => l.replace(/[ \t]+/g, ' ').replace(/ ([،,!؟?.:])/g, '$1').trim()).filter((l, i, arr) => l || (i > 0 && arr[i - 1])).join('\n').trim();
  }
  const tplById = (id) => S.board.templates.find((t) => t.id === id);
  const rowById = (id) => S.board.rows.find((r) => r.id === id);
  const steps = () => S.board.templates.filter((t) => t.kind === 'خطوة').sort((a, b) => a.order - b.order);
  const replies = () => S.board.templates.filter((t) => t.kind === 'رد').sort((a, b) => a.order - b.order);
  /** The message the lead needs now: the next sequence step while silent, the matching reply while talking. */
  function suggestion(r) {
    if (SEQ.includes(r.status)) return tplById(r.nextStep) || steps()[0];
    if (REPLY_FOR[r.status]) return tplById(REPLY_FOR[r.status]);
    return null;
  }
  const isDue = (r) => isOpen(r) && r.status !== 'حجز ميتنج' && ts(r.nextAt) && ts(r.nextAt) <= now();
  function replace(row) { if (!row) return; const i = S.board.rows.findIndex((r) => r.id === row.id); if (i >= 0) S.board.rows[i] = Object.assign(S.board.rows[i], row); }
  async function act(btn, fn) {
    const old = btn ? btn.innerHTML : '';
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spin"></span>'; }
    try { return await fn(); } catch (e) { toast(e.message || 'حصلت مشكلة'); throw e; } finally { if (btn) { btn.disabled = false; btn.innerHTML = old; } }
  }

  /* ---------------- boot ---------------- */
  async function load(quiet) {
    try {
      S.board = await api('crmFuBoard');
      if (!quiet && S.board.added) toast('اتضاف ' + S.board.added + ' ليد جديد للمتابعة');
      render();
    } catch (e) {
      if (e.code === 'OLD') renderError(e.message, true);
      else if (LS.get('fu-token', '') || DEMO) renderError(e.message);
    }
  }
  function start() {
    if (!DEMO && (!API || !LS.get('fu-token', ''))) { renderLogin(); return; }
    load();
    setInterval(() => { if (document.visibilityState === 'visible' && !$('#sheet').innerHTML) load(true); }, 120000);
  }

  function renderError(msg, old) {
    $('#app').innerHTML = '<div class="login"><img class="logo-img" src="logo.webp" alt="ماجمافاي" width="72" height="72"><h2 style="margin-top:12px">مش قادر أفتح المتابعة</h2><p class="err">' + esc(msg) + '</p>' +
      '<div class="row"><button class="btn primary" id="retry">جرّب تاني</button>' + (old ? '<a class="btn" href="?demo">افتح النسخة التجريبية</a>' : '') + '<button class="btn ghost" id="out">تسجيل خروج</button></div></div>';
    $('#retry').onclick = () => load();
    $('#out').onclick = () => { LS.set('fu-token', ''); renderLogin(); };
  }

  function renderLogin() {
    const needUrl = !API;
    $('#app').innerHTML = '<div class="login"><img class="logo-img" src="logo.webp" alt="ماجمافاي" width="72" height="72"><h2 style="margin-top:12px">مركز المبيعات</h2><p class="muted">ادخل باسم المستخدم والرقم السري</p>' +
      (needUrl ? '<label class="field"><span>رابط السيرفر (آخره /exec)</span><input id="url" dir="ltr" inputmode="url" placeholder="https://script.google.com/macros/s/…/exec"></label>' : '') +
      '<label class="field"><span>اسم المستخدم</span><input id="un" dir="ltr" autocomplete="username" autocapitalize="none" spellcheck="false"></label>' +
      '<label class="field"><span>الرقم السري</span><input id="pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="current-password" dir="ltr" style="letter-spacing:.4em"></label>' +
      '<p class="err" id="lerr"></p><button class="btn primary big" id="go">' + I('log-out') + 'دخول</button><p class="muted" style="margin-top:14px"><a href="?demo">جرّب النسخة التجريبية</a></p></div>';
    const go = async () => {
      $('#lerr').textContent = '';
      if (needUrl) { const u = $('#url').value.trim(); if (!/^https:\/\/script\.google(usercontent)?\.com\/.+\/exec/.test(u)) { $('#lerr').textContent = 'حط رابط السيرفر الصح (آخره /exec)'; return; } API = u; LS.set('fu-api', u); }
      try {
        const d = await act($('#go'), () => publicCall('login', [$('#un').value.trim(), $('#pin').value.trim()]));
        LS.set('fu-token', d.token);
        $('#app').innerHTML = '<div class="boot"><img class="logo-img" src="logo.webp" alt="" width="72" height="72"><p>أهلًا ' + esc(d.name) + '، بنجهّز الليدز…</p></div>';
        load();
      } catch (e) { $('#lerr').textContent = e.message; if (needUrl) { API = ''; LS.set('fu-api', ''); } }
    };
    $('#go').onclick = go;
    $('#pin').onkeydown = (e) => { if (e.key === 'Enter') go(); };
  }

  /* ---------------- shell ---------------- */
  const TABS = [['today', 'flame', 'النهارده'], ['leads', 'users', 'الليدز'], ['call', 'phone-call', 'المكالمة'], ['obj', 'shield-check', 'الاعتراضات'], ['more', 'layout-grid', 'المزيد']];
  function render() {
    if (!S.board) return;
    const due = S.board.rows.filter(isDue).length;
    $('#app').innerHTML = '<div class="wrap" id="view"></div><nav class="nav"><div class="nav-brand"><img src="logo.webp" alt="" width="34" height="34">ماجمافاي</div>' + TABS.map((t) =>
      '<button data-tab="' + t[0] + '" class="' + (S.tab === t[0] ? 'on' : '') + '"><b>' + I(t[1]) + '</b><span>' + t[2] + '</span>' + (t[0] === 'today' && due ? ' <span class="dot">' + due + '</span>' : '') + '</button>').join('') + '</nav>';
    $$('.nav button').forEach((b) => { b.onclick = () => { const go = () => { S.tab = b.dataset.tab; LS.set('fu-tab', S.tab); render(); window.scrollTo(0, 0); }; if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(go); else go(); }; });
    ({ today: viewToday, leads: viewLeads, call: viewCall, obj: viewObj, more: viewMore })[S.tab]($('#view'));
  }
  const head = (title, sub) => '<header class="top"><div class="brand"><img src="logo.webp" alt="" width="22" height="22">ماجمافاي · مركز المبيعات</div><h1>' + title + '</h1>' + (sub ? '<p>' + sub + '</p>' : '') + (DEMO ? '<span class="demo-badge">نسخة تجريبية: البيانات مش حقيقية</span>' : '') + '</header>';

  function leadCard(r, opts) {
    const sug = suggestion(r);
    const late = isDue(r);
    const wa = waLink(r), ig = igLink(r);
    let next = '';
    if (r.status === 'حجز ميتنج') next = '' + I('calendar-clock') + 'المكالمة <b>' + fmtDT(r.nextAt) + '</b> (' + rel(r.nextAt) + ')';
    else if (sug && isOpen(r)) next = 'الجاية: <b>' + esc(sug.title) + '</b>' + (r.nextAt ? ' · ' + (late ? '<span class="pill late">متأخرة ' + rel(r.nextAt).replace('من ', '') + '</span>' : rel(r.nextAt)) : '');
    else if (r.status === 'ارجعله بعدين') next = '' + I('rotate-ccw') + 'ترجعله ' + fmtDT(r.nextAt);
    return '<div class="card lead-card" data-open="' + esc(r.id) + '"><span class="pill ' + pillClass(r.status) + '">' + esc(r.status) + '</span>' +
      '<h3 style="margin-top:6px">' + esc(r.business || 'بدون اسم') + '</h3><div class="meta">' + esc([r.name, r.city, r.source].filter(Boolean).join(' · ')) + '</div>' +
      (next ? '<div class="next">' + next + '</div>' : '') + (opts && opts.actions ? channelsHtml(r) : '') +
      (opts && opts.actions ? '<div class="row">' + (wa ? '<a class="btn wa sm" href="' + wa + '" target="_blank" rel="noopener" data-stop>تواصل واتساب</a>' : ig ? '<a class="btn ig sm" href="' + ig + '" target="_blank" rel="noopener" data-stop>تواصل إنستجرام</a>' : '') + '<button class="btn sm">افتح الكارت</button></div>' : '') + '</div>';
  }
  function bindCards(root) {
    $$('[data-open]', root).forEach((c) => { c.onclick = (e) => { if (e.target.closest('[data-stop]')) return; openLead(c.dataset.open); }; });
  }

  /* ---------------- النهارده ---------------- */
  function viewToday(el) {
    const rows = S.board.rows, t0 = now();
    const todayK = dayKey(t0);
    const sentToday = S.board.log.filter((l) => l.kind !== 'حالة' && dayKey(ts(l.date)) === todayK).length;
    const goal = Number(S.board.config.dailyGoal) || 15;
    const due = rows.filter(isDue).sort((a, b) => ts(a.nextAt) - ts(b.nextAt));
    const fresh = due.filter((r) => r.status === 'جديد' || r.status === 'اتواصلنا قبل كده');
    const follow = due.filter((r) => r.status !== 'جديد' && r.status !== 'اتواصلنا قبل كده');
    const meetings = rows.filter((r) => r.status === 'حجز ميتنج').sort((a, b) => ts(a.nextAt) - ts(b.nextAt));
    const talking = rows.filter((r) => TALK.includes(r.status)).length;
    const hour = Number(new Date(t0 + 3 * 3600e3).toISOString().slice(11, 13));
    const hi = hour < 12 ? 'صباح الخير' : 'مساء الخير';
    el.innerHTML = head(hi + ' يا ' + esc(S.board.me || S.board.config.sender || 'أحمد'), fmtD(t0) + ' · ابدأ بالردود، بعدها المتابعات، بعدها الجداد') +
      '<div class="kpis"><div class="kpi hot"><span class="kic">' + I('flame') + '</span><b>' + due.length + '</b><span>محتاجين رسالة دلوقتي</span></div>' +
      '<div class="kpi"><span class="kic">' + I('send') + '</span><b>' + sentToday + ' / ' + goal + '</b><span>رسايل النهارده</span><div class="bar"><i style="width:' + Math.min(100, Math.round(sentToday / goal * 100)) + '%"></i></div></div>' +
      '<div class="kpi warn"><span class="kic">' + I('message-circle') + '</span><b>' + talking + '</b><span>في محادثة</span></div><div class="kpi good"><span class="kic">' + I('calendar-clock') + '</span><b>' + meetings.length + '</b><span>مكالمات محجوزة</span></div></div>' +
      (meetings.length ? '<div class="sec"><h2>' + I('calendar-clock') + 'المكالمات الجاية</h2><p>جهّز قبلها بـ 5 دقايق</p></div>' + '<div class="cards">' + meetings.map((r) => leadCard(r).replace(/<\/div>$/, '<div class="row"><button class="btn hl sm" data-prep="' + esc(r.id) + '" data-stop>' + I('phone-call') + 'جهّز للمكالمة</button></div></div>')).join('') + '</div>' : '') +
      '<div class="sec"><h2>' + I('message-circle') + 'متابعات مستحقة</h2><p>كل متابعة كل 24 ساعة لحد ما يرد (كلام المدرب)</p></div>' + (follow.length ? '<div class="cards">' + follow.map((r) => leadCard(r, { actions: true })).join('') + '</div>' : '<div class="empty">' + I('circle-check') + 'مفيش متابعات مستحقة دلوقتي</div>') +
      '<div class="sec"><h2>' + I('video') + 'ابدأ معاهم بالفيديو</h2><p>جداد + اللي اتواصلنا معاهم بالنظام القديم ومردوش: فويس + فيديو، وبعدها النص</p></div>' + (fresh.length ? '<div class="cards">' + fresh.map((r) => leadCard(r, { actions: true })).join('') + '</div>' : '<div class="empty">' + I('inbox') + 'مفيش ليدز جداد</div>') +
      '<div class="row" style="margin-top:18px"><button class="btn" id="addLead">' + I('plus') + 'ضيف ليد</button><button class="btn ghost" id="reload">' + I('refresh-cw') + 'تحديث</button></div>';
    bindCards(el);
    $$('[data-prep]', el).forEach((b) => { b.onclick = () => { S.callLead = b.dataset.prep; S.tab = 'call'; render(); }; });
    $('#addLead').onclick = openAdd;
    $('#reload').onclick = () => act($('#reload'), () => load());
  }

  /* ---------------- الليدز ---------------- */
  function viewLeads(el) {
    const rows = S.board.rows;
    const counts = {};
    rows.forEach((r) => { counts[r.status] = (counts[r.status] || 0) + 1; });
    const groups = [['الكل', rows.length], ['مستحق', rows.filter(isDue).length]].concat(S.board.statuses.filter((s) => counts[s]).map((s) => [s, counts[s]]));
    const q = S.q.trim().toLowerCase();
    const list = rows.filter((r) => (S.filter === 'الكل' || (S.filter === 'مستحق' ? isDue(r) : r.status === S.filter)) &&
      (!q || [r.business, r.name, r.phone, r.instagram, r.snapchat, r.tiktok, r.website, r.city, r.source].join(' ').toLowerCase().includes(q)))
      .sort((a, b) => (isDue(b) - isDue(a)) || (ts(b.arrived) - ts(a.arrived)));
    el.innerHTML = head('كل الليدز', rows.length + ' ليد من كل مصادر النظام') +
      '<div class="search-wrap">' + I('search') + '<input class="search" id="q" placeholder="دوّر بالاسم، الرقم، المدينة…" value="' + esc(S.q) + '"></div>' +
      '<div class="chips">' + groups.map((g) => '<button class="chip ' + (S.filter === g[0] ? 'on' : '') + '" data-f="' + esc(g[0]) + '">' + esc(g[0]) + ' <small>' + g[1] + '</small></button>').join('') + '</div>' +
      '<div id="list" class="cards">' + (list.length ? list.map((r) => leadCard(r, { actions: true })).join('') : '<div class="empty">' + I('search') + 'مفيش نتايج</div>') + '</div>' +
      '<div class="row"><button class="btn" id="addLead">' + I('plus') + 'ضيف ليد</button><button class="btn" id="xls">' + I('download') + 'تنزيل إكسيل</button></div>';
    bindCards(el);
    $('#q').oninput = (e) => { S.q = e.target.value; const pos = e.target.selectionStart; viewLeads(el); const i = $('#q'); i.focus(); i.setSelectionRange(pos, pos); };
    $$('[data-f]', el).forEach((b) => { b.onclick = () => { S.filter = b.dataset.f; viewLeads(el); }; });
    $('#addLead').onclick = openAdd;
    $('#xls').onclick = () => exportXlsx($('#xls'));
  }

  /* ---------------- sheet (modal) ---------------- */
  function openSheet(html, onMount) {
    const sh = $('#sheet');
    sh.innerHTML = '<div class="panel"><button class="x" aria-label="قفل">' + I('x') + '</button>' + html + '</div>';
    sh.hidden = false;
    document.body.classList.add('sheet-open');
    const close = () => { sh.hidden = true; sh.innerHTML = ''; document.body.classList.remove('sheet-open', 'typing'); };
    $('.x', sh).onclick = close;
    sh.onclick = (e) => { if (e.target === sh) close(); };
    if (onMount) onMount($('.panel', sh), close);
    return close;
  }

  function openLead(id) {
    const r = rowById(id);
    if (!r) return;
    const sug = suggestion(r);
    const wa = waLink(r), ig = igLink(r);
    const hist = S.board.log.filter((l) => l.fuId === r.id).sort((a, b) => ts(b.date) - ts(a.date)).slice(0, 30);
    const tplOptions = steps().map((t) => '<option value="' + t.id + '">خطوة: ' + esc(t.title) + '</option>').join('') + replies().map((t) => '<option value="' + t.id + '">رد: ' + esc(t.title) + '</option>').join('');
    const field = (k, label, type) => '<label class="field"><span>' + label + '</span>' + (type === 'area' ? '<textarea data-k="' + k + '" style="min-height:70px">' + esc(r[k]) + '</textarea>' : '<input data-k="' + k + '" value="' + esc(r[k]) + '"' + (type ? ' type="' + type + '"' : '') + '>') + '</label>';
    const html = '<span class="pill ' + pillClass(r.status) + '">' + esc(r.status) + '</span><h2 style="margin-top:6px">' + esc(r.business) + '</h2>' +
      '<p class="sub">' + esc([r.name, r.city].filter(Boolean).join(' · ')) + '<br>وصل ' + fmtD(r.arrived) + ' · ' + esc(r.how || r.source || '') + '</p>' +
      '<div class="row">' + (wa ? '<a class="btn wa big" href="' + wa + '" target="_blank" rel="noopener">' + I('b-whatsapp') + ' افتح الواتساب</a>' : '') +
      (ig && !wa ? '<a class="btn ig big" href="' + ig + '" target="_blank" rel="noopener">' + I('b-instagram') + ' رسالة إنستجرام</a>' : '') +
      (!wa && !ig ? '<div class="empty" style="width:100%">' + I('triangle-alert') + 'مفيش رقم ولا إنستجرام. ضيفهم تحت.</div>' : '') + '</div>' +
      '<div class="box"><h3>' + I('link') + 'كل قنوات العميل</h3>' + channelsHtml(r) + '<p class="muted">التواصل بيكون واتساب، ولو مفيش يبقى إنستجرام. الباقي عشان تفهم المعرض قبل ما تكلمه.</p></div>' +
      '<div class="row">' + (r.phone ? '<button class="btn sm ghost" id="cpPhone">نسخ الرقم <bdi dir="ltr">' + esc(r.phone) + '</bdi></button>' : '') + '</div>' +
      '<div class="box accent"><h3>' + I('send') + 'الرسالة المناسبة دلوقتي</h3><select class="search" id="tplSel" style="margin:6px 0">' + tplOptions + '</select><div id="tplTip"></div><div id="tplVoice"></div>' +
      '<label class="field"><span>النص (تقدر تعدّله قبل ما تبعته)</span><textarea id="msgText"></textarea></label>' +
      '<div class="row"><button class="btn primary" id="cpMsg">' + I('copy') + 'نسخ النص</button>' + (wa ? '<button class="btn wa" id="waMsg">واتساب بالنص</button>' : '') + '<button class="btn good" id="sent">' + I('check') + 'بعتها</button></div>' +
      '<p class="muted">«بعتها» بتسجل الرسالة وتحط المتابعة الجاية بعد 24 ساعة.</p></div>' +
      '<div class="box"><h3>' + I('tag') + 'الحالة</h3><div class="status-grid">' + S.board.statuses.map((s) => '<button class="chip ' + (r.status === s ? 'on' : '') + '" data-st="' + esc(s) + '">' + esc(s) + '</button>').join('') + '</div>' +
      '<div id="stExtra"></div></div>' +
      '<div class="box"><h3>' + I('file-text') + 'بيانات الليد</h3>' + field('personal', 'سطر شخصي عن المعرض (بيدخل في الرسالة الأولى)', 'area') +
      '<div class="grid2">' + field('name', 'الاسم') + field('city', 'المدينة') + field('phone', 'الواتساب', 'tel') + field('instagram', 'إنستجرام') + field('snapchat', 'سناب شات') + field('tiktok', 'تيك توك') + '</div>' + field('website', 'الموقع') +
      field('video', 'رابط الفيديو اللي بعته (لوم)') + '<label class="check"><input type="checkbox" id="watched" ' + (r.watched === 'نعم' ? 'checked' : '') + '> شاف الفيديو</label>' +
      '<div class="grid2">' + field('clientsNow', 'عملاء جدد بالشهر الحين') + field('target', 'هدفه خلال 90 يوم') + field('ticket', 'متوسط الفاتورة (ريال)') + field('objection', 'الاعتراض') + '</div>' +
      field('reason', 'سبب الحجز / الوجع بكلامه', 'area') + field('recording', 'رابط تسجيل المكالمة') + field('deposit', 'العربون') + field('notes', 'ملاحظات', 'area') +
      '<div class="row"><button class="btn primary" id="saveF">' + I('check') + 'حفظ البيانات</button><button class="btn hl" id="prep">' + I('phone-call') + 'جهّز للمكالمة</button></div></div>' +
      '<div class="box"><h3>' + I('history') + 'اللي حصل</h3><div class="hist">' + (hist.length ? hist.map((l) => '<div><b>' + esc(l.title) + '</b>' + (l.channel ? ' · ' + esc(l.channel) : '') + '<br><small>' + fmtDT(l.date) + '</small></div>').join('') : '<div>لسه مفيش رسايل اتسجلت</div>') + '</div>' +
      '<p class="muted">عدد الرسايل: ' + (Number(r.touches) || 0) + (r.lastMsgAt ? ' · آخر رسالة ' + rel(r.lastMsgAt) : '') + '</p></div>';
    openSheet(html, (p, close) => {
      const sel = $('#tplSel', p);
      const showTpl = () => {
        const t = tplById(sel.value);
        $('#msgText', p).value = t ? fill(t.body, r) : '';
        $('#tplTip', p).innerHTML = t && t.tip ? '<div class="tip">' + I('lightbulb') + '' + esc(fill(t.tip, r)) + '</div>' : '';
        $('#tplVoice', p).innerHTML = t && t.voice ? '<div class="voice"><b>' + I('mic') + 'قول في الفويس:</b>' + esc(fill(t.voice, r)) + '</div><div class="row"><button class="btn sm" id="cpVoice">نسخ نص الفويس</button></div>' : '';
        const cv = $('#cpVoice', p); if (cv) cv.onclick = () => copy(fill(t.voice, r));
      };
      sel.value = sug ? sug.id : (steps()[0] || {}).id;
      sel.onchange = showTpl; showTpl();
      $('#cpMsg', p).onclick = () => copy($('#msgText', p).value);
      const wm = $('#waMsg', p); if (wm) wm.onclick = () => openLink(waLink(r, $('#msgText', p).value));
      const cp = $('#cpPhone', p); if (cp) cp.onclick = () => copy(r.phone);
      $('#sent', p).onclick = async (e) => {
        const res = await act(e.currentTarget, () => api('crmFuSent', r.id, { templateId: sel.value, text: $('#msgText', p).value, channel: waLink(r) ? 'واتساب' : 'إنستجرام' }));
        replace(res.row);
        S.board.log.push({ date: new Date().toISOString(), fuId: r.id, business: r.business, kind: 'خطوة', title: (tplById(sel.value) || {}).title || 'رسالة' });
        toast('اتسجلت ' + I('check') + 'المتابعة الجاية ' + (res.row.nextAt ? rel(res.row.nextAt) : ''));
        close(); render();
      };
      $$('[data-st]', p).forEach((b) => {
        b.onclick = async () => {
          const st = b.dataset.st;
          if (st === 'ارجعله بعدين' || st === 'حجز ميتنج') {
            $('#stExtra', p).innerHTML = '<label class="field"><span>' + (st === 'حجز ميتنج' ? 'ميعاد المكالمة' : 'ترجعله إمتى؟') + '</span><input type="datetime-local" id="stDate"></label><button class="btn primary" id="stOk">تأكيد</button>';
            $('#stOk', p).onclick = async (e) => {
              const v = $('#stDate', p).value;
              const iso = v ? new Date(v + ':00+03:00').toISOString() : '';
              const res = await act(e.currentTarget, () => api('crmFuStatus', r.id, st, { nextAt: iso }));
              replace(res.row); toast('الحالة: ' + st); close(); render();
            };
            return;
          }
          const res = await act(b, () => api('crmFuStatus', r.id, st, {}));
          replace(res.row); toast('الحالة: ' + st);
          close(); render(); openLead(r.id);
        };
      });
      $('#saveF', p).onclick = async (e) => {
        const patch = {};
        $$('[data-k]', p).forEach((i) => { patch[i.dataset.k] = i.value; });
        patch.watched = $('#watched', p).checked ? 'نعم' : '';
        const res = await act(e.currentTarget, () => api('crmFuSave', r.id, patch));
        replace(res.row); toast('اتحفظ ' + I('check') + ''); render();
      };
      $('#prep', p).onclick = () => { close(); S.callLead = r.id; S.tab = 'call'; render(); };
    });
  }

  function openAdd() {
    openSheet('<h2>' + I('plus') + 'ليد جديد</h2><p class="sub">لو جالك ليد من برا النظام (معرفة، إعلان، رسالة)</p>' +
      ['business:اسم المعرض', 'name:اسم صاحب القرار', 'phone:رقم الواتساب', 'instagram:حساب إنستجرام', 'snapchat:سناب شات', 'tiktok:تيك توك', 'website:الموقع', 'city:المدينة', 'source:جالك منين؟'].map((f) => { const [k, l] = f.split(':'); return '<label class="field"><span>' + l + '</span><input data-k="' + k + '"></label>'; }).join('') +
      '<label class="field"><span>سطر شخصي عن المعرض</span><textarea data-k="personal" style="min-height:70px"></textarea></label><button class="btn primary big" id="addGo">إضافة</button>', (p, close) => {
      $('#addGo', p).onclick = async (e) => {
        const d = {}; $$('[data-k]', p).forEach((i) => { d[i.dataset.k] = i.value.trim(); });
        await act(e.currentTarget, () => api('crmFuAdd', d));
        toast('اتضاف ' + I('check') + ''); close(); load(true);
      };
    });
  }

  /* ---------------- المكالمة ---------------- */
  function viewCall(el) {
    const call = S.board.call;
    const cands = S.board.rows.filter((r) => MEET.includes(r.status) || TALK.includes(r.status)).concat(S.board.rows.filter((r) => !MEET.includes(r.status) && !TALK.includes(r.status)));
    const r = rowById(S.callLead) || null;
    let saved = {};
    try { saved = r && r.call ? JSON.parse(r.call) : {}; } catch (_) { saved = {}; }
    const ans = saved.answers || {};
    const done = saved.done || {};
    const fillL = (s) => fill(s, r || {});
    el.innerHTML = head('جهّز للمكالمة', 'الخطوات اللي اتعلمتها من المدرب، قدامك وانت بتتكلم') +
      '<select class="search" id="who"><option value="">اختار الليد…</option>' + cands.map((x) => '<option value="' + esc(x.id) + '" ' + (r && r.id === x.id ? 'selected' : '') + '>' + esc(x.business) + ' · ' + esc(x.status) + '</option>').join('') + '</select>' +
      (r ? '<div class="box" style="margin-top:12px"><h3>' + esc(r.business) + '</h3><p class="muted">' + esc([r.name, r.city].filter(Boolean).join(' · ')) + (r.status === 'حجز ميتنج' ? '<br>' + I('calendar-clock') + '' + fmtDT(r.nextAt) : '') + '</p>' + (r.reason ? '<div class="say">سبب الحجز: ' + esc(r.reason) + '</div>' : '') + '</div>' : '') +
      '<div class="two"><div><div style="margin:10px 0"><span class="timer" id="timer">' + I('timer') + ' 00:00</span> <button class="btn sm" id="tgo">ابدأ العداد</button></div>' +
      '<div class="box"><h3>' + I('check') + 'قبل المكالمة</h3>' + call.before.map((b, i) => '<label class="check" style="display:flex;justify-content:center"><input type="checkbox" data-pre="' + i + '" ' + (done['pre' + i] ? 'checked' : '') + '> ' + esc(b) + '</label>').join('') + '</div>' +
      '<div class="box"><h3>' + I('ban') + 'كلمات ممنوعة</h3><div class="words no">' + call.forbidden.map((w) => '<span>' + esc(w) + '</span>').join('') + '</div><h3 style="margin-top:10px">' + I('check') + 'قول بدالها</h3><div class="words yes">' + call.use.map((w) => '<span>' + esc(w) + '</span>').join('') + '</div></div>' +
      call.steps.map((s) => '<div class="step ' + (done['s' + s.n] ? 'done' : '') + '" data-step="' + s.n + '"><span class="n">' + s.n + '</span><h3>' + esc(s.title) + '</h3>' +
        s.say.map((l) => '<div class="say">' + I('message-square-quote') + '' + esc(fillL(l)) + '</div>').join('') +
        s.ask.map((q, qi) => '<div class="ask"><label>' + I('info') + esc(fillL(q)) + '</label><textarea data-ans="' + s.n + '_' + qi + '" placeholder="اكتب إجابته بكلامه…">' + esc(ans[s.n + '_' + qi] || '') + '</textarea></div>').join('') +
        (s.tip ? '<div class="tip">' + I('lightbulb') + '' + esc(s.tip) + '</div>' : '') + (s.n === 7 ? '<div class="silence">' + I('volume-x') + 'بعد السعر: اسكت… وابتسم</div>' : '') +
        '<label class="check"><input type="checkbox" data-done="' + s.n + '" ' + (done['s' + s.n] ? 'checked' : '') + '> خلصت الخطوة دي</label></div>').join('') +
      '</div><div class="sticky"><div class="box accent"><h3>' + I('calculator') + 'حاسبة الوجع (خطوة 1 و 7)</h3><div class="calc">' +
      '<label class="field"><span>عملاء جدد بالشهر الحين</span><input id="cNow" inputmode="numeric" value="' + esc(saved.clientsNow || (r && r.clientsNow) || '') + '"></label>' +
      '<label class="field"><span>هدفه بالشهر (خلال 90 يوم)</span><input id="cTarget" inputmode="numeric" value="' + esc(saved.target || (r && r.target) || '') + '"></label>' +
      '<label class="field"><span>متوسط فاتورة العميل (ريال)</span><input id="cTicket" inputmode="numeric" value="' + esc(saved.ticket || (r && r.ticket) || '') + '"></label>' +
      '<label class="field"><span>سعر الباقة بالشهر ($)</span><input id="cPrice" inputmode="numeric" value="' + esc(saved.price || 1000) + '"></label></div>' +
      '<div class="row"><button class="btn sm" id="c50">هدف = زيادة 50%</button></div><div id="calcOut"></div></div>' +
      '<div class="box"><h3>' + I('package') + 'الباقات</h3><div class="pkg">' + S.board.packages.map((p) => '<div><b>' + esc(p.name) + '</b><span class="muted">' + esc(p.en || '') + '</span><p style="margin:4px 0">' + esc(p.desc) + '</p><span class="pill">' + esc(p.price) + '</span></div>').join('') + '</div>' +
      '<h3 style="margin-top:12px">' + esc(S.board.offer.title) + '</h3>' + S.board.offer.lines.map((l) => '<p style="margin:2px 0">' + esc(l) + '</p>').join('') + '</div>' +
      '<div class="box"><h3>' + I('shield-check') + 'اعتراض طلع في المكالمة؟</h3><div class="chips">' + S.board.objections.map((o) => '<button class="chip" data-obj="' + esc(o.id) + '">' + esc(o.title) + '</button>').join('') + '</div></div>' +
      '<div class="box"><h3>' + I('star') + 'قواعد ذهبية</h3>' + call.golden.map((g) => '<p style="margin:4px 0">• ' + esc(g) + '</p>').join('') + '</div>' +
      (r ? '<div class="box"><label class="field"><span>رابط تسجيل المكالمة</span><input id="cRec" value="' + esc(saved.recording || r.recording || '') + '"></label><label class="field"><span>العربون</span><input id="cDep" value="' + esc(saved.deposit || r.deposit || '') + '"></label><label class="field"><span>ملاحظات بعد المكالمة</span><textarea id="cNotes">' + esc(saved.notes || '') + '</textarea></label>' +
        '<div class="row"><button class="btn primary big" id="cSave">' + I('check') + 'حفظ المكالمة</button></div><div class="row"><button class="btn sm" data-q="الميتنج اتعمل">' + I('circle-check') + 'الميتنج اتعمل</button><button class="btn sm good" data-q="دفع عربون">' + I('hand-coins') + 'دفع عربون</button><button class="btn sm good" data-q="اشترك">' + I('badge-check') + 'اشترك</button></div></div>' : '<div class="empty">' + I('user') + 'اختار ليد فوق عشان تحفظ الإجابات في الكارت بتاعه</div>') + '</div></div>';

    $('#who').onchange = (e) => { S.callLead = e.target.value; viewCall(el); };
    const calc = () => {
      const n = Number($('#cNow').value) || 0, tg = Number($('#cTarget').value) || 0, tk = Number($('#cTicket').value) || 0, pr = Number($('#cPrice').value) || 1000;
      const extra = Math.max(0, tg - n), money = extra * tk, priceSar = pr * 3.75;
      $('#calcOut').innerHTML = extra && tk ? '<div class="calc-out">عايز يوصل لـ ' + tg + ' عميل بالشهر بدل ' + n + ' = <b>' + extra + '</b> عميل زيادة<br>يعني تقريبًا <b>' + money.toLocaleString('en') + '</b> ريال بالشهر مش داخلة<br>والحل بـ ' + pr.toLocaleString('en') + '$ (' + priceSar.toLocaleString('en') + ' ريال) = ' + (money / priceSar).toFixed(1) + ' أضعاف' +
        '<p style="margin:8px 0 0;font-size:15px">قول: «يعني المشكلة دي مخسّراك تقريبًا ' + money.toLocaleString('en') + ' ريال بالشهر. ما تبي تدفع ' + pr.toLocaleString('en') + ' دولار عشان تحلها؟»</p></div>' : '<p class="muted">اكتب الأرقام اللي قالها وهتطلعلك الجملة جاهزة</p>';
    };
    ['cNow', 'cTarget', 'cTicket', 'cPrice'].forEach((i) => { $('#' + i).oninput = calc; });
    $('#c50').onclick = () => { const n = Number($('#cNow').value) || 0; if (n) { $('#cTarget').value = Math.ceil(n * 1.5); calc(); } };
    calc();
    $$('[data-done]', el).forEach((c) => { c.onchange = () => c.closest('.step').classList.toggle('done', c.checked); });
    $$('[data-obj]', el).forEach((b) => { b.onclick = () => openObjection(b.dataset.obj); });
    const tm = $('#timer');
    const tick = () => { const s = Math.floor((now() - S.timerStart) / 1000); tm.innerHTML = I('timer') + ' ' + String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0') + (s > 1200 ? ' ' + I('triangle-alert') + '' : ''); };
    if (S.timer) tick();
    $('#tgo').onclick = () => { if (S.timer) { clearInterval(S.timer); S.timer = null; $('#tgo').textContent = 'ابدأ العداد'; return; } S.timerStart = now(); S.timer = setInterval(() => { if ($('#timer')) tick(); }, 1000); $('#tgo').textContent = 'وقّف'; };
    if (S.timer) $('#tgo').textContent = 'وقّف';
    if (!r) return;
    const collect = () => {
      const o = { answers: {}, done: {}, clientsNow: $('#cNow').value, target: $('#cTarget').value, ticket: $('#cTicket').value, price: $('#cPrice').value, recording: $('#cRec').value, deposit: $('#cDep').value, notes: $('#cNotes').value, savedAt: new Date().toISOString() };
      $$('[data-ans]', el).forEach((t) => { if (t.value.trim()) o.answers[t.dataset.ans] = t.value.trim(); });
      $$('[data-done]', el).forEach((c) => { if (c.checked) o.done['s' + c.dataset.done] = 1; });
      $$('[data-pre]', el).forEach((c) => { if (c.checked) o.done['pre' + c.dataset.pre] = 1; });
      const obj = o.answers['6_0']; if (obj) o.objection = obj.slice(0, 200);
      return o;
    };
    $('#cSave').onclick = async (e) => { const res = await act(e.currentTarget, () => api('crmFuSaveCall', r.id, collect())); replace(res.row); toast('اتحفظت المكالمة ' + I('check') + ''); };
    $$('[data-q]', el).forEach((b) => {
      b.onclick = async () => {
        await api('crmFuSaveCall', r.id, collect()).then((res) => replace(res.row)).catch(() => {});
        const res = await act(b, () => api('crmFuStatus', r.id, b.dataset.q, { deposit: $('#cDep').value }));
        replace(res.row); toast('الحالة: ' + b.dataset.q); viewCall(el);
      };
    });
  }

  /* ---------------- الاعتراضات ---------------- */
  function openObjection(id) {
    const o = S.board.objections.find((x) => x.id === id);
    if (!o) return;
    const r = rowById(S.callLead) || {};
    const text = fill(o.body, r) + (o.close ? '\n\n' + fill(o.close, r) : '');
    openSheet('<h2>' + I('shield-check') + '' + esc(o.title) + '</h2><div class="say msg" style="margin-top:12px">' + esc(fill(o.body, r)) + '</div>' + (o.close ? '<div class="say msg" style="background:var(--accent-soft)"><b>سؤال الإقفال:</b>\n' + esc(fill(o.close, r)) + '</div>' : '') +
      (o.tip ? '<div class="tip">' + I('lightbulb') + '' + esc(o.tip) + '</div>' : '') + '<div class="row"><button class="btn primary" id="cpO">' + I('copy') + 'نسخ الرد</button></div>', (p) => { $('#cpO', p).onclick = () => copy(text); });
  }
  function viewObj(el) {
    const q = (S.oq || '').trim();
    const list = S.board.objections.filter((o) => !q || (o.title + ' ' + o.keywords + ' ' + o.body).includes(q));
    el.innerHTML = head('الردود على الاعتراضات', 'دوّر بكلمة من كلام العميل: «غالي»، «أفكر»، «ثقة»…') +
      '<div class="search-wrap">' + I('search') + '<input class="search" id="oq" placeholder="العميل قال إيه؟" value="' + esc(S.oq || '') + '"></div>' +
      '<div style="margin-top:12px">' + (list.length ? list.map((o) => '<div class="card"><h3>' + esc(o.title) + '</h3><div class="say msg">' + esc(fill(o.body, {})) + '</div>' + (o.close ? '<div class="say msg" style="background:var(--accent-soft)">' + esc(fill(o.close, {})) + '</div>' : '') + (o.tip ? '<div class="tip">' + I('lightbulb') + '' + esc(o.tip) + '</div>' : '') +
        '<div class="row"><button class="btn sm primary" data-cp="' + esc(o.id) + '">' + I('copy') + 'نسخ</button><button class="btn sm ghost" data-ed="' + esc(o.id) + '">' + I('pen-line') + 'تعديل</button></div></div>').join('') : '<div class="empty">مفيش رد بالكلمة دي. ضيف واحد جديد تحت.</div>') + '</div>' +
      '<div class="sec"><h2>' + I('message-circle') + 'ردود الشات الجاهزة</h2><p>لما العميل يرد على الواتساب</p></div>' + replies().map((t) => '<div class="card"><span class="pill">' + esc(t.trigger) + '</span><h3 style="margin-top:6px">' + esc(t.title) + '</h3><div class="say msg">' + esc(fill(t.body, {})) + '</div>' + (t.tip ? '<div class="tip">' + I('lightbulb') + '' + esc(t.tip) + '</div>' : '') + '<div class="row"><button class="btn sm primary" data-cpt="' + esc(t.id) + '">' + I('copy') + 'نسخ</button></div></div>').join('') +
      '<div class="row"><button class="btn" id="newObj">' + I('plus') + 'اعتراض جديد</button></div>';
    $('#oq').oninput = (e) => { S.oq = e.target.value; const pos = e.target.selectionStart; viewObj(el); const i = $('#oq'); i.focus(); i.setSelectionRange(pos, pos); };
    $$('[data-cp]', el).forEach((b) => { b.onclick = () => { const o = S.board.objections.find((x) => x.id === b.dataset.cp); copy(fill(o.body, {}) + (o.close ? '\n\n' + fill(o.close, {}) : '')); }; });
    $$('[data-cpt]', el).forEach((b) => { b.onclick = () => copy(fill(tplById(b.dataset.cpt).body, {})); });
    $$('[data-ed]', el).forEach((b) => { b.onclick = () => editObjection(S.board.objections.find((x) => x.id === b.dataset.ed)); });
    $('#newObj').onclick = () => editObjection({ id: '', title: '', keywords: '', body: '', close: '', tip: '' });
  }
  function editObjection(o) {
    openSheet('<h2>' + (o.id ? '' + I('pen-line') + 'تعديل الرد' : '' + I('plus') + 'اعتراض جديد') + '</h2>' +
      '<label class="field"><span>الاعتراض (كلام العميل)</span><input id="eT" value="' + esc(o.title) + '"></label><label class="field"><span>كلمات البحث</span><input id="eK" value="' + esc(o.keywords) + '"></label>' +
      '<label class="field"><span>الرد</span><textarea id="eB">' + esc(o.body) + '</textarea></label><label class="field"><span>سؤال الإقفال</span><textarea id="eC" style="min-height:60px">' + esc(o.close) + '</textarea></label>' +
      '<label class="field"><span>ملاحظة لك</span><textarea id="eP" style="min-height:60px">' + esc(o.tip) + '</textarea></label><button class="btn primary big" id="eS">' + I('check') + 'حفظ</button>', (p, close) => {
      $('#eS', p).onclick = async (e) => {
        const d = { id: o.id, title: $('#eT', p).value, keywords: $('#eK', p).value, body: $('#eB', p).value, close: $('#eC', p).value, tip: $('#eP', p).value };
        await act(e.currentTarget, () => api('crmFuSaveTemplate', 'objection', d));
        toast('اتحفظ ' + I('check') + ''); close(); load(true);
      };
    });
  }

  /* ---------------- المزيد: الرسايل، أرقامي، الإعدادات ---------------- */
  function viewMore(el) {
    const sub = S.sub || 'nums';
    el.innerHTML = head('المزيد') + '<div class="chips">' + [['nums', '' + I('chart-column') + 'أرقامي'], ['tpl', '' + I('send') + 'رسايل المتابعة'], ['set', '' + I('settings') + 'الإعدادات']].map((t) => '<button class="chip ' + (sub === t[0] ? 'on' : '') + '" data-sub="' + t[0] + '">' + t[1] + '</button>').join('') + '</div><div id="subv"></div>';
    $$('[data-sub]', el).forEach((b) => { b.onclick = () => { S.sub = b.dataset.sub; viewMore(el); }; });
    ({ nums: viewNums, tpl: viewTpl, set: viewSet })[sub]($('#subv', el));
  }
  function viewNums(el) {
    const rows = S.board.rows, n = rows.length || 1;
    const reached = rows.filter((r) => r.status !== 'جديد').length;
    const replied = rows.filter((r) => TALK.includes(r.status) || MEET.includes(r.status) || r.status === 'اشترك' || r.lastReply).length;
    const booked = rows.filter((r) => MEET.includes(r.status) || r.status === 'اشترك').length;
    const met = rows.filter((r) => ['الميتنج اتعمل', 'دفع عربون', 'اشترك'].includes(r.status)).length;
    const dep = rows.filter((r) => ['دفع عربون', 'اشترك'].includes(r.status)).length;
    const won = rows.filter((r) => r.status === 'اشترك').length;
    const steps = [['كل الليدز', rows.length], ['اتبعتلهم', reached], ['ردّوا', replied], ['حجزوا مكالمة', booked], ['المكالمة اتعملت', met], ['دفعوا عربون', dep], ['اشتركوا', won]];
    const days = [];
    for (let i = 13; i >= 0; i--) { const k = dayKey(now() - i * 86400e3); days.push([k, S.board.log.filter((l) => l.kind !== 'حالة' && dayKey(ts(l.date)) === k).length]); }
    const max = Math.max(1, ...days.map((d) => d[1]));
    const src = {}; rows.forEach((r) => { const s = r.source || 'غير معروف'; src[s] = (src[s] || 0) + 1; });
    const conv = (a, b) => b ? Math.round(a / b * 100) + '%' : '—';
    el.innerHTML = '<div class="box"><h3>' + I('chart-column') + 'القمع</h3><div class="funnel">' + steps.map((s) => '<div><span>' + s[0] + '</span><i style="width:' + Math.max(2, s[1] / n * 100) + '%"></i><b>' + s[1] + '</b></div>').join('') + '</div>' +
      '<p class="muted">من الرد للحجز: ' + conv(booked, replied) + ' · من المكالمة للاشتراك: ' + conv(won, met) + '</p>' +
      '<div class="tip">' + I('lightbulb') + 'ردود كتير ومكالمات قليلة؟ المشكلة بعد الرد: بتتأخر أو بتبعت كلام كتير بدل ما تطلب موعد. ومفيش ردود خالص بعد 50 رسالة؟ غيّر الفيديو أو أول سطر.</div></div>' +
      '<div class="box"><h3>' + I('calendar-clock') + 'رسايلك آخر 14 يوم</h3><div class="days">' + days.map((d) => '<div><b>' + (d[1] || '') + '</b><i style="height:' + (d[1] / max * 90) + '%"></i>' + d[0].slice(8) + '</div>').join('') + '</div><p class="muted">الهدف ' + (S.board.config.dailyGoal || 15) + ' رسالة باليوم</p></div>' +
      '<div class="box"><h3>' + I('inbox') + 'الليدز جت منين</h3>' + Object.keys(src).sort((a, b) => src[b] - src[a]).map((s) => '<p style="margin:3px 0">' + esc(s) + ': <b>' + src[s] + '</b></p>').join('') + '</div>' +
      '<div class="row"><button class="btn primary" id="xls2">' + I('download') + 'تنزيل كل الليدز إكسيل</button></div>';
    $('#xls2').onclick = () => exportXlsx($('#xls2'));
  }
  function viewTpl(el) {
    el.innerHTML = '<p class="muted">النصوص دي متخزنة في الشيت (تبويب «رسائل المتابعة»)، وتقدر تعدلها من هنا أو من الشيت. المتغيرات: {{الاسم}} {{المعرض}} {{المدينة}} {{ملاحظة}} {{المرسل}} {{رابط_الحجز}}</p>' +
      steps().concat(replies()).map((t) => '<div class="card"><span class="pill ' + (t.kind === 'خطوة' ? 's-seq' : 's-talk') + '">' + esc(t.kind === 'خطوة' ? 'خطوة ' + t.order + (t.loop ? ' · بتتكرر' : '') : 'رد: ' + t.trigger) + '</span>' +
        '<h3 style="margin-top:6px">' + esc(t.title) + '</h3>' + (t.kind === 'خطوة' && t.order > 1 ? '<p class="muted">بعد ' + t.afterHours + ' ساعة من اللي قبلها</p>' : '') +
        '<div class="say msg">' + esc(t.body) + '</div>' + (t.voice ? '<div class="voice"><b>' + I('mic') + 'الفويس</b>' + esc(t.voice) + '</div>' : '') + '<div class="row"><button class="btn sm" data-et="' + esc(t.id) + '">' + I('pen-line') + 'تعديل</button></div></div>').join('');
    $$('[data-et]', el).forEach((b) => {
      b.onclick = () => {
        const t = tplById(b.dataset.et);
        openSheet('<h2>' + I('pen-line') + '' + esc(t.title) + '</h2><label class="field"><span>العنوان</span><input id="tT" value="' + esc(t.title) + '"></label>' + (t.kind === 'خطوة' ? '<label class="field"><span>بعد كام ساعة من الرسالة اللي قبلها (المدرب: ماتعدّيش 24)</span><input id="tH" type="number" value="' + esc(t.afterHours) + '"></label>' : '') +
          '<label class="field"><span>النص</span><textarea id="tB" style="min-height:180px">' + esc(t.body) + '</textarea></label>' + (t.kind === 'خطوة' ? '<label class="field"><span>نص الفويس</span><textarea id="tV">' + esc(t.voice) + '</textarea></label>' : '') +
          '<label class="field"><span>ملاحظة لك</span><textarea id="tP" style="min-height:60px">' + esc(t.tip) + '</textarea></label><button class="btn primary big" id="tS">' + I('check') + 'حفظ</button>', (p, close) => {
          $('#tS', p).onclick = async (e) => {
            const d = { id: t.id, title: $('#tT', p).value, body: $('#tB', p).value, tip: $('#tP', p).value };
            if ($('#tH', p)) d.afterHours = Number($('#tH', p).value) || 24;
            if ($('#tV', p)) d.voice = $('#tV', p).value;
            await act(e.currentTarget, () => api('crmFuSaveTemplate', 'template', d));
            Object.assign(t, d); toast('اتحفظ ' + I('check') + ''); close(); viewTpl(el);
          };
        });
      };
    });
  }
  function viewSet(el) {
    const c = S.board.config;
    el.innerHTML = '<div class="box"><label class="field"><span>اسمك في الرسايل</span><input id="sN" value="' + esc(c.sender) + '"></label>' +
      '<label class="field"><span>رابط صفحة الحجز</span><input id="sB" dir="ltr" value="' + esc(c.bookingUrl) + '"></label>' +
      '<div class="grid2"><label class="field"><span>هدف الرسايل باليوم</span><input id="sG" type="number" value="' + esc(c.dailyGoal) + '"></label><label class="field"><span>المتابعة كل كام ساعة</span><input id="sH" type="number" value="' + esc(c.hours) + '"></label></div>' +
      '<label class="field"><span>العرض الحالي (كل سطر لوحده)</span><textarea id="sO">' + esc(S.board.offer.lines.join('\n')) + '</textarea></label>' +
      '<button class="btn primary big" id="sS">' + I('check') + 'حفظ الإعدادات</button></div>' +
      '<div class="box"><h3>المظهر</h3><div class="row"><button class="btn" id="theme">' + (S.theme === 'dark' ? '' + I('sun') + 'فاتح' : '' + I('moon') + 'غامق') + '</button></div></div>' +
      '<div class="box"><h3>' + I('download') + 'الليدز من الـ CRM</h3><p class="muted">بيقرا شيت الـ CRM ويضيف الليدز الجديدة بس، من غير ما يغيّر فيه حاجة.</p><div class="row"><button class="btn primary" id="imp">' + I('refresh-cw') + 'استيراد الليدز الجديدة</button></div></div>' +
      '<div class="box"><div class="row"><button class="btn" id="xls3">' + I('download') + 'تنزيل إكسيل</button>' + (DEMO ? '<button class="btn ghost" id="resetDemo">' + I('rotate-ccw') + 'رجّع البيانات التجريبية</button>' : '<button class="btn ghost" id="logout">تسجيل خروج</button>') + '</div></div>';
    $('#sS').onclick = async (e) => {
      const d = { sender: $('#sN').value, bookingUrl: $('#sB').value, dailyGoal: Number($('#sG').value) || 15, hours: Number($('#sH').value) || 24, offer: { title: S.board.offer.title, lines: $('#sO').value.split('\n').map((l) => l.trim()).filter(Boolean) } };
      await act(e.currentTarget, () => api('crmFuConfig', d));
      Object.assign(S.board.config, d); S.board.offer = d.offer; toast('اتحفظ ' + I('check') + '');
    };
    $('#theme').onclick = () => { S.theme = S.theme === 'dark' ? 'light' : 'dark'; LS.set('fu-theme', S.theme); document.documentElement.dataset.theme = S.theme; viewSet(el); };
    $('#xls3').onclick = () => exportXlsx($('#xls3'));
    const lo = $('#logout'); if (lo) lo.onclick = () => { api('logout').catch(() => {}); LS.set('fu-token', ''); renderLogin(); };
    const im = $('#imp'); if (im) im.onclick = async () => { const r = await act(im, () => api('crmFuImport')); toast(I('check') + ' اتضاف ' + (r.added || 0) + ' ليد من الـ CRM'); load(true); };
    const rd = $('#resetDemo'); if (rd) rd.onclick = () => { localStorage.removeItem('fu-demo'); S.board = null; load(); };
  }

  /* ---------------- Excel ---------------- */
  function loadXlsx() {
    if (window.XLSX) return Promise.resolve();
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js'; s.onload = res; s.onerror = () => rej(new Error('مش قادر أحمّل مكتبة الإكسيل')); document.head.appendChild(s); });
  }
  async function exportXlsx(btn) {
    await act(btn, async () => {
      await loadXlsx();
      const cols = [['business', 'المعرض'], ['name', 'الاسم'], ['phone', 'الواتساب'], ['instagram', 'إنستجرام'], ['snapchat', 'سناب شات'], ['tiktok', 'تيك توك'], ['website', 'الموقع'], ['city', 'المدينة'], ['arrived', 'تاريخ الوصول'], ['source', 'مصدر الليد'], ['how', 'طريقة الوصول'],
        ['status', 'الحالة'], ['touches', 'عدد الرسايل'], ['lastMsg', 'آخر رسالة اتبعتت'], ['lastMsgAt', 'تاريخ آخر رسالة'], ['lastReply', 'آخر تفاعل منه'], ['nextAt', 'المتابعة الجاية'],
        ['watched', 'شاف الفيديو'], ['clientsNow', 'عملاء بالشهر'], ['target', 'هدف 90 يوم'], ['reason', 'سبب الحجز'], ['objection', 'الاعتراض'], ['notes', 'ملاحظات']];
      const dt = (v) => (ts(v) ? fmtDT(v) : '');
      const data = [cols.map((c) => c[1])].concat(S.board.rows.map((r) => cols.map((c) => (['arrived', 'lastMsgAt', 'lastReply', 'nextAt'].includes(c[0]) ? dt(r[c[0]]) : r[c[0]] == null ? '' : r[c[0]]))));
      const wb = window.XLSX.utils.book_new();
      const ws = window.XLSX.utils.aoa_to_sheet(data);
      ws['!cols'] = cols.map((c) => ({ wch: ['how', 'reason', 'notes', 'lastMsg'].includes(c[0]) ? 34 : 16 }));
      ws['!views'] = [{ RTL: true }];
      window.XLSX.utils.book_append_sheet(wb, ws, 'الليدز');
      const lg = [['التاريخ', 'المعرض', 'النوع', 'الرسالة', 'القناة']].concat(S.board.log.slice().reverse().map((l) => [dt(l.date), l.business, l.kind, l.title, l.channel || '']));
      const ws2 = window.XLSX.utils.aoa_to_sheet(lg); ws2['!views'] = [{ RTL: true }];
      window.XLSX.utils.book_append_sheet(wb, ws2, 'سجل الرسايل');
      wb.Workbook = { Views: [{ RTL: true }] };
      window.XLSX.writeFile(wb, 'Magmafy leads ' + dayKey(now()) + '.xlsx');
    });
  }

  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  start();
})();
