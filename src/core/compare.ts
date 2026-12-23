import { locale } from '../i18n/locale';
import { pathKey } from './paths';

export interface RemoteFile {
  /** Karşı tarafın listesindeki sıra; dosya yolla değil bu sayıyla istenir. */
  index: number;
  path: string;
  size: number;
  hash: string;
}

export interface LocalFile {
  path: string;
  size: number;
  /** undefined: hesaplanmadı (gerekmedi). null: dosya okunamadı. */
  hash?: string | null;
}

export type Kind = 'new' | 'changed' | 'same' | 'extra';

export interface Row {
  kind: Kind;
  path: string;
  remote?: RemoteFile;
  local?: LocalFile;
}

/**
 * Özeti hesaplanması gereken yerel dosyalar. Boyutu farklı olan bir dosyanın içeriği
 * kesin olarak farklıdır, okumaya gerek yoktur; boyut eşitse son sözü özet söyler.
 */
export function filesToHash<T extends LocalFile>(remote: RemoteFile[], local: T[]): T[] {
  const byKey = new Map(remote.map((f) => [pathKey(f.path), f]));
  return local.filter((f) => byKey.get(pathKey(f.path))?.size === f.size);
}

export function compare(remote: RemoteFile[], local: LocalFile[]): Row[] {
  const rest = new Map(local.map((f) => [pathKey(f.path), f]));
  const rows: Row[] = [];
  for (const r of remote) {
    const key = pathKey(r.path);
    const l = rest.get(key);
    rest.delete(key);
    const kind: Kind = !l ? 'new' : l.size === r.size && l.hash === r.hash ? 'same' : 'changed';
    // Var olan dosyada yerel yazım korunur (Data/ ile data/ gibi).
    rows.push({ kind, path: l?.path ?? r.path, remote: r, local: l });
  }
  for (const l of rest.values()) rows.push({ kind: 'extra', path: l.path, local: l });
  const order = new Intl.Collator(locale, { numeric: true });
  return rows.sort((a, b) => order.compare(a.path, b.path));
}
