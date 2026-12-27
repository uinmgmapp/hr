// HR > Units: the company's org units (moved here from Admin). Saving needs HR access and two-step sign-in;
// every change goes to eGRC straight away and is kept in the audit log (database triggers).
import { sb, errText } from './shared/supabase';
import { ensureMfa } from './shared/auth';
import { h, toast } from './shared/ui';
import { t, lang } from './shared/i18n';
import { card, field, sheet } from './shared/shell';

type Unit = { id: string; code: string; name: string; name_th: string | null; parent_id: string | null; active: boolean;
  email: string | null; description: string | null; doc_code: string | null };

// Each unit's document code is set in Document Center > Settings (26 Dec 2026), not here.
const T = {
  en: { units: 'Organization Chart', note: 'Org units for the whole company. Changes go to eGRC straight away and are kept in the audit log. Each unit\'s document code is set in Document Center > Settings.', add: 'Add unit', active: 'In use', off: 'Not in use' },
  th: { units: 'แผนผังองค์กร', note: 'หน่วยงานของทั้งบริษัท การเปลี่ยนแปลงส่งไปยัง eGRC ทันทีและบันทึกในประวัติการแก้ไข รหัสเอกสารของหน่วยงานกำหนดที่ ศูนย์เอกสาร > การตั้งค่า', add: 'เพิ่มหน่วยงาน', active: 'ใช้งาน', off: 'ไม่ใช้งาน' },
} as const;
const ux = (k: keyof typeof T.en) => T[lang][k];
export const unitsTitle = () => ux('units');
const opt = (v: string, label: string, sel = false) => h('option', { value: v, selected: sel || undefined }, label);

function tree(units: Unit[]): { u: Unit; d: number }[] {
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
// The page's security policy blocks style attributes, so indent through the style object.
function indent<T extends HTMLElement>(el: T, depth: number): T { el.style.paddingLeft = `${depth * 16}px`; return el; }

/** The tab's body. again() redraws the page after a save. */
export function unitsView(root: HTMLElement, again: () => void): Node[] {
  const box = h('div', null, h('div', { class: 'empty' }, h('span', { class: 'spin sm', role: 'status', 'aria-label': '…' })));
  void sb.from('units').select('*').order('code').then(({ data, error }) => {
    if (error) { box.replaceChildren(h('div', { class: 'banner bad' }, errText(error))); return; }
    const units = data as Unit[];
    box.replaceChildren(card(`${ux('units')} (${units.length})`, units.length ? h('div', { class: 'tw' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, h('th', null, t('code')), h('th', null, t('name')), h('th', null, t('unitEmail')), h('th', null, ''))),
      h('tbody', null, tree(units).map(({ u, d }) => h('tr', { class: 'r', onclick: () => editUnit(root, units, again, u) },
        h('td', null, h('span', { class: 'ref' }, u.code)),
        h('td', null, indent(h('span', null, lang === 'th' && u.name_th ? u.name_th : u.name), d)),
        h('td', { class: 'sm mut' }, u.email ?? ''),
        h('td', null, u.active ? null : h('span', { class: 'pill' }, ux('off')))))))) :
      h('div', { class: 'empty' }, t('nothing')), { flush: true, acts: [h('button', { class: 'btn sm p', onclick: () => editUnit(root, units, again) }, '+ ' + ux('add'))] }));
  });
  return [h('div', { class: 'mut sm' }, ux('note')), box];
}

function editUnit(root: HTMLElement, units: Unit[], again: () => void, u?: Unit) {
  const code = h('input', { value: u?.code ?? '', required: true });
  const name = h('input', { value: u?.name ?? '', required: true });
  const nameTh = h('input', { value: u?.name_th ?? '' });
  const email = h('input', { type: 'email', value: u?.email ?? '' });
  const desc = h('textarea', { rows: 3 }, u?.description ?? '');
  const active = h('select', null, opt('1', ux('active'), u?.active !== false), opt('0', ux('off'), u?.active === false)) as HTMLSelectElement;
  const parent = h('select', null, opt('', t('none'), !u?.parent_id),
    tree(units).filter(({ u: x }) => x.id !== u?.id).map(({ u: x, d }) => opt(x.id, `${'\u00a0\u00a0'.repeat(d)}${x.code} · ${x.name}`, x.id === u?.parent_id)));
  const { close } = sheet(u ? `${t('edit')} · ${u.code}` : ux('add'), [
    h('div', { class: 'fg' }, field(t('code'), code), field(t('parentUnit'), parent), field(t('name'), name), field(t('nameTh'), nameTh),
      field(t('unitEmail'), email), field(t('status'), active), field(t('description'), desc, { full: true })),
  ], [h('button', { type: 'submit', class: 'btn p' }, t('save'))], async () => {
    if (!(await ensureMfa(root, again))) return;
    const { error } = await sb.rpc('hr_save_unit', { p: { id: u?.id, code: code.value.trim(), name: name.value.trim(), name_th: nameTh.value.trim() || null,
      parent_id: parent.value, active: active.value === '1', email: email.value.trim(), description: desc.value.trim() } });
    if (error) { toast(errText(error), 'err'); return; }
    close(); toast(t('saved')); again();
  });
}
