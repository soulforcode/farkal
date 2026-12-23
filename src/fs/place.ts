import { BACKUP_DIR } from '../config';
import { t } from '../i18n';

export interface PlaceItem {
  path: string;
  hash: string;
  size: number;
  /** Karşılaştırma sırasında indiricide bulunan eski dosyanın boyutu. */
  oldSize?: number;
}

/**
 * Chrome ve Edge'in klasöre yazdırmadığı bilinen türler. Liste tarayıcı sürümüne göre
 * değişebilir; kesin yanıtı, yazmadan önce checkFolder verir.
 */
export const isBlockedByBrowser = (path: string): boolean => /\.(dll|lnk|url|scf|local|cpl|scr|ocx|sys|drv|msi)$/i.test(path);

export type FolderCheck = { ok: true } | { ok: false; reason: 'different' } | { ok: false; reason: 'blocked'; paths: string[] };

/** Hiçbir şey yazmadan: doğru klasör mü ve tarayıcı bütün adları kabul ediyor mu? */
export async function checkFolder(root: FileSystemDirectoryHandle, items: PlaceItem[]): Promise<FolderCheck> {
  const blocked: string[] = [];
  let expected = 0;
  let found = 0;
  for (const item of items) {
    if (item.oldSize !== undefined) expected++;
    const parts = item.path.split('/');
    const name = parts.pop()!;
    try {
      // Alt klasör henüz yoksa ad, var olan en yakın klasörde sınanır.
      let dir = root;
      let exists = true;
      for (const part of parts) {
        const next: FileSystemDirectoryHandle | null = await dir.getDirectoryHandle(part).catch((e) => {
          if (e instanceof TypeError) throw e;
          return null;
        });
        if (next) dir = next;
        else exists = false;
      }
      if ((await find(dir, name)) && exists && item.oldSize !== undefined) found++;
    } catch (e) {
      if (e instanceof TypeError) blocked.push(item.path);
    }
  }
  if (blocked.length) return { ok: false, reason: 'blocked', paths: blocked };
  if (expected > 0 && found === 0) return { ok: false, reason: 'different' };
  return { ok: true };
}

export interface PlaceResult {
  item: PlaceItem;
  backedUp: boolean;
  /** Yoksa dosya yerine kondu. */
  error?: string;
}

/** `2026-12-23_14-05-09`: Windows'ta geçerli, sıralanabilir klasör adı. */
export function backupStamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

async function folderFor(root: FileSystemDirectoryHandle, path: string): Promise<[FileSystemDirectoryHandle, string]> {
  const parts = path.split('/');
  const name = parts.pop()!;
  let dir = root;
  for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: true });
  return [dir, name];
}

async function find(dir: FileSystemDirectoryHandle, name: string): Promise<FileSystemFileHandle | null> {
  try {
    return await dir.getFileHandle(name);
  } catch (e) {
    if (e instanceof DOMException && e.name === 'NotFoundError') return null;
    throw e;
  }
}

/**
 * Tarayıcı önce yan bir geçici dosyaya yazar, kapanışta asıl dosyanın yerine koyar.
 * Yarıda kalırsa asıl dosya olduğu gibi durur.
 */
async function write(target: FileSystemFileHandle, source: Blob): Promise<void> {
  await source.stream().pipeTo(await target.createWritable());
  const written = (await target.getFile()).size;
  if (written !== source.size) throw new Error(`${t.errors.size} (${written} / ${source.size})`);
}

async function placeOne(
  root: FileSystemDirectoryHandle,
  item: PlaceItem,
  source: Blob,
  stamp: string,
): Promise<{ backedUp: boolean }> {
  const [dir, name] = await folderFor(root, item.path);
  const existing = await find(dir, name);
  if (existing) {
    // Yedek alınamazsa buradan hata çıkar ve eski dosyaya dokunulmaz.
    const [backupDir, backupName] = await folderFor(root, `${BACKUP_DIR}/${stamp}/${item.path}`);
    await write(await backupDir.getFileHandle(backupName, { create: true }), await existing.getFile());
    await write(existing, source);
    return { backedUp: true };
  }
  const created = await dir.getFileHandle(name, { create: true });
  try {
    await write(created, source);
  } catch (e) {
    await dir.removeEntry(name).catch(() => {});
    throw e;
  }
  return { backedUp: false };
}

/** Doğrulanmış dosyaları yerlerine koyar. Biri başarısız olursa diğerleri sürer. */
export async function placeFiles(
  root: FileSystemDirectoryHandle,
  items: PlaceItem[],
  getSource: (hash: string) => Promise<Blob>,
  stamp: string,
  onResult: (r: PlaceResult) => void,
): Promise<PlaceResult[]> {
  const results: PlaceResult[] = [];
  for (const item of items) {
    let result: PlaceResult;
    try {
      result = { item, ...(await placeOne(root, item, await getSource(item.hash), stamp)) };
    } catch (e) {
      result = { item, backedUp: false, error: explain(e) };
    }
    results.push(result);
    onResult(result);
  }
  return results;
}

/** Tarayıcının hata adlarını, ne yapılacağını söyleyen cümlelere çevirir. */
export function explain(e: unknown): string {
  const name = e instanceof Error || e instanceof DOMException ? e.name : '';
  const message = e instanceof Error || e instanceof DOMException ? e.message : String(e);
  switch (name) {
    case 'NoModificationAllowedError':
    case 'InvalidStateError':
    case 'InvalidModificationError':
      return t.errors.inUse;
    case 'NotAllowedError':
      return t.errors.notAllowed;
    case 'AbortError':
      return t.errors.aborted;
    case 'QuotaExceededError':
      return t.errors.full;
    case 'TypeMismatchError':
      return t.errors.type;
    case 'NotFoundError':
      return t.errors.gone;
    case 'TypeError':
      return `${t.errors.name} (${message})`;
    default:
      return message || t.errors.unknown;
  }
}
