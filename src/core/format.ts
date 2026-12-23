import { locale } from '../i18n/locale';

export function formatSize(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = bytes;
  let u = 0;
  while (n >= 1024 && u < units.length - 1) {
    n /= 1024;
    u++;
  }
  return `${n.toLocaleString(locale, { maximumFractionDigits: u === 0 || n >= 100 ? 0 : 1 })} ${units[u]}`;
}

export const formatCount = (n: number): string => n.toLocaleString(locale);

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return '';
  const unit = (value: number, name: 'second' | 'minute' | 'hour') =>
    value.toLocaleString(locale, { style: 'unit', unit: name, unitDisplay: 'short', maximumFractionDigits: 0 });
  if (seconds < 60) return unit(Math.max(1, seconds), 'second');
  if (seconds < 3600) return unit(seconds / 60, 'minute');
  return `${unit(Math.floor(seconds / 3600), 'hour')} ${unit((seconds % 3600) / 60, 'minute')}`;
}

export const totalSize = (items: { size: number }[]): number => items.reduce((n, f) => n + f.size, 0);
