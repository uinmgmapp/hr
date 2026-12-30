import QRCode from 'qrcode';
import './shared/fonts';
import './shared/styles.css';
import './app.css';
import { sb, whoami, errText, type Whoami, can } from './shared/supabase';
import { requireSession, ensureMfa, signOut, notice } from './shared/auth';
import { unitsView, unitsTitle } from './units';
import { sitesView, sitesTitle, syncCard } from './sites';
import { h, mount, toast, fmtDate, fmtDateTime } from './shared/ui';
import { t, lang } from './shared/i18n';
import { shell, card, field, sheet } from './shared/shell';
import { navGroups } from './shared/nav';
import { tx, type TKey } from './text';
import { pointsAdminView } from './points';
import { bcpAdminView } from './bcp';
/** Show a page that loads on its own (Points). */
function laterNode(pr: Promise<Node[]>): Node {
  const box = h('div', null, h('div', { class: 'empty' }, h('span', { class: 'spin sm', role: 'status', 'aria-label': '…' })));
  pr.then((n) => box.replaceChildren(...n), (e) => box.replaceChildren(h('div', { class: 'banner bad' }, errText(e))));
  return box;
}

// ---------- types ----------
type Emp = {
  id: string; employee_no: string | null; full_name: string; full_name_th: string | null; nickname: string | null; email: string | null; phone: string | null;
  unit_id: string | null; position: string | null; supervisor_id: string | null; status: string; joined_on: string | null; left_on: string | null;
  has_account: boolean; employment_type: string | null; probation_end: string | null; contract_end: string | null; site_id: string | null;
  photo_path: string | null; shift_id: string | null;
};
type Ref = { id: string; code: string; name: string };
type Acc = { employee_id: string; platform: string; role: string };
type LType = { code: string; name: string; name_th: string | null; sensitive: boolean; annual_days: number | null; active: boolean };
type LReq = { id: string; employee_id: string; employee_name: string; leave_type: string; start_date: string; end_date: string; part: string;
  days: number; reason: string | null; status: string; decided_at: string | null; decision_note: string | null; created_at: string };
type Task = { id: string; employee_id: string; employee_name: string; kind: 'join' | 'leave'; title: string; title_th: string | null; owner: string;
  due_on: string | null; done_at: string | null; done_by_name: string | null; note: string | null; sort: number };
type Tpl = { id: string; kind: 'join' | 'leave'; title: string; title_th: string | null; owner: string; days_offset: number; sort: number; active: boolean };
type CReq = { id: string; employee_id: string; employee_name: string; field: string; old_value: string | null; new_value: string; status: string; created_at: string };
type Hol = { day: string; name: string; name_th: string | null };
type Punch = { id: string; employee_id: string; employee_name: string; kind: 'in' | 'out'; site_id: string | null; site_name: string | null; method: string;
  inside_fence: boolean; device_time: string; offline: boolean; note: string | null; voided: boolean; void_reason: string | null;
  work_date: string | null; late_min: number | null; early_min: number | null };
type Shift = { id: string; code: string; name: string; name_th: string | null; start_time: string; end_time: string; grace_min: number; early_min: number; days: number[]; is_default: boolean; active: boolean; day_times?: Record<string, { start: string; end: string }> };
type Bal = { leave_type: string; name: string; name_th: string | null; allowance: number; used: number; pending: number; remaining: number };

const TABS = ['dashboard', 'work', 'people', 'units', 'sites', 'leave', 'lifecycle', 'requests', 'attendance', 'points', 'bcp', 'settings'] as const;
const SIDE: readonly string[] = ['dashboard', 'work'];
type Tab = typeof TABS[number];

const root = document.getElementById('app')!;
let me: Whoami;
/** The page in the address: Self/Team in the menu opens the overview, shown as #team (old #dashboard links still work). */
const hashKey = () => { const k = location.hash.slice(1); return k === 'team' ? 'dashboard' : k; };
let tab: Tab = (TABS as readonly string[]).includes(hashKey()) ? hashKey() as Tab : 'dashboard';
let emps: Emp[] = [], units: Ref[] = [], sites: Ref[] = [], access: Acc[] = [], types: LType[] = [], leaveReqs: LReq[] = [];
let tasks: Task[] = [], tpls: Tpl[] = [], creqs: CReq[] = [], hols: Hol[] = [], shifts: Shift[] = [];
let filt = { q: '', status: 'current', unit: '' };
let probDays = 119;
let bcpCoord = false;
let holYear = new Date().getFullYear();
let attDay = new Date().toISOString().slice(0, 10);

const today = () => new Date().toISOString().slice(0, 10);
const addDays = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const opt = (v: string, label: string, sel = false) => h('option', { value: v, selected: sel || undefined }, label);
const ename = (id: string | null) => emps.find((e) => e.id === id)?.full_name ?? '';
const uname = (id: string | null) => units.find((u) => u.id === id)?.name ?? '';
const typeName = (code: string) => { const x = types.find((y) => y.code === code); return x ? (lang === 'th' && x.name_th ? x.name_th : x.name) : code; };
const taskTitle = (x: { title: string; title_th: string | null }) => (lang === 'th' && x.title_th ? x.title_th : x.title);
const d = (iso: string | null) => (iso ? fmtDate(iso, lang) : '');
const kpi = (v: number, l: string, tone = '', go?: () => void) =>
  h(go ? 'button' : 'div', { class: `kpi ${tone}`, onclick: go }, h('div', { class: 'v' }, v), h('div', { class: 'l' }, l));
const leaving = (e: Emp) => e.status !== 'left' && Boolean(e.left_on);
const statusPill = (e: Emp) => e.status === 'left' ? h('span', { class: 'pill' }, tx('left'))
  : leaving(e) ? h('span', { class: 'pill amb' }, `${tx('leaving')} ${d(e.left_on)}`)
  : e.status === 'invited' ? h('span', { class: 'pill amb' }, tx('invited')) : h('span', { class: 'pill grn' }, tx('active'));
const goTab = (k: Tab) => { tab = k; history.replaceState(null, '', '#' + k); render(); };

async function rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await sb.rpc(fn, args);
  if (error) { toast(errText(error), 'err'); throw error; }
  return data as T;
}
/** Every HR change needs two-step sign-in; ask for it first. */
async function act<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> {
  if (!(await ensureMfa(root, render))) throw new Error('mfa');
  return rpc<T>(fn, args);
}

// ---------- loading ----------
async function start() {
  await requireSession(root);
  try { me = await whoami(); } catch (e) { notice(root, tx('title'), errText(e)); return; }
  if (!me.employee) { notice(root, tx('title'), t('notLinked'), h('button', { class: 'go', onclick: signOut }, t('signOut'))); return; }
  if (!me.access.admin && !me.access.hr) {
    notice(root, tx('title'), tx('noAccess'), h('a', { class: 'go', href: '../' }, t('home2'))); return;
  }
  await loadAll();
  // Search opens a person with #open=<id>
  const oid = /^#open=([0-9a-f-]{36})$/.exec(location.hash)?.[1];
  const oe = oid ? emps.find((e) => e.id === oid) : undefined;
  if (oid) { tab = 'people'; history.replaceState(null, '', '#people'); }
  render();
  if (oe) showPerson(oe);
}

async function loadAll() {
  const hs = await sb.rpc('hr_settings');
  if (!hs.error && hs.data) probDays = Number((hs.data as Record<string, unknown>)['hr.probation_days'] ?? 119) || 119;
  const bm = await sb.rpc('bcp_me');
  bcpCoord = !bm.error && !!(bm.data as { coord?: boolean } | null)?.coord;
  const [e, u, s, a, lt, lr, tk, tp, cr, hl, sf] = await Promise.all([
    sb.from('employees').select('*').order('full_name'),
    sb.from('units').select('id, code, name').order('name'),
    sb.from('sites').select('id, code, name').order('code'),
    sb.from('access').select('employee_id, platform, role'),
    sb.from('leave_types').select('*').order('code'),
    sb.from('leave_requests').select('*').order('created_at', { ascending: false }).limit(300),
    sb.from('lifecycle_tasks').select('*').order('sort'),
    sb.from('lifecycle_templates').select('*').order('kind').order('sort'),
    sb.from('change_requests').select('*').order('created_at', { ascending: false }).limit(200),
    sb.from('holidays').select('*').order('day'),
    sb.from('shifts').select('*').order('start_time'),
  ]);
  emps = (e.data ?? []) as Emp[]; units = (u.data ?? []) as Ref[]; sites = (s.data ?? []) as Ref[]; access = (a.data ?? []) as Acc[];
  types = (lt.data ?? []) as LType[]; leaveReqs = (lr.data ?? []) as LReq[]; tasks = (tk.data ?? []) as Task[]; tpls = (tp.data ?? []) as Tpl[];
  creqs = (cr.data ?? []) as CReq[]; hols = (hl.data ?? []) as Hol[]; shifts = (sf.data ?? []) as Shift[];
}
async function refresh() { await loadAll(); render(); }

// what waits on HR
const waitLeave = () => leaveReqs.filter((r) => r.status === 'pending' && r.employee_id !== me.employee!.id);
const waitChange = () => creqs.filter((r) => r.status === 'pending');
const openTasks = () => tasks.filter((x) => !x.done_at && emps.find((e) => e.id === x.employee_id)?.status !== 'left');
const lateTasks = () => openTasks().filter((x) => x.due_on && x.due_on < today());

// ---------- layout ----------
// what the person may do here (Admin > Users Management > Roles & rights)
const may = (r: string) => can(me, 'hr', r);
const TAB_RIGHTS: Partial<Record<Tab, string[]>> = {
  people: ['people.view'], units: ['units.edit', 'people.view'], sites: ['sites.edit', 'people.view'], leave: ['people.view', 'leave.setup'],
  lifecycle: ['lifecycle.run', 'lifecycle.edit'], requests: ['change.decide'], attendance: ['people.view', 'shift.edit'], points: ['points.view'],
  settings: ['settings', 'egrc.send'],
};
const tabOk = (k: Tab) => k === 'bcp' ? (may('bcp.admin') || bcpCoord) : (TAB_RIGHTS[k] ?? []).length === 0 || (TAB_RIGHTS[k] ?? []).some(may);

function render() {
  if (!tabOk(tab)) tab = 'dashboard';
  const waiting = waitLeave().length + waitChange().length + lateTasks().length;
  const acts: Node[] = [];
  if (tab === 'people' && may('people.edit')) acts.push(h('button', { class: 'btn p', onclick: () => editPerson() }, '+ ' + tx('add')));
  if (tab === 'attendance') acts.push(h('button', { class: 'btn', onclick: () => addPunch() }, '+ ' + tx('addPunch')));
  const view = shell({
    root, active: tab === 'dashboard' ? 'dash' : tab === 'work' ? 'work' : 'hr',
    brand: tx('title'), groups: navGroups(me, '../', { dash: { href: undefined, onclick: () => goTab('dashboard') },
      work: { href: undefined, onclick: () => goTab('work'), count: waiting || undefined } }),
    title: tab === 'units' ? unitsTitle() : tab === 'sites' ? sitesTitle() : tx(tab as never), crumb: tx('title'), user: me.employee?.email ?? '', acts, onLang: render, tab,
    tabs: TABS.filter((k) => !SIDE.includes(k) && tabOk(k)).map((k) => ({ key: k, label: k === 'units' ? unitsTitle() : k === 'sites' ? sitesTitle() : tx(k as never), onclick: () => goTab(k) })),
  });
  mount(view, tab === 'units' ? [...unitsView(root, async () => { await loadAll(); render(); })]
    : tab === 'sites' ? sitesView(root, emps, async () => { await loadAll(); render(); }) : tab === 'dashboard' ? dashboardView() : tab === 'work' ? workView() : tab === 'people' ? peopleView()
    : tab === 'leave' ? leaveView() : tab === 'lifecycle' ? lifecycleView() : tab === 'requests' ? requestsView() : tab === 'settings' ? settingsView() : tab === 'points' ? laterNode(pointsAdminView(root, types, render)) : tab === 'bcp' ? laterNode(bcpAdminView(root, !!me.access.admin || bcpCoord, render)) : attendanceView());
}

// ---------- dashboard ----------
function dashboardView() {
  const cur = emps.filter((e) => e.status !== 'left');
  const prob = cur.filter((e) => e.probation_end && e.probation_end >= today() && e.probation_end <= addDays(30));
  const contr = cur.filter((e) => e.contract_end && e.contract_end >= today() && e.contract_end <= addDays(60));
  const byUnit = new Map<string, number>();
  cur.filter((e) => e.status === 'active').forEach((e) => byUnit.set(uname(e.unit_id) || '—', (byUnit.get(uname(e.unit_id) || '—') ?? 0) + 1));
  return [
    h('div', { class: 'kpis' },
      kpi(cur.filter((e) => e.status === 'active').length, tx('activeN'), 'grn', () => { filt.status = 'active'; goTab('people'); }),
      kpi(cur.filter((e) => e.status === 'invited').length, tx('invitedN'), cur.some((e) => e.status === 'invited') ? 'amb' : '', () => { filt.status = 'invited'; goTab('people'); }),
      kpi(cur.filter(leaving).length, tx('leavingN'), cur.some(leaving) ? 'amb' : '', () => { filt.status = 'leaving'; goTab('people'); }),
      kpi(waitLeave().length, tx('waitingLeave'), waitLeave().length ? 'amb' : '', () => goTab('leave')),
      kpi(waitChange().length, tx('changeWaiting'), waitChange().length ? 'amb' : '', () => goTab('requests')),
      kpi(lateTasks().length, tx('overdue'), lateTasks().length ? 'red' : '', () => goTab('lifecycle'))),
    prob.length || contr.length ? card(null, h('ul', { class: 'list' },
      prob.map((e) => h('li', { class: 'r', onclick: () => showPerson(e) }, h('div', { class: 'grow' }, e.full_name), h('span', { class: 'pill amb' }, `${tx('probationEnd')} ${d(e.probation_end)}`))),
      contr.map((e) => h('li', { class: 'r', onclick: () => showPerson(e) }, h('div', { class: 'grow' }, e.full_name), h('span', { class: 'pill amb' }, `${tx('contractEnd')} ${d(e.contract_end)}`))))) : null,
    card(tx('headcount'), byUnit.size ? h('ul', { class: 'list' }, [...byUnit.entries()].sort((a, b) => b[1] - a[1]).map(([u, n]) =>
      h('li', null, h('div', { class: 'grow' }, u), h('b', null, n)))) : h('div', { class: 'empty' }, tx('nothing'))),
  ];
}

// ---------- my work: what waits on HR ----------
function workView() {
  const wl = waitLeave(), wc = waitChange(), lt = lateTasks();
  if (!wl.length && !wc.length && !lt.length) return h('div', { class: 'empty' }, tx('allClear'));
  return [
    wl.length ? card(`${tx('waitingLeave')} (${wl.length})`, leaveList(wl), { flush: true }) : null,
    wc.length ? card(`${tx('changeWaiting')} (${wc.length})`, changeList(wc), { flush: true }) : null,
    lt.length ? card(`${tx('overdue')} (${lt.length})`, taskList(lt, true), { flush: true }) : null,
  ];
}

// ---------- people ----------
function peopleView() {
  const q = filt.q.toLowerCase();
  const list = emps.filter((e) =>
    (!q || [e.full_name, e.full_name_th, e.nickname, e.email, e.employee_no, e.position].some((v) => v && v.toLowerCase().includes(q)))
    && (!filt.unit || e.unit_id === filt.unit)
    && (filt.status === '' || (filt.status === 'current' ? e.status !== 'left' : filt.status === 'leaving' ? leaving(e) : e.status === filt.status)));
  const search = h('input', { type: 'search', placeholder: tx('search'), value: filt.q });
  search.addEventListener('input', () => { filt.q = search.value; const pos = search.selectionStart; render(); const s2 = document.querySelector<HTMLInputElement>('.filters input'); s2?.focus(); s2?.setSelectionRange(pos, pos); });
  const st = h('select', { onchange: () => { filt.status = st.value; render(); } },
    [['current', `${tx('active')} + ${tx('invited')}`], ['active', tx('active')], ['invited', tx('invited')], ['leaving', tx('leaving')], ['left', tx('left')], ['', tx('allStatus')]]
      .map(([v, l]) => opt(v, l, filt.status === v)));
  const un = h('select', { onchange: () => { filt.unit = un.value; render(); } }, opt('', tx('allUnits'), !filt.unit), units.map((u) => opt(u.id, u.name, u.id === filt.unit)));
  return [
    h('div', { class: 'filters' }, search, st, un),
    card(`${tx('people')} (${list.length})`, list.length ? h('div', { class: 'tw' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, [tx('name'), tx('unit'), tx('position'), tx('empType'), tx('status')].map((x) => h('th', null, x)))),
      h('tbody', null, list.map((e) => h('tr', { class: 'r', onclick: () => showPerson(e) },
        h('td', null, h('div', null, e.full_name, e.nickname ? h('span', { class: 'mut' }, ` (${e.nickname})`) : null), h('div', { class: 'xs mut' }, [e.employee_no, e.email].filter(Boolean).join(' · '))),
        h('td', { class: 'sm' }, uname(e.unit_id)), h('td', { class: 'sm' }, e.position ?? ''),
        h('td', { class: 'sm' }, e.employment_type ? tx(e.employment_type as TKey) : ''),
        h('td', null, statusPill(e), e.status !== 'left' && !e.has_account ? [' ', h('span', { class: 'pill' }, tx('noAccount'))] : null, !e.email && e.status !== 'left' ? [' ', h('span', { class: 'pill' }, tx('noEmailPill'))] : null)))))) : h('div', { class: 'empty' }, tx('nothing')), { flush: true }),
  ];
}

function showPerson(e: Emp) {
  const row = (l: string, v: unknown) => (v === null || v === undefined || v === '' ? null : h('div', { class: 'fl' }, h('label', null, l), h('div', null, String(v))));
  const fieldRole = access.find((a) => a.employee_id === e.id && a.platform === 'field')?.role ?? '';
  const bal = h('div', null, h('div', { class: 'mut sm' }, '…'));
  const licBox = h('div', null, h('div', { class: 'mut sm' }, '…'));
  const mine = tasks.filter((x) => x.employee_id === e.id);
  const fsel = h('select', { disabled: e.status === 'left' || undefined, onchange: async () => {
    try { await act('hr_set_field_access', { p_employee: e.id, p_role: fsel.value || null }); toast(tx('saved')); await loadAll(); } catch { fsel.value = fieldRole; }
  } }, opt('', tx('noField'), !fieldRole), opt('worker', tx('worker'), fieldRole === 'worker'), opt('supervisor', tx('fsupervisor'), fieldRole === 'supervisor'));
  const photo = photoBlock(e);
  const { close } = sheet(e.full_name, [
    photo,
    h('div', { class: 'row' }, statusPill(e), h('span', { class: 'pill' }, e.has_account ? tx('hasAccount') : tx('noAccount')),
      e.employment_type ? h('span', { class: 'pill' }, tx(e.employment_type as TKey)) : null),
    h('div', { class: 'fg' },
      row(tx('empNo'), e.employee_no), row(tx('email'), e.email), row(tx('phone'), e.phone), row(tx('nameTh'), e.full_name_th), row(tx('nickname'), e.nickname),
      row(tx('unit'), uname(e.unit_id)), row(tx('position'), e.position), row(tx('supervisor'), ename(e.supervisor_id)),
      row(tx('site'), sites.find((s) => s.id === e.site_id)?.name), row(tx('joined'), d(e.joined_on)),
      row(tx('probationEnd'), d(e.probation_end)), row(tx('contractEnd'), d(e.contract_end)), row(tx('lastDay'), d(e.left_on))),
    h('div', { class: 'dsec' }, tx('fieldApp')), field(tx('fieldApp'), fsel, { help: tx('accessNote') }),
    field(tx('shift'), shiftSel(e)),
    h('div', { class: 'dsec' }, tx('balance')), bal,
    h('div', { class: 'dsec' }, tx('licTitle')), licBox,
    mine.length ? [h('div', { class: 'dsec' }, tx('checklist')), taskList(mine, false)] : null,
  ] as Node[], [
    e.email && e.status !== 'left' && !e.has_account ? h('button', { type: 'button', class: 'btn', onclick: () => inviteLink(e) }, tx('inviteLink')) : null,
    e.email && e.status !== 'left' && !e.has_account ? h('button', { type: 'button', class: 'btn', onclick: () => inviteEmail(e) }, tx('inviteEmail')) : null,
    // staff without email sign in with their employee ID: HR shows a one-time QR to set (or reset) the password
    !e.email && e.employee_no && e.status !== 'left' && may('people.invite') && e.id !== me.employee!.id
      ? h('button', { type: 'button', class: 'btn', onclick: () => { close(); void setupQr(e); } }, e.has_account ? tx('resetPw') : tx('setupQr')) : null,
    e.status === 'active' ? h('button', { type: 'button', class: 'btn', onclick: () => phoneCode(e) }, tx('phoneCode')) : null,
    h('button', { type: 'button', class: 'btn ghost', onclick: () => void phoneLog(e) }, tx('pcHistory')),
    e.status !== 'left' && !e.left_on ? h('button', { type: 'button', class: 'btn', onclick: () => { close(); offboard(e); } }, tx('offboard')) : null,
    e.status !== 'left' && e.left_on && e.id !== me.employee!.id ? h('button', { type: 'button', class: 'btn', onclick: async () => {
      if (!confirm(tx('markLeftAsk'))) return;
      try { await act('hr_mark_left', { p_employee: e.id }); close(); toast(tx('saved')); await refresh(); } catch { /* shown */ }
    } }, tx('markLeft')) : null,
    may('people.delete') && e.id !== me.employee!.id ? h('button', { type: 'button', class: 'btn d', onclick: () => { close(); deletePerson(e); } }, tx('delPerson')) : null,
    e.status !== 'left' ? h('button', { type: 'button', class: 'btn p', onclick: () => { close(); editPerson(e); } }, tx('edit')) : null,
  ] as Node[]);
  fillBalance(bal, e);
  fillLicences(licBox, e);
}

/** Delete a person who has no history (for example invited by mistake). Anyone with history is marked as left instead. */
async function deletePerson(e: Emp) {
  let chk: { ok: boolean; blockers: { label: string; n: number }[] };
  try { chk = await rpc('hr_employee_delete_check', { p_id: e.id }); } catch { return; }
  if (!chk.ok) {
    sheet(`${tx('delPerson')} · ${e.full_name}`, [
      h('div', { class: 'banner warn' }, tx('delHasHistory')),
      h('ul', { class: 'list' }, chk.blockers.map((b) => h('li', null, h('div', { class: 'grow' }, b.label), h('span', { class: 'mut sm' }, String(b.n))))),
      h('div', { class: 'mut sm' }, e.status === 'left' ? tx('delAlreadyLeft') : tx('delUseLeft')),
    ] as Node[], []);
    return;
  }
  const why = h('textarea', { rows: 2, required: true }) as HTMLTextAreaElement;
  const { close } = sheet(`${tx('delPerson')} · ${e.full_name}`, [
    h('div', { class: 'banner bad' }, tx('delWarn')),
    field(tx('delReason'), why, { full: true }),
  ] as Node[], [h('button', { type: 'submit', class: 'btn d' }, tx('delPerson'))], async () => {
    if (!why.value.trim()) { toast(tx('delReason'), 'err'); return; }
    try { await act('hr_employee_delete', { p_id: e.id, p_reason: why.value }); close(); toast(tx('delDone')); await refresh(); } catch { /* shown */ }
  });
}

/** Licences and certificates the Training platform keeps for this person. */
async function fillLicences(box: HTMLElement, e: Emp) {
  const { data, error } = await sb.from('trn_licences').select('id, name, name_th, issuer, expires_on, live_status').eq('employee_id', e.id).in('status', ['to_check', 'verified', 'rejected']).order('expires_on');
  if (error) { mount(box, h('div', { class: 'mut sm' }, errText(error))); return; }
  const rows = (data ?? []) as { name: string; name_th: string | null; issuer: string | null; expires_on: string | null; live_status: string }[];
  mount(box, rows.length ? h('ul', { class: 'list' }, rows.map((l) => h('li', null, h('div', { class: 'grow' }, h('div', null, lang === 'th' && l.name_th ? l.name_th : l.name),
    h('div', { class: 'xs mut' }, [l.issuer, l.expires_on ? `${tx('licExp')} ${d(l.expires_on)}` : tx('licNoExp')].filter(Boolean).join(' · '))),
    h('span', { class: `pill ${l.live_status === 'valid' ? 'grn' : ['expired', 'rejected'].includes(l.live_status) ? 'red' : 'amb'}` }, tx(('ls_' + l.live_status) as TKey))))) : h('div', { class: 'mut sm' }, tx('licNone')));
}

async function fillBalance(box: HTMLElement, e: Emp) {
  const yr = new Date().getFullYear();
  const { data, error } = await sb.rpc('leave_balance', { p_employee: e.id, p_year: yr });
  if (error) { mount(box, h('div', { class: 'mut sm' }, errText(error))); return; }
  const rows = (data ?? []) as Bal[];
  const own = new Set(((await sb.from('leave_allowances').select('leave_type').eq('employee_id', e.id).eq('year', yr)).data ?? []).map((x: { leave_type: string }) => x.leave_type));
  mount(box,
    h('div', { class: 'balrow head' }, h('span', null, tx('type')), h('span', null, tx('allowance')), h('span', null, tx('used')), h('span', null, tx('pending')), h('span', null, tx('remaining')), h('span', null, tx('setAllowance'))),
    rows.map((b) => {
      const inp = h('input', { type: 'number', step: '0.5', min: 0, placeholder: tx('blankDefault'), value: own.has(b.leave_type) ? String(b.allowance) : '' });
      inp.addEventListener('change', async () => {
        try { await act('hr_set_allowance', { p_employee: e.id, p_year: yr, p_type: b.leave_type, p_days: inp.value === '' ? null : Number(inp.value) }); toast(tx('saved')); fillBalance(box, e); } catch { /* shown */ }
      });
      return h('div', { class: 'balrow' }, h('span', null, lang === 'th' && b.name_th ? b.name_th : b.name), h('span', null, b.allowance), h('span', null, b.used),
        h('span', null, b.pending), h('b', null, b.remaining), e.status === 'left' ? h('span') : inp);
    }));
}

function editPerson(e?: Emp) {
  const pOpts = (sel?: string | null) => [opt('', tx('none'), !sel), ...emps.filter((x) => x.status !== 'left' && x.id !== e?.id).map((x) => opt(x.id, x.full_name, x.id === sel))];
  const f = {
    full_name: h('input', { value: e?.full_name ?? '', required: true }), full_name_th: h('input', { value: e?.full_name_th ?? '' }),
    nickname: h('input', { value: e?.nickname ?? '' }), email: h('input', { type: 'email', value: e?.email ?? '' }),
    phone: h('input', { type: 'tel', value: e?.phone ?? '' }), employee_no: h('input', { value: e?.employee_no ?? '' }),
    unit_id: h('select', null, opt('', tx('none'), !e?.unit_id), units.map((u) => opt(u.id, u.name, u.id === e?.unit_id))),
    site_id: h('select', null, opt('', tx('none'), !e?.site_id), sites.map((s) => opt(s.id, `${s.code} · ${s.name}`, s.id === e?.site_id))),
    position: h('input', { value: e?.position ?? '' }), supervisor_id: h('select', null, pOpts(e?.supervisor_id)),
    employment_type: h('select', null, opt('', '—', !e?.employment_type), ['permanent', 'probation', 'contract', 'intern', 'temporary'].map((x) => opt(x, tx(x as TKey), x === e?.employment_type))),
    joined_on: h('input', { type: 'date', value: e?.joined_on ?? '' }), probation_end: h('input', { type: 'date', value: e?.probation_end ?? '' }),
    contract_end: h('input', { type: 'date', value: e?.contract_end ?? '' }),
  };
  // Probation ends = Start date + the probation length in HR > Settings (119 days by default, counting the start day).
  // Fill only once the start date has a full year, so a half-typed year (like 0002) never fills a wrong date.
  let auto = false;
  const fillProbation = () => {
    const v = f.joined_on.value, y = Number(v.slice(0, 4));
    if (!v || y < 1950 || y > 2200) return;
    if (f.probation_end.value && !auto) return;
    if (!(f.employment_type.value === 'probation' || !e || auto)) return;
    const dt = new Date(v + 'T00:00:00Z'); dt.setUTCDate(dt.getUTCDate() + probDays - 1);
    f.probation_end.value = dt.toISOString().slice(0, 10); auto = true;
  };
  f.joined_on.addEventListener('change', fillProbation); f.joined_on.addEventListener('blur', fillProbation);
  f.employment_type.addEventListener('change', fillProbation);
  f.probation_end.addEventListener('input', () => { auto = false; });
  const { close } = sheet(e ? `${tx('edit')} · ${e.full_name}` : tx('add'), [
    h('div', { class: 'mut sm' }, tx('mfa')),
    h('div', { class: 'fg' },
      field(tx('name'), f.full_name), field(tx('nameTh'), f.full_name_th), field(tx('nickname'), f.nickname), field(tx('email'), f.email, { help: tx('emailHelp') }),
      field(tx('phone'), f.phone), field(tx('empNo'), f.employee_no), field(tx('unit'), f.unit_id), field(tx('position'), f.position),
      field(tx('supervisor'), f.supervisor_id), field(tx('site'), f.site_id), field(tx('empType'), f.employment_type), field(tx('joined'), f.joined_on),
      field(tx('probationEnd'), f.probation_end), field(tx('contractEnd'), f.contract_end)),
  ], [h('button', { type: 'submit', class: 'btn p' }, tx('save'))], async () => {
    const p: Record<string, unknown> = { id: e?.id ?? null };
    for (const [k, el] of Object.entries(f)) p[k] = (el as HTMLInputElement).value.trim();
    try {
      const r = await act<Emp>('hr_save_employee', { p });
      close(); toast(tx('saved')); await loadAll();
      const fresh = emps.find((x) => x.id === r.id);
      render(); if (fresh) showPerson(fresh);
    } catch { /* shown */ }
  });
}

function shiftLabel(x: Shift) { return `${x.code} · ${lang === 'th' && x.name_th ? x.name_th : x.name}`; }
const dayShort = (d: number) => new Date(Date.UTC(2024, 0, d)).toLocaleDateString(lang === 'th' ? 'th-TH' : 'en-GB', { weekday: 'short' });
/** Times per day, with days of the same times grouped: "Mon–Fri 08:30–17:30 · Sat 08:30–12:00". */
function shiftTimes(x: Shift) {
  const dt = x.day_times && Object.keys(x.day_times).length ? x.day_times
    : Object.fromEntries(x.days.map((d) => [String(d), { start: x.start_time.slice(0, 5), end: x.end_time.slice(0, 5) }]));
  const parts: string[] = []; let run: number[] = []; let key = '';
  const flush = () => { if (run.length) parts.push(`${dayShort(run[0])}${run.length > 1 ? '–' + dayShort(run[run.length - 1]) : ''} ${key}`); run = []; };
  for (let d = 1; d <= 7; d++) {
    const v = dt[String(d)]; const k = v ? `${v.start}–${v.end}` : '';
    if (!v || k !== key || (run.length && run[run.length - 1] !== d - 1)) flush();
    if (v) { key = k; run.push(d); }
  }
  flush();
  return parts.join(' · ');
}
function shiftSel(e: Emp) {
  const def = shifts.find((x) => x.is_default && x.active);
  const sel = h('select', { disabled: e.status === 'left' || undefined, onchange: async () => {
    try { await act('hr_set_shift', { p_employee: e.id, p_shift: sel.value || null }); e.shift_id = sel.value || null; toast(tx('saved')); await loadAll(); } catch { sel.value = e.shift_id ?? ''; }
  } }, opt('', def ? `${tx('defaultShift')} (${def.code})` : tx('none'), !e.shift_id), shifts.filter((x) => x.active || x.id === e.shift_id).map((x) => opt(x.id, `${shiftLabel(x)} · ${shiftTimes(x)}`, x.id === e.shift_id)));
  return sel;
}

// ---------- staff photo (for the ID card) ----------
function photoBlock(e: Emp) {
  const box = h('div', { class: 'photo' });
  const file = h('input', { type: 'file', accept: 'image/*', class: 'print-only' });
  const draw = async () => {
    let img: Node = h('div', { class: 'ph0' }, e.full_name.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase());
    if (e.photo_path) {
      const { data } = await sb.storage.from('staff-photos').download(e.photo_path);
      if (data) img = h('img', { src: URL.createObjectURL(data), alt: e.full_name });
    }
    mount(box, img, h('div', null,
      h('div', { class: 'sm b' }, tx('photo')), h('div', { class: 'xs mut' }, tx('photoHelp')),
      e.status === 'left' ? null : h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn sm', onclick: () => file.click() }, e.photo_path ? tx('photoChange') : tx('photoAdd')),
        e.photo_path ? h('button', { type: 'button', class: 'btn sm ghost', onclick: async () => {
          if (!(await ensureMfa(root, render))) return;
          await sb.storage.from('staff-photos').remove([e.photo_path!]);
          try { await act('hr_set_photo', { p_employee: e.id, p_path: null }); e.photo_path = null; toast(tx('saved')); draw(); await loadAll(); } catch { /* shown */ }
        } }, tx('remove')) : null)), file);
  };
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (!f) return;
    if (!(await ensureMfa(root, render))) return;
    try {
      const blob = await toJpeg(f);
      const path = `${e.id}.jpg`;
      const { error } = await sb.storage.from('staff-photos').upload(path, blob, { upsert: true, contentType: 'image/jpeg' });
      if (error) { toast(errText(error), 'err'); return; }
      await act('hr_set_photo', { p_employee: e.id, p_path: path });
      e.photo_path = path; toast(tx('saved')); draw(); await loadAll();
    } catch (err) { if ((err as Error)?.message !== 'mfa') toast(errText(err), 'err'); }
  });
  draw();
  return box;
}

/** Crops to a 3:4 portrait and shrinks to 600 x 800 JPEG, so photos stay small. */
async function toJpeg(f: File): Promise<Blob> {
  const bmp = await createImageBitmap(f);
  const want = 3 / 4, W = 600, H = 800;
  let sw = bmp.width, sh = bmp.height;
  if (sw / sh > want) sw = sh * want; else sh = sw / want;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  c.getContext('2d')!.drawImage(bmp, (bmp.width - sw) / 2, (bmp.height - sh) / 2, sw, sh, 0, 0, W, H);
  return new Promise((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error('Could not read the picture.'))), 'image/jpeg', 0.85));
}

// ---------- invites ----------
async function setupQr(e: Emp) {
  if (!(await ensureMfa(root, render))) return;
  const { data, error } = await sb.functions.invoke('staff-auth', { body: { mode: 'setup', employee: e.id } });
  const err = error ? await fnError(error) : (data as { error?: string })?.error;
  if (err) { toast(err, 'err'); return; }
  const r = data as { token: string; kind: string; expires_at: string };
  const url = `${location.origin}/field/#setup=${r.token}`;
  const qr = h('div', { class: 'qrbox' });
  qr.innerHTML = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  const { close } = sheet(`${tx('setupFor')} ${e.full_name}`, [
    h('ol', { class: 'steps' },
      h('li', null, tx('setupS1'), qr),
      h('li', null, tx('setupS2').replace('{id}', e.employee_no ?? '')),
      h('li', null, tx('setupS3'))),
    h('p', { class: 'xs mut' }, tx('setupHelp')),
  ], [h('button', { type: 'button', class: 'btn p', onclick: async () => { close(); await loadAll(); render(); const f = emps.find((x) => x.id === e.id); void phoneCode(f ?? e); } }, tx('setupNext'))]);
  void loadAll();
}

async function inviteLink(e: Emp) {
  if (!(await ensureMfa(root, render))) return;
  const { data, error } = await sb.functions.invoke('core-invite', { body: { email: e.email, mode: 'link' } });
  const err = error ? await fnError(error) : (data as { error?: string })?.error;
  if (err) { toast(err, 'err'); return; }
  const link = (data as { link: string }).link;
  const box = h('textarea', { class: 'linkbox', rows: 4, readonly: true }, link);
  const { close } = sheet(`${tx('linkFor')} ${e.full_name}`, [h('div', { class: 'banner warn' }, tx('linkHelp')), box], [
    h('button', { type: 'button', class: 'btn', onclick: () => close() }, tx('close')),
    h('button', { type: 'button', class: 'btn p', onclick: async () => {
      try { await navigator.clipboard.writeText(link); toast(tx('copied')); } catch { box.select(); document.execCommand('copy'); toast(tx('copied')); }
    } }, tx('copy')),
  ]);
  box.select();
}

async function inviteEmail(e: Emp) {
  if (!(await ensureMfa(root, render))) return;
  const { data, error } = await sb.functions.invoke('core-invite', { body: { email: e.email } });
  const err = error ? await fnError(error) : (data as { error?: string })?.error;
  if (err) { toast(err, 'err'); return; }
  toast(tx('inviteSent') + ' ' + tx('emailNotSet'));
}

async function fnError(error: unknown): Promise<string> {
  const ctx = (error as { context?: Response }).context;
  try { const j = await ctx?.json(); if (j?.error) return String(j.error); } catch { /* not json */ }
  return errText(error);
}

async function phoneCode(e: Emp) {
  try {
    const r = await act<{ code: string; expires_at: string }>('activation_code_new', { p_employee: e.id });
    // First field app setup: QR code to open the field app, the steps, then the code. Every code is logged.
    const url = location.origin + '/field/';
    const qr = h('div', { class: 'qrbox' });
    qr.innerHTML = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    sheet(`${tx('codeFor')} ${e.full_name}`, [
      h('ol', { class: 'steps' },
        h('li', null, tx('pcS1'), qr, h('div', { class: 'xs mut mono' }, url)), h('li', null, tx('pcS2')), h('li', null, tx('pcS3')),
        h('li', null, tx('pcS4'), h('div', { class: 'code6' }, r.code))),
      h('div', { class: 'mut sm' }, tx('codeHelp')), h('p', { class: 'xs mut' }, tx('pcLogged'))], []);
  } catch { /* shown */ }
}

type PLog = { issued_at: string; issued_as: string; issued_by: string | null; used_at: string | null; device: string | null; outcome: string | null; note: string | null };
async function phoneLog(e: Emp) {
  const { data, error } = await sb.rpc('phone_code_log', { p_employee: e.id });
  if (error) { toast(errText(error), 'err'); return; }
  const list = (data ?? []) as PLog[];
  const as = (k: string) => k === 'hr' ? tx('pcAsHr') : k === 'admin' ? tx('pcAsAdmin') : k === 'supervisor' ? tx('pcAsSup') : tx('pcAsSelf');
  sheet(`${tx('pcHistory')} · ${e.full_name}`, [list.length ? h('ul', { class: 'list' }, list.map((l) => h('li', null,
    h('div', { class: 'grow' }, h('div', null, `${fmtDateTime(l.issued_at, lang)} · ${l.issued_by ?? '—'} (${as(l.issued_as)})`),
      h('div', { class: 'xs mut' }, l.used_at ? `${l.device ?? '—'} · ${fmtDateTime(l.used_at, lang)}${l.note ? ' · ' + l.note : ''}` : '')),
    h('span', { class: `pill ${l.outcome === 'activated' ? 'grn' : l.outcome === 'refused' ? 'red' : ''}` },
      l.outcome === 'activated' ? tx('pcActivated') : l.outcome === 'refused' ? tx('pcRefused') : tx('pcUnused'))))) : h('div', { class: 'empty' }, tx('pcNone'))], []);
}

// ---------- leaving ----------
function offboard(e: Emp) {
  const day = h('input', { type: 'date', required: true, value: e.left_on ?? '' });
  const { close } = sheet(`${tx('offboard')} · ${e.full_name}`, [h('div', { class: 'mut sm' }, tx('mfa')), field(tx('lastDay'), day)],
    [h('button', { type: 'submit', class: 'btn p' }, tx('offboard'))], async () => {
      try {
        const r = await act<{ assets_held: number }>('hr_offboard', { p_employee: e.id, p_last_day: day.value });
        close(); toast(r.assets_held ? `${tx('saved')}. ${r.assets_held} ${tx('assetsHeld')}` : tx('saved')); await refresh();
      } catch { /* shown */ }
    });
}

// ---------- leave ----------
function leaveList(list: LReq[]) {
  return h('ul', { class: 'list' }, list.map((r) => h('li', null,
    h('div', { class: 'grow' },
      h('div', null, h('b', null, r.employee_name), ` · ${typeName(r.leave_type)} · ${r.days} ${tx('days')}`),
      h('div', { class: 'xs mut' }, [`${d(r.start_date)}${r.end_date !== r.start_date ? ' – ' + d(r.end_date) : ''}`, r.part !== 'full' ? r.part : null,
        types.find((x) => x.code === r.leave_type)?.sensitive ? null : r.reason].filter(Boolean).join(' · '))),
    r.status === 'pending' ? [
      h('button', { class: 'btn sm', onclick: () => decide(r, 'rejected') }, tx('reject')),
      h('button', { class: 'btn sm p', onclick: () => decide(r, 'approved') }, tx('approve'))]
      : h('span', { class: `pill ${r.status === 'approved' ? 'grn' : r.status === 'rejected' ? 'red' : ''}` }, tx(r.status as TKey) ?? r.status))));
}

function decide(r: LReq, decision: 'approved' | 'rejected') {
  const note = h('textarea', { rows: 2 });
  const { close } = sheet(`${tx(decision === 'approved' ? 'approve' : 'reject')} · ${r.employee_name}`, [field(tx('note'), note, { full: true })],
    [h('button', { type: 'submit', class: 'btn p' }, tx(decision === 'approved' ? 'approve' : 'reject'))], async () => {
      try { await act('decide_leave', { p_id: r.id, p_decision: decision, p_note: note.value.trim() || null }); close(); toast(tx('saved')); await refresh(); } catch { /* shown */ }
    });
}

function leaveView() {
  const wl = waitLeave();
  const recent = leaveReqs.filter((r) => r.status !== 'pending').slice(0, 30);
  const yearHols = hols.filter((x) => x.day.startsWith(String(holYear)));
  return [
    card(`${tx('waitingLeave')} (${wl.length})`, wl.length ? leaveList(wl) : h('div', { class: 'empty' }, tx('nothing')), { flush: true }),
    card(tx('leaveTypes'), h('div', { class: 'tw' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, [tx('code'), tx('name'), tx('daysYear'), tx('sensitive'), tx('inUse')].map((x) => h('th', null, x)))),
      h('tbody', null, types.map((x) => h('tr', { class: 'r', onclick: () => editType(x) },
        h('td', null, h('span', { class: 'ref' }, x.code)), h('td', null, lang === 'th' && x.name_th ? x.name_th : x.name),
        h('td', null, x.annual_days ?? '—'), h('td', null, x.sensitive ? tx('yes') : tx('no')), h('td', null, x.active ? tx('yes') : tx('no'))))))),
      { flush: true, acts: [h('button', { class: 'btn sm', onclick: () => editType() }, '+ ' + tx('addType'))] }),
    card(`${tx('holidays')} ${holYear}`, [
      h('div', { class: 'mut sm' }, tx('holidayHelp')),
      yearHols.length ? h('ul', { class: 'list' }, yearHols.map((x) => h('li', null,
        h('div', { class: 'grow' }, h('b', null, d(x.day)), ' · ', lang === 'th' && x.name_th ? x.name_th : x.name),
        h('button', { class: 'btn sm ghost', onclick: async () => { try { await act('hr_save_holiday', { p_day: x.day, p_name: x.name, p_name_th: x.name_th, p_delete: true }); await refresh(); } catch { /* shown */ } } }, tx('remove'))))) : h('div', { class: 'empty' }, tx('nothing')),
    ], { acts: [
      h('button', { class: 'btn sm', onclick: () => { holYear--; render(); } }, '‹'), h('button', { class: 'btn sm', onclick: () => { holYear++; render(); } }, '›'),
      h('button', { class: 'btn sm', onclick: () => addHoliday() }, '+ ' + tx('addHoliday'))] }),
    recent.length ? card(tx('decided'), leaveList(recent), { flush: true }) : null,
  ];
}

function editType(x?: LType) {
  const f = {
    code: h('input', { value: x?.code ?? '', required: true, pattern: '[a-z][a-z0-9_]{1,20}', readonly: x ? true : undefined }),
    name: h('input', { value: x?.name ?? '', required: true }), name_th: h('input', { value: x?.name_th ?? '' }),
    annual_days: h('input', { type: 'number', step: '0.5', min: 0, value: x?.annual_days ?? '' }),
    sensitive: h('select', null, opt('false', tx('no'), !x?.sensitive), opt('true', tx('yes'), Boolean(x?.sensitive))),
    active: h('select', null, opt('true', tx('yes'), x?.active !== false), opt('false', tx('no'), x?.active === false)),
  };
  const { close } = sheet(x ? `${tx('edit')} · ${x.name}` : tx('addType'), [h('div', { class: 'fg' },
    field(tx('code'), f.code), field(tx('name'), f.name), field(tx('nameTh'), f.name_th), field(tx('daysYear'), f.annual_days),
    field(tx('sensitive'), f.sensitive), field(tx('inUse'), f.active))], [h('button', { type: 'submit', class: 'btn p' }, tx('save'))], async () => {
    const p = Object.fromEntries(Object.entries(f).map(([k, el]) => [k, (el as HTMLInputElement).value.trim()]));
    try { await act('hr_save_leave_type', { p }); close(); toast(tx('saved')); await refresh(); } catch { /* shown */ }
  });
}

function addHoliday() {
  const day = h('input', { type: 'date', required: true }), name = h('input', { required: true }), nameTh = h('input');
  const { close } = sheet(tx('addHoliday'), [h('div', { class: 'fg' }, field(tx('date'), day), field(tx('name'), name), field(tx('nameTh'), nameTh))],
    [h('button', { type: 'submit', class: 'btn p' }, tx('save'))], async () => {
      try { await act('hr_save_holiday', { p_day: day.value, p_name: name.value, p_name_th: nameTh.value || null }); close(); toast(tx('saved')); await refresh(); } catch { /* shown */ }
    });
}

// ---------- joining and leaving ----------
function taskList(list: Task[], withName: boolean) {
  return h('div', null, list.map((x) => {
    const cb = h('input', { type: 'checkbox', checked: Boolean(x.done_at) || undefined });
    cb.addEventListener('change', async () => {
      try { await act('hr_task_done', { p_id: x.id, p_done: cb.checked }); await refresh(); } catch { cb.checked = !cb.checked; }
    });
    const late = !x.done_at && x.due_on && x.due_on < today();
    return h('div', { class: `task ${x.done_at ? 'done' : ''}` }, cb,
      h('div', { class: 'tt2' },
        h('div', null, withName ? h('b', null, x.employee_name + ' · ') : null, taskTitle(x)),
        h('div', { class: 'xs mut' }, [tx(('o_' + x.owner) as TKey), x.kind === 'join' ? tx('joinList') : tx('leaveList'),
          x.due_on ? `${tx('due')} ${d(x.due_on)}` : null, x.done_at ? `${tx('done')} ${fmtDateTime(x.done_at, lang)} · ${x.done_by_name ?? ''}` : null, x.note].filter(Boolean).join(' · '))),
      late ? h('span', { class: 'pill red' }, tx('overdue')) : null);
  }));
}

function lifecycleView() {
  const open = openTasks();
  const byPerson = new Map<string, Task[]>();
  open.forEach((x) => byPerson.set(x.employee_id, [...(byPerson.get(x.employee_id) ?? []), x]));
  return [
    byPerson.size ? [...byPerson.entries()].map(([id, list]) => {
      const e = emps.find((x) => x.id === id);
      return card(`${list[0].employee_name} · ${list[0].kind === 'join' ? tx('joinList') : tx('leaveList')} (${list.length})`, taskList(list, false),
        { acts: e ? [h('button', { class: 'btn sm', onclick: () => showPerson(e) }, tx('openPerson'))] : [] });
    }) : card(tx('openTasks'), h('div', { class: 'empty' }, tx('nothing'))),
    card(tx('templates'), ['join', 'leave'].flatMap((k) => [
      h('div', { class: 'dsec' }, k === 'join' ? tx('joinList') : tx('leaveList')),
      h('ul', { class: 'list' }, tpls.filter((x) => x.kind === k).map((x) => h('li', { class: 'r', onclick: () => editTpl(x) },
        h('div', { class: 'grow' }, h('div', { class: x.active ? '' : 'mut' }, taskTitle(x)),
          h('div', { class: 'xs mut' }, `${tx(('o_' + x.owner) as TKey)} · ${x.days_offset >= 0 ? '+' : ''}${x.days_offset} ${tx('days')}`))))),
    ]), { acts: [h('button', { class: 'btn sm', onclick: () => editTpl() }, '+ ' + tx('addTemplate'))] }),
  ];
}

function editTpl(x?: Tpl) {
  const f = {
    kind: h('select', null, opt('join', tx('joinList'), x?.kind !== 'leave'), opt('leave', tx('leaveList'), x?.kind === 'leave')),
    title: h('input', { value: x?.title ?? '', required: true }), title_th: h('input', { value: x?.title_th ?? '' }),
    owner: h('select', null, ['hr', 'it', 'ga', 'supervisor', 'employee'].map((o) => opt(o, tx(('o_' + o) as TKey), o === (x?.owner ?? 'hr')))),
    days_offset: h('input', { type: 'number', value: x?.days_offset ?? 0 }), sort: h('input', { type: 'number', value: x?.sort ?? 100 }),
    active: h('select', null, opt('true', tx('yes'), x?.active !== false), opt('false', tx('no'), x?.active === false)),
  };
  const { close } = sheet(x ? tx('edit') : tx('addTemplate'), [h('div', { class: 'fg' },
    field(tx('kind'), f.kind), field(tx('owner'), f.owner), field(tx('step'), f.title), field(tx('titleTh'), f.title_th),
    field(tx('dayOffset'), f.days_offset), field(tx('order'), f.sort), field(tx('inUse'), f.active))], [
    x ? h('button', { type: 'button', class: 'btn', onclick: async () => { try { await act('hr_save_template', { p: { id: x.id, delete: true } }); close(); await refresh(); } catch { /* shown */ } } }, tx('remove')) : null,
    h('button', { type: 'submit', class: 'btn p' }, tx('save'))] as Node[], async () => {
    const p: Record<string, unknown> = { id: x?.id ?? null };
    for (const [k, el] of Object.entries(f)) p[k] = (el as HTMLInputElement).value.trim();
    try { await act('hr_save_template', { p }); close(); toast(tx('saved')); await refresh(); } catch { /* shown */ }
  });
}

// ---------- change requests ----------
function changeList(list: CReq[]) {
  return h('ul', { class: 'list' }, list.map((r) => h('li', null,
    h('div', { class: 'grow' }, h('div', null, h('b', null, r.employee_name), ` · ${tx(('f_' + r.field) as TKey)}`),
      h('div', { class: 'xs mut' }, `${tx('oldValue')}: ${r.old_value ?? '—'} → ${tx('newValue')}: ${r.new_value || '—'} · ${fmtDateTime(r.created_at, lang)}`)),
    r.status === 'pending' ? [
      h('button', { class: 'btn sm', onclick: async () => { try { await act('hr_decide_change', { p_id: r.id, p_approve: false }); await refresh(); } catch { /* shown */ } } }, tx('reject')),
      h('button', { class: 'btn sm p', onclick: async () => { try { await act('hr_decide_change', { p_id: r.id, p_approve: true }); toast(tx('saved')); await refresh(); } catch { /* shown */ } } }, tx('approve'))]
      : h('span', { class: `pill ${r.status === 'approved' ? 'grn' : r.status === 'rejected' ? 'red' : ''}` }, tx(r.status as TKey) ?? r.status))));
}

function requestsView() {
  const wc = waitChange(), done = creqs.filter((r) => r.status !== 'pending').slice(0, 30);
  return [
    card(`${tx('changeWaiting')} (${wc.length})`, wc.length ? changeList(wc) : h('div', { class: 'empty' }, tx('nothing')), { flush: true }),
    done.length ? card(tx('decided'), changeList(done), { flush: true }) : null,
  ];
}

// ---------- attendance ----------
function attendanceView() {
  const box = h('div', null, h('div', { class: 'empty' }, h('span', { class: 'spin sm', role: 'status', 'aria-label': '…' })));
  const day = h('input', { type: 'date', value: attDay, onchange: () => { attDay = day.value; render(); } });
  (async () => {
    const from = new Date(attDay + 'T00:00:00'), to = new Date(from.getTime() + 864e5);
    const { data, error } = await sb.from('punches').select('*').gte('device_time', from.toISOString()).lt('device_time', to.toISOString()).order('device_time');
    if (error) { mount(box, h('div', { class: 'empty' }, errText(error))); return; }
    const list = (data ?? []) as Punch[];
    mount(box, card(`${tx('attendance')} · ${d(attDay)} (${list.length})`, list.length ? h('div', { class: 'tw' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, [tx('name'), tx('time'), '', tx('site'), tx('fence'), tx('lateEarly'), ''].map((x) => h('th', null, x)))),
      h('tbody', null, list.map((p) => h('tr', { class: p.voided ? 'mut' : '' },
        h('td', null, p.employee_name, p.note ? h('div', { class: 'xs mut' }, p.note) : null),
        h('td', null, new Date(p.device_time).toLocaleTimeString(lang === 'th' ? 'th-TH' : 'en-GB', { hour: '2-digit', minute: '2-digit' })),
        h('td', null, h('span', { class: `pill ${p.kind === 'in' ? 'grn' : ''}` }, p.kind === 'in' ? tx('clockIn') : tx('clockOut'))),
        h('td', { class: 'sm' }, p.site_name ?? ''), h('td', null, p.method === 'none' ? '—' : p.inside_fence ? tx('yes') : h('span', { class: 'pill amb' }, tx('no'))),
        h('td', null, p.late_min ? h('span', { class: 'pill amb' }, `${tx('late')} ${p.late_min}′`) : p.early_min ? h('span', { class: 'pill amb' }, `${tx('early')} ${p.early_min}′`) : ''),
        h('td', null, p.voided ? h('span', { class: 'pill' }, `${tx('voided')}: ${p.void_reason ?? ''}`)
          : p.employee_id === me.employee!.id ? null : h('button', { class: 'btn sm ghost', onclick: () => voidPunch(p) }, tx('voidEntry')))))))) : h('div', { class: 'empty' }, tx('nothing')), { flush: true }));
  })();
  return [h('div', { class: 'filters' }, day), box, shiftsCard()];
}

function shiftsCard() {
  return card(tx('shifts'), [
    h('div', { class: 'mut sm' }, tx('shiftsHelp')),
    shifts.length ? h('ul', { class: 'list' }, shifts.map((x) => h('li', { class: 'r', onclick: () => editShift(x) },
      h('div', { class: 'grow' }, h('div', { class: x.active ? '' : 'mut' }, shiftLabel(x), x.is_default ? [' ', h('span', { class: 'pill grn' }, tx('defaultShift'))] : null),
        h('div', { class: 'xs mut' }, `${shiftTimes(x)} · ${tx('grace')} ${x.grace_min}′ · ${emps.filter((e) => e.shift_id === x.id && e.status !== 'left').length} ${tx('people').toLowerCase()}`))))) : h('div', { class: 'empty' }, tx('nothing')),
  ], { acts: [h('button', { class: 'btn sm', onclick: () => editShift() }, '+ ' + tx('addShift'))] });
}

function editShift(x?: Shift) {
  const f = {
    code: h('input', { value: x?.code ?? '', required: true, pattern: '[A-Za-z0-9_\\-]{1,12}', autocapitalize: 'characters' }),
    name: h('input', { value: x?.name ?? '', required: true }), name_th: h('input', { value: x?.name_th ?? '' }),
    grace_min: h('input', { type: 'number', min: 0, max: 240, value: x?.grace_min ?? 15 }),
    early_min: h('input', { type: 'number', min: 0, max: 240, value: x?.early_min ?? 0 }),
    is_default: h('select', null, opt('false', tx('no'), !x?.is_default), opt('true', tx('yes'), Boolean(x?.is_default))),
    active: h('select', null, opt('true', tx('yes'), x?.active !== false), opt('false', tx('no'), x?.active === false)),
  };
  // one row per day: work that day or not, and that day's start and end (e.g. a half day on Saturday)
  const dt0 = x?.day_times && Object.keys(x.day_times).length ? x.day_times
    : Object.fromEntries((x?.days ?? [1, 2, 3, 4, 5]).map((d) => [String(d), { start: x?.start_time?.slice(0, 5) ?? '08:30', end: x?.end_time?.slice(0, 5) ?? '17:30' }]));
  const rows = [1, 2, 3, 4, 5, 6, 7].map((d) => {
    const v = dt0[String(d)];
    const on = h('input', { type: 'checkbox', checked: Boolean(v) || undefined }) as HTMLInputElement;
    const st = h('input', { type: 'time', value: v?.start ?? '08:30' }) as HTMLInputElement, en = h('input', { type: 'time', value: v?.end ?? (d === 6 ? '12:00' : '17:30') }) as HTMLInputElement;
    const sync = () => { st.disabled = en.disabled = !on.checked; };
    on.addEventListener('change', sync); sync();
    return { d, on, st, en, el: h('div', { class: 'dayrow' }, h('label', { class: 'chkline' }, on, ' ', dayShort(d)), st, h('span', { class: 'mut' }, '–'), en) };
  });
  const copyMon = h('button', { type: 'button', class: 'btn sm ghost', onclick: () => {
    const m = rows[0]; rows.slice(1).forEach((r) => { if (r.on.checked && r.d <= 5) { r.st.value = m.st.value; r.en.value = m.en.value; } });
  } }, tx('copyMon'));
  const { close } = sheet(x ? `${tx('edit')} · ${x.code}` : tx('addShift'), [
    h('div', { class: 'mut sm' }, tx('shiftsHelp')),
    h('div', { class: 'fg' }, field(tx('code'), f.code), field(tx('defaultShift'), f.is_default, { help: tx('defaultHelp') }),
      field(tx('name'), f.name), field(tx('nameTh'), f.name_th),
      field(tx('grace'), f.grace_min, { help: tx('graceHelp') }), field(tx('earlyTol'), f.early_min), field(tx('inUse'), f.active)),
    h('div', { class: 'dsec' }, tx('workDays')), h('div', { class: 'dayrows' }, rows.map((r) => r.el)), copyMon,
    h('div', { class: 'mut sm' }, tx('dayTimesHelp')),
  ], [
    x ? h('button', { type: 'button', class: 'btn', onclick: async () => { try { await act('hr_save_shift', { p: { id: x.id, delete: true } }); close(); await refresh(); } catch { /* shown */ } } }, tx('remove')) : null,
    h('button', { type: 'submit', class: 'btn p' }, tx('save'))] as Node[], async () => {
    const p: Record<string, unknown> = { id: x?.id ?? null };
    for (const [k, el] of Object.entries(f)) p[k] = (el as HTMLInputElement).value.trim();
    p.day_times = Object.fromEntries(rows.filter((r) => r.on.checked).map((r) => [String(r.d), { start: r.st.value, end: r.en.value }]));
    try { await act('hr_save_shift', { p }); close(); toast(tx('saved')); await refresh(); } catch { /* shown */ }
  });
}

function voidPunch(p: Punch) {
  const why = h('textarea', { rows: 2, required: true });
  const { close } = sheet(`${tx('voidEntry')} · ${p.employee_name}`, [field(tx('voidReason'), why, { full: true })],
    [h('button', { type: 'submit', class: 'btn p' }, tx('voidEntry'))], async () => {
      try { await act('void_punch', { p_id: p.id, p_reason: why.value }); close(); toast(tx('saved')); render(); } catch { /* shown */ }
    });
}

function addPunch() {
  const who = h('select', { required: true }, opt('', '—', true), emps.filter((e) => e.status === 'active' && e.id !== me.employee!.id).map((e) => opt(e.id, e.full_name)));
  const kind = h('select', null, opt('in', tx('clockIn'), true), opt('out', tx('clockOut')));
  const at = h('input', { type: 'datetime-local', required: true, value: `${attDay}T08:00` });
  const site = h('select', null, opt('', tx('none'), true), sites.map((s) => opt(s.id, `${s.code} · ${s.name}`)));
  const why = h('textarea', { rows: 2, required: true });
  const { close } = sheet(tx('addPunch'), [h('div', { class: 'fg' }, field(tx('name'), who), field(tx('type'), kind), field(tx('time'), at), field(tx('site'), site)),
    field(tx('reason'), why, { full: true })], [h('button', { type: 'submit', class: 'btn p' }, tx('save'))], async () => {
    try {
      await act('hr_add_punch', { p_employee: who.value, p_kind: kind.value, p_at: new Date(at.value).toISOString(), p_site: site.value || null, p_reason: why.value });
      close(); toast(tx('saved')); attDay = at.value.slice(0, 10); render();
    } catch { /* shown */ }
  });
}

// ---------- settings ----------
function settingsView() {
  const days = h('input', { type: 'number', min: 1, max: 365, value: probDays, required: true });
  return [card(tx('probSettings'), h('form', { onsubmit: async (ev: Event) => {
    ev.preventDefault();
    try { await act('hr_settings_save', { p_key: 'hr.probation_days', p_value: Number(days.value) }); toast(tx('saved')); await loadAll(); render(); } catch { /* shown */ }
  } }, h('div', { class: 'fg' }, field(tx('probDays'), days, { help: tx('probHelp') })),
    h('div', { class: 'row' }, h('button', { type: 'submit', class: 'btn p' }, tx('save'))))),
  // moved here from Admin for now (user, 2026-12-27)
  syncCard(root, render)];
}

start().catch((e) => mount(root, h('div', { class: 'auth' }, h('div', { class: 'box' }, errText(e), h('button', { class: 'go', onclick: () => location.reload() }, t('retry'))))));
