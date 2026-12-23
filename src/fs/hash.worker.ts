import { createSHA256 } from 'hash-wasm';

const CHUNK = 4 * 1024 * 1024;
const hasher = createSHA256();

// Dosya 4 MB'lık parçalarla okunur; bütünü hiçbir zaman belleğe alınmaz.
self.onmessage = async (e: MessageEvent<File>) => {
  const file = e.data;
  try {
    const sha = await hasher;
    sha.init();
    for (let at = 0; at < file.size; at += CHUNK) {
      const block = new Uint8Array(await file.slice(at, at + CHUNK).arrayBuffer());
      sha.update(block);
      self.postMessage({ bytes: block.length });
    }
    self.postMessage({ hash: sha.digest('hex') });
  } catch {
    self.postMessage({ hash: null });
  }
};
