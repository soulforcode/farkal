/**
 * Sıkıştırmasız ZIP. Dosya içerikleri belleğe alınmaz: sonuç, başlıklar ile diskteki
 * dosyalara işaret eden Blob parçalarının art arda dizilmesidir. 4 GB üstü için ZIP64.
 */
export interface ZipEntry {
  path: string;
  crc: number;
  data: Blob;
}

const MAX32 = 0xffffffff;

function record(size: number, write: (v: DataView, u8: Uint8Array) => void): Uint8Array<ArrayBuffer> {
  const u8 = new Uint8Array(size);
  write(new DataView(u8.buffer), u8);
  return u8;
}

function dosTime(d: Date): [time: number, date: number] {
  return [
    (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  ];
}

export function buildZip(entries: ZipEntry[], now = new Date()): Blob {
  const [time, date] = dosTime(now);
  const parts: BlobPart[] = [];
  const central: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;

  for (const { path, crc, data } of entries) {
    const name = new TextEncoder().encode(path);
    const size = data.size;
    const start = offset;
    const bigSize = size >= MAX32;
    const bigOffset = start >= MAX32;

    const common = (v: DataView, at: number, extraLength: number) => {
      v.setUint16(at, bigSize || bigOffset ? 45 : 20, true);
      v.setUint16(at + 2, 0x0800, true); // adlar UTF-8
      v.setUint16(at + 4, 0, true); // sıkıştırma yok
      v.setUint16(at + 6, time, true);
      v.setUint16(at + 8, date, true);
      v.setUint32(at + 10, crc, true);
      v.setUint32(at + 14, bigSize ? MAX32 : size, true);
      v.setUint32(at + 18, bigSize ? MAX32 : size, true);
      v.setUint16(at + 22, name.length, true);
      v.setUint16(at + 24, extraLength, true);
    };

    const localExtra = bigSize ? 20 : 0;
    const local = record(30 + name.length + localExtra, (v, u8) => {
      v.setUint32(0, 0x04034b50, true);
      common(v, 4, localExtra);
      u8.set(name, 30);
      if (bigSize) {
        const x = 30 + name.length;
        v.setUint16(x, 1, true);
        v.setUint16(x + 2, 16, true);
        v.setBigUint64(x + 4, BigInt(size), true);
        v.setBigUint64(x + 12, BigInt(size), true);
      }
    });

    const extraBody = (bigSize ? 16 : 0) + (bigOffset ? 8 : 0);
    const centralExtra = extraBody ? extraBody + 4 : 0;
    central.push(
      record(46 + name.length + centralExtra, (v, u8) => {
        v.setUint32(0, 0x02014b50, true);
        v.setUint16(4, 45, true);
        common(v, 6, centralExtra);
        v.setUint32(42, bigOffset ? MAX32 : start, true);
        u8.set(name, 46);
        if (!centralExtra) return;
        let x = 46 + name.length;
        v.setUint16(x, 1, true);
        v.setUint16(x + 2, extraBody, true);
        x += 4;
        if (bigSize) {
          v.setBigUint64(x, BigInt(size), true);
          v.setBigUint64(x + 8, BigInt(size), true);
          x += 16;
        }
        if (bigOffset) v.setBigUint64(x, BigInt(start), true);
      }),
    );

    parts.push(local, data);
    offset += local.length + size;
  }

  const centralSize = central.reduce((n, c) => n + c.length, 0);
  const count = entries.length;
  parts.push(...central);

  if (count >= 0xffff || offset >= MAX32 || centralSize >= MAX32) {
    parts.push(
      record(76, (v) => {
        v.setUint32(0, 0x06064b50, true);
        v.setBigUint64(4, 44n, true);
        v.setUint16(12, 45, true);
        v.setUint16(14, 45, true);
        v.setBigUint64(24, BigInt(count), true);
        v.setBigUint64(32, BigInt(count), true);
        v.setBigUint64(40, BigInt(centralSize), true);
        v.setBigUint64(48, BigInt(offset), true);
        v.setUint32(56, 0x07064b50, true);
        v.setBigUint64(64, BigInt(offset + centralSize), true);
        v.setUint32(72, 1, true);
      }),
    );
  }
  parts.push(
    record(22, (v) => {
      v.setUint32(0, 0x06054b50, true);
      v.setUint16(8, Math.min(count, 0xffff), true);
      v.setUint16(10, Math.min(count, 0xffff), true);
      v.setUint32(12, Math.min(centralSize, MAX32), true);
      v.setUint32(16, Math.min(offset, MAX32), true);
    }),
  );
  return new Blob(parts, { type: 'application/zip' });
}
