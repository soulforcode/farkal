import { t } from '../i18n';
import type { ScannedFile } from './folder';

/** Dosyaların SHA-256 özetleri; okunamayan dosya için null. */
export async function hashFiles(
  files: ScannedFile[],
  signal: AbortSignal,
  onProgress: (bytes: number, files: number) => void,
): Promise<(string | null)[]> {
  const result = new Array<string | null>(files.length).fill(null);
  let next = 0;
  let bytes = 0;
  let done = 0;

  const runWorker = async () => {
    const worker = new Worker(new URL('./hash.worker.ts', import.meta.url), { type: 'module' });
    let abandon: (reason: unknown) => void = () => {};
    const stop = () => abandon(signal.reason);
    signal.addEventListener('abort', stop);
    try {
      while (next < files.length) {
        const i = next++;
        const file = await files[i]!.open().catch(() => null);
        if (file) {
          result[i] = await new Promise<string | null>((resolve, reject) => {
            abandon = reject;
            worker.onerror = () => reject(new Error(t.errors.unknown));
            worker.onmessage = (e: MessageEvent<{ bytes?: number; hash?: string | null }>) => {
              if (e.data.bytes) onProgress((bytes += e.data.bytes), done);
              else resolve(e.data.hash ?? null);
            };
            worker.postMessage(file);
          });
        }
        signal.throwIfAborted();
        onProgress(bytes, ++done);
      }
    } finally {
      signal.removeEventListener('abort', stop);
      worker.terminate();
    }
  };

  const count = Math.min(4, navigator.hardwareConcurrency || 2, files.length);
  await Promise.all(Array.from({ length: count }, runWorker));
  return result;
}
