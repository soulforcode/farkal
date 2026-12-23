import { crc32 } from 'hash-wasm';
import { buildZip, type ZipEntry } from '../core/zip';
import type { PlaceItem } from '../fs/place';
import { t } from '../i18n';
import installer from './install.ps1?raw';

// Yalnızca ASCII: cmd.exe dosyayı eski kod sayfasıyla okur.
const launcher = (extractFirst: string) => `@echo off
if not exist "%~dp0install.ps1" (
  echo ${extractFirst}
  pause
  exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
set result=%errorlevel%
pause
exit /b %result%
`;

/** ZIP'in içine konan liste: özet, eski boyut (yoksa "-") ve yol; sekmeyle ayrılır. */
export const planText = (items: PlaceItem[]): string =>
  items.map((i) => `${i.hash}\t${i.oldSize ?? '-'}\t${i.path}`).join('\n');

/** İnen dosyalar ile yerleştirme betiğini, seçili dildeki yazılarla tek ZIP yapar. */
export async function buildPackage(items: PlaceItem[], file: (hash: string) => Promise<Blob>, crc: (hash: string) => number): Promise<Blob> {
  const text = async (path: string, content: string, bom = true): Promise<ZipEntry> => {
    const bytes = new TextEncoder().encode((bom ? '\ufeff' : '') + content.replace(/\r?\n/g, '\r\n'));
    return { path, crc: parseInt(await crc32(bytes), 16), data: new Blob([bytes]) };
  };
  return buildZip([
    await text(t.install.launcher, launcher(t.install.extractFirst), false),
    // Windows PowerShell 5.1, ASCII dışındaki harfleri ancak BOM varsa doğru okur.
    await text('install.ps1', installer),
    await text('texts.json', JSON.stringify(t.install.script, null, 2)),
    await text('README.txt', t.install.readme),
    await text('files.txt', planText(items)),
    ...(await Promise.all(items.map(async (i) => ({ path: `files/${i.path}`, crc: crc(i.hash), data: await file(i.hash) })))),
  ]);
}
