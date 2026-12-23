import { t } from '../i18n';

type Child = Node | string | null | undefined | false;
type Props<T> = Partial<Omit<T, 'style'>> & { class?: string; data?: Record<string, string>; aria?: Record<string, string> };

/** Küçük öğe kurucu. Metinler her zaman metin düğümü olur; karşı taraftan gelen adlar HTML sayılmaz. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props<HTMLElementTagNameMap[K]> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  const { class: className, data, aria, ...rest } = props;
  if (className) el.className = className;
  Object.assign(el, rest);
  for (const [k, v] of Object.entries(data ?? {})) el.dataset[k] = v;
  for (const [k, v] of Object.entries(aria ?? {})) el.setAttribute(`aria-${k}`, v);
  el.append(...children.filter((c): c is Node | string => !!c));
  return el;
}

/** Çeviri metnindeki *kalın* ve `yol` işaretlerini öğelere çevirir. */
export function rich(text: string): (Node | string)[] {
  return text
    .split(/(\*[^*]+\*|`[^`]+`)/)
    .filter(Boolean)
    .map((part) => {
      if (/^\*.+\*$/.test(part)) return h('strong', {}, part.slice(1, -1));
      if (/^`.+`$/.test(part)) return h('span', { class: 'path' }, part.slice(1, -1));
      return part;
    });
}

export function button(label: string, onclick: () => void, kind: 'primary' | 'plain' | 'quiet' = 'plain'): HTMLButtonElement {
  return h('button', { type: 'button', class: kind, onclick }, label);
}

export function notice(kind: 'info' | 'warn' | 'error' | 'ok', title: string, ...body: Child[]): HTMLElement {
  return h('div', { class: `notice ${kind}`, role: kind === 'error' ? 'alert' : 'note' }, h('strong', {}, title), ...body);
}

export interface Meter {
  el: HTMLElement;
  set(fraction: number, text: string): void;
}

export function meter(label: string): Meter {
  const bar = h('progress', { max: 1, value: 0, ariaLabel: label });
  const text = h('p', { class: 'meter-text' });
  return {
    el: h('div', { class: 'meter' }, h('p', { class: 'meter-label' }, label), bar, text),
    set(fraction, value) {
      bar.value = Math.min(1, Math.max(0, fraction));
      text.textContent = value;
    },
  };
}

/** Sık çağrılan güncellemeleri en çok 100 ms'de bire indirir; son çağrı hiç atlanmaz. */
export function throttle(fn: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return () => {
    timer ??= setTimeout(() => {
      timer = undefined;
      fn();
    }, 100);
  };
}

export function copyButton(label: string, text: () => string): HTMLButtonElement {
  const b = button(label, async () => {
    try {
      await navigator.clipboard.writeText(text());
      b.textContent = t.copied;
    } catch {
      b.textContent = t.copyFailed;
    }
    setTimeout(() => (b.textContent = label), 2000);
  });
  return b;
}
