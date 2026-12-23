import { BACKUP_DIR } from '../config';
import { parseCode } from '../core/code';
import { compare, filesToHash, type LocalFile, type Row } from '../core/compare';
import { formatSize, formatTime, totalSize } from '../core/format';
import { isExecutable } from '../core/paths';
import type { Folder, ScannedFile } from '../fs/folder';
import { hashFiles } from '../fs/hash';
import { backupStamp, checkFolder, explain, isBlockedByBrowser, type PlaceItem, type PlaceResult, placeFiles } from '../fs/place';
import { DiskStage, freeSpace } from '../fs/stage';
import { t } from '../i18n';
import { buildPackage } from '../install/package';
import { Link } from '../net/link';
import { join, type JoinState, packText, unpackText } from '../net/pair';
import { type Failure, type RemoteFolder, TargetSession } from '../net/target';
import { diffList, remoteOf } from './diff-list';
import { button, copyButton, h, meter, notice, rich, throttle } from './dom';
import { fileMap } from './filemap';
import { folderPicker } from './picker';
import type { View } from './view';

const canWriteFolders = 'showDirectoryPicker' in window;
const isWindows = /Windows/.test(navigator.userAgent);

/** İndiricinin (eski sürümde kalan kişinin) ekranı: bağlanır, farkları görür, seçtiklerini indirir ve yerleştirir. */
export function targetView(goHome: () => void, initialCode: string): View {
  const lifetime = new AbortController();
  const el = h('section', { class: 'flow' });
  let folder: Folder | null = null;
  let code = initialCode;
  let stage: DiskStage | undefined;
  let link: Link | undefined;
  let busy = false;
  let cleanup: () => void = () => {};
  /** Yerel özetler; yeniden bağlanınca dosyalar baştan okunmaz. */
  const localHashes = new Map<ScannedFile, string | null>();
  /** Kullanıcının seçimi yeniden bağlanınca korunur. */
  let unchecked = new Set<string>();

  // --- 1. Kod ve klasör -------------------------------------------------

  const intro = (message?: HTMLElement) => {
    busy = false;
    const codeField = h('input', {
      type: 'text',
      id: 'code',
      value: code,
      placeholder: 'XXXX-XXXX-XXXX',
      autocomplete: 'off',
      spellcheck: false,
    });
    const codeError = h('p', { class: 'error-text', role: 'status' });
    const go = button(t.join.go, () => {
      const parsed = parseCode(codeField.value);
      if (!parsed) {
        codeError.textContent = t.join.badCode;
        return codeField.focus();
      }
      code = parsed;
      void connect(joinByCode);
    }, 'primary');
    const update = () => (go.disabled = !folder);
    codeField.oninput = () => (codeError.textContent = '');

    // Geri dönüldüğünde seçili klasör korunur.
    const picker = folderPicker((f) => {
      folder = f;
      localHashes.clear();
      unchecked = new Set();
      update();
    }, folder);

    el.replaceChildren(
      h('h1', {}, t.join.title),
      h('p', { class: 'lead' }, t.join.lead),
      ...(message ? [message] : []),
      notice('warn', t.join.trust, h('p', {}, t.join.trustText)),
      h('label', { class: 'field', htmlFor: 'code' }, t.join.code, codeField),
      codeError,
      h('p', { class: 'field' }, t.join.folder),
      picker,
      h('div', { class: 'actions' }, go, button(t.back, goHome, 'quiet')),
      manual(),
    );
    update();
  };

  const manual = () => {
    const body = h('div', {});
    const message = h('p', { class: 'error-text', role: 'status' });
    const inviteField = h('textarea', { rows: 4, ariaLabel: t.manual.invite, placeholder: 'farkal-invite:…' });
    body.append(
      h('p', {}, t.manual.pasteInvite),
      inviteField,
      button(t.manual.createAnswer, async () => {
        message.textContent = '';
        if (!folder) return void (message.textContent = t.manual.pickFirst);
        const l = new Link(true);
        try {
          const answer = await packText('reply', await l.createAnswer(await unpackText('invite', inviteField.value)));
          body.replaceChildren(
            h('p', {}, t.manual.sendAnswer),
            h('textarea', { readOnly: true, value: answer, rows: 4, ariaLabel: t.manual.answer }),
            copyButton(t.manual.copyAnswer, () => answer),
          );
          lifetime.signal.addEventListener('abort', () => l.bye(), { once: true });
          await l.opened;
          void connect(async () => l);
        } catch {
          l.bye();
          if (!lifetime.signal.aborted) message.textContent = t.manual.badInvite;
        }
      }),
    );
    return h('details', {}, h('summary', {}, t.manual.summary), body, message);
  };

  // --- 2. Bağlanma ve karşılaştırma ---------------------------------------

  type Connector = (signal: AbortSignal, onState: (text: string) => void) => Promise<Link>;

  const joinByCode: Connector = (signal, onState) => {
    let relays = 0;
    let state: JoinState = 'searching';
    const paint = () => {
      if (state === 'connecting') onState(t.join.connecting);
      else if (state === 'busy') onState(t.join.busy);
      else if (state === 'not-found') onState(relays ? t.join.notFound : t.join.noRelays);
      else onState(t.join.searching);
    };
    return join(
      code,
      signal,
      (s) => {
        state = s;
        paint();
      },
      (n) => {
        relays = n;
        paint();
      },
    );
  };

  const connect = async (connector: Connector) => {
    busy = true;
    const attempt = new AbortController();
    const signal = AbortSignal.any([attempt.signal, lifetime.signal]);
    const status = h('p', { class: 'status', role: 'status', data: { kind: 'wait' } }, t.join.starting);
    const m = meter(t.join.readingYours);
    m.el.hidden = true;
    el.replaceChildren(
      h('h1', {}, t.join.comparing),
      status,
      m.el,
      h('div', { class: 'actions' }, button(t.cancel, () => attempt.abort())),
    );

    let session: TargetSession;
    try {
      stage ??= await DiskStage.open();
      link = await connector(signal, (text) => (status.textContent = text));
      session = new TargetSession(link, stage);
    } catch (e) {
      if (lifetime.signal.aborted) return;
      if (attempt.signal.aborted) return intro();
      return intro(
        stage
          ? notice('error', t.join.noDirect, h('p', {}, t.join.noDirectText))
          : notice('error', t.join.noStorage, h('p', {}, `${t.join.noStorageText} (${explain(e)})`)),
      );
    }

    try {
      status.textContent = t.join.listing;
      const cancelled = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
      cancelled.catch(() => {});
      const remote = await Promise.race([session.manifest, cancelled]);
      status.textContent = t.join.hashing;

      const need = filesToHash(remote.files, folder!.files).filter((f) => !localHashes.has(f));
      const total = totalSize(need) || 1;
      m.el.hidden = need.length === 0;
      const hashes = await hashFiles(need, signal, (bytes, done) =>
        m.set(bytes / total, `${t.filesOf(done, need.length)}, ${formatSize(bytes)} / ${formatSize(total)}`),
      );
      need.forEach((f, i) => localHashes.set(f, hashes[i]!));
      const local: LocalFile[] = folder!.files.map((f) => ({ path: f.path, size: f.size, hash: localHashes.get(f) }));
      review(session, remote, compare(remote.files, local));
    } catch {
      link.bye();
      if (lifetime.signal.aborted) return;
      if (attempt.signal.aborted) return intro();
      intro(notice('error', t.join.failed, h('p', {}, t.join.failedText)));
    }
  };

  // --- 3. Farkları gözden geçirme, indirme, yerleştirme ----------------------

  const review = (session: TargetSession, remote: RemoteFolder, rows: Row[]) => {
    cleanup();
    const wanted = rows.filter((r) => r.kind === 'new' || r.kind === 'changed');
    const matching = rows.some((r) => r.kind === 'same' || r.kind === 'changed');
    const banner = h('div', { class: 'stack' });
    const panel = h('div', { class: 'dock' });
    let lost = false;
    let state: 'choosing' | 'downloading' | 'ready' | 'placing' = 'choosing';

    const reconnect = () => {
      cleanup();
      void connect(joinByCode);
    };

    session.onWeak = (weak) => banner.replaceChildren(...(weak ? [notice('warn', t.diff.weak)] : []));
    session.onClose = (reason) => {
      lost = true;
      // Dosyalar indiyse karşı tarafa artık gerek yok.
      if (state === 'ready' || state === 'placing') return banner.replaceChildren();
      banner.replaceChildren(
        notice(
          'error',
          reason === 'bye' ? t.diff.ended : t.diff.lost,
          h('p', {}, t.diff.lostText),
          button(t.diff.reconnect, reconnect, 'primary'),
        ),
      );
      if (state === 'choosing') choose();
    };

    if (!wanted.length) {
      busy = false;
      link?.bye();
      const extra = rows.filter((r) => r.kind === 'extra').length;
      el.replaceChildren(
        h('h1', {}, remote.rejected.length ? t.diff.nothing : t.diff.upToDate),
        h('p', { class: 'lead' }, t.diff.allSame(remote.files.length), extra > 0 && ` ${t.diff.extraKept(extra)}`),
        diffList(rows, remote.rejected, () => false, () => {}).el,
        h('div', { class: 'actions' }, button(t.home, goHome, 'primary')),
      );
      return;
    }

    const map = fileMap(rows);
    for (const r of wanted) if (stage!.has(r.remote!.hash)) map.markDone(r.remote!.hash);
    cleanup = () => {
      map.dispose();
      cleanup = () => {};
    };

    const list = diffList(
      rows,
      remote.rejected,
      (r) => !unchecked.has(r.path),
      () => {
        const selected = new Set(list.selected());
        unchecked = new Set(wanted.filter((r) => !selected.has(r)).map((r) => r.path));
        choose();
      },
    );

    const needBytes = totalSize(remoteOf(wanted));
    const allBytes = totalSize(remote.files);
    const need = formatSize(needBytes);

    el.replaceChildren(
      h('h1', {}, t.diff.title(wanted.length)),
      h(
        'p',
        { class: 'lead' },
        ...rich(needBytes < allBytes ? t.diff.saving(remote.files.length, formatSize(allBytes), need) : t.diff.total(need)),
        remote.folder && remote.folder !== folder!.name && ` ${t.diff.theirFolder(remote.folder)}`,
      ),
      h(
        'figure',
        {},
        map.el,
        h(
          'figcaption',
          {},
          ...(['changed', 'new', 'extra', 'same'] as const).map((k) => h('span', { class: 'key', data: { kind: k } }, t.diff.keys[k])),
        ),
      ),
      ...(folder!.files.length && !matching ? [notice('warn', t.diff.unrelated, h('p', {}, t.diff.unrelatedText))] : []),
      banner,
      list.el,
      panel,
    );

    const choose = (extraMessage?: HTMLElement) => {
      state = 'choosing';
      list.lock(false);
      const selected = list.selected();
      const missing = remoteOf(selected).filter((f) => !stage!.has(f.hash));
      const bytes = totalSize([...new Map(missing.map((f) => [f.hash, f])).values()]);
      const go = button(missing.length ? t.get.button(selected.length, formatSize(bytes)) : t.get.next, () => void download(), 'primary');
      go.disabled = !selected.length || (lost && missing.length > 0);
      panel.replaceChildren(
        ...(extraMessage ? [extraMessage] : []),
        h(
          'div',
          { class: 'actions' },
          go,
          button(t.dismiss, goHome, 'quiet'),
          !selected.length && h('span', { class: 'muted' }, t.get.pickOne),
        ),
      );
    };

    const download = async () => {
      const selected = list.selected();
      const files = remoteOf(selected).filter((f) => !stage!.has(f.hash));
      const unique = [...new Map(files.map((f) => [f.hash, f])).values()];
      const total = totalSize(unique);
      const free = await freeSpace();
      if (free !== null && free < total) {
        return choose(notice('error', t.get.noSpace, h('p', {}, t.get.noSpaceText(formatSize(total), formatSize(free)))));
      }

      state = 'downloading';
      list.lock(true);
      const m = meter(t.get.downloading);
      panel.replaceChildren(m.el, h('div', { class: 'actions' }, button(t.get.cancel, () => session.cancel())));

      let got = 0;
      let count = 0;
      let current = '';
      const started = performance.now();
      const paint = throttle(() => {
        const seconds = (performance.now() - started) / 1000;
        const speed = got / Math.max(seconds, 0.1);
        const left = seconds > 2 && speed > 0 ? `, ${t.get.remaining(formatTime((total - got) / speed))}` : '';
        m.set(
          total ? got / total : 1,
          `${t.filesOf(count, unique.length)}, ${formatSize(got)} / ${formatSize(total)}, ${t.perSecond(formatSize(speed))}${left}. ${current}`,
        );
      });
      const result = await session.download(unique, (bytes, file, verified) => {
        got += bytes;
        current = file.path;
        if (verified) {
          count++;
          map.markDone(file.hash);
        }
        paint();
      });
      if (lifetime.signal.aborted) return;

      if (result.outcome === 'cancelled') return choose(notice('info', t.get.cancelled, h('p', {}, t.get.cancelledText)));
      if (result.outcome === 'lost') return choose();
      if (result.outcome === 'storage') {
        return choose(notice('error', t.get.storage, h('p', {}, `${explain(result.error)} ${t.get.untouched}`)));
      }
      ready(result.failures);
    };

    const ready = (failures: Failure[]) => {
      const items: PlaceItem[] = list
        .selected()
        .filter((r) => stage!.has(r.remote!.hash))
        .map((r) => ({ path: r.path, hash: r.remote!.hash, size: r.remote!.size, oldSize: r.local?.size }));
      const failed =
        failures.length > 0 &&
        notice(
          'error',
          t.get.failed(failures.length),
          h(
            'ul',
            { class: 'plain-list' },
            ...failures.slice(0, 50).map((f) => h('li', {}, h('span', { class: 'path' }, f.file.path), `: ${t.reasons[f.reason]}`)),
          ),
        );
      if (!items.length) return choose(failed || undefined);

      state = 'ready';
      // DLL varsa tarayıcı klasöre yazamaz; o zaman tek yol pakettir.
      const direct = canWriteFolders && !items.some((i) => isBlockedByBrowser(i.path));
      const actions = h('div', { class: 'actions' });
      if (direct) actions.append(button(t.get.place, () => void place(items), 'primary'));
      actions.append(button(t.get.zip, () => void savePackage(items), direct ? 'plain' : 'primary'));
      if (failures.length && !lost) actions.append(button(t.get.retryFailed, () => void download()));
      actions.append(button(t.get.backToList, () => choose(), 'quiet'));
      panel.replaceChildren(
        ...(failed ? [failed] : []),
        notice('ok', t.get.ready(items.length), h('p', {}, direct ? t.get.readyDirect : t.get.readyZip)),
        actions,
      );
    };

    /** Panelin üstündeki tek ileti alanı; yenisi eskisinin yerine geçer. */
    const tell = (message: HTMLElement) => {
      panel.querySelector('.told')?.remove();
      message.classList.add('told');
      panel.prepend(message);
    };

    const savePackage = async (items: PlaceItem[]) => {
      const zip = await buildPackage(
        items,
        (hash) => stage!.file(hash),
        (hash) => stage!.crc(hash),
      );
      h('a', { href: URL.createObjectURL(zip), download: `farkal-${backupStamp()}.zip` }).click();
      tell(
        notice(
          'info',
          t.get.saving,
          h(
            'ol',
            {},
            h('li', {}, t.get.step1),
            h('li', {}, t.get.step2),
            h('li', {}, ...rich(isWindows ? t.get.step3 : t.get.step3Other)),
          ),
          isWindows && h('p', { class: 'muted' }, ...rich(t.get.warning)),
        ),
      );
    };

    const place = async (items: PlaceItem[]) => {
      const refuse = (title: string, text: string) => tell(notice('error', title, h('p', {}, text)));
      let root: FileSystemDirectoryHandle;
      try {
        root = await window.showDirectoryPicker!({ id: 'farkal', mode: 'readwrite' });
      } catch {
        return refuse(t.place.notOpened, t.place.notOpenedText);
      }
      const check = await checkFolder(root, items);
      if (!check.ok && check.reason === 'different') return refuse(t.place.different, t.place.differentText(folder!.name));
      if (!check.ok) return refuse(t.place.blocked, t.place.blockedText(check.paths.slice(0, 5).join(', ')));

      const overwrite = items.filter((i) => i.oldSize !== undefined).length;
      const programs = items.filter((i) => isExecutable(i.path)).length;
      const stamp = backupStamp();
      if (!(await confirmPlace(root.name, overwrite, items.length - overwrite, programs, stamp))) return;

      state = 'placing';
      banner.replaceChildren();
      const m = meter(t.place.placing);
      panel.replaceChildren(m.el);
      let count = 0;
      const paint = throttle(() => m.set(count / items.length, t.filesOf(count, items.length)));
      const results = await placeFiles(root, items, (hash) => stage!.file(hash), stamp, () => {
        count++;
        paint();
      });
      // Yerine konan içerik geçici alandan silinir; başarısız dosyanın içeriği kalır.
      const keep = new Set(results.filter((r) => r.error).map((r) => r.item.hash));
      for (const hash of new Set(items.map((i) => i.hash))) if (!keep.has(hash)) await stage!.remove(hash);
      if (!lifetime.signal.aborted) finish(results, stamp);
    };

    const finish = (results: PlaceResult[], stamp: string) => {
      const failed = results.filter((r) => r.error);
      const placed = results.length - failed.length;
      const backups = results.filter((r) => r.backedUp).length;
      const skipped = wanted.length - results.length;
      busy = failed.length > 0;
      cleanup();
      link?.bye();
      el.replaceChildren(
        h('h1', {}, failed.length ? t.place.incomplete : skipped ? t.place.partly : t.place.done),
        h('p', { class: 'lead' }, t.place.placed(placed), skipped > 0 && ` ${t.place.skipped(skipped)}`),
        ...(backups ? [h('p', {}, ...rich(t.place.backups(backups, `${BACKUP_DIR}/${stamp}`)))] : []),
        ...(failed.length
          ? [
              notice(
                'error',
                t.place.failed(failed.length),
                h('ul', { class: 'plain-list' }, ...failed.map((f) => h('li', {}, h('span', { class: 'path' }, f.item.path), `: ${f.error}`))),
              ),
            ]
          : []),
        panel,
      );
      const retryItems = failed.map((f) => f.item);
      panel.replaceChildren(
        h(
          'div',
          { class: 'actions' },
          failed.length > 0 && button(t.retry, () => void place(retryItems), 'primary'),
          failed.length > 0 && button(t.place.zipRest, () => void savePackage(retryItems)),
          button(t.home, goHome, failed.length ? 'quiet' : 'primary'),
        ),
      );
    };

    choose();
    // Yeniden bağlanıldıysa ve seçilenlerin hepsi zaten indiyse kullanıcı "Devam et" görür.
  };

  intro();
  return {
    el,
    active: () => busy,
    dispose() {
      lifetime.abort();
      cleanup();
      link?.bye();
      void stage?.close();
    },
  };
}

function confirmPlace(folder: string, overwrite: number, added: number, programs: number, stamp: string): Promise<boolean> {
  return new Promise((resolve) => {
    const dialog = h('dialog', {});
    dialog.setAttribute('aria-labelledby', 'confirm-title');
    dialog.append(
      h('h2', { id: 'confirm-title' }, t.place.confirm(folder)),
      h(
        'ul',
        {},
        overwrite > 0 && h('li', {}, ...rich(t.place.overwrite(overwrite, `${BACKUP_DIR}/${stamp}`))),
        added > 0 && h('li', {}, t.place.add(added)),
        h('li', {}, t.place.noDelete),
        programs > 0 && h('li', {}, t.place.executables(programs)),
      ),
      h('p', {}, t.place.closeProgram),
      h(
        'form',
        { method: 'dialog' },
        h('button', { class: 'primary', value: 'yes' }, overwrite ? t.place.backupAndPlace : t.place.justPlace),
        h('button', { class: 'plain', value: 'no', autofocus: true }, t.dismiss),
      ),
    );
    dialog.onclose = () => {
      dialog.remove();
      resolve(dialog.returnValue === 'yes');
    };
    document.body.append(dialog);
    dialog.showModal();
  });
}
