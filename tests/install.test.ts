import { execFile, spawn } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { crc32, sha256 } from 'hash-wasm';
import { afterAll, describe, expect, it } from 'vitest';
import type { PlaceItem } from '../src/fs/place';
import { buildPackage } from '../src/install/package';

const made: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), 'farkal-test-'));
  made.push(d);
  return d;
};
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true, maxRetries: 5 })));

function write(root: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

function tree(root: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => join(e.parentPath, e.name))
      .map((p) => [p.slice(root.length + 1).replaceAll('\\', '/').replace(/^_farkal-backup\/[^/]+/, 'YEDEK'), readFileSync(p, 'utf8')]),
  );
}

/** Paketi gerçekten üretir ve Windows'un kendi tar'ı ile açar. */
async function unpack(newFiles: Record<string, string>, old: Record<string, string>): Promise<string> {
  const items: PlaceItem[] = [];
  const blobs = new Map<string, { blob: Blob; crc: number }>();
  for (const [path, text] of Object.entries(newFiles)) {
    const hash = await sha256(text);
    blobs.set(hash, { blob: new Blob([text]), crc: parseInt(await crc32(text), 16) });
    items.push({ path, hash, size: Buffer.byteLength(text), oldSize: path in old ? Buffer.byteLength(old[path]!) : undefined });
  }
  const zip = await buildPackage(items, async (h) => blobs.get(h)!.blob, (h) => blobs.get(h)!.crc);
  const dir = temp();
  writeFileSync(join(dir, 'p.zip'), Buffer.from(await zip.arrayBuffer()));
  const out = join(dir, 'paket [1]');
  mkdirSync(out);
  await run('tar.exe', ['-xf', join(dir, 'p.zip'), '-C', out]);
  return out;
}

const run = (file: string, args: string[], env = process.env) =>
  new Promise<{ code: number; out: string }>((resolve) => {
    const child = execFile(file, args, { encoding: 'utf8', env }, (e, stdout, stderr) =>
      resolve({ code: e ? Number(e.code) : 0, out: stdout + stderr }),
    );
    // KUR.cmd sonunda tuş bekler; girdi kapalıysa beklemeden çıkar.
    child.stdin!.end();
  });
const install = (pack: string, target: string, env?: NodeJS.ProcessEnv) =>
  run('cmd.exe', ['/d', '/c', 'call', join(pack, 'KUR.cmd'), '-Folder', target, '-Yes'], env);

const OLD = { 'a.dll': 'eski a', 'alt/çekirdek [x64].dll': 'eski ç', 'ayar.ini': 'bana ait' };
const NEW = { 'a.dll': 'yeni a', 'alt/çekirdek [x64].dll': 'yeni ç', 'yeni/şarkı.dll': 'yepyeni' };

describe.runIf(process.platform === 'win32').concurrent('KUR.cmd', { timeout: 30_000 }, () => {
  it('yedekler, yerleştirir, fazladan dosyaya dokunmaz', async () => {
    const target = temp();
    write(target, OLD);
    const r = await install(await unpack(NEW, OLD), target);
    expect(r.code, r.out).toBe(0);
    expect(tree(target)).toEqual({ ...OLD, ...NEW, 'YEDEK/a.dll': 'eski a', 'YEDEK/alt/çekirdek [x64].dll': 'eski ç' });
  });

  it('PowerShell 7 penceresinden açılınca da kurar', async () => {
    // PowerShell 7 kendi modül yolunu bırakır; Windows PowerShell o modülleri açamaz ve Get-FileHash gibi komutları bulamaz.
    const modules = temp();
    write(modules, {
      'Microsoft.PowerShell.Utility/Microsoft.PowerShell.Utility.psd1':
        "@{ GUID='1DA87E53-152B-403E-98DC-74D7B4D63D59'; ModuleVersion='7.0.0.0'; CompatiblePSEditions=@('Core'); CmdletsToExport=@('Get-FileHash','ConvertFrom-Json','Write-Host','Get-Date','New-Object'); NestedModules=@('Microsoft.PowerShell.Commands.Utility.dll') }",
    });
    const target = temp();
    write(target, OLD);
    // Vitest değişken adını büyük harfle tutabilir; ikisi birden kalırsa Windows eskisini kullanır.
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== 'psmodulepath'));
    const r = await install(await unpack(NEW, OLD), target, { ...env, PSModulePath: `${modules};${process.env.PSModulePath}` });
    expect(r.code, r.out).toBe(0);
    expect(tree(target)).toMatchObject(NEW);
  });

  it('programın yüklediği DLL varsa hiçbir şeyi değiştirmez', async () => {
    const target = temp();
    write(target, OLD);
    copyFileSync('C:\\Windows\\System32\\version.dll', join(target, 'a.dll'));
    const before = tree(target);
    const holder = spawn('powershell.exe', [
      '-NoProfile',
      '-Command',
      `Add-Type -MemberDefinition '[DllImport("kernel32",CharSet=CharSet.Unicode)] public static extern IntPtr LoadLibrary(string p);' -Name K -Namespace W; if ([W.K]::LoadLibrary('${join(target, 'a.dll')}') -ne 0) { 'HAZIR' }; Start-Sleep 25`,
    ]);
    try {
      await new Promise<void>((r) => holder.stdout.on('data', (d) => String(d).includes('HAZIR') && r()));
      const result = await install(await unpack(NEW, OLD), target);
      expect(result.code).toBe(1);
      expect(result.out).toMatch(/a\.dll \(kullan/);
      expect(tree(target)).toEqual(before);
    } finally {
      holder.kill();
      await new Promise((r) => holder.once('exit', r));
    }
  });

  it('salt okunur dosyada durur', async () => {
    const target = temp();
    write(target, OLD);
    chmodSync(join(target, 'a.dll'), 0o444);
    const r = await install(await unpack(NEW, OLD), target);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/a\.dll \(salt okunur/);
    expect(tree(target)).toEqual(OLD);
    chmodSync(join(target, 'a.dll'), 0o666);
  });

  it('yarıda hata olursa eski hâline döner', async () => {
    const target = temp();
    // "yeni" bir dosya olduğu için "yeni/şarkı.dll" klasörü açılamaz.
    const old = { ...OLD, yeni: 'ben dosyayım' };
    write(target, old);
    const r = await install(await unpack(NEW, OLD), target);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/G.ncelleme yap/);
    expect(tree(target)).toMatchObject(old);
  });

  it('paketteki dosya değişmişse kurmaz', async () => {
    const target = temp();
    write(target, OLD);
    const pack = await unpack(NEW, OLD);
    writeFileSync(join(pack, 'files/a.dll'), 'kurcalandı');
    const r = await install(pack, target);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/Dosya bozuk: a\.dll/);
    expect(tree(target)).toEqual(OLD);
  });

  it('ilgisiz klasöre kurmaz', async () => {
    const target = temp();
    write(target, { 'başka.txt': 'x' });
    expect((await install(await unpack(NEW, OLD), target)).code).toBe(1);
    expect(tree(target)).toEqual({ 'başka.txt': 'x' });
  });

  it('listede klasör dışına çıkan yol varsa durur', async () => {
    const target = temp();
    write(target, OLD);
    const pack = await unpack(NEW, OLD);
    const list = readFileSync(join(pack, 'files.txt'), 'utf8');
    writeFileSync(join(pack, 'files.txt'), `${list}\r\n${'a'.repeat(64)}\t-\t../kaçak.dll`);
    expect((await install(pack, target)).code).toBe(1);
    expect(tree(target)).toEqual(OLD);
    expect(existsSync(join(target, '..', 'kaçak.dll'))).toBe(false);
  });
});
