// HR > Points: Compensation and Benefits run the points programme here.
// Earning rules, the rewards catalog, unit budgets, requests to approve, balances and corrections. Changes need the authenticator.
import { sb, errText } from './shared/supabase';
import { ensureMfa } from './shared/auth';
import { card, field, sheet } from './shared/shell';
import { icon } from './shared/icons';
import { h, toast, fmtDate } from './shared/ui';
import { lang } from './shared/i18n';

const EN = {
  reqs: 'Requests', none: 'Nothing here yet.', approve: 'Approve', reject: 'Turn down', why: 'Why is it turned down?', ownReq: 'Your own request: another HR person decides it.',
  approved: 'Approved', rejected: 'Turned down', wait: 'Waiting', cancelled: 'Cancelled', note: 'Note',
  rewards: 'Rewards catalog', newReward: 'New reward', editReward: 'Edit reward', name: 'Name', nameTh: 'Name (Thai)', desc: 'Description', kind: 'Kind', item: 'Company item', leave: 'Extra leave',
  points: 'Points', leaveType: 'Leave type', leaveDays: 'Days (0.5 to 5, in half days)', stock: 'Stock (blank: no limit)', offered: 'Offered', order: 'Order', notOffered: 'Not offered',
  noVoucher: 'Vouchers and cash-value rewards wait until Accounting confirms the tax treatment. Extra leave goes straight into the person\'s leave allowance for this year when approved.',
  rules: 'Earning rules', per: 'Points', cap: 'Most per day', rec: 'Thank-you points each supervisor can give a month', recMax: 'Most points in one thank-you',
  expiry: 'Points expire after (months)', value: 'Value of one point in THB (for budgets)', docDays: 'Days after a document takes effect to read it for points',
  rulesHelp: 'Points are added only for confirmed results: a passed training result, a licence HR checked, a job a supervisor checked (never one they checked themselves), a full patrol round in its window, a document or lesson read on time. If the result is undone, the points come off.',
  save: 'Save', saved: 'Saved',
  budgets: 'Unit budgets', unit: 'Unit', budget: 'Points budget', used: 'Approved', waiting: 'Waiting', noLimit: 'No limit', budgetHelp: 'Approved rewards count against the person\'s unit for the year. Blank means no limit.',
  people: 'Balances', balance: 'Balance', earned: 'Earned this year', open: 'Open', adjust: 'Correct points', reason: 'Reason', adjHelp: 'Use a minus number to take points off. The change and the reason are kept in the audit log.',
  history: 'History', search: 'Search name',
  src_training: 'Training passed', src_licence: 'Licence checked', src_job: 'Job checked', src_patrol: 'Patrol round on time', src_doc_read: 'Document read on time', src_recognition: 'Thanks from supervisor',
  src_adjust: 'Correction by HR', src_redeem: 'Reward requested', src_refund: 'Points given back', thb: 'THB',
};
const TH: typeof EN = {
  reqs: 'คำขอแลก', none: 'ยังไม่มีรายการ', approve: 'อนุมัติ', reject: 'ไม่อนุมัติ', why: 'เหตุผลที่ไม่อนุมัติ', ownReq: 'คำขอของคุณเอง: ให้ HR คนอื่นเป็นผู้ตัดสิน',
  approved: 'อนุมัติแล้ว', rejected: 'ไม่อนุมัติ', wait: 'รอ', cancelled: 'ยกเลิกแล้ว', note: 'หมายเหตุ',
  rewards: 'รายการของรางวัล', newReward: 'เพิ่มของรางวัล', editReward: 'แก้ไขของรางวัล', name: 'ชื่อ', nameTh: 'ชื่อ (ไทย)', desc: 'รายละเอียด', kind: 'ประเภท', item: 'ของบริษัท', leave: 'วันลาเพิ่ม',
  points: 'คะแนน', leaveType: 'ประเภทการลา', leaveDays: 'จำนวนวัน (0.5 ถึง 5 ทีละครึ่งวัน)', stock: 'จำนวนคงเหลือ (เว้นว่าง: ไม่จำกัด)', offered: 'เปิดให้แลก', order: 'ลำดับ', notOffered: 'ปิดอยู่',
  noVoucher: 'บัตรกำนัลและรางวัลที่มีมูลค่าเป็นเงินจะรอจนกว่าฝ่ายบัญชียืนยันเรื่องภาษี วันลาเพิ่มจะเข้าไปในสิทธิ์การลาปีนี้ทันทีเมื่ออนุมัติ',
  rules: 'กติกาการได้คะแนน', per: 'คะแนน', cap: 'สูงสุดต่อวัน', rec: 'คะแนนขอบคุณที่หัวหน้าแต่ละคนให้ได้ต่อเดือน', recMax: 'คะแนนสูงสุดต่อการขอบคุณหนึ่งครั้ง',
  expiry: 'คะแนนหมดอายุหลัง (เดือน)', value: 'มูลค่าหนึ่งคะแนน (บาท สำหรับงบประมาณ)', docDays: 'จำนวนวันหลังเอกสารมีผลที่อ่านแล้วได้คะแนน',
  rulesHelp: 'คะแนนให้เฉพาะผลที่ยืนยันแล้ว: ผลอบรมที่ผ่าน ใบอนุญาตที่ HR ตรวจแล้ว งานที่หัวหน้าตรวจแล้ว (ไม่นับงานที่ตรวจเอง) การตรวจตราครบรอบในเวลา เอกสารหรือบทเรียนที่อ่านทันเวลา ถ้าผลถูกยกเลิก คะแนนจะถูกหักคืน',
  save: 'บันทึก', saved: 'บันทึกแล้ว',
  budgets: 'งบคะแนนของหน่วยงาน', unit: 'หน่วยงาน', budget: 'งบคะแนน', used: 'อนุมัติแล้ว', waiting: 'รอ', noLimit: 'ไม่จำกัด', budgetHelp: 'ของรางวัลที่อนุมัติจะนับรวมกับหน่วยงานของพนักงานในปีนั้น เว้นว่างคือไม่จำกัด',
  people: 'คะแนนคงเหลือ', balance: 'คงเหลือ', earned: 'ได้ในปีนี้', open: 'เปิด', adjust: 'ปรับแก้คะแนน', reason: 'เหตุผล', adjHelp: 'ใส่ค่าติดลบเพื่อหักคะแนน การเปลี่ยนแปลงและเหตุผลจะถูกเก็บในบันทึกการตรวจสอบ',
  history: 'ประวัติ', search: 'ค้นหาชื่อ',
  src_training: 'ผ่านการอบรม', src_licence: 'ตรวจใบอนุญาตแล้ว', src_job: 'ตรวจงานแล้ว', src_patrol: 'ตรวจตราตรงเวลา', src_doc_read: 'อ่านเอกสารทันเวลา', src_recognition: 'คำขอบคุณจากหัวหน้า',
  src_adjust: 'HR ปรับแก้', src_redeem: 'ขอแลกของรางวัล', src_refund: 'คืนคะแนน', thb: 'บาท',
};
const p = (k: keyof typeof EN) => (lang === 'th' ? TH : EN)[k];
const SOURCES = ['training', 'licence', 'job', 'patrol', 'doc_read'] as const;

type Settings = { rules: Record<string, number>; caps: Record<string, number>; recognition_monthly: number; recognition_max: number; expiry_months: number; point_value: number; doc_read_days: number };
type Reward = { id: string; name: string; name_th: string | null; description: string | null; kind: 'item' | 'leave'; points: number; leave_type: string | null; leave_days: number | null; stock: number | null; active: boolean; sort: number };
type Budget = { unit_id: string; code: string; name: string; points: number | null; used: number; waiting: number };
type Req = { id: string; employee_name: string; unit_name: string | null; reward_name: string; points: number; status: string; note: string | null; at: string; decided_by: string | null; decided_at: string | null; decision_note: string | null; mine: boolean };
type Person = { id: string; name: string; unit_name: string | null; balance: number; earned_year: number };
type Admin = { settings: Settings; rewards: Reward[]; year: number; budgets: Budget[]; requests: Req[]; people: Person[] };
export type LeaveTypeRef = { code: string; name: string; name_th: string | null; active: boolean };

let showAll = false;
let q = '';

async function mfa(root: HTMLElement) { return ensureMfa(root); }

export async function pointsAdminView(root: HTMLElement, leaveTypes: LeaveTypeRef[], again: () => void): Promise<Node[]> {
  const { data, error } = await sb.rpc('pts_admin');
  if (error) return [h('div', { class: 'banner bad' }, errText(error))];
  const a = data as Admin;
  const ltName = (c: string | null) => { const x = leaveTypes.find((y) => y.code === c); return x ? (lang === 'th' && x.name_th ? x.name_th : x.name) : (c ?? ''); };

  // ---- requests ----
  const decide = async (r: Req, ok: boolean) => {
    if (!(await mfa(root))) return;
    if (ok) {
      const { error: e } = await sb.rpc('pts_decide', { p_id: r.id, p_ok: true, p_note: null });
      if (e) { toast(errText(e), 'err'); return; }
      toast(p('approved')); again(); return;
    }
    const why = h('textarea', { rows: 2, required: true, maxlength: 300 }) as HTMLTextAreaElement;
    const go = h('button', { type: 'submit', class: 'btn p' }, p('reject'));
    const s = sheet(`${p('reject')}: ${r.reward_name}`, [h('div', { class: 'sm mut' }, `${r.employee_name} · ${r.points} ${p('points')}`), field(p('why'), why, { full: true })], [go], async () => {
      go.disabled = true;
      const { error: e } = await sb.rpc('pts_decide', { p_id: r.id, p_ok: false, p_note: why.value });
      go.disabled = false;
      if (e) { toast(errText(e), 'err'); return; }
      s.close(); toast(p('rejected')); again();
    });
  };
  const pend = a.requests.filter((r) => r.status === 'pending');
  const shown = showAll ? a.requests : pend;
  const stTone: Record<string, string> = { pending: 'amb', approved: 'grn', rejected: 'red', cancelled: '' };
  const stLabel: Record<string, string> = { pending: p('wait'), approved: p('approved'), rejected: p('rejected'), cancelled: p('cancelled') };
  const reqCard = card(`${p('reqs')}${pend.length ? ` (${pend.length})` : ''}`, shown.length ? h('ul', { class: 'list' }, shown.map((r) => h('li', null,
    h('div', { class: 'grow' }, h('div', null, h('b', null, r.employee_name), ' · ', r.reward_name),
      h('div', { class: 'xs mut' }, [r.unit_name, `${r.points} ${p('points')}`, fmtDate(r.at, lang), r.note].filter(Boolean).join(' · ')),
      r.decided_by ? h('div', { class: 'xs mut' }, [r.decided_by, r.decided_at ? fmtDate(r.decided_at, lang) : null, r.decision_note].filter(Boolean).join(' · ')) : null,
      r.mine && r.status === 'pending' ? h('div', { class: 'xs mut' }, p('ownReq')) : null),
    r.status === 'pending' && !r.mine ? h('div', { class: 'row' },
      h('button', { class: 'btn sm p', onclick: () => decide(r, true) }, p('approve')),
      h('button', { class: 'btn sm', onclick: () => decide(r, false) }, p('reject')))
      : h('span', { class: `pill ${stTone[r.status] ?? ''}` }, stLabel[r.status] ?? r.status)))) : h('div', { class: 'empty' }, p('none')),
  { flush: !!shown.length, acts: [h('label', { class: 'sm row' }, h('input', { type: 'checkbox', checked: showAll || undefined, onchange: () => { showAll = !showAll; again(); } }), ' ', lang === 'th' ? 'แสดงทั้งหมด' : 'Show decided')] });

  // ---- rewards ----
  const editReward = (r: Reward | null) => {
    const name = h('input', { required: true, maxlength: 100, value: r?.name ?? '' }) as HTMLInputElement;
    const nameTh = h('input', { maxlength: 100, value: r?.name_th ?? '' }) as HTMLInputElement;
    const desc = h('input', { maxlength: 200, value: r?.description ?? '' }) as HTMLInputElement;
    const kind = h('select', null, h('option', { value: 'item', selected: r?.kind !== 'leave' || undefined }, p('item')), h('option', { value: 'leave', selected: r?.kind === 'leave' || undefined }, p('leave'))) as HTMLSelectElement;
    const pts = h('input', { type: 'number', min: 1, max: 100000, required: true, value: r?.points ?? 100 }) as HTMLInputElement;
    const lt = h('select', null, ...leaveTypes.filter((x) => x.active).map((x) => h('option', { value: x.code, selected: x.code === (r?.leave_type ?? 'annual') || undefined }, lang === 'th' && x.name_th ? x.name_th : x.name))) as HTMLSelectElement;
    const days = h('input', { type: 'number', min: 0.5, max: 5, step: 0.5, value: r?.leave_days ?? 0.5 }) as HTMLInputElement;
    const stock = h('input', { type: 'number', min: 0, value: r?.stock ?? '' }) as HTMLInputElement;
    const sort = h('input', { type: 'number', value: r?.sort ?? 0 }) as HTMLInputElement;
    const act = h('input', { type: 'checkbox', checked: (r?.active ?? true) || undefined }) as HTMLInputElement;
    const ltF = field(p('leaveType'), lt), dF = field(p('leaveDays'), days), stF = field(p('stock'), stock);
    const sync = () => { const lv = kind.value === 'leave'; ltF.hidden = !lv; dF.hidden = !lv; };
    kind.addEventListener('change', sync); sync();
    const go = h('button', { type: 'submit', class: 'btn p' }, p('save'));
    const s = sheet(r ? p('editReward') : p('newReward'), [field(p('name'), name), field(p('nameTh'), nameTh), field(p('desc'), desc, { full: true }), field(p('kind'), kind), field(p('points'), pts),
      ltF, dF, stF, field(p('order'), sort), h('label', { class: 'row sm' }, act, ' ', p('offered')), h('div', { class: 'xs mut' }, p('noVoucher'))], [go], async () => {
      if (!(await mfa(root))) return;
      go.disabled = true;
      const { error: e } = await sb.rpc('pts_reward_save', { p: { id: r?.id ?? '', name: name.value, name_th: nameTh.value, description: desc.value, kind: kind.value, points: Number(pts.value),
        leave_type: lt.value, leave_days: Number(days.value), stock: stock.value, sort: sort.value, active: act.checked } });
      go.disabled = false;
      if (e) { toast(errText(e), 'err'); return; }
      s.close(); toast(p('saved')); again();
    });
  };
  const rwCard = card(p('rewards'), [
    a.rewards.length ? h('ul', { class: 'list' }, a.rewards.map((r) => h('li', { class: 'r', onclick: () => editReward(r) },
      h('span', { class: 'ptsrwi' }, icon(r.kind === 'leave' ? 'calendar' : 'gift')),
      h('div', { class: 'grow' }, h('div', null, lang === 'th' && r.name_th ? r.name_th : r.name),
        h('div', { class: 'xs mut' }, [r.kind === 'leave' ? `${r.leave_days} ${ltName(r.leave_type)}` : r.description, r.stock !== null ? `${p('stock').split(' (')[0]}: ${r.stock}` : null].filter(Boolean).join(' · '))),
      h('span', { class: 'pill acc' }, `${r.points}`), r.active ? null : h('span', { class: 'pill' }, p('notOffered'))))) : h('div', { class: 'empty' }, p('none')),
    h('div', { class: 'xs mut ptsnote' }, p('noVoucher')),
  ], { flush: true, acts: [h('button', { class: 'btn sm p', onclick: () => editReward(null) }, '+ ' + p('newReward'))] });

  // ---- rules ----
  const st = a.settings;
  const num = (v: number, min: number, max: number, step = 1) => h('input', { type: 'number', min, max, step, value: v, required: true }) as HTMLInputElement;
  const rIn: Record<string, HTMLInputElement> = {}, cIn: Record<string, HTMLInputElement> = {};
  SOURCES.forEach((s) => { rIn[s] = num(st.rules?.[s] ?? 0, 0, 1000); cIn[s] = num(st.caps?.[s] ?? 0, 0, 10000); });
  const recM = num(st.recognition_monthly ?? 0, 0, 10000), recX = num(st.recognition_max ?? 0, 0, 1000), exp = num(st.expiry_months ?? 12, 1, 60),
    val = num(st.point_value ?? 1, 0, 100000, 0.01), dd = num(st.doc_read_days ?? 14, 1, 90);
  const saveBtn = h('button', { class: 'btn p', type: 'submit' }, p('save'));
  const rulesForm = h('form', { onsubmit: async (e: Event) => {
    e.preventDefault();
    if (!(await mfa(root))) return;
    saveBtn.disabled = true;
    const rules: Record<string, number> = {}, caps: Record<string, number> = {};
    SOURCES.forEach((s) => { rules[s] = Number(rIn[s].value); caps[s] = Number(cIn[s].value); });
    const { error: e2 } = await sb.rpc('pts_settings_save', { p: { rules, caps, recognition_monthly: Number(recM.value), recognition_max: Number(recX.value), expiry_months: Number(exp.value),
      point_value: Number(val.value), doc_read_days: Number(dd.value) } });
    saveBtn.disabled = false;
    if (e2) { toast(errText(e2), 'err'); return; }
    toast(p('saved')); again();
  } },
    h('div', { class: 'ptsrule head' }, h('span', null, ''), h('span', null, p('per')), h('span', null, p('cap'))),
    ...SOURCES.map((s) => h('div', { class: 'ptsrule' }, h('span', null, p(`src_${s}` as keyof typeof EN)), rIn[s], cIn[s])),
    h('div', { class: 'grid2' }, field(p('rec'), recM), field(p('recMax'), recX), field(p('expiry'), exp), field(p('value'), val), field(p('docDays'), dd)),
    h('div', { class: 'xs mut' }, p('rulesHelp')),
    h('div', { class: 'row' }, saveBtn));
  const rulesCard = card(p('rules'), rulesForm);

  // ---- budgets ----
  const budCard = card(`${p('budgets')} ${a.year}`, [
    h('div', { class: 'ptsbud head' }, h('span', null, p('unit')), h('span', null, p('budget')), h('span', null, p('used')), h('span', null, p('waiting')), h('span', null, '')),
    ...a.budgets.map((b) => {
      const inp = h('input', { type: 'number', min: 0, value: b.points ?? '', placeholder: p('noLimit') }) as HTMLInputElement;
      const over = b.points !== null && b.used + b.waiting > b.points;
      return h('div', { class: 'ptsbud' }, h('span', null, h('b', null, b.code), ' ', b.name), inp,
        h('span', { class: 'mono' }, String(b.used)), h('span', { class: `mono${over ? ' red' : ''}` }, String(b.waiting)),
        h('button', { class: 'btn sm', onclick: async () => {
          if (!(await mfa(root))) return;
          const { error: e } = await sb.rpc('pts_budget_set', { p_unit: b.unit_id, p_year: a.year, p_points: inp.value === '' ? null : Number(inp.value) });
          if (e) { toast(errText(e), 'err'); return; }
          toast(p('saved')); again();
        } }, p('save')));
    }),
    h('div', { class: 'xs mut' }, `${p('budgetHelp')}${st.point_value ? ` 1 ${p('points')} = ${st.point_value} ${p('thb')}.` : ''}`),
  ]);

  // ---- balances ----
  const openPerson = async (x: Person) => {
    const { data: d2, error: e } = await sb.rpc('pts_person', { p_emp: x.id });
    if (e) { toast(errText(e), 'err'); return; }
    const hist = (d2 as { history: { delta: number; source: string; note: string | null; at: string; by: string | null }[] }).history;
    const n = h('input', { type: 'number', min: -10000, max: 10000, required: true }) as HTMLInputElement;
    const why = h('input', { required: true, maxlength: 200 }) as HTMLInputElement;
    const go = h('button', { type: 'submit', class: 'btn p' }, p('adjust'));
    const s = sheet(`${x.name} · ${(d2 as { balance: number }).balance} ${p('points')}`, [
      h('div', { class: 'grid2' }, field(p('points'), n), field(p('reason'), why)), h('div', { class: 'xs mut' }, p('adjHelp')),
      h('h4', null, p('history')),
      hist.length ? h('ul', { class: 'list' }, hist.map((l) => h('li', null, h('div', { class: 'grow' }, h('div', { class: 'sm' }, p(`src_${l.source}` as keyof typeof EN) ?? l.source),
        h('div', { class: 'xs mut' }, [l.note, l.by, fmtDate(l.at, lang)].filter(Boolean).join(' · '))),
        h('span', { class: `ptsd ${l.delta > 0 ? 'up' : 'down'}` }, `${l.delta > 0 ? '+' : ''}${l.delta}`)))) : h('div', { class: 'empty' }, p('none')),
    ], [go], async () => {
      if (!(await mfa(root))) return;
      go.disabled = true;
      const { error: e3 } = await sb.rpc('pts_adjust', { p_emp: x.id, p_points: Number(n.value), p_reason: why.value });
      go.disabled = false;
      if (e3) { toast(errText(e3), 'err'); return; }
      s.close(); toast(p('saved')); again();
    });
  };
  const list = h('ul', { class: 'list' });
  const fill = () => {
    const rows = a.people.filter((x) => !q || x.name.toLowerCase().includes(q.toLowerCase()));
    list.replaceChildren(...(rows.length ? rows.slice(0, 200).map((x) => h('li', { class: 'r', onclick: () => openPerson(x) },
      h('div', { class: 'grow' }, h('div', null, x.name), h('div', { class: 'xs mut' }, [x.unit_name, `${p('earned')} ${x.earned_year}`].filter(Boolean).join(' · '))),
      h('span', { class: 'ptsd up' }, String(x.balance)))) : [h('li', null, h('div', { class: 'empty grow' }, p('none')))]));
  };
  fill();
  const search = h('input', { type: 'search', placeholder: p('search'), value: q, oninput: (e: Event) => { q = (e.target as HTMLInputElement).value; fill(); } });
  const pplCard = card(p('people'), [h('div', { class: 'filters ptsfilt' }, search), list], { flush: true });

  return [reqCard, rwCard, rulesCard, budCard, pplCard];
}
