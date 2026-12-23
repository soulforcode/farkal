import type { Kind, Row } from '../core/compare';

const CELL = 10;
const GAP = 3;
const MAX_ROWS = 12;
const WEIGHT: Record<Kind, number> = { same: 0, extra: 1, new: 2, changed: 3 };

export interface FileMap {
  el: HTMLElement;
  /** Doğrulanan içerik haritada "indi" olarak görünür. */
  markDone(hash: string): void;
  dispose(): void;
}

/**
 * Klasörün haritası: her kare bir dosya (çok büyük klasörlerde birkaç dosya).
 * Ne kadar az dosyanın değiştiği bir bakışta görülür; indikçe kareler koyulaşır.
 */
export function fileMap(rows: Row[]): FileMap {
  const canvas = document.createElement('canvas');
  canvas.className = 'filemap';
  canvas.setAttribute('aria-hidden', 'true');
  const done = new Set<string>();

  const draw = () => {
    const width = canvas.clientWidth;
    if (!width) return;
    const cols = Math.max(1, Math.floor((width + GAP) / (CELL + GAP)));
    const per = Math.max(1, Math.ceil(rows.length / (cols * MAX_ROWS)));
    const cells = Math.ceil(rows.length / per);
    const height = Math.ceil(cells / cols) * (CELL + GAP) - GAP;
    const ratio = window.devicePixelRatio || 1;
    canvas.style.height = `${height}px`;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    const g = canvas.getContext('2d')!;
    g.scale(ratio, ratio);
    const css = getComputedStyle(canvas);
    const color = (name: string) => css.getPropertyValue(name).trim();

    for (let i = 0; i < cells; i++) {
      const group = rows.slice(i * per, (i + 1) * per);
      const top = group.reduce((a, b) => (WEIGHT[b.kind] > WEIGHT[a.kind] ? b : a));
      const wanted = group.filter((r) => r.kind === 'new' || r.kind === 'changed');
      const finished = wanted.length > 0 && wanted.every((r) => done.has(r.remote!.hash));
      const x = (i % cols) * (CELL + GAP);
      const y = Math.floor(i / cols) * (CELL + GAP);
      g.fillStyle = g.strokeStyle = color(`--${top.kind}`);
      if (wanted.length && !finished) {
        // İnmeyi bekleyen dosya: içi boş, kalın kenarlı kare.
        g.lineWidth = 3;
        g.strokeRect(x + 1.5, y + 1.5, CELL - 3, CELL - 3);
      } else {
        g.fillRect(x, y, CELL, CELL);
      }
    }
  };

  let queued = false;
  const redraw = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      draw();
    });
  };
  const observer = new ResizeObserver(redraw);
  observer.observe(canvas);
  const scheme = matchMedia('(prefers-color-scheme: dark)');
  scheme.addEventListener('change', redraw);

  return {
    el: canvas,
    markDone(hash) {
      done.add(hash);
      redraw();
    },
    dispose() {
      observer.disconnect();
      scheme.removeEventListener('change', redraw);
    },
  };
}
