import '@fontsource-variable/archivo/index.css';
import './style.css';
import { parseCode } from './core/code';
import { detectLanguage, type Language, LANGUAGES, language, rememberLanguage, setLanguage, t } from './i18n';
import { button, h, notice, rich } from './ui/dom';
import { sourceView } from './ui/source-view';
import { targetView } from './ui/target-view';
import type { View } from './ui/view';

const app = document.querySelector<HTMLElement>('#app')!;
const about = document.querySelector<HTMLDialogElement>('#about')!;
const aboutOpen = document.querySelector<HTMLButtonElement>('#about-open')!;
const picker = document.querySelector<HTMLSelectElement>('#language')!;

let current: View | undefined;
/** Açık ekranı baştan kurar; dil değişince yeniden çağrılır. */
let build: () => View = homeView;

function show(next: () => View): void {
  current?.dispose();
  build = next;
  current = build();
  app.replaceChildren(current.el);
  scrollTo(0, 0);
}

const still = (el: HTMLElement): View => ({ el, active: () => false, dispose() {} });

function homeView(): View {
  const s = t.start;
  const role = (title: string, text: string, label: string, start: () => void) =>
    h('article', { class: 'role' }, h('h2', {}, title), h('p', {}, ...rich(text)), button(label, start, 'primary'));
  return still(
    h(
      'section',
      { class: 'home' },
      h('h1', {}, s.headline),
      h('p', { class: 'lead' }, s.lead),
      h(
        'div',
        { class: 'roles' },
        role(s.sourceTitle, s.sourceText, s.sourceButton, () => show(() => sourceView(home))),
        role(s.targetTitle, s.targetText, s.targetButton, () => show(() => targetView(home, ''))),
      ),
      h('p', { class: 'muted' }, s.note),
    ),
  );
}

function home(): void {
  history.replaceState(null, '', location.pathname);
  show(homeView);
}

function route(): void {
  const code = location.hash ? parseCode(location.href) : null;
  if (code) show(() => targetView(home, code));
  else home();
}

/** Ekranların dışında kalan sabit yazılar: başlık çubuğu ve "Nasıl çalışır?" kutusu. */
function paintFrame(): void {
  document.documentElement.lang = language;
  document.title = t.title;
  document.querySelector<HTMLMetaElement>('meta[name=description]')!.content = t.description;
  aboutOpen.textContent = t.how;
  picker.setAttribute('aria-label', t.language);
  picker.value = language;

  const a = t.about;
  const list = (items: string[]) => h('ul', {}, ...items.map((i) => h('li', {}, ...rich(i))));
  about.replaceChildren(
    h('h2', { id: 'about-title' }, a.title),
    h('h3', {}, a.filesTitle),
    h('p', {}, a.files),
    h('h3', {}, a.serversTitle),
    list([a.relays, a.stun]),
    h('p', {}, a.peer),
    h('h3', {}, a.limitsTitle),
    list(a.limits),
    h('form', { method: 'dialog' }, h('button', { class: 'primary' }, t.close)),
  );
}

for (const [code, { name }] of Object.entries(LANGUAGES)) picker.append(h('option', { value: code, lang: code }, name));
picker.addEventListener('change', () => {
  if (current?.active() && !confirm(t.languageConfirm)) {
    picker.value = language;
    return;
  }
  const code = picker.value as Language;
  rememberLanguage(code);
  setLanguage(code);
  paintFrame();
  show(build);
});
aboutOpen.addEventListener('click', () => about.showModal());
addEventListener('beforeunload', (e) => {
  if (current?.active()) e.preventDefault();
});
addEventListener('pagehide', () => current?.dispose());

setLanguage(detectLanguage());
paintFrame();
if (!isSecureContext || !('RTCPeerConnection' in window) || !navigator.storage?.getDirectory) {
  show(() => still(notice('error', t.unsupported, h('p', {}, t.unsupportedText))));
} else {
  route();
  addEventListener('hashchange', route);
}
