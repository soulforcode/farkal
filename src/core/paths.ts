import { BACKUP_DIR } from '../config';
import type { Reason } from '../i18n/tr';

const RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])$/i;
// Windows'ta yasak karakterler ve denetim karakterleri.
const FORBIDDEN = /[<>:"|?*\\\u0000-\u001f\u007f]/;
// Adın görünüşünü değiştiren veya gizleyen karakterler ("exe.pdf" gibi görünen "fdp.exe").
const DECEPTIVE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/;

/** Karşı taraftan gelen yol güvenliyse null, değilse reddetme nedeni. */
export function pathProblem(path: unknown): Reason | null {
  if (typeof path !== 'string' || path === '') return 'empty';
  if (path.length > 1024) return 'long';
  if (path.startsWith('/') || path.startsWith('\\') || /^[a-z]:/i.test(path)) return 'absolute';
  if (!path.isWellFormed()) return 'characters';
  const parts = path.split(/[/\\]/);
  if (parts.includes('..') || parts.includes('.')) return 'escape';
  if (path.includes('\\')) return 'characters';
  if (parts.length > 64) return 'long';
  for (const part of parts) {
    if (part === '') return 'empty';
    if (part.length > 255) return 'long';
    if (FORBIDDEN.test(part)) return 'characters';
    if (DECEPTIVE.test(part)) return 'hidden';
    if (/[. ]$/.test(part)) return 'trailing';
    if (RESERVED.test(part.split('.')[0]!.trimEnd())) return 'reserved';
  }
  if (isOwnPath(path)) return 'backup';
  return null;
}

/**
 * Windows büyük/küçük harf ayırmaz; iki yolun aynı dosya olup olmadığı bu anahtarla anlaşılır.
 * Harfler NTFS gibi teker teker eşlenir: toUpperCase() "ı" harfini "I" yapar ve
 * "kıl.dll" ile "kil.dll" aynı dosya sanılırdı; oysa Windows'ta bunlar iki ayrı dosyadır.
 */
export const pathKey = (path: string): string =>
  path.normalize('NFC').replace(/[^A-Z0-9]/g, (c) => {
    const upper = c.toUpperCase();
    return upper.length === 1 && (c < '\u0080' || upper >= '\u0080') ? upper : c;
  });

/** Sitenin kendi oluşturduğu yedekler ve Chrome'un yarım kalan geçici dosyaları. */
export function isOwnPath(path: string): boolean {
  return pathKey(path.split('/')[0]!) === pathKey(BACKUP_DIR) || path.toLowerCase().endsWith('.crswap');
}

export const isExecutable = (path: string): boolean =>
  /\.(exe|dll|msi|bat|cmd|com|scr|ps1|vbs|js|jar|sys|ocx|cpl|asi|reg|lnk)$/i.test(path);
