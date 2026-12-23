import { t } from '../i18n';
import type { Stage } from '../net/target';
import type { StageCommand } from './stage.worker';

const PREFIX = 'farkal-';

/**
 * İnen dosyaların beklediği, tarayıcının siteye ayırdığı gizli disk alanı (OPFS).
 * Kullanıcının klasörüne hiçbir şey yazılmadan önce tüm dosyalar burada tamamlanıp doğrulanır.
 */
export class DiskStage implements Stage {
  private worker = new Worker(new URL('./stage.worker.ts', import.meta.url), { type: 'module' });
  private calls = new Map<number, { resolve(v: unknown): void; reject(e: unknown): void }>();
  private nextCall = 1;
  private ready = new Map<string, number>();
  private release: () => void = () => {};

  private constructor(private name: string) {
    this.worker.onmessage = (e: MessageEvent<{ call: number; value?: unknown; error?: unknown }>) => {
      const { call, value, error } = e.data;
      const c = this.calls.get(call);
      this.calls.delete(call);
      if (error) c?.reject(error);
      else c?.resolve(value);
    };
    this.worker.onerror = () => {
      for (const c of this.calls.values()) c.reject(new Error(t.get.storage));
      this.calls.clear();
    };
  }

  static async open(): Promise<DiskStage> {
    await sweep().catch(() => {});
    const name = PREFIX + crypto.randomUUID();
    const stage = new DiskStage(name);
    // Kilit, sekme açık kaldıkça bu alanın başka sekmece "artık" sanılıp silinmesini önler.
    await new Promise<void>((locked) => {
      void navigator.locks.request(name, () => {
        locked();
        return new Promise<void>((resolve) => (stage.release = resolve));
      });
    });
    await stage.call({ op: 'init', dir: name });
    return stage;
  }

  private call(command: StageCommand, transfer: Transferable[] = []): Promise<unknown> {
    const call = this.nextCall++;
    return new Promise((resolve, reject) => {
      this.calls.set(call, { resolve, reject });
      this.worker.postMessage({ call, command }, transfer);
    });
  }

  has = (hash: string): boolean => this.ready.has(hash);
  crc = (hash: string): number => this.ready.get(hash)!;

  begin(id: number, hash: string): void {
    // Açma hatası (ör. alan yok) ilk yazma veya bitirme adımında görünür.
    void this.call({ op: 'begin', id, name: hash });
  }

  async write(id: number, data: Uint8Array<ArrayBuffer>): Promise<void> {
    await this.call({ op: 'write', id, data }, [data.buffer]);
  }

  async finish(id: number): Promise<{ hash: string; crc: number }> {
    return (await this.call({ op: 'finish', id })) as { hash: string; crc: number };
  }

  accept(hash: string, crc: number): void {
    this.ready.set(hash, crc);
  }

  async discard(id: number): Promise<void> {
    await this.call({ op: 'discard', id });
  }

  private async dir(): Promise<FileSystemDirectoryHandle> {
    return (await navigator.storage.getDirectory()).getDirectoryHandle(this.name);
  }

  async file(hash: string): Promise<File> {
    if (!this.ready.has(hash)) throw new Error('doğrulanmamış dosya');
    return (await (await this.dir()).getFileHandle(hash)).getFile();
  }

  async remove(hash: string): Promise<void> {
    this.ready.delete(hash);
    await (await this.dir()).removeEntry(hash).catch(() => {});
  }

  async close(): Promise<void> {
    this.worker.terminate();
    this.release();
    await (await navigator.storage.getDirectory()).removeEntry(this.name, { recursive: true }).catch(() => {});
  }
}

/** Çöken veya kapatılan sekmelerden kalan geçici dosyaları siler. */
async function sweep(): Promise<void> {
  const root = await navigator.storage.getDirectory();
  for await (const name of root.keys()) {
    if (!name.startsWith(PREFIX)) continue;
    await navigator.locks.request(name, { ifAvailable: true }, async (lock) => {
      if (lock) await root.removeEntry(name, { recursive: true });
    });
  }
}

/** Geçici alanda kalan yer; tarayıcı söylemiyorsa null. */
export async function freeSpace(): Promise<number | null> {
  const { quota, usage } = await navigator.storage.estimate();
  return quota === undefined ? null : quota - (usage ?? 0);
}
