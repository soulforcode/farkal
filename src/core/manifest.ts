import type { Reason } from '../i18n/tr';
import type { RemoteFile } from './compare';
import { pathKey, pathProblem } from './paths';

export const MAX_FILES = 200_000;
export type Entry = [path: string, size: number, hash: string];

export interface Manifest {
  files: RemoteFile[];
  rejected: { path: string; reason: Reason }[];
}

/** Karşı tarafın gönderdiği listeyi doğrular; şüpheli satırları gerekçesiyle ayırır. */
export function readManifest(entries: unknown[]): Manifest {
  const files: RemoteFile[] = [];
  const rejected: Manifest['rejected'] = [];
  const seen = new Set<string>();

  entries.forEach((raw, index) => {
    const [path, size, hash] = Array.isArray(raw) ? raw : [];
    const reject = (reason: Reason) => void rejected.push({ path: String(path).slice(0, 200), reason });
    const problem = pathProblem(path);
    if (problem) return reject(problem);
    if (!Number.isSafeInteger(size) || size < 0) return reject('size');
    if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) return reject('hash');
    const key = pathKey(path);
    if (seen.has(key)) return reject('duplicate');
    seen.add(key);
    files.push({ index, path, size, hash });
  });

  // "a" hem dosya hem klasör olamaz.
  const folders = new Set<string>();
  for (const f of files) {
    const parts = pathKey(f.path).split('/');
    for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join('/'));
  }
  const ok = files.filter((f) => {
    if (!folders.has(pathKey(f.path))) return true;
    rejected.push({ path: f.path, reason: 'folder' });
    return false;
  });
  return { files: ok, rejected };
}

/** Listeyi veri kanalının kaldıracağı parçalara böler. */
export function* manifestBatches(entries: Entry[], maxBytes = 40_000): Generator<Entry[]> {
  let batch: Entry[] = [];
  let bytes = 0;
  for (const e of entries) {
    const len = e[0].length * 3 + 100;
    if (batch.length && bytes + len > maxBytes) {
      yield batch;
      batch = [];
      bytes = 0;
    }
    batch.push(e);
    bytes += len;
  }
  if (batch.length) yield batch;
}
