import { newCode } from '../core/code';
import { formatSize, totalSize } from '../core/format';
import type { Folder } from '../fs/folder';
import { hashFiles } from '../fs/hash';
import { t } from '../i18n';
import { Link } from '../net/link';
import { Host, packText, unpackText } from '../net/pair';
import { type SourceFile, SourceSession } from '../net/source';
import { button, copyButton, h, meter, notice, throttle } from './dom';
import { folderPicker } from './picker';
import type { View } from './view';

/** Göndericinin (en yeni sürüme sahip kişinin) ekranı: klasörü seçer, kodu paylaşır, sayfayı açık tutar. */
export function sourceView(goHome: () => void): View {
  const abort = new AbortController();
  let host: Host | undefined;
  let folder: Folder | null = null;

  const el = h('section', { class: 'flow' });
  const start = button(t.share.prepare, () => void prepare(), 'primary');
  start.disabled = true;

  const intro = () =>
    el.replaceChildren(
      h('h1', {}, t.share.title),
      h('p', { class: 'lead' }, t.share.lead),
      folderPicker((f) => {
        folder = f;
        start.disabled = !f;
      }),
      h('p', { class: 'muted' }, t.share.visible),
      h('div', { class: 'actions' }, start, button(t.back, goHome, 'quiet')),
    );

  const prepare = async () => {
    const { files, name } = folder!;
    const total = totalSize(files) || 1;
    const m = meter(t.share.hashing);
    el.replaceChildren(
      h('h1', {}, t.share.preparing),
      h('p', { class: 'lead' }, t.share.preparingText),
      m.el,
      h('div', { class: 'actions' }, button(t.cancel, goHome)),
    );
    try {
      const hashes = await hashFiles(files, abort.signal, (bytes, done) =>
        m.set(bytes / total, `${t.filesOf(done, files.length)}, ${formatSize(bytes)} / ${formatSize(total)}`),
      );
      const shared: SourceFile[] = [];
      const unreadable: string[] = [];
      files.forEach((f, i) => {
        const hash = hashes[i];
        if (hash) shared.push({ path: f.path, size: f.size, hash, open: f.open });
        else unreadable.push(f.path);
      });
      share(name, shared, unreadable);
    } catch (e) {
      if (abort.signal.aborted) return;
      el.replaceChildren(
        notice('error', t.share.failed, h('p', {}, String(e))),
        h('div', { class: 'actions' }, button(t.share.again, intro, 'primary')),
      );
    }
  };

  const share = (name: string, files: SourceFile[], unreadable: string[]) => {
    const code = newCode();
    const url = `${location.origin}${location.pathname}#k=${code}`;
    const status = h('p', { class: 'status', role: 'status' }, t.share.pairing);
    const sent = h('p', { class: 'muted' });
    const linkField = h('input', { type: 'text', readOnly: true, value: url, ariaLabel: t.share.link });
    linkField.onfocus = () => linkField.select();

    const setStatus = (kind: 'wait' | 'ok' | 'bad', text: string) => {
      status.dataset.kind = kind;
      status.textContent = text;
    };

    host = new Host();
    let connected = false;
    host.onRelays = (n) => {
      if (connected) return;
      if (n) setStatus('wait', t.share.waiting);
      else setStatus('bad', t.share.noRelays);
    };
    host.onAttempt = (s) => {
      if (s === 'connecting') setStatus('wait', t.share.connecting);
      else setStatus('bad', t.share.attemptFailed);
    };
    host.onLink = (link) => {
      connected = true;
      let line = '';
      const paint = throttle(() => (sent.textContent = line));
      setStatus('ok', t.share.connected);
      new SourceSession(link, files, name, {
        progress: (bytes, count, current) => {
          line = t.share.sent(count, formatSize(bytes)) + (current ? ` ${t.share.now(current)}` : '');
          paint();
        },
        weak: (w) => (w ? setStatus('bad', t.diff.weak) : setStatus('ok', t.share.connected)),
        close: (reason) => {
          connected = false;
          setStatus('wait', reason === 'bye' ? t.share.left : t.share.lost);
        },
      });
    };
    void host.start(code);

    el.replaceChildren(
      h('h1', {}, t.share.sendCode),
      h('p', { class: 'code', ariaLabel: `${t.share.code}: ${code}` }, code),
      h('div', { class: 'share-row' }, linkField, copyButton(t.share.copyLink, () => url), copyButton(t.share.copyCode, () => code)),
      status,
      sent,
      h('p', {}, `${name}: ${t.files(files.length)}, ${formatSize(totalSize(files))}. ${t.share.keepOpen}`),
      ...(unreadable.length
        ? [notice('warn', t.share.skipped(unreadable.length), h('p', { class: 'path' }, unreadable.slice(0, 5).join(', ')))]
        : []),
      manual(),
      h('div', { class: 'actions' }, button(t.share.stop, goHome)),
    );
  };

  const manual = () => {
    const body = h('div', {});
    const message = h('p', { class: 'error-text', role: 'status' });
    const create = button(t.manual.createInvite, async () => {
      create.disabled = true;
      const link = new Link();
      const invite = await packText('invite', await link.createOffer());
      const inviteField = h('textarea', { readOnly: true, value: invite, rows: 4, ariaLabel: t.manual.invite });
      const answerField = h('textarea', { rows: 4, ariaLabel: t.manual.theirAnswer, placeholder: 'farkal-reply:…' });
      link.opened.then(
        () => host?.adopt(link),
        () => (message.textContent = t.manual.failed),
      );
      body.replaceChildren(
        h('p', {}, t.manual.sendInvite),
        inviteField,
        copyButton(t.manual.copyInvite, () => invite),
        h('p', {}, t.manual.pasteAnswer),
        answerField,
        button(t.manual.connect, async () => {
          message.textContent = '';
          try {
            await link.acceptAnswer(await unpackText('reply', answerField.value));
          } catch {
            message.textContent = t.manual.badAnswer;
          }
        }),
      );
    });
    body.append(create);
    return h('details', {}, h('summary', {}, t.manual.summary), h('p', {}, t.manual.text), body, message);
  };

  intro();
  return {
    el,
    active: () => !!host,
    dispose() {
      abort.abort();
      host?.close();
    },
  };
}
