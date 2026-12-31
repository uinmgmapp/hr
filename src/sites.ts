// HR > Sites: the company's sites (moved here from Admin with Units): name, type, status, unit, address, the clock-in fence,
// gate code and who works there. Saving needs HR access and two-step sign-in; every change goes to eGRC straight away
// (database trigger). Facility keeps its own site details (equipment, contacts, landlord) in the Facility app.
import { sb, errText, owners, keptIn } from './shared/supabase';
import { ensureMfa } from './shared/auth';
import { h, toast } from './shared/ui';
import { t, lang } from './shared/i18n';
import { card, field, sheet } from './shared/shell';

type Site = { id: string; code: string; name: string; name_th: string | null; lat: number | null; lng: number | null; radius_m: number; active: boolean;
  unit_id: string | null; site_type: string | null; status: string; address: string | null; province: string | null; postcode: string | null; country: string | null };
type Unit = { id: string; code: string; name: string; parent_id: string | null };
type Person = { id: string; full_name: string; status: string };

// Same lists eGRC uses, so both apps show the same choices.
const SITE_TYPES = ['Head office', 'Branch office', 'Data centre', 'Co-location / DR site', 'Warehouse', 'Factory / plant', 'Retail outlet', 'Remote / satellite office', 'Other'];
const SITE_STATUS: [string, 'stActive' | 'stPlanned' | 'stRenovation' | 'stClosed'][] = [['Active', 'stActive'], ['Planned', 'stPlanned'], ['Under renovation', 'stRenovation'], ['Closed', 'stClosed']];
const T = {
  en: { sites: 'Sites', note: 'Sites for the whole company. Changes go to eGRC straight away. Facility keeps its own site details (equipment, contacts, landlord) in the Facility app.', add: 'Add site',
    egrcNote: 'HR sends people, units and sites to eGRC within seconds of each change, and eGRC shows them read only. Field incidents, finished jobs, documents and the call tree go through the same queue.', egrcEvents: 'Other changes sent' },
  th: { sites: 'สถานที่', note: 'สถานที่ของทั้งบริษัท การเปลี่ยนแปลงส่งไปยัง eGRC ทันที ฝ่ายอาคารสถานที่ดูแลรายละเอียดของตนเอง (อุปกรณ์ ผู้ติดต่อ ผู้ให้เช่า) ในแอปอาคารสถานที่', add: 'เพิ่มสถานที่',
    egrcNote: 'ฝ่ายบุคคลส่งพนักงาน หน่วยงาน และสถานที่ไปยัง eGRC ภายในไม่กี่วินาทีหลังการแก้ไขแต่ละครั้ง และ eGRC แสดงแบบอ่านอย่างเดียว เหตุการณ์จากภาคสนาม งานที่เสร็จ เอกสาร และผังการติดต่อ ส่งผ่านคิวเดียวกัน', egrcEvents: 'การเปลี่ยนแปลงอื่นที่ส่งแล้ว' },
} as const;
const sx = (k: keyof typeof T.en) => T[lang][k];
export const sitesTitle = () => sx('sites');
const opt = (v: string, label: string, sel = false) => h('option', { value: v, selected: sel || undefined }, label);
const statusOf = (st: string) => h('span', { class: `pill ${st === 'Active' ? 'grn' : st === 'Closed' ? '' : 'amb'}` }, t(SITE_STATUS.find((x) => x[0] === st)?.[1] ?? 'stActive'));

function unitTree(units: Unit[]): { u: Unit; d: number }[] {
  const out: { u: Unit; d: number }[] = []; const seen = new Set<string>();
  const walk = (pid: string | null, d: number) => {
    for (const u of units.filter((x) => x.parent_id === pid).sort((x, y) => x.code.localeCompare(y.code))) {
      if (seen.has(u.id) || d > 20) continue; seen.add(u.id); out.push({ u, d }); walk(u.id, d + 1);
    }
  };
  walk(null, 0);
  for (const u of units) if (!seen.has(u.id)) out.push({ u, d: 0 });
  return out;
}

/** eGRC sync status for units and sites, with Resend. Shown on both tabs. */
export function syncCard(root: HTMLElement, again: () => void) {
  const msg = h('div', { class: 'sm mut' }, t('loading'));
  void sb.rpc('admin_egrc_sync_status').then(({ data, error }) => {
    if (error) { msg.textContent = errText(error); return; }
    const d = data as { sent: number; failed: number };
    msg.textContent = d.failed > 0 ? t('egrcSyncFail') : d.sent > 0 ? t('egrcSyncOk') : t('egrcSyncNone');
    if (d.failed > 0) msg.className = 'sm bad';
  });
  // events (field incidents, finished jobs, documents, call tree) wait in a queue; show what is waiting
  const evMsg = h('div', { class: 'sm mut' });
  void sb.rpc('admin_egrc_event_status').then(({ data, error }) => {
    if (error) return;
    const d = data as { waiting: number; sent_today: number };
    evMsg.textContent = `${sx('egrcEvents')}: ${d.sent_today} ${t('sentToday')}${d.waiting ? ` · ${d.waiting} ${t('waiting')}` : ''}`;
    if (d.waiting > 0) evMsg.className = 'sm bad';
  });
  return card(t('egrcSync'), h('div', null, h('p', { class: 'sm' }, sx('egrcNote')), msg, evMsg), {
    acts: [h('button', { class: 'btn sm', onclick: async () => {
      if (!(await ensureMfa(root, again))) return;
      const { error } = await sb.rpc('admin_resend_to_egrc', {});
      if (error) { toast(errText(error), 'err'); return; }
      toast(t('resent')); again();
    } }, t('resendAll'))],
  });
}

export function sitesView(root: HTMLElement, people: Person[], again: () => void): Node[] {
  const box = h('div', null, h('div', { class: 'empty' }, h('span', { class: 'spin sm', role: 'status', 'aria-label': '…' })));
  void Promise.all([sb.from('sites').select('*').order('code'), sb.from('units').select('id, code, name, parent_id').order('code'), owners()]).then(([s, u, o]) => {
    // sites belong to Facility while it is on; HR keeps clock-in members and gate codes either way
    const ro = Boolean(o.sites) && o.sites !== 'hr';
    if (s.error || u.error) { box.replaceChildren(h('div', { class: 'banner bad' }, errText(s.error ?? u.error))); return; }
    const sites = s.data as Site[], units = u.data as Unit[];
    box.replaceChildren(ro ? h('div', { class: 'banner info' }, keptIn(o.sites, lang)) : '', card(`${sx('sites')} (${sites.length})`, sites.length ? h('div', { class: 'tw' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, h('th', null, t('code')), h('th', null, t('name')), h('th', null, t('unit')), h('th', null, t('status')), h('th', null, t('fence')))),
      h('tbody', null, sites.map((x) => h('tr', { class: 'r', onclick: () => editSite(root, sites, units, people, again, x, ro) },
        h('td', null, h('span', { class: 'ref' }, x.code)),
        h('td', null, h('div', null, lang === 'th' && x.name_th ? x.name_th : x.name), h('div', { class: 'mut xs' }, x.site_type ?? '')),
        h('td', { class: 'sm' }, units.find((y) => y.id === x.unit_id)?.name ?? ''),
        h('td', null, statusOf(x.status)),
        h('td', { class: 'mono sm' }, x.lat != null ? `${x.radius_m} m` : '—')))))) :
      h('div', { class: 'empty' }, t('nothing')), { flush: true, acts: ro ? [] : [h('button', { class: 'btn sm p', onclick: () => editSite(root, sites, units, people, again) }, '+ ' + sx('add'))] }));
  });
  return [h('div', { class: 'mut sm' }, sx('note')), box];
}

async function editSite(root: HTMLElement, sites: Site[], units: Unit[], people: Person[], again: () => void, s?: Site, ro = false) {
  const code = h('input', { value: s?.code ?? '', required: s ? true : undefined, placeholder: s ? '' : 'SITE-' + String(Math.max(0, ...sites.map((x) => +(x.code.match(/^SITE-(\d+)$/)?.[1] ?? 0))) + 1).padStart(3, '0') });
  const name = h('input', { value: s?.name ?? '', required: true });
  const nameTh = h('input', { value: s?.name_th ?? '' });
  const lat = h('input', { type: 'number', step: 'any', value: s?.lat ?? '' });
  const lng = h('input', { type: 'number', step: 'any', value: s?.lng ?? '' });
  const radius = h('input', { type: 'number', min: 20, max: 5000, value: s?.radius_m ?? 150 });
  const unit = h('select', null, opt('', t('none'), !s?.unit_id), unitTree(units).map(({ u, d }) => opt(u.id, `${'\u00a0\u00a0'.repeat(d)}${u.code} · ${u.name}`, u.id === s?.unit_id)));
  const stype = h('select', null, opt('', t('none'), !s?.site_type), SITE_TYPES.map((x) => opt(x, x, x === s?.site_type)));
  const status = h('select', null, SITE_STATUS.map(([v, k]) => opt(v, t(k), v === (s?.status ?? 'Active'))));
  const address = h('textarea', { rows: 2 }, s?.address ?? '');
  const province = h('input', { value: s?.province ?? '' });
  const postcode = h('input', { value: s?.postcode ?? '' });
  const country = h('input', { value: s?.country ?? 'Thailand' });
  if (ro) for (const el of [code, name, nameTh, lat, lng, radius, unit, stype, status, address, province, postcode, country]) (el as HTMLInputElement).disabled = true;
  const gate = h('span', { class: 'ref' }, '');
  const memberBox = h('div', { class: 'checks' });
  const call = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await sb.rpc(fn, args);
    if (error) { toast(errText(error), 'err'); throw error; }
    return data;
  };
  if (s) {
    const codes = (await call('admin_site_codes', {})) as { site_id: string; gate_code: string }[];
    gate.textContent = codes.find((c) => c.site_id === s.id)?.gate_code ?? '';
    const current = new Set<string>(((await call('admin_site_members', { p_site: s.id })) as { employee_id: string }[]).map((r) => r.employee_id));
    memberBox.replaceChildren(...people.filter((e) => e.status !== 'left').map((e) => h('label', null,
      h('input', { type: 'checkbox', checked: current.has(e.id), onchange: async (ev: Event) => {
        const box = ev.target as HTMLInputElement;
        if (!(await ensureMfa(root, again))) { box.checked = !box.checked; return; }
        try { await call('admin_set_site_member', { p_site: s.id, p_employee: e.id, p_member: box.checked }); } catch { box.checked = !box.checked; }
      } }), e.full_name)));
  }
  const { close } = sheet(s ? `${t('edit')} · ${s.code}` : sx('add'), [
    h('div', { class: 'fg' },
      field(t('code'), code), field(t('status'), status),
      field(t('name'), name), field(t('nameTh'), nameTh),
      field(t('siteType'), stype), field(t('unit'), unit),
      field(t('address'), address, { full: true }),
      field(t('province'), province), field(t('postcode'), postcode), field(t('country'), country)),
    h('div', { class: 'dsec' }, t('fence')),
    h('div', { class: 'fg' }, field(t('lat'), lat), field(t('lng'), lng), field(t('radius'), radius)),
    ro ? h('div', { class: 'banner info' }, keptIn('facility', lang)) : h('button', { type: 'button', class: 'lnk', onclick: () => navigator.geolocation.getCurrentPosition((p) => {
      lat.value = p.coords.latitude.toFixed(6); lng.value = p.coords.longitude.toFixed(6);
    }, (err) => toast(err.message, 'err'), { enableHighAccuracy: true, timeout: 15000 }) }, t('useMyLocation')),
    ...(s ? [h('div', null,
      h('div', { class: 'dsec' }, t('gateCode')),
      h('div', { class: 'row' }, gate, h('button', { type: 'button', class: 'btn sm', onclick: async () => {
        if (!(await ensureMfa(root, again))) return;
        gate.textContent = (await call('admin_new_gate_code', { p_site: s.id })) as string;
      } }, t('newCode'))),
      h('div', { class: 'dsec' }, t('members')), memberBox)] : []),
  ], ro ? [] : [h('button', { type: 'submit', class: 'btn p' }, t('save'))], async () => {
    if (ro) return;
    if (!(await ensureMfa(root, again))) return;
    try {
      await call('admin_save_site', { p: { id: s?.id, code: code.value.trim(), name: name.value.trim(), name_th: nameTh.value.trim(),
        lat: lat.value, lng: lng.value, radius_m: radius.value, unit_id: unit.value, site_type: stype.value, status: status.value,
        address: address.value.trim(), province: province.value.trim(), postcode: postcode.value.trim(), country: country.value.trim() } });
    } catch { return; }
    close(); toast(t('saved')); again();
  });
}
