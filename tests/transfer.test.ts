import { createSHA256 } from 'hash-wasm';
import { describe, expect, it } from 'vitest';
import type { CloseReason, LinkHandlers, Wire } from '../src/net/link';
import { type SourceFile, SourceSession, WINDOW } from '../src/net/source';
import { type Stage, TargetSession } from '../src/net/target';

/** Birbirine bağlı iki sahte uç; mesajlar WebRTC gibi sırayla ve sonradan ulaşır. */
class FakeWire implements Wire {
  closed = false;
  peer!: FakeWire;
  handlers?: LinkHandlers;
  sent: Record<string, unknown>[] = [];
  onBinary?: (data: ArrayBuffer) => ArrayBuffer;

  static pair(): [FakeWire, FakeWire] {
    const [a, b] = [new FakeWire(), new FakeWire()];
    a.peer = b;
    b.peer = a;
    return [a, b];
  }
  attach(handlers: LinkHandlers) {
    this.handlers = handlers;
  }
  send(msg: object) {
    this.sent.push(msg as Record<string, unknown>);
    const copy = JSON.parse(JSON.stringify(msg));
    setTimeout(() => !this.closed && this.peer.handlers?.text(copy));
  }
  async sendBinary(data: ArrayBuffer) {
    const out = this.onBinary?.(data) ?? data;
    setTimeout(() => !this.closed && this.peer.handlers?.binary(out));
  }
  drop(reason: CloseReason = 'lost') {
    for (const w of [this, this.peer]) {
      w.closed = true;
      w.handlers?.close(reason);
    }
  }
}

class MemoryStage implements Stage {
  ready = new Map<string, Uint8Array>();
  open = new Map<number, Uint8Array[]>();
  pendingBytes = 0;
  peak = 0;
  gate: Promise<void> = Promise.resolve();
  failWrites = false;

  has = (hash: string) => this.ready.has(hash);
  begin(id: number) {
    this.open.set(id, []);
  }
  async write(id: number, data: Uint8Array<ArrayBuffer>) {
    this.pendingBytes += data.length;
    this.peak = Math.max(this.peak, this.pendingBytes);
    await this.gate;
    if (this.failWrites) throw new DOMException('dolu', 'QuotaExceededError');
    this.pendingBytes -= data.length;
    this.open.get(id)?.push(data);
  }
  async finish(id: number) {
    const all = Buffer.concat(this.open.get(id)!);
    this.open.delete(id);
    this.last = all;
    return { hash: await sha(all), crc: 0 };
  }
  last: Uint8Array = new Uint8Array();
  accept(hash: string) {
    this.ready.set(hash, this.last);
  }
  async discard(id: number) {
    this.open.delete(id);
  }
}

async function sha(data: Uint8Array): Promise<string> {
  return (await createSHA256()).init().update(data).digest('hex');
}

function bytes(size: number, seed: number): Uint8Array<ArrayBuffer> {
  const b = new Uint8Array(size);
  for (let i = 0; i < size; i++) b[i] = (i * 31 + seed + (i >> 8)) & 255;
  return b;
}

async function sourceFile(path: string, data: Uint8Array<ArrayBuffer>): Promise<SourceFile> {
  return { path, size: data.length, hash: await sha(data), open: async () => new File([data], path) };
}

async function setup(files: SourceFile[]) {
  const [a, b] = FakeWire.pair();
  const stage = new MemoryStage();
  const target = new TargetSession(b, stage);
  new SourceSession(a, files, 'Oyun', { progress() {}, close() {}, weak() {} });
  return { a, b, stage, target, manifest: await target.manifest };
}

describe('aktarım', () => {
  it('yalnızca istenen dosyaları indirir ve içerik birebir aynıdır', async () => {
    const data = [bytes(0, 0), bytes(10, 1), bytes(3 * 1024 * 1024 + 17, 2), bytes(500, 3)];
    const files = await Promise.all(data.map((d, i) => sourceFile(`bin/${i}.dll`, d)));
    const { a, target, stage, manifest } = await setup(files);
    expect(manifest.folder).toBe('Oyun');
    expect(manifest.files).toHaveLength(4);

    let total = 0;
    const result = await target.download(manifest.files.slice(0, 3), (n) => (total += n));
    expect(result).toMatchObject({ outcome: 'done', failures: [] });
    expect(total).toBe(data[0]!.length + data[1]!.length + data[2]!.length);
    for (const i of [0, 1, 2]) expect(Buffer.compare(stage.ready.get(files[i]!.hash)!, data[i]!)).toBe(0);
    expect(stage.has(files[3]!.hash)).toBe(false);
    expect(a.sent.filter((m) => m.t === 'done')).toHaveLength(3);
  });

  it('yolda bozulan dosyayı kabul etmez, diğerleri sürer', async () => {
    const files = [await sourceFile('bozuk.dll', bytes(1000, 1)), await sourceFile('sağlam.dll', bytes(1000, 2))];
    const { a, target, stage, manifest } = await setup(files);
    a.onBinary = (d) => {
      const u = new Uint8Array(d);
      if (new DataView(d).getUint32(0) === 1) u[500]! ^= 1;
      return d;
    };
    const result = await target.download(manifest.files, () => {});
    expect(result.failures.map((f) => f.file.path)).toEqual(['bozuk.dll']);
    expect(stage.has(files[0]!.hash)).toBe(false);
    expect(stage.has(files[1]!.hash)).toBe(true);
  });

  it('listeden sonra değişen veya silinen dosyayı bildirir', async () => {
    const f = await sourceFile('değişti.dll', bytes(10, 1));
    f.open = async () => new File(['başka bir içerik'], 'x');
    const g = await sourceFile('silindi.dll', bytes(10, 2));
    g.open = async () => {
      throw new DOMException('yok', 'NotFoundError');
    };
    const { target, manifest } = await setup([f, g]);
    const result = await target.download(manifest.files, () => {});
    expect(result.failures).toHaveLength(2);
  });

  it('indirici yavaşsa yoldaki veri sınırı aşmaz', async () => {
    const { target, stage, manifest } = await setup([await sourceFile('büyük.pak', bytes(WINDOW * 2 + 5, 1))]);
    let openGate!: () => void;
    stage.gate = new Promise((r) => (openGate = r));
    const done = target.download(manifest.files, () => {});
    await new Promise((r) => setTimeout(r, 400));
    expect(stage.peak).toBeGreaterThan(WINDOW / 2);
    expect(stage.peak).toBeLessThanOrEqual(WINDOW);
    openGate();
    expect((await done).outcome).toBe('done');
  });

  it('iptalden sonra aynı bağlantıda yeniden indirilebilir', async () => {
    const files = [await sourceFile('büyük.pak', bytes(WINDOW + 5, 1)), await sourceFile('küçük.dll', bytes(5, 2))];
    const { target, stage, manifest } = await setup(files);
    let started!: () => void;
    const firstBytes = new Promise<void>((r) => (started = r));
    const first = target.download(manifest.files, () => started());
    await firstBytes;
    target.cancel();
    expect((await first).outcome).toBe('cancelled');
    expect(stage.open.size).toBe(0);
    expect((await target.download(manifest.files, () => {})).outcome).toBe('done');
    expect(stage.ready.size).toBe(2);
  });

  it('kopunca bildirir; yeni bağlantıda biten dosya yeniden istenmez', async () => {
    const files = [await sourceFile('a.dll', bytes(100, 1)), await sourceFile('büyük.pak', bytes(WINDOW * 2, 2))];
    const { a, target, stage, manifest } = await setup(files);
    const download = target.download(manifest.files, (_n, f, ok) => ok && f.path === 'a.dll' && a.drop());
    expect((await download).outcome).toBe('lost');

    const [a2, b2] = FakeWire.pair();
    const again = new TargetSession(b2, stage);
    new SourceSession(a2, files, 'Oyun', { progress() {}, close() {}, weak() {} });
    expect((await again.download((await again.manifest).files, () => {})).outcome).toBe('done');
    expect(b2.sent.filter((m) => m.t === 'get')).toHaveLength(1);
  });

  it('geçici alan dolunca durur', async () => {
    const { target, stage, manifest } = await setup([await sourceFile('a.dll', bytes(100, 1))]);
    stage.failWrites = true;
    expect((await target.download(manifest.files, () => {})).outcome).toBe('storage');
  });

  it('paylaşılan liste dışındaki istek geri çevrilir', async () => {
    const [a, b] = FakeWire.pair();
    const replies: unknown[] = [];
    b.attach({ text: (m) => replies.push(m), binary() {}, close() {}, weak() {} });
    new SourceSession(a, [await sourceFile('a.dll', bytes(5, 1))], 'Oyun', { progress() {}, close() {}, weak() {} });
    for (const i of [1, -1, '../gizli', '__proto__']) b.send({ t: 'get', id: 7, i });
    await new Promise((r) => setTimeout(r, 50));
    expect(replies.filter((m) => (m as { t: string }).t === 'fail')).toHaveLength(4);
  });

  it('bildirdiğinden fazla gönderen dosya reddedilir', async () => {
    const f = await sourceFile('a.dll', bytes(100, 1));
    const { a, target, manifest } = await setup([f]);
    a.onBinary = () => new Uint8Array(4 + 200).map((_, i) => (i === 3 ? 1 : 0)).buffer;
    const result = await target.download(manifest.files, () => {});
    expect(result.failures[0]?.reason).toBe('oversize');
  });
});
