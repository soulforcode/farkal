import { createCRC32, createSHA256, type IHasher } from 'hash-wasm';

export type StageCommand =
  | { op: 'init'; dir: string }
  | { op: 'begin'; id: number; name: string }
  | { op: 'write'; id: number; data: Uint8Array<ArrayBuffer> }
  | { op: 'finish'; id: number }
  | { op: 'discard'; id: number };

interface OpenFile {
  name: string;
  handle: FileSystemSyncAccessHandle;
  sha: IHasher;
  crc: IHasher;
}

let dir: FileSystemDirectoryHandle;
const open = new Map<number, OpenFile>();
const failed = new Map<number, unknown>();

async function begin(id: number, name: string): Promise<void> {
  const file = await dir.getFileHandle(name, { create: true });
  const handle = await file.createSyncAccessHandle();
  handle.truncate(0);
  const [sha, crc] = await Promise.all([createSHA256(), createCRC32()]);
  open.set(id, { name, handle, sha: sha.init(), crc: crc.init() });
}
async function run(c: StageCommand): Promise<unknown> {
  switch (c.op) {
    case 'init':
      dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(c.dir, { create: true });
      return;
    case 'begin':
      return begin(c.id, c.name).catch((error) => void failed.set(c.id, error));
    case 'write': {
      if (failed.has(c.id)) throw failed.get(c.id);
      const f = open.get(c.id);
      if (!f) return;
      if (f.handle.write(c.data) !== c.data.length) throw new DOMException('Disk dolu', 'QuotaExceededError');
      f.sha.update(c.data);
      f.crc.update(c.data);
      return;
    }
    case 'finish': {
      if (failed.has(c.id)) throw failed.get(c.id);
      const f = open.get(c.id);
      if (!f) throw new Error('dosya açık değil');
      open.delete(c.id);
      f.handle.flush();
      f.handle.close();
      return { hash: f.sha.digest('hex'), crc: parseInt(f.crc.digest('hex'), 16) };
    }
    case 'discard': {
      const f = open.get(c.id);
      if (!f) return;
      open.delete(c.id);
      f.handle.close();
      await dir.removeEntry(f.name).catch(() => {});
    }
  }
}

// Komutlar geliş sırasıyla ve birer birer işlenir.
let chain: Promise<void> = Promise.resolve();
self.onmessage = (e: MessageEvent<{ call: number; command: StageCommand }>) => {
  const { call, command } = e.data;
  chain = chain.then(async () => {
    try {
      self.postMessage({ call, value: await run(command) });
    } catch (error) {
      self.postMessage({ call, error });
    }
  });
};
