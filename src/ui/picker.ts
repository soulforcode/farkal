import { formatSize, totalSize } from '../core/format';
import { type Folder, readDropped, readFileList } from '../fs/folder';
import { t } from '../i18n';
import { button, h, notice } from './dom';

/** Klasör seçme alanı: seçme penceresi veya sürükle-bırak. */
export function folderPicker(onFolder: (f: Folder | null) => void, initial?: Folder | null): HTMLElement {
  const box = h('div', { class: 'drop' });
  let abort: AbortController | undefined;

  const input = h('input', { type: 'file', multiple: true, hidden: true });
  input.webkitdirectory = true;
  input.onchange = () => {
    if (input.files?.length) finish(readFileList(input.files));
    input.value = '';
  };

  const finish = (folder: Folder) => {
    if (!folder.files.length) {
      return empty(notice('error', t.picker.empty, h('p', {}, t.picker.emptyText)));
    }
    show(folder);
    onFolder(folder);
  };

  const show = (folder: Folder) => {
    box.replaceChildren(
      h(
        'div',
        { class: 'picked' },
        h('p', { class: 'folder-name' }, folder.name || t.picker.folder),
        h('p', { class: 'muted' }, `${t.files(folder.files.length)}, ${formatSize(totalSize(folder.files))}`),
        button(t.picker.change, () => empty(), 'quiet'),
      ),
    );
    if (folder.unreadable.length) {
      box.append(
        notice(
          'warn',
          t.picker.unreadable(folder.unreadable.length),
          h('p', { class: 'path' }, folder.unreadable.slice(0, 5).join(', ')),
        ),
      );
    }
  };

  const empty = (message?: Node) => {
    onFolder(null);
    box.replaceChildren(
      h(
        'div',
        { class: 'drop-main' },
        button(t.picker.choose, () => input.click(), 'primary'),
        h('span', { class: 'muted drop-hint' }, t.picker.drop),
      ),
      ...(message ? [message] : []),
      h('p', { class: 'muted' }, t.picker.note),
    );
  };

  box.ondragover = (e) => {
    e.preventDefault();
    box.classList.add('over');
  };
  box.ondragleave = () => box.classList.remove('over');
  box.ondrop = async (e) => {
    e.preventDefault();
    box.classList.remove('over');
    const entry = e.dataTransfer?.items[0]?.webkitGetAsEntry();
    if (!entry?.isDirectory) return empty(notice('error', t.picker.notFolder));
    abort = new AbortController();
    const { signal } = abort;
    const count = h('p', { class: 'muted', role: 'status' }, t.picker.reading);
    box.replaceChildren(count, button(t.dismiss, () => abort?.abort(), 'quiet'));
    try {
      finish(await readDropped(entry as FileSystemDirectoryEntry, signal, (n) => (count.textContent = `${t.picker.reading} ${t.files(n)}`)));
    } catch {
      empty(signal.aborted ? undefined : notice('error', t.picker.failed, h('p', {}, t.picker.failedText)));
    }
  };

  if (initial) show(initial);
  else empty();
  return h('div', {}, box, input);
}
