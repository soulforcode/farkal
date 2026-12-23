import { afterEach, describe, expect, it } from 'vitest';
import { formatSize, formatTime } from '../src/core/format';
import { type Language, LANGUAGES, setLanguage } from '../src/i18n';
import { tr } from '../src/i18n/tr';

/** Metin ağacını "a.b.c" anahtarlı düz listeye çevirir; işlevler örnek değerlerle çağrılır. */
function flat(node: unknown, count: number, key = ''): [string, string][] {
  if (typeof node === 'string') return [[key, node]];
  if (typeof node === 'function') {
    // Sayı bekleyen ve yazı bekleyen yerlerin ikisi de sayıyla çalışır.
    return [[key, String(node(...Array.from({ length: node.length }, () => count)))]];
  }
  return Object.entries(node as object).flatMap(([k, v]) => flat(v, count, key ? `${key}.${k}` : k));
}

const languages = Object.keys(LANGUAGES) as Language[];
afterEach(() => setLanguage('tr'));

describe.each(languages)('%s', (code) => {
  const messages = LANGUAGES[code].messages;

  it('Türkçedeki bütün metinler var, hiçbiri boş veya bozuk değil', () => {
    for (const count of [0, 1, 2, 1234]) {
      const texts = flat(messages, count);
      expect(texts.map(([k]) => k)).toEqual(flat(tr, count).map(([k]) => k));
      for (const [key, text] of texts) {
        expect(text.trim(), key).not.toBe('');
        expect(text, key).not.toMatch(/undefined|NaN|\[object/);
        // Kalın ve yol işaretleri çift olmalı.
        expect((text.match(/\*/g) ?? []).length % 2, key).toBe(0);
        expect((text.match(/`/g) ?? []).length % 2, key).toBe(0);
      }
    }
  });

  it('kurulum yazıları cmd.exe ve PowerShell için güvenli', () => {
    const { launcher, extractFirst, readme, script } = messages.install;
    expect(launcher).toMatch(/^[A-Z]+\.cmd$/);
    // Parantez veya özel işaret, KUR.cmd içindeki "if (...)" bloğunu bozar.
    expect(extractFirst).toMatch(/^[A-Za-z0-9 .,]+$/);
    for (const text of [extractFirst, readme, script.noPermission, messages.get.step3, messages.get.warning]) expect(text).toContain(launcher);
    expect(script.yes).toMatch(/^[A-Za-z]+$/);
    for (const key of Object.keys(tr.install.script) as (keyof typeof script)[]) {
      const slots = (s: string) => s.match(/\{[^}]*\}/g) ?? [];
      expect(slots(script[key]), key).toEqual(slots(tr.install.script[key]));
    }
    for (const name of ['_farkal-backup', 'install.ps1', '"files"']) expect(readme.replace(/« files »/, '"files"')).toContain(name);
  });

  it('sayı ve süreyi o dilde yazar', () => {
    setLanguage(code);
    expect(formatSize(1536)).toBe(code === 'en' ? '1.5 KB' : '1,5 KB');
    expect(formatTime(90 * 60)).toMatch(/^1\D+30\D+$/);
  });
});
