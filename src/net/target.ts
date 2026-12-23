import type { RemoteFile } from '../core/compare';
import { MAX_FILES, type Manifest, readManifest } from '../core/manifest';
import type { Reason } from '../i18n/tr';
import type { CloseReason, Wire } from './link';

/** Küçük dosyalarda her biri için gidiş-dönüş beklenmesin diye önden istenen dosya sayısı. */
const PIPELINE = 16;
const ACK_EVERY = 256 * 1024;

/** İnen verinin doğrulanana kadar beklediği yer (tarayıcıda: gizli geçici alan). */
export interface Stage {
  has(hash: string): boolean;
  begin(id: number, hash: string): void;
  write(id: number, data: Uint8Array<ArrayBuffer>): Promise<void>;
  /** Yazılan içeriğin gerçek SHA-256 özetini verir. */
  finish(id: number): Promise<{ hash: string; crc: number }>;
  accept(hash: string, crc: number): void;
  discard(id: number): Promise<void>;
}

export interface Failure {
  file: RemoteFile;
  reason: Reason;
}

export interface DownloadResult {
  outcome: 'done' | 'cancelled' | 'lost' | 'storage';
  failures: Failure[];
  error?: unknown;
}

export type RemoteFolder = { folder: string } & Manifest;

interface Pending {
  file: RemoteFile;
  received: number;
}

/** bytes: bu adımda gelen (yarım kalan dosya atılırsa eksi) bayt. */
type OnProgress = (bytes: number, file: RemoteFile, verified: boolean) => void;

export class TargetSession {
  readonly manifest: Promise<RemoteFolder>;
  onClose: (reason: CloseReason) => void = () => {};
  onWeak: (weak: boolean) => void = () => {};

  private entries: unknown[] = [];
  private folder = '';
  private gotManifest!: (m: RemoteFolder) => void;
  private lostManifest!: (e: Error) => void;

  private nextId = 1;
  private pending = new Map<number, Pending>();
  private waiting: RemoteFile[] = [];
  private failures: Failure[] = [];
  private finishDownload?: (r: DownloadResult) => void;
  private onProgress: OnProgress = () => {};
  private toAck = 0;
  private writing = 0;

  constructor(
    private wire: Wire,
    private stage: Stage,
  ) {
    this.manifest = new Promise((resolve, reject) => {
      this.gotManifest = resolve;
      this.lostManifest = reject;
    });
    this.manifest.catch(() => {});
    wire.attach({
      text: (m) => void this.receive(m),
      binary: (data) => this.chunk(data),
      close: (reason) => {
        this.lostManifest(new Error('bağlantı koptu'));
        this.end('lost');
        this.onClose(reason);
      },
      weak: (w) => this.onWeak(w),
    });
  }

  /** Seçilen dosyaları indirir. Daha önce doğrulanmış içerik yeniden istenmez. */
  download(files: RemoteFile[], onProgress: OnProgress): Promise<DownloadResult> {
    const wanted = new Map(files.filter((f) => !this.stage.has(f.hash)).map((f) => [f.hash, f]));
    this.waiting = [...wanted.values()];
    this.failures = [];
    this.onProgress = onProgress;
    return new Promise((resolve) => {
      this.finishDownload = resolve;
      if (this.wire.closed) return this.end('lost');
      this.pump();
    });
  }

  cancel(): void {
    this.stopRemote();
    this.end('cancelled');
  }

  private stopRemote(): void {
    for (const id of this.pending.keys()) this.wire.send({ t: 'cancel', id });
  }

  private end(outcome: DownloadResult['outcome'], error?: unknown): void {
    const finish = this.finishDownload;
    if (!finish) return;
    this.finishDownload = undefined;
    this.waiting = [];
    const open = [...this.pending.keys()];
    this.pending.clear();
    const failures = this.failures;
    void Promise.allSettled(open.map((id) => this.stage.discard(id))).then(() => finish({ outcome, failures, error }));
  }

  private pump(): void {
    while (this.pending.size < PIPELINE && this.waiting.length) {
      const file = this.waiting.shift()!;
      const id = this.nextId++;
      this.pending.set(id, { file, received: 0 });
      this.stage.begin(id, file.hash);
      this.wire.send({ t: 'get', id, i: file.index });
    }
    if (!this.pending.size) this.end('done');
  }

  private chunk(data: ArrayBuffer): void {
    if (data.byteLength <= 4) return;
    const id = new DataView(data).getUint32(0);
    const body = new Uint8Array(data, 4);
    const size = body.length;
    const p = this.pending.get(id);
    // İptal edilen dosyanın yoldaki parçaları atılır ama onaylanır; yoksa gönderen bekler.
    if (!p) return this.ack(size);
    if (p.received + size > p.file.size) {
      this.ack(size);
      this.wire.send({ t: 'cancel', id });
      return this.fail(id, p, 'oversize');
    }
    p.received += size;
    this.onProgress(size, p.file, false);
    this.writing++;
    this.stage.write(id, body).then(
      () => {
        this.writing--;
        this.ack(size);
      },
      (error) => {
        this.writing--;
        this.ack(size);
        if (this.pending.has(id)) this.storageError(error);
      },
    );
  }

  /** Onay, veri diske yazıldıktan sonra gider: yavaş disk göndereni de yavaşlatır. */
  private ack(n: number): void {
    this.toAck += n;
    if (this.toAck < ACK_EVERY && this.writing > 0) return;
    this.wire.send({ t: 'ack', n: this.toAck });
    this.toAck = 0;
  }

  private storageError(error: unknown): void {
    this.stopRemote();
    this.end('storage', error);
  }

  private fail(id: number, p: Pending, reason: Reason): void {
    this.pending.delete(id);
    this.failures.push({ file: p.file, reason });
    this.onProgress(-p.received, p.file, false);
    this.stage.discard(id).catch(() => {});
    this.pump();
  }

  private async receive(m: Record<string, unknown>): Promise<void> {
    if (m.t === 'folder') this.folder = String(m.name ?? '').slice(0, 100);
    if (m.t === 'list' && Array.isArray(m.files) && this.entries.length < MAX_FILES) {
      for (const e of m.files) this.entries.push(e);
    }
    if (m.t === 'listEnd') {
      if (m.count !== this.entries.length) return this.lostManifest(new Error('dosya listesi eksik geldi'));
      this.gotManifest({ folder: this.folder, ...readManifest(this.entries) });
    }

    const id = m.id as number;
    const p = this.pending.get(id);
    if (!p) return;
    if (m.t === 'fail') this.fail(id, p, m.reason === 'missing' ? 'missing' : 'unreadable');
    if (m.t === 'done') {
      if (p.received !== p.file.size) return this.fail(id, p, 'incomplete');
      try {
        const { hash, crc } = await this.stage.finish(id);
        if (!this.pending.has(id)) return;
        if (hash !== p.file.hash) return this.fail(id, p, 'mismatch');
        this.stage.accept(hash, crc);
      } catch (error) {
        if (this.pending.has(id)) this.storageError(error);
        return;
      }
      this.pending.delete(id);
      this.onProgress(0, p.file, true);
      this.pump();
    }
  }
}
