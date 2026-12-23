import { describe, expect, it } from 'vitest';
import { deriveSecret, newCode, parseCode, seal, unseal } from '../src/core/code';
import { compare, filesToHash, type RemoteFile } from '../src/core/compare';
import { type Entry, manifestBatches, readManifest } from '../src/core/manifest';
import { pathProblem } from '../src/core/paths';
import { buildZip } from '../src/core/zip';
import { packText, unpackText } from '../src/net/pair';

const H = (c: string) => c.repeat(64);
const remote = (path: string, size: number, hash: string, index = 0): RemoteFile => ({ index, path, size, hash });

describe('karşı taraftan gelen yollar', () => {
  it.each([
    '../dışarı.dll',
    'bin/../../dışarı.dll',
    '..\\dışarı.dll',
    './a.dll',
    '/etc/passwd',
    '\\\\sunucu\\pay\\a.dll',
    'C:/Windows/a.dll',
    'C:a.dll',
    'bin\\a.dll',
    'bin//a.dll',
    'bin/',
    '',
    'a.txt:gizli',
    'soru?.txt',
    'a\u0000.dll',
    'CON',
    'con.txt',
    'bin/NUL.dll',
    'COM1',
    'lpt9.log',
    'COM¹.txt',
    'a.dll.',
    'a.dll ',
    'klasör./a.dll',
    'fatura\u202efdp.exe',
    '_farkal-backup/2026/a.dll',
    '_FARKAL-BACKUP/a.dll',
    'a.dll.crswap',
    'x'.repeat(256),
    null,
    42,
  ])('reddeder: %j', (path) => expect(pathProblem(path)).toBeTruthy());

  it.each(['a.dll', 'bin/x64/çekirdek.dll', 'Data/şarkı (1).ogg', '.gitignore', 'a..b.dll', 'console.dll', 'com10.txt', '日本/ファイル.txt'])(
    'kabul eder: %s',
    (path) => expect(pathProblem(path)).toBeNull(),
  );
});

describe('dosya listesi', () => {
  it('şüpheli satırları ayırır, kalanların sırasını korur', () => {
    const { files, rejected } = readManifest([
      ['../kötü.dll', 1, H('a')],
      ['iyi.dll', 5, H('b')],
      ['İYİ.DLL', 5, H('b')],
      ['Veri/A.txt', 1, H('c')],
      ['veri/a.TXT', 1, H('c')],
      ['eksi.bin', -1, H('d')],
      ['kesir.bin', 1.5, H('d')],
      ['özet.bin', 1, 'abc'],
      'satır değil',
      null,
    ]);
    // Windows'un noktalı İ eşlemesi farklıdır; ASCII yazım farkı ise çakışma sayılır.
    expect(files.map((f) => [f.path, f.index])).toEqual([
      ['iyi.dll', 1],
      ['İYİ.DLL', 2],
      ['Veri/A.txt', 3],
    ]);
    expect(rejected).toHaveLength(7);
  });

  it('hem dosya hem klasör olan adı reddeder', () => {
    const { files } = readManifest([
      ['a', 1, H('a')],
      ['A/b.dll', 1, H('b')],
    ]);
    expect(files.map((f) => f.path)).toEqual(['A/b.dll']);
  });

  it('büyük listeyi kayıpsız parçalara böler', () => {
    const entries = Array.from({ length: 5000 }, (_, i): Entry => [`klasör/${i}/dosya-${i}.dll`, i, H('a')]);
    const batches = [...manifestBatches(entries)];
    expect(batches.flat()).toEqual(entries);
    expect(Math.max(...batches.map((b) => new TextEncoder().encode(JSON.stringify(b)).length))).toBeLessThan(60_000);
  });
});

describe('karşılaştırma', () => {
  const remotes = [
    remote('aynı.dll', 10, H('a')),
    remote('bin/değişmiş.dll', 10, H('b'), 1),
    remote('boyutu-farklı.dll', 20, H('c'), 2),
    remote('yeni.dll', 5, H('d'), 3),
    remote('Data/kİl.txt', 3, H('e'), 4),
  ];
  const locals = [
    { path: 'aynı.dll', size: 10, hash: H('a') },
    { path: 'bin/değişmiş.dll', size: 10, hash: H('f') },
    { path: 'boyutu-farklı.dll', size: 19 },
    { path: 'data/KİL.txt', size: 3, hash: H('e') },
    { path: 'fazla.txt', size: 1 },
  ];

  it('yeni, değişmiş, aynı ve yalnızca indiricide olanları ayırır', () => {
    expect(Object.fromEntries(compare(remotes, locals).map((r) => [r.path, r.kind]))).toEqual({
      'aynı.dll': 'same',
      'bin/değişmiş.dll': 'changed',
      'boyutu-farklı.dll': 'changed',
      'yeni.dll': 'new',
      'data/KİL.txt': 'same',
      'fazla.txt': 'extra',
    });
  });

  it('yalnızca aynı boyuttaki dosyaların özetini ister', () => {
    expect(filesToHash(remotes, locals).map((f) => f.path)).toEqual(['aynı.dll', 'bin/değişmiş.dll', 'data/KİL.txt']);
  });

  it('kıl ile kil ayrı dosyadır, çok ile ÇOK aynı', () => {
    const kinds = (r: string, l: string) => compare([remote(r, 1, H('a'))], [{ path: l, size: 1, hash: H('a') }]).map((x) => x.kind);
    expect(kinds('kıl.dll', 'kil.dll').sort()).toEqual(['extra', 'new']);
    expect(kinds('çok.dll', 'ÇOK.DLL')).toEqual(['same']);
  });

  it('okunamayan yerel dosyayı aynı saymaz', () => {
    expect(compare([remote('a', 1, H('a'))], [{ path: 'a', size: 1, hash: null }])[0]!.kind).toBe('changed');
  });
});

describe('kod', () => {
  it('yazım farklarını ve bağlantıyı kabul eder', () => {
    const code = newCode();
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){2}$/);
    expect(parseCode(` ${code.toLowerCase().replace(/-/g, ' ')} `)).toBe(code);
    expect(parseCode(`https://ornek.test/farkal/#k=${code}`)).toBe(code);
    expect(parseCode('ıiLo-2345-6789')).toBe('1110-2345-6789');
    expect(parseCode('kısa')).toBeNull();
    expect(parseCode('UUUU-UUUU-UUUU')).toBeNull();
  });

  it('eşleşme mesajını yalnızca aynı kod açabilir', async () => {
    const [a, b] = await Promise.all([deriveSecret('ABCD-2345-6789'), deriveSecret('ABCD-2345-678A')]);
    const sealed = await seal(a.key, { t: 'hello' });
    expect(await unseal(a.key, sealed)).toEqual({ t: 'hello' });
    await expect(unseal(b.key, sealed)).rejects.toThrow();
    expect(a.topic).not.toBe(b.topic);
  });

  it('elle eşleşme metni satır bölünmesine dayanır', async () => {
    const text = await packText('invite', 'v=0\r\na=fingerprint:sha-256 AA');
    expect(await unpackText('invite', `${text.slice(0, 20)}\n ${text.slice(20)}`)).toBe('v=0\r\na=fingerprint:sha-256 AA');
    await expect(unpackText('reply', text)).rejects.toThrow();
  });
});

describe('zip', () => {
  it('başlık ve merkezi dizin tutarlı', async () => {
    const zip = buildZip([
      { path: 'bin/çekirdek.dll', crc: 0x3610a686, data: new Blob(['hello']) },
      { path: 'boş.txt', crc: 0, data: new Blob([]) },
    ]);
    const v = new DataView(await zip.arrayBuffer());
    const end = zip.size - 22;
    expect(v.getUint32(end, true)).toBe(0x06054b50);
    expect(v.getUint16(end + 10, true)).toBe(2);
    const central = v.getUint32(end + 16, true);
    expect(v.getUint32(central, true)).toBe(0x02014b50);
    expect(v.getUint32(central + 16, true)).toBe(0x3610a686);
    expect(central + v.getUint32(end + 12, true)).toBe(end);
    expect(v.getUint32(v.getUint32(central + 42, true), true)).toBe(0x04034b50);
  });
});
