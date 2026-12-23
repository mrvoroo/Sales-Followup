/** The standalone sales server (server/Code.gs): PIN sign-in, import from the CRM sheet, the follow-up board, the booking page. */
import { beforeEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { createSim, type Sim } from './gas-sim';

let sim: Sim;
let tok = '';
const call = (fn: string, ...a: unknown[]) => sim.post({ action: 'api', fn, args: a, token: tok });
const data = <T = Record<string, any>>(env: { ok: boolean; data?: unknown; error?: string }) => { if (!env.ok) throw new Error('call failed: ' + env.error); return env.data as T; };
const board = () => data<{ rows: Record<string, any>[]; templates: Record<string, any>[]; me: string }>(call('crmFuBoard'));

beforeEach(() => {
  sim = createSim({ owner: 'ahmad@example.com', files: ['Code.gs'], dir: join(__dirname, '..', 'server') });
  sim.run('setupSales');
  sim.run('addUser_', 'ahmad', '12345', 'أحمد');
  tok = (sim.post({ action: 'api', fn: 'login', args: ['ahmad', '12345'] }).data as { token: string }).token;
});

describe('sign-in', () => {
  it('username + PIN gives a session; a wrong PIN does not; the PIN is stored hashed', () => {
    expect(tok).toMatch(/^[a-f0-9]{64}$/);
    expect(sim.post({ action: 'api', fn: 'login', args: ['ahmad', '99999'] }).ok).toBe(false);
    expect(String(sim.sheet('المستخدمين').data[1][1])).toMatch(/^h:/);
    expect(sim.post({ action: 'api', fn: 'crmFuBoard', args: [], token: 'nope' }).code).toBe('SESSION_EXPIRED');
    expect(board().me).toBe('أحمد');
  });
  it('a PIN typed by hand in the sheet works once and is hashed', () => {
    sim.sheet('المستخدمين').appendRow(['partner', '4321', 'شريك', 'نعم']);
    expect(sim.post({ action: 'api', fn: 'login', args: ['partner', '4321'] }).ok).toBe(true);
    expect(String(sim.sheet('المستخدمين').data[2][1])).toMatch(/^h:/);
    expect(sim.post({ action: 'api', fn: 'login', args: ['Partner', '4321'] }).ok).toBe(true);
  });
  it('five wrong PINs lock the user for a while', () => {
    for (let i = 0; i < 5; i++) sim.post({ action: 'api', fn: 'login', args: ['ahmad', '00000'] });
    expect(sim.post({ action: 'api', fn: 'login', args: ['ahmad', '12345'] }).error).toMatch(/محاولات/);
  });
});

describe('import from the CRM sheet', () => {
  it('reads «العملاء» and «جلب العملاء» without duplicates, maps statuses and channels', () => {
    const L = sim.ss.insertSheet('العملاء');
    L.appendRow(['ID', 'تاريخ الإضافة', 'النوع', 'المرحلة', 'الاسم', 'اسم النشاط', 'المدينة', 'الجوال / واتساب', 'الموقع / إنستجرام', 'المصدر', 'ملاحظات', 'السطر الشخصي', 'ممنوع التواصل', 'تجريبي']);
    L.appendRow(['L-1', new Date(), 'متوقع', 'تم التواصل', 'فهد', 'دار الأثاث', 'الرياض', '0507039090', 'https://www.instagram.com/ksafurniturehouse/', 'تواصل مباشر (Outreach)', 'تيك توك https://www.tiktok.com/@dar_tt', 'تصاميم إيطالية', '', '']);
    L.appendRow(['L-2', new Date(), 'متوقع', 'جديد', 'خالد', 'معرض ممنوع', 'جدة', '0551111111', '', 'الموقع', '', '', 'نعم', '']);
    L.appendRow(['L-3', new Date(), 'متوقع', 'جديد', 'x', 'تجربة', '', '0552222222', '', 'الموقع', '', '', '', 'نعم']);
    const O = sim.ss.insertSheet('جلب العملاء');
    O.appendRow(['ID', 'تاريخ الإضافة', 'ID العميل', 'المعرض', 'المدينة', 'الجوال', 'إنستجرام', 'الموقع', 'الحالة', 'الملاحظة +', 'الأولى اتبعتت']);
    O.appendRow(['O-1', new Date(), 'L-1', 'دار الأثاث', 'الرياض', '966507039090', 'ksafurniturehouse', '', 'متابعة 1', 'ملاحظة', new Date()]);
    O.appendRow(['O-2', new Date(), '', 'معرض الكنب', 'الرياض', '', 'kanab.sa', 'https://kanab.sa', 'مرشح', 'كنب مودرن', '']);
    O.appendRow(['O-3', new Date(), '', 'مستبعد', 'الرياض', '0553333333', '', '', 'مستبعد', '', '']);
    expect(data<{ added: number }>(call('crmFuImport')).added).toBe(3);
    expect(data<{ added: number }>(call('crmFuImport')).added).toBe(0);
    const rows = board().rows;
    const dar = rows.find((r) => r.business === 'دار الأثاث')!;
    expect(dar.status).toBe('اتواصلنا قبل كده');
    expect(dar.nextStep).toBe('S1');
    expect(dar.instagram).toBe('ksafurniturehouse');
    expect(dar.tiktok).toBe('dar_tt');
    expect(dar.personal).toBe('تصاميم إيطالية');
    expect(dar.phone).toBe('+966507039090');
    expect(rows.find((r) => r.business === 'معرض ممنوع')!.status).toBe('غير مهتم');
    const kanab = rows.find((r) => r.business === 'معرض الكنب')!;
    expect(kanab.status).toBe('جديد');
    expect(kanab.website).toBe('https://kanab.sa');
  });
});

describe('the sequence', () => {
  it('video first, then every 24h, a reply stops it', () => {
    const add = data<{ row: Record<string, any> }>(call('crmFuAdd', { business: 'معرض النخبة', phone: '0559998887' })).row;
    let r = data<{ row: Record<string, any> }>(call('crmFuSent', add.id, { templateId: 'S1', text: 'هلا' })).row;
    expect(r.status).toBe('اتبعت الفيديو');
    expect(Math.round((new Date(r.nextAt).getTime() - new Date(r.lastMsgAt).getTime()) / 3600e3)).toBe(24);
    r = data<{ row: Record<string, any> }>(call('crmFuStatus', add.id, 'رد')).row;
    expect(board().rows.find((x) => x.id === add.id)!.nextStep).toBe('');
    expect(sim.sheet('سجل المتابعة').data.length).toBeGreaterThan(2);
  });
});

describe('the booking page', () => {
  it('2 days, off-hours booked, books once, creates the lead and the booking row', () => {
    const s = sim.get({ action: 'fslots' }) as { ok: boolean; days: { dow: number; slots: { t: string; iso: string; free: boolean }[] }[] };
    expect(s.days.length).toBe(2);
    for (const d of s.days) {
      const opens = d.dow === 5 ? '14:00' : d.dow === 6 ? '17:30' : '18:30';
      expect(d.slots.filter((x) => x.free).every((x) => x.t >= opens)).toBe(true);
      expect(d.slots.some((x) => x.t === opens)).toBe(true);
      const mins = d.slots.map((x) => Number(x.t.slice(0, 2)) * 60 + Number(x.t.slice(3)));
      expect(mins.slice(1).every((m, i) => m - mins[i] === 60)).toBe(true);
    }
    const slot = s.days[0].slots.find((x) => x.free)!;
    const body = { action: 'fbook', name: 'سعد', business: 'معرض سعد', phone: '0553332221', email: 'saad@example.com', link: '@saad_furn', meeting_start_utc: slot.iso, answers: { reason: 'ودي أزيد الزيارات', clients: '10 - 30' } };
    expect((sim.post(body) as Record<string, any>).ok).toBe(true);
    expect((sim.post({ ...body, phone: '0553332229', email: 'b@example.com' }) as Record<string, any>).ok).toBe(false);
    const r = board().rows.find((x) => x.business === 'معرض سعد')!;
    expect(r.status).toBe('حجز ميتنج');
    expect(r.reason).toMatch(/الزيارات/);
    expect(r.instagram).toBe('saad_furn');
    expect(sim.sheet('الحجوزات').data.length).toBe(2);
    expect(sim.mails.length).toBe(1);
    const again2 = sim.get({ action: 'fslots' }) as { days: { slots: { iso: string; free: boolean }[] }[] };
    expect(again2.days.flatMap((d) => d.slots).find((x) => x.iso === slot.iso)?.free).toBe(false);
    sim.run('setProp_', 'ZOOM_LINK', 'https://us05web.zoom.us/j/123456789?pwd=abc');
    expect(sim.run('isZoomLink_', 'https://us05web.zoom.us/j/123456789?pwd=abc')).toBe(true);
    expect(sim.run('isZoomLink_', 'https://meet.google.com/abc')).toBe(false);
    expect(sim.run('isZoomLink_', 'https://zoom.us.evil.com/j/1')).toBe(false);
    expect((sim.run('createMeeting_', { id: 'B-9', start: new Date(slot.iso) }, { name: 'a', business: 'b', phone: '1', email: 'a@b.co' }, '') as { link: string }).link).toContain('zoom.us/j/123456789');
    sim.run('cancelLastTestBooking');
    const after = sim.get({ action: 'fslots' }) as { days: { slots: { iso: string; free: boolean }[] }[] };
    expect(after.days.flatMap((d) => d.slots).find((x) => x.iso === slot.iso)?.free).toBe(true);
    expect(board().rows.find((x) => x.business === 'معرض سعد')).toBeUndefined();
  });
});
