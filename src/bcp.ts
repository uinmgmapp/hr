// HR > BCP call tree: who can start an alert, each person's BCP leader and backup (HR reporting lines unless changed here),
// who has alerts on, alerts running now with their board, and past alerts and drills. Changes need the authenticator.
import { sb, errText } from './shared/supabase';
import { ensureMfa } from './shared/auth';
import { card, field, sheet } from './shared/shell';
import { h, toast } from './shared/ui';
import { lang } from './shared/i18n';
import { boardView, historyCard, startSheet, bt, type Hooks, type Summary } from './shared/bcp';

const EN = {
  coords: 'BCP coordinators', coordsHelp: 'Admins can always start an alert. Add the people who also can. A real alert needs a second coordinator or Admin to confirm it within 10 minutes.',
  add: 'Add', remove: 'Remove', pick: 'Choose a person', none: 'Nobody added yet.',
  tree: 'Call tree', treeHelp: 'Each person\'s leader is their supervisor in HR unless you set a different BCP leader. The backup gets the same calls to make when the leader is away.',
  person: 'Person', leader: 'BCP leader', backup: 'Backup', fromHr: 'From HR', alerts: 'Alerts', on: 'On', off: 'Off', phone: 'Work phone', mobile: 'Personal mobile',
  yes: 'Yes', no: 'No', noAccount: 'No sign-in yet', edit: 'Change', sameAsHr: 'Same as HR supervisor', nobody: 'Nobody', save: 'Save', saved: 'Saved',
  running: 'Running now', search: 'Search name', notOn: 'people have no alerts on their phone yet',
};
const TH: typeof EN = {
  coords: 'ผู้ประสานงาน BCP', coordsHelp: 'ผู้ดูแลระบบเริ่มแจ้งเหตุได้เสมอ เพิ่มคนอื่นที่เริ่มได้ด้วย เหตุจริงต้องมีผู้ประสานงานหรือผู้ดูแลระบบอีกคนยืนยันภายใน 10 นาที',
  add: 'เพิ่ม', remove: 'นำออก', pick: 'เลือกคน', none: 'ยังไม่มี',
  tree: 'ผังการติดต่อ', treeHelp: 'หัวหน้าของแต่ละคนคือผู้บังคับบัญชาใน HR เว้นแต่กำหนดหัวหน้า BCP อื่นไว้ ผู้แทนจะได้รับรายชื่อที่ต้องโทรเหมือนหัวหน้าเมื่อหัวหน้าไม่อยู่',
  person: 'พนักงาน', leader: 'หัวหน้า BCP', backup: 'ผู้แทน', fromHr: 'ตาม HR', alerts: 'การแจ้งเตือน', on: 'เปิด', off: 'ปิด', phone: 'โทรศัพท์ที่ทำงาน', mobile: 'มือถือส่วนตัว',
  yes: 'มี', no: 'ไม่มี', noAccount: 'ยังไม่มีบัญชีเข้าใช้', edit: 'เปลี่ยน', sameAsHr: 'ตามผู้บังคับบัญชาใน HR', nobody: 'ไม่มี', save: 'บันทึก', saved: 'บันทึกแล้ว',
  running: 'กำลังดำเนินอยู่', search: 'ค้นหาชื่อ', notOn: 'คนยังไม่เปิดการแจ้งเตือนบนโทรศัพท์',
};
const tx = (k: keyof typeof EN) => (lang === 'th' ? TH : EN)[k];

type P = { id: string; name: string; unit: string | null; supervisor: string | null; leader_id: string | null; leader: string | null; backup_id: string | null; backup: string | null;
  alerts_on: boolean; has_account: boolean; phone: boolean; mobile: boolean };
type Ev = { id: string; ref: string; drill: boolean; scenario: string; message: string; status: string; started_at: string; started_by: string; confirmed_by: string | null;
  unconfirmed: boolean; closed_at: string | null; summary: Summary };
type Data = { coordinators: { id: string; name: string }[]; people: P[]; events: Ev[] };

export async function bcpAdminView(root: HTMLElement, isCoord: boolean, redraw: () => void): Promise<Node[]> {
  const { data, error } = await sb.rpc('bcp_admin');
  if (error) return [h('div', { class: 'banner bad' }, errText(error))];
  const d = data as Data;
  const mfa = () => ensureMfa(root, redraw);
  const hooks: Hooks = { mfa, redraw };
  const opts = (sel: string | null, first: [string, string]) => [h('option', { value: first[0] }, first[1]),
    ...d.people.map((p) => h('option', { value: p.id, selected: p.id === sel || undefined }, p.name))];

  const addCoord = () => {
    const pick = h('select', { required: true }, h('option', { value: '' }, tx('pick')), ...d.people.filter((p) => !d.coordinators.some((c) => c.id === p.id)).map((p) => h('option', { value: p.id }, p.name)));
    const s = sheet(tx('coords'), [field(tx('person'), pick, { full: true })], [h('button', { class: 'btn p', type: 'submit' }, tx('add'))], async () => {
      if (!pick.value || !(await mfa())) return;
      const { error: e } = await sb.rpc('bcp_coordinator_set', { p_emp: pick.value, p_on: true });
      if (e) toast(errText(e), 'err'); else { s.close(); toast(tx('saved')); redraw(); }
    });
  };
  const removeCoord = async (id: string) => {
    if (!(await mfa())) return;
    const { error: e } = await sb.rpc('bcp_coordinator_set', { p_emp: id, p_on: false });
    if (e) toast(errText(e), 'err'); else redraw();
  };
  const editLeader = (p: P) => {
    const lead = h('select', null, ...opts(p.leader_id, ['', `${tx('sameAsHr')}${p.supervisor ? ` (${p.supervisor})` : ''}`]));
    const back = h('select', null, ...opts(p.backup_id, ['', tx('nobody')]));
    const s = sheet(p.name, [h('p', { class: 'sm' }, tx('treeHelp')), field(tx('leader'), lead, { full: true }), field(tx('backup'), back, { full: true })],
      [h('button', { class: 'btn p', type: 'submit' }, tx('save'))], async () => {
        if (!(await mfa())) return;
        const { error: e } = await sb.rpc('bcp_leader_set', { p_emp: p.id, p_leader: lead.value || null, p_backup: back.value || null });
        if (e) toast(errText(e), 'err'); else { s.close(); toast(tx('saved')); redraw(); }
      });
  };
  const live = d.events.filter((e) => e.status === 'active');
  const boards = await Promise.all(live.map((e) => boardView(e.id, hooks)));
  const off = d.people.filter((p) => !p.alerts_on).length;
  const yn = (v: boolean) => h('span', { class: v ? 'pill grn' : 'pill' }, v ? tx('yes') : tx('no'));
  const tbody = h('tbody', null, d.people.map((p) => h('tr', { 'data-name': p.name.toLowerCase() },
    h('td', null, h('div', { class: 'b' }, p.name), h('div', { class: 'xs mut' }, p.unit ?? '')),
    h('td', null, p.leader_id ? h('span', null, p.leader) : h('span', { class: 'mut' }, p.supervisor ? `${p.supervisor} (${tx('fromHr')})` : '—')),
    h('td', null, p.backup ?? h('span', { class: 'mut' }, '—')),
    h('td', null, p.has_account ? h('span', { class: p.alerts_on ? 'pill grn' : 'pill amb' }, p.alerts_on ? tx('on') : tx('off')) : h('span', { class: 'pill' }, tx('noAccount'))),
    h('td', null, yn(p.phone)), h('td', null, yn(p.mobile)),
    h('td', null, h('button', { class: 'btn sm', onclick: () => editLeader(p) }, tx('edit'))))));
  const search = h('input', { type: 'search', placeholder: tx('search'), oninput: (e: Event) => {
    const v = (e.target as HTMLInputElement).value.toLowerCase();
    for (const tr of Array.from(tbody.rows)) tr.hidden = !!v && !String(tr.dataset.name).includes(v);
  } });
  return [
    isCoord ? h('div', { class: 'row wrap' },
      h('button', { class: 'btn d', onclick: () => startSheet(hooks, false) }, bt('start')),
      h('button', { class: 'btn', onclick: () => startSheet(hooks, true) }, bt('startDrill'))) : null,
    ...(live.length ? [h('div', { class: 'secttl' }, tx('running')), ...boards] : []),
    card(tx('coords'), h('div', null, h('p', { class: 'sm pad' }, tx('coordsHelp')),
      d.coordinators.length ? h('ul', { class: 'list' }, d.coordinators.map((c) => h('li', null, h('div', { class: 'grow b' }, c.name),
        h('button', { class: 'btn sm', onclick: () => removeCoord(c.id) }, tx('remove'))))) : h('div', { class: 'empty' }, tx('none'))),
      { flush: true, acts: [h('button', { class: 'btn sm p', onclick: addCoord }, '+ ' + tx('add'))] }),
    card(tx('tree'), h('div', null,
      h('p', { class: 'sm pad' }, tx('treeHelp'), off ? ` · ${off} ${tx('notOn')}` : ''),
      h('div', { class: 'pad' }, search),
      h('div', { class: 'tw' }, h('table', { class: 't' },
        h('thead', null, h('tr', null, ...[tx('person'), tx('leader'), tx('backup'), tx('alerts'), tx('phone'), tx('mobile'), ''].map((x) => h('th', null, x)))),
        tbody))), { flush: true }),
    historyCard(d.events.filter((e) => e.status !== 'active'), async (id) => {
      const box = h('div', null, await boardView(id, hooks));
      sheet(d.events.find((e) => e.id === id)?.ref ?? '', [box], []);
    }),
  ].filter(Boolean) as Node[];
}
