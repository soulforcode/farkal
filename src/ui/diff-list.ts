import type { RemoteFile, Row } from '../core/compare';
import { formatSize, totalSize } from '../core/format';
import type { Manifest } from '../core/manifest';
import { isExecutable } from '../core/paths';
import { t } from '../i18n';
import { button, h } from './dom';

const PAGE = 200;

export interface DiffList {
  el: HTMLElement;
  selected(): Row[];
  lock(locked: boolean): void;
}

/** Farkların türüne göre gruplanmış, tek tek seçilebilen listesi. */
export function diffList(
  rows: Row[],
  rejected: Manifest['rejected'],
  initiallySelected: (r: Row) => boolean,
  onChange: () => void,
): DiffList {
  const chosen = new Set(rows.filter((r) => r.remote && r.kind !== 'same' && initiallySelected(r)));
  const locks = h('fieldset', { class: 'groups' });
  const syncs: (() => void)[] = [];

  const label = (r: Row) => {
    const cut = r.path.lastIndexOf('/') + 1;
    return h(
      'span',
      { class: 'path' },
      cut > 0 && h('span', { class: 'dir' }, r.path.slice(0, cut)),
      r.path.slice(cut),
      isExecutable(r.path) && h('span', { class: 'tag' }, t.diff.executable),
    );
  };

  const size = (r: Row) => {
    if (r.kind !== 'changed') return formatSize((r.remote ?? r.local)!.size);
    const was = formatSize(r.local!.size);
    const now = formatSize(r.remote!.size);
    return was === now ? now : `${was} → ${now}`;
  };

  const group = (title: string, note: string, kind: Row['kind'], selectable: boolean, collapsed = false) => {
    const items = rows.filter((r) => r.kind === kind);
    if (!items.length) return null;
    const list = h('ul', {});
    let shown = 0;
    const more = button('', () => show(), 'quiet');
    const boxes = new Map<Row, HTMLInputElement>();

    const show = () => {
      for (const r of items.slice(shown, shown + PAGE)) {
        if (selectable) {
          const box = h('input', { type: 'checkbox', checked: chosen.has(r) });
          box.onchange = () => {
            if (box.checked) chosen.add(r);
            else chosen.delete(r);
            sync();
            onChange();
          };
          boxes.set(r, box);
          list.append(h('li', {}, h('label', {}, box, label(r), h('span', { class: 'size' }, size(r)))));
        } else {
          list.append(h('li', {}, h('div', { class: 'row' }, label(r), h('span', { class: 'size' }, size(r)))));
        }
      }
      shown = Math.min(items.length, shown + PAGE);
      more.textContent = t.diff.more(items.length - shown);
      more.hidden = shown === items.length;
    };

    const all = h('input', { type: 'checkbox', ariaLabel: t.diff.selectAll(title) });
    const sync = () => {
      const n = items.filter((r) => chosen.has(r)).length;
      all.checked = n === items.length;
      all.indeterminate = n > 0 && n < items.length;
      for (const [r, box] of boxes) box.checked = chosen.has(r);
    };
    all.onchange = () => {
      for (const r of items) {
        if (all.checked) chosen.add(r);
        else chosen.delete(r);
      }
      sync();
      onChange();
    };
    show();
    if (selectable) sync();
    syncs.push(sync);

    const total = totalSize(items.map((r) => (r.remote ?? r.local)!));
    const count = h('span', { class: 'muted' }, `${t.files(items.length)}, ${formatSize(total)}`);
    const heading = h('h2', {}, title);
    if (collapsed) {
      return h('details', { class: 'group', data: { kind } }, h('summary', {}, heading, count), h('p', { class: 'muted' }, note), list, more);
    }
    return h(
      'section',
      { class: 'group', data: { kind } },
      h('header', {}, selectable ? h('label', {}, all, heading) : heading, count),
      h('p', { class: 'muted' }, note),
      list,
      more,
    );
  };

  locks.append(
    ...[
      group(t.diff.changed, t.diff.changedNote, 'changed', true),
      group(t.diff.new, t.diff.newNote, 'new', true),
      group(t.diff.extra, t.diff.extraNote, 'extra', false),
      rejected.length > 0 &&
        h(
          'section',
          { class: 'group', data: { kind: 'rejected' } },
          h('header', {}, h('h2', {}, t.diff.rejected), h('span', { class: 'muted' }, t.files(rejected.length))),
          h('p', { class: 'muted' }, t.diff.rejectedNote),
          h(
            'ul',
            {},
            ...rejected
              .slice(0, PAGE)
              .map((r) => h('li', {}, h('div', { class: 'row' }, h('span', { class: 'path' }, r.path), h('span', { class: 'size' }, t.reasons[r.reason])))),
          ),
        ),
      group(t.diff.same, t.diff.sameNote, 'same', false, true),
    ].filter((x): x is HTMLElement => !!x),
  );

  return {
    el: locks,
    selected: () => rows.filter((r) => chosen.has(r)),
    lock: (locked) => {
      locks.disabled = locked;
    },
  };
}

export const remoteOf = (rows: Row[]): RemoteFile[] => rows.map((r) => r.remote!);
