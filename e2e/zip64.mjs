// 4 GB sınırını aşan ZIP'i Windows'un tar'ı ile denetler (yaklaşık 9 GB boş disk ister): node e2e/zip64.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createWriteStream, openAsBlob, statSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createServer } from 'vite';
import { cleanTemps, makeFolder } from './harness.mjs';

const vite = await createServer({ server: { middlewareMode: true }, logLevel: 'error' });
const { buildZip } = await vite.ssrLoadModule('/src/core/zip.ts');
const dir = makeFolder('zip64', {});
const big = join(dir, 'sifir.bin');
writeFileSync(big, '');
truncateSync(big, 4300 * 1024 ** 2);
const size = statSync(big).size;
const zip = buildZip([
  { path: 'büyük.bin', crc: 0, data: await openAsBlob(big) },
  { path: 'sonra/küçük.txt', crc: 0x3610a686, data: new Blob(['hello']) },
]);
const file = join(dir, 'a.zip');
await pipeline(Readable.fromWeb(zip.stream()), createWriteStream(file));
const list = execFileSync('tar.exe', ['-tvf', file], { encoding: 'utf8' });
assert.ok(list.includes(String(size)), list);
assert.equal(execFileSync('tar.exe', ['-xOf', file, 'sonra/*'], { encoding: 'utf8' }), 'hello');
console.log(`ZIP64 tamam: ${size} bayt`);
await vite.close();
cleanTemps();
process.exit(0);
