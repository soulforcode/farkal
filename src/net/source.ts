import { type Entry, MAX_FILES, manifestBatches } from '../core/manifest';
import type { CloseReason, Wire } from './link';

const FRAME = 64 * 1024;
const READ = 1024 * 1024;
/** Karşı taraf diske yazıp onaylamadan en çok bu kadar veri yolda olabilir. */
export const WINDOW = 8 * 1024 * 1024;

export interface SourceFile {
  path: string;
  size: number;
  hash: string;
  open(): Promise<File>;
}

export interface SourceEvents {
  progress(sentBytes: number, sentFiles: number, current: string | null): void;
  close(reason: CloseReason): void;
  weak(weak: boolean): void;
}

/** Listeyi yollar, istenen dosyaları sırayla ve parça parça gönderir. */
export class SourceSession {
  private queue: { id: number; file: SourceFile }[] = [];
  private current?: number;
  private currentCancelled = false;
  private inFlight = 0;
  private wake?: () => void;
  private sentBytes = 0;
  private sentFiles = 0;

  constructor(
    private wire: Wire,
    private files: SourceFile[],
    folder: string,
    private events: SourceEvents,
  ) {
    wire.attach({
      text: (m) => this.receive(m),
      binary: () => {},
      close: (reason) => {
        this.queue = [];
        this.wake?.();
        events.close(reason);
      },
      weak: (w) => events.weak(w),
    });
    wire.send({ t: 'folder', v: 1, name: folder });
    const entries = files.map((f): Entry => [f.path, f.size, f.hash]);
    for (const batch of manifestBatches(entries)) wire.send({ t: 'list', files: batch });
    wire.send({ t: 'listEnd', count: files.length });
  }

  private receive(m: Record<string, unknown>): void {
    if (m.t === 'ack' && Number.isSafeInteger(m.n) && (m.n as number) > 0) {
      this.inFlight = Math.max(0, this.inFlight - (m.n as number));
      this.wake?.();
    }
    if (!Number.isSafeInteger(m.id)) return;
    const id = m.id as number;
    if (m.t === 'get') {
      // Yol değil sıra numarası istenir: paylaşılan liste dışında hiçbir dosya açılamaz.
      const file = this.files[m.i as number];
      if (!file || this.queue.length > MAX_FILES) return this.wire.send({ t: 'fail', id, reason: 'missing' });
      this.queue.push({ id, file });
      void this.run();
    }
    if (m.t === 'cancel') {
      this.queue = this.queue.filter((q) => q.id !== id);
      if (id === this.current) this.currentCancelled = true;
      this.wake?.();
    }
  }

  private async run(): Promise<void> {
    if (this.current !== undefined) return;
    for (let next = this.queue.shift(); next && !this.wire.closed; next = this.queue.shift()) {
      const { id, file } = next;
      this.current = id;
      this.currentCancelled = false;
      try {
        if (await this.sendFile(id, file)) {
          this.sentFiles++;
          this.wire.send({ t: 'done', id });
        }
      } catch {
        this.wire.send({ t: 'fail', id, reason: 'unreadable' });
      }
    }
    this.current = undefined;
    this.events.progress(this.sentBytes, this.sentFiles, null);
  }

  private async sendFile(id: number, entry: SourceFile): Promise<boolean> {
    const file = await entry.open();
    if (file.size !== entry.size) throw new Error('changed');
    for (let at = 0; at < file.size; at += READ) {
      const block = new Uint8Array(await file.slice(at, at + READ).arrayBuffer());
      for (let i = 0; i < block.length; i += FRAME) {
        const part = block.subarray(i, i + FRAME);
        while (this.inFlight + part.length > WINDOW && !this.stopped) {
          await new Promise<void>((resolve) => (this.wake = resolve));
        }
        if (this.stopped) return false;
        const frame = new Uint8Array(4 + part.length);
        new DataView(frame.buffer).setUint32(0, id);
        frame.set(part, 4);
        this.inFlight += part.length;
        await this.wire.sendBinary(frame.buffer);
        this.sentBytes += part.length;
      }
      this.events.progress(this.sentBytes, this.sentFiles, entry.path);
    }
    return !this.stopped;
  }

  private get stopped(): boolean {
    return this.wire.closed || this.currentCancelled;
  }
}
