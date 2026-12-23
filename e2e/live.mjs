// İnternetteki gerçek aktarıcılarla deneme: `npm run build` sonrası `node e2e/live.mjs [MB]`.
// Ayrıca aktarım hızını ve sayfa belleğini ölçer.
import { cleanTemps, launch, makeFolder, pickFolder, startSite, watch } from './harness.mjs';

const MB = Number(process.argv[2] ?? 300);
const site = await startSite('dist', 4181);
const browser = await launch({ args: ['--enable-precise-memory-info'] });
const context = await browser.newContext({ locale: 'tr-TR' });
const errors = [];
const [source, target] = [await context.newPage(), await context.newPage()];
watch(source, errors);
watch(target, errors);

await source.goto(site.url);
await source.getByRole('button', { name: 'Gönderici olarak başla' }).click();
await pickFolder(source, makeFolder('Oyun', { 'a.dll': 'yeni', 'büyük.pak': { mb: MB } }));
await source.getByRole('button', { name: 'Paylaşmaya hazırla' }).click();
const code = (await source.locator('.code').textContent()).trim();
await source.getByText('Hazır. Karşı tarafın bağlanması bekleniyor.').waitFor();

await target.goto(`${site.url}#k=${code}`);
await pickFolder(target, makeFolder('Oyun', { 'a.dll': 'eski' }));
let t = Date.now();
await target.getByRole('button', { name: 'Bağlan ve karşılaştır' }).click();
await target.getByRole('heading', { name: '2 dosya farklı' }).waitFor({ timeout: 45_000 });
console.log(`gerçek aktarıcılarla bağlanma + karşılaştırma: ${((Date.now() - t) / 1000).toFixed(1)} sn`);

const heap = (p) => p.evaluate(() => Math.round(performance.memory.usedJSHeapSize / 1048576));
let peak = 0;
const sampler = setInterval(async () => (peak = Math.max(peak, ...(await Promise.all([heap(source), heap(target)]).catch(() => [0])))), 300);
t = Date.now();
await target.getByRole('button', { name: /^2 dosyayı indir/ }).click();
await target.getByText('2 dosya indi ve doğrulandı.').waitFor({ timeout: 180_000 });
clearInterval(sampler);
const s = (Date.now() - t) / 1000;
console.log(`${MB} MB: ${s.toFixed(1)} sn, ${(MB / s).toFixed(1)} MB/sn, en yüksek JS belleği ${peak} MB`);
console.log('sayfa hataları:', errors.filter((e) => !e.includes('WebSocket')), 'ulaşılamayan aktarıcı uyarısı:', errors.filter((e) => e.includes('WebSocket')).length);
await browser.close();
site.close();
cleanTemps();
process.exit(0);
