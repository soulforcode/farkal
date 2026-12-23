import { de } from './de';
import { en } from './en';
import { es } from './es';
import { fr } from './fr';
import { it } from './it';
import { setLocale } from './locale';
import { pt } from './pt';
import { type Messages, tr } from './tr';

/** Yeni dil eklemek için: tr.ts'yi çevirip buraya eklemek yeterlidir; eksik metni derleyici söyler. */
export const LANGUAGES = {
  en: { name: 'English', messages: en },
  tr: { name: 'Türkçe', messages: tr },
  it: { name: 'Italiano', messages: it },
  es: { name: 'Español', messages: es },
  fr: { name: 'Français', messages: fr },
  de: { name: 'Deutsch', messages: de },
  pt: { name: 'Português', messages: pt },
} satisfies Record<string, { name: string; messages: Messages }>;

export type Language = keyof typeof LANGUAGES;
const STORE = 'farkal-dil';

export let language: Language = 'tr';
/** Seçili dilin metinleri. Her ekran çizilirken buradan okur. */
export let t: Messages = tr;

export function setLanguage(code: Language): void {
  language = code;
  t = LANGUAGES[code].messages;
  setLocale(code);
}

const known = (code: string | null | undefined): Language | undefined =>
  code && Object.hasOwn(LANGUAGES, code) ? (code as Language) : undefined;

/** Kullanıcının seçtiği dil, yoksa tarayıcının dili, o da yoksa İngilizce. */
export function detectLanguage(): Language {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(STORE);
  } catch {
    // Depolama kapalı olabilir.
  }
  const fromBrowser = navigator.languages.map((l) => known(l.slice(0, 2).toLowerCase())).find(Boolean);
  return known(saved) ?? fromBrowser ?? 'en';
}

export function rememberLanguage(code: Language): void {
  try {
    localStorage.setItem(STORE, code);
  } catch {
    // Kaydedilemezse seçim bu sayfayla sınırlı kalır.
  }
}
