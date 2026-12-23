/** Sayıların ve sıralamanın kullandığı dil. Yalnızca setLanguage değiştirir. */
export let locale = 'tr';

export function setLocale(code: string): void {
  locale = code;
}
