import { describe, expect, it } from 'vitest';
import { checkFolder, placeFiles } from '../src/fs/place';

/** Tarayıcı klasörünün bellekteki karşılığı: yazılan veri ancak kapanışta görünür olur. */
class MemFile {
  kind = 'file' as const;
  locked = false;
  constructor(
    public name: string,
    public data = '',
  ) {}
  async getFile() {
    return new File([this.data], this.name);
  }
  async createWritable() {
    const chunks: Uint8Array[] = [];
    return new WritableStream<Uint8Array>({
      write: (c) => void chunks.push(c),
      close: () => {
        if (this.locked) throw new DOMException('kilitli', 'NoModificationAllowedError');
        this.data = Buffer.concat(chunks).toString();
      },
    });
  }
}

class MemDir {
  kind = 'directory' as const;
  children = new Map<string, MemFile | MemDir>();
  constructor(public name = 'kök') {}
  private get<T>(name: string, type: new (n: string) => T, create?: boolean): T {
    let c = this.children.get(name);
    if (!c) {
      if (!create) throw new DOMException('yok', 'NotFoundError');
      this.children.set(name, (c = new type(name) as MemFile | MemDir));
    }
    if (!(c instanceof type)) throw new DOMException('tür', 'TypeMismatchError');
    return c;
  }
  getDirectoryHandle = async (n: string, o?: { create?: boolean }) => this.get(n, MemDir, o?.create);
  getFileHandle = async (n: string, o?: { create?: boolean }) => this.get(n, MemFile, o?.create);
  removeEntry = async (n: string) => void this.children.delete(n);
  tree(prefix = ''): Record<string, string> {
    return Object.assign({}, ...[...this.children].map(([n, c]) => (c instanceof MemDir ? c.tree(`${prefix}${n}/`) : { [prefix + n]: c.data })));
  }
}

const item = (path: string) => ({ path, hash: path, size: 0 });
const source = async (hash: string) => new Blob([`yeni ${hash}`]);
const asRoot = (d: MemDir) => d as unknown as FileSystemDirectoryHandle;

async function folder() {
  const root = new MemDir();
  const bin = await root.getDirectoryHandle('bin', { create: true });
  const dll = await bin.getFileHandle('a.dll', { create: true });
  dll.data = 'eski a';
  (await root.getFileHandle('fazla.txt', { create: true })).data = 'bana ait';
  return { root, dll };
}

describe('yazmadan önceki denetim', () => {
  it('doğru klasörü tanır, başka klasörü reddeder', async () => {
    const { root } = await folder();
    const items = [{ ...item('bin/a.dll'), oldSize: 6 }, item('yeni/b.txt')];
    expect(await checkFolder(asRoot(root), items)).toEqual({ ok: true });
    expect(await checkFolder(asRoot(new MemDir()), items)).toEqual({ ok: false, reason: 'different' });
  });

  it('tarayıcının kabul etmediği adları, klasörü henüz yokken de bulur', async () => {
    const { root } = await folder();
    const original = root.getFileHandle;
    root.getFileHandle = async (n, o) => {
      if (n.endsWith('.dll')) throw new TypeError('Name is not allowed.');
      return original(n, o);
    };
    expect(await checkFolder(asRoot(root), [item('yeni/b.dll'), item('c.txt')])).toEqual({ ok: false, reason: 'blocked', paths: ['yeni/b.dll'] });
  });
});

describe('yerleştirme', () => {
  it('eskiyi yedekler, yeniyi koyar, fazladan dosyaya dokunmaz', async () => {
    const { root } = await folder();
    const results = await placeFiles(asRoot(root), [item('bin/a.dll'), item('yeni/b.dll')], source, 'T', () => {});
    expect(results.map((r) => [r.backedUp, r.error])).toEqual([
      [true, undefined],
      [false, undefined],
    ]);
    expect(root.tree()).toEqual({
      'bin/a.dll': 'yeni bin/a.dll',
      'yeni/b.dll': 'yeni yeni/b.dll',
      'fazla.txt': 'bana ait',
      '_farkal-backup/T/bin/a.dll': 'eski a',
    });
  });

  it('kilitli dosya eski hâliyle kalır, diğerleri sürer', async () => {
    const { root, dll } = await folder();
    dll.locked = true;
    const results = await placeFiles(asRoot(root), [item('bin/a.dll'), item('b.dll')], source, 'T', () => {});
    expect(results[0]!.error).toContain('kullanımda');
    expect(results[1]!.error).toBeUndefined();
    expect(root.tree()).toMatchObject({ 'bin/a.dll': 'eski a', 'b.dll': 'yeni b.dll' });
  });

  it('yedek alınamazsa üzerine yazmaz', async () => {
    const { root } = await folder();
    await root.getFileHandle('_farkal-backup', { create: true });
    const [r] = await placeFiles(asRoot(root), [item('bin/a.dll')], source, 'T', () => {});
    expect(r!.error).toBeTruthy();
    expect(root.tree()['bin/a.dll']).toBe('eski a');
  });

  it('yarım kalan yeni dosyayı geride bırakmaz', async () => {
    const root = new MemDir();
    const broken = async () => ({ size: 5, stream: () => new ReadableStream({ pull: () => Promise.reject(new Error('okunamadı')) }) }) as unknown as Blob;
    const [r] = await placeFiles(asRoot(root), [item('b.dll')], broken, 'T', () => {});
    expect(r!.error).toBe('okunamadı');
    expect(root.tree()).toEqual({});
  });
});
