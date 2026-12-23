import { isOwnPath } from '../core/paths';

/*
 * Klasör bilerek showDirectoryPicker ile okunmaz: Chrome ve Edge o yolda DLL, LNK, URL gibi
 * "tehlikeli" türleri hiçbir uyarı vermeden listeden atlar ve Program Files'ı reddeder.
 * <input webkitdirectory> ve sürükle-bırak bütün dosyaları gösterir.
 */

export interface ScannedFile {
  path: string;
  size: number;
  open(): Promise<File>;
}

export interface Folder {
  name: string;
  files: ScannedFile[];
  /** Listelenirken okunamayan öğeler. */
  unreadable: string[];
}

export function readFileList(list: FileList): Folder {
  const files: ScannedFile[] = [];
  let name = '';
  for (const file of list) {
    const [top, ...rest] = file.webkitRelativePath.split('/');
    name = top ?? '';
    const path = rest.join('/');
    if (!isOwnPath(path)) files.push({ path, size: file.size, open: async () => file });
  }
  return { name, files, unreadable: [] };
}

/** Sayfaya bırakılan klasörü okur. */
export async function readDropped(root: FileSystemDirectoryEntry, signal: AbortSignal, onCount: (n: number) => void): Promise<Folder> {
  const files: ScannedFile[] = [];
  const unreadable: string[] = [];

  const list = async (dir: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> => {
    const reader = dir.createReader();
    const all: FileSystemEntry[] = [];
    // readEntries her çağrıda en çok 100 öğe verir; boş dönene kadar sürdürülür.
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
      if (!batch.length) return all;
      all.push(...batch);
    }
  };

  const walk = async (dir: FileSystemDirectoryEntry, prefix: string): Promise<void> => {
    let entries: FileSystemEntry[];
    try {
      entries = await list(dir);
    } catch {
      unreadable.push(prefix || root.name);
      return;
    }
    for (const entry of entries) {
      signal.throwIfAborted();
      const path = prefix + entry.name;
      if (isOwnPath(path)) continue;
      if (entry.isDirectory) await walk(entry as FileSystemDirectoryEntry, `${path}/`);
      else {
        try {
          const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
          files.push({ path, size: file.size, open: async () => file });
          if (files.length % 100 === 0) onCount(files.length);
        } catch {
          unreadable.push(path);
        }
      }
    }
  };

  await walk(root, '');
  return { name: root.name, files, unreadable };
}
