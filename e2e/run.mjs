// İki gerçek Chrome sekmesi arasında, diskteki gerçek klasörlerle gerçek WebRTC aktarımı.
// Yalnızca eşleşme aktarıcısı yereldir; internetteki aktarıcılar için e2e/live.mjs.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'vite';
import {
  cleanTemps, fakeWritableFolder, launch, makeFolder, pickFolder, readFakeFolder, snapshot, startRelay, startSite, watch,
} from './harness.mjs';

const RELAY_PORT = 8787;
process.env.VITE_RELAYS = `ws://127.0.0.1:${RELAY_PORT}`;
await build({ logLevel: 'warn', build: { outDir: 'dist-test', emptyOutDir: true } });

const relay = startRelay(RELAY_PORT);
const site = await startSite('dist-test', 4180);
const browser = await launch();
const shot = (page, name, fullPage = false) =>
  process.env.SHOTS && page.screenshot({ path: join(process.env.SHOTS, `${name}.png`), fullPage });

async function open(context, errors, hash = '') {
  const page = await context.newPage();
  watch(page, errors);
  await page.goto(site.url + hash);
  return page;
}

async function share(page, dir) {
  await page.getByRole('button', { name: 'Gönderici olarak başla' }).click();
  await pickFolder(page, dir);
  await page.getByRole('button', { name: 'Paylaşmaya hazırla' }).click();
  return (await page.locator('.code').textContent()).trim();
}

async function compareWith(page, dir) {
  await pickFolder(page, dir);
  await page.getByRole('button', { name: 'Bağlan ve karşılaştır' }).click();
}

const tests = {
  async 'yeni, değişmiş, aynı ve büyük dosya; ZIP paketi ve KUR.cmd'(context, errors) {
    const newDir = makeFolder('Oyun', {
      'oyun.exe': 'program v2',
      'aynı.dll': 'hiç değişmedi',
      'bin/çekirdek.dll': 'içerik B!',
      'bin/x64/yeni.dll': 'yepyeni',
      'boş.txt': '',
      'kısayol.url': 'yeni url',
      'data/büyük.pak': { mb: Number(process.env.BIG_MB ?? 60) },
    });
    const oldDir = makeFolder('Oyun eski', {
      'oyun.exe': 'program v1 (daha uzun)',
      'aynı.dll': 'hiç değişmedi',
      'bin/çekirdek.dll': 'içerik A!', // aynı boyut, farklı içerik
      'data/büyük.pak': { mb: 2 },
      'ayarlarım.ini': 'bana ait',
    });
    const [src, before] = [snapshot(newDir), snapshot(oldDir)];

    const source = await open(context, errors);
    const code = await share(source, newDir);
    await shot(source, 'kod');
    const target = await open(context, errors, `#k=${code}`);
    await compareWith(target, oldDir);

    await target.getByRole('heading', { name: '6 dosya farklı' }).waitFor();
    const group = async (kind) => (await target.locator(`.group[data-kind=${kind}] li .path`).allTextContents()).map((t) => t.replace('çalıştırılabilir', '')).sort();
    assert.deepEqual(await group('changed'), ['bin/çekirdek.dll', 'data/büyük.pak', 'oyun.exe']);
    assert.deepEqual(await group('new'), ['bin/x64/yeni.dll', 'boş.txt', 'kısayol.url']);
    assert.deepEqual(await group('extra'), ['ayarlarım.ini']);
    assert.deepEqual(await group('same'), ['aynı.dll']);
    await shot(target, 'fark', true);

    // Tek tek seçim: boş.txt dışarıda kalsın.
    await target.getByRole('checkbox', { name: 'boş.txt' }).uncheck();
    await target.getByRole('button', { name: /^5 dosyayı indir/ }).click();
    await target.getByText('5 dosya indi ve doğrulandı.').waitFor({ timeout: 120_000 });
    assert.equal(await target.getByRole('button', { name: 'Klasöre yerleştir…' }).count(), 0, 'DLL varken doğrudan yazma sunulmaz');
    const [download] = await Promise.all([
      target.waitForEvent('download'),
      target.getByRole('button', { name: 'ZIP paketini kaydet' }).click(),
    ]);
    const out = makeFolder('paket', {});
    await download.saveAs(join(out, 'paket.zip'));
    await shot(target, 'zip');
    assert.deepEqual(snapshot(oldDir), before, 'KUR.cmd çalışmadan klasöre dokunulmamalı');

    if (process.platform === 'win32') {
      mkdirSync(join(out, 'açılan'));
      execFileSync('tar.exe', ['-xf', join(out, 'paket.zip'), '-C', join(out, 'açılan')]);
      execFileSync('cmd.exe', ['/d', '/c', 'call', join(out, 'açılan', 'KUR.cmd'), '-Folder', oldDir, '-Yes'], { stdio: ['ignore', 'pipe', 'pipe'] });
      const after = snapshot(oldDir);
      for (const p of ['oyun.exe', 'bin/çekirdek.dll', 'bin/x64/yeni.dll', 'kısayol.url', 'data/büyük.pak', 'aynı.dll']) assert.equal(after[p], src[p], p);
      assert.equal(after['boş.txt'], undefined);
      assert.equal(after['ayarlarım.ini'], before['ayarlarım.ini']);
      const backups = Object.entries(after).filter(([p]) => p.startsWith('_farkal-backup/'));
      assert.deepEqual(
        Object.fromEntries(backups.map(([p, v]) => [p.split('/').slice(2).join('/'), v])),
        Object.fromEntries(['oyun.exe', 'bin/çekirdek.dll', 'data/büyük.pak'].map((p) => [p, before[p]])),
      );

      // Aynı kodla ikinci tur: yedekler listeye girmez, yalnızca boş.txt kalır.
      await target.goto('about:blank');
      await target.goto(`${site.url}#k=${code}`);
      await compareWith(target, oldDir);
      await target.getByRole('heading', { name: '1 dosya farklı' }).waitFor();
    }

    // Aktarıcı kodu, dosya adını veya bağlantı bilgisini açık görmemeli.
    const seen = JSON.stringify(relay.events);
    for (const secret of [code, code.replaceAll('-', ''), 'oyun.exe', 'fingerprint', 'candidate']) assert.ok(!seen.includes(secret), secret);
  },

  async 'DLL yoksa doğrudan klasöre yerleştirme'(context, errors) {
    const OLD = { 'oyun.exe': 'v1', 'data/a.pak': 'eski', 'ayar.ini': 'benim' };
    const source = await open(context, errors);
    const code = await share(source, makeFolder('Oyun', { 'oyun.exe': 'v2', 'data/a.pak': 'yeni', 'data/b.pak': 'yepyeni' }));
    const target = await open(context, errors, `#k=${code}`);
    await compareWith(target, makeFolder('Oyun', OLD));
    await target.getByRole('button', { name: /^3 dosyayı indir/ }).click();

    await fakeWritableFolder(target, 'başka', { 'x.txt': 'x' });
    await target.getByRole('button', { name: 'Klasöre yerleştir…' }).click();
    await target.getByText('Bu, karşılaştırdığın klasör değil.').waitFor();

    await fakeWritableFolder(target, 'Oyun', OLD);
    await target.getByRole('button', { name: 'Klasöre yerleştir…' }).click();
    await target.getByRole('heading', { name: '“Oyun” klasörü değiştirilsin mi?' }).waitFor();
    await shot(target, 'onay');
    await target.locator('dialog[open]').getByRole('button', { name: 'Vazgeç' }).click();
    assert.deepEqual(await readFakeFolder(target, 'Oyun'), OLD, 'vazgeçince dokunulmamalı');

    await target.getByRole('button', { name: 'Klasöre yerleştir…' }).click();
    await target.getByRole('button', { name: 'Yedekle ve yerleştir' }).click();
    await target.getByRole('heading', { name: 'Klasörün güncel' }).waitFor();
    await shot(target, 'bitti');
    const after = Object.entries(await readFakeFolder(target, 'Oyun')).map(([p, v]) => [p.replace(/^_farkal-backup\/[^/]+/, 'YEDEK'), v]);
    assert.deepEqual(Object.fromEntries(after), {
      'oyun.exe': 'v2', 'data/a.pak': 'yeni', 'data/b.pak': 'yepyeni', 'ayar.ini': 'benim', 'YEDEK/oyun.exe': 'v1', 'YEDEK/data/a.pak': 'eski',
    });
  },

  async 'iptal, kopma ve kaldığı yerden sürme'(context, errors) {
    const dir = makeFolder('Oyun', { 'a.dll': 'küçük', 'b.pak': { mb: 120 } });
    const source = await open(context, errors);
    await share(source, dir);
    const code = (await source.locator('.code').textContent()).trim();
    const target = await open(context, errors);
    await target.getByRole('button', { name: 'İndirici olarak başla' }).click();
    await target.getByLabel('Göndericinin verdiği kod').fill(code.toLowerCase());
    await compareWith(target, makeFolder('Oyun', { 'a.dll': 'eski' }));

    const running = () => target.locator('.meter-text', { hasText: /1 \/ 2 dosya.*sn/ }).waitFor();
    await target.getByRole('button', { name: /^2 dosyayı indir/ }).click();
    await running();
    await shot(target, 'iniyor');
    await target.getByRole('button', { name: 'İndirmeyi iptal et' }).click();
    await target.getByText('İndirme iptal edildi.').waitFor();

    await target.getByRole('button', { name: /^2 dosyayı indir/ }).click();
    await target.locator('.meter-text', { hasText: 'MB/sn' }).waitFor();
    // İndirici tarafında bağlantı kesilir gibi: gönderici paylaşımı bitirir.
    await source.getByRole('button', { name: 'Paylaşımı bitir' }).click();
    await target.getByText('Karşı taraf paylaşımı bitirdi.').waitFor({ timeout: 10_000 });
    await shot(target, 'koptu');

    // Gönderici yeni kodla döner; indirici klasörü yeniden seçmeden sürdürür.
    const code2 = await share(source, dir);
    await target.getByRole('button', { name: 'Yeniden bağlan' }).click();
    await target.getByText('Karşı taraf aranıyor…').waitFor();
    await target.getByRole('button', { name: 'İptal' }).click();
    await target.getByLabel('Göndericinin verdiği kod').fill(code2);
    await target.getByRole('button', { name: 'Bağlan ve karşılaştır' }).click();
    // a.dll daha önce indiği için yalnızca 120 MB'lık dosya istenir.
    await target.getByRole('button', { name: '2 dosyayı indir (120 MB)' }).click();
    await target.getByText('2 dosya indi ve doğrulandı.').waitFor({ timeout: 60_000 });
  },

  async 'sekme çökünce kopma bildirilir'(context, errors) {
    const source = await open(context, errors);
    const code = await share(source, makeFolder('Oyun', { 'a.pak': 'x' }));
    const target = await open(context, errors, `#k=${code}`);
    await compareWith(target, makeFolder('Oyun', { 'a.pak': 'y' }));
    await target.getByRole('heading', { name: '1 dosya farklı' }).waitFor();
    // Vedalaşmadan yok olma: sayfa süreci öldürülür.
    const cdp = await context.newCDPSession(source);
    cdp.send('Page.crash').catch(() => {});
    await target.getByText('Bağlantı koptu.').waitFor({ timeout: 45_000 });
  },

  async 'elle bağlanma (aktarıcısız) ve klasöre yazamayan tarayıcı'(context, errors) {
    const source = await open(context, errors);
    await share(source, makeFolder('Oyun', { 'aynı.txt': 'x', 'alt/şarkı.txt': 'yeni içerik' }));
    await source.getByText('Kod çalışmıyor mu?').click();
    await source.getByRole('button', { name: 'Davet metni oluştur' }).click();
    const invite = await source.getByLabel('Davet metni').inputValue();

    const target = await context.newPage();
    watch(target, errors);
    await target.addInitScript(() => delete window.showDirectoryPicker);
    await target.goto(site.url);
    await target.getByRole('button', { name: 'İndirici olarak başla' }).click();
    await pickFolder(target, makeFolder('Oyun', { 'aynı.txt': 'x' }));
    await target.getByText('Kod çalışmıyor mu?').click();
    await target.getByLabel('Davet metni').fill(invite);
    await target.getByRole('button', { name: 'Yanıt oluştur' }).click();
    const answer = await target.getByLabel('Yanıt metni').inputValue();
    // İnsan hızı: yanıtın sohbetle taşınması zaman alır.
    await source.waitForTimeout(Number(process.env.MANUAL_WAIT ?? 40) * 1000);
    await source.getByLabel('Karşı tarafın yanıt metni').fill(answer);
    await source.getByRole('button', { name: 'Bağlan', exact: true }).click();
    await target.getByRole('heading', { name: '1 dosya farklı' }).waitFor({ timeout: 40_000 });
    await target.getByRole('button', { name: /^1 dosyayı indir/ }).click();
    await target.getByRole('button', { name: 'ZIP paketini kaydet' }).waitFor();
    assert.equal(await target.getByRole('button', { name: 'Klasöre yerleştir…' }).count(), 0);
  },

  async 'iki taraf farklı dilde, dil değiştirme ve İspanyolca kurulum'(context, errors) {
    const newDir = makeFolder('Game', { 'game.dll': 'v2', 'ñandú/niño.dll': 'nuevo' });
    const oldDir = makeFolder('Game', { 'game.dll': 'v1' });
    const source = await open(context, errors);
    await source.locator('#language').selectOption('en');
    assert.equal(await source.evaluate(() => document.documentElement.lang + document.title), 'enFarkAl – download only what changed');
    await source.getByRole('button', { name: 'Start as sender' }).click();
    await pickFolder(source, newDir);
    await source.getByRole('button', { name: 'Get ready to share' }).click();
    const code = (await source.locator('.code').textContent()).trim();

    // Seçilen dil hatırlanır; paylaşım sürerken değiştirmek onay ister ve vazgeçilebilir.
    const target = await open(context, errors, `#k=${code}`);
    await target.getByRole('heading', { name: 'Choose your old folder' }).waitFor();
    source.once('dialog', (d) => d.dismiss());
    await source.locator('#language').selectOption('de');
    assert.equal(await source.locator('#language').inputValue(), 'en');
    assert.equal((await source.locator('.code').textContent()).trim(), code);

    await target.locator('#language').selectOption('es');
    assert.equal(await target.getByLabel('El código del remitente').inputValue(), code, 'dil değişince kod kaybolmamalı');
    await pickFolder(target, oldDir);
    await target.getByRole('button', { name: 'Conectar y comparar' }).click();
    await target.getByRole('heading', { name: '2 archivos distintos' }).waitFor();
    await target.getByRole('button', { name: /^Descargar 2 archivos/ }).click();
    await target.getByText('2 archivos descargados y comprobados.').waitFor();
    const [download] = await Promise.all([
      target.waitForEvent('download'),
      target.getByRole('button', { name: 'Guardar paquete ZIP' }).click(),
    ]);
    if (process.platform !== 'win32') return;
    const out = makeFolder('paquete', {});
    await download.saveAs(join(out, 'p.zip'));
    execFileSync('tar.exe', ['-xf', join(out, 'p.zip'), '-C', out]);
    const log = execFileSync('cmd.exe', ['/d', '/c', 'call', join(out, 'INSTALAR.cmd'), '-Folder', oldDir, '-Yes'], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
    assert.match(log, /Listo\. Archivos actualizados: 2/);
    const [after, src] = [snapshot(oldDir), snapshot(newDir)];
    for (const p of Object.keys(src)) assert.equal(after[p], src[p], p);
  },

  async 'yanlış kod bağlanmaz'(context, errors) {
    const target = await open(context, errors, '#k=0000-1111-2222');
    await compareWith(target, makeFolder('Oyun', { a: 'a' }));
    await target.getByText('Karşı taraf henüz bulunamadı.').waitFor({ timeout: 45_000 });
  },
};

const only = process.argv[2];
const results = await Promise.all(
  Object.entries(tests)
    .filter(([name]) => !only || name.includes(only))
    .map(async ([name, run]) => {
      const context = await browser.newContext({ acceptDownloads: true, locale: 'tr-TR', ...(process.env.MOBILE && { viewport: { width: 390, height: 844 }, colorScheme: 'dark' }) });
      context.setDefaultTimeout(20_000);
      const errors = [];
      const started = Date.now();
      try {
        await run(context, errors);
        assert.deepEqual(errors, [], 'sayfa hatası');
        console.log(`  ✓ ${name} (${Math.round((Date.now() - started) / 1000)} sn)`);
        return true;
      } catch (e) {
        console.log(`  ✗ ${name}\n${e.stack}\nsayfa hataları: ${errors.join('\n')}`);
        for (const p of context.pages()) console.log('---', (await p.locator('main').innerText({ timeout: 1000 }).catch(() => '')).slice(0, 600));
        return false;
      } finally {
        await context.close().catch(() => {});
      }
    }),
);
await browser.close();
site.close();
await relay.close();
cleanTemps();
process.exit(results.every(Boolean) ? 0 : 1);
