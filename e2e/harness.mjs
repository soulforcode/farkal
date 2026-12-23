// Uçtan uca testlerin ortak parçaları: yerel aktarıcı, derlenmiş site, gerçek Chrome ve gerçek klasörler.
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { chromium } from 'playwright-core';
import { WebSocketServer } from 'ws';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

/** Nostr'un burada gereken kadarı: iletiyi aynı konunun abonelerine dağıtır. İçeriği de kaydeder. */
export function startRelay(port) {
  const wss = new WebSocketServer({ port, host: '127.0.0.1' });
  const events = [];
  wss.on('connection', (ws) => {
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      if (m[0] === 'REQ') ws.topic = m[2]['#x'][0];
      if (m[0] !== 'EVENT') return;
      events.push(m[1]);
      const topic = m[1].tags.find((t) => t[0] === 'x')[1];
      for (const c of wss.clients) if (c.topic === topic) c.send(JSON.stringify(['EVENT', 'farkal', m[1]]));
    });
  });
  return { events, close: () => new Promise((r) => (wss.clients.forEach((c) => c.terminate()), wss.close(r))) };
}

export function startSite(dir, port) {
  const server = createServer(async (req, res) => {
    const path = normalize(new URL(req.url, 'http://x').pathname);
    try {
      const file = join(dir, path === sep ? 'index.html' : path);
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise((r) => server.listen(port, '127.0.0.1', () => r({ url: `http://127.0.0.1:${port}/`, close: () => server.close() })));
}

export const launch = (options = {}) => chromium.launch({ channel: process.env.BROWSER ?? 'chrome', ...options });

/** Sayfa hatalarını toplar; test sonunda boş olmalı. */
export function watch(page, errors) {
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
}

const temps = [];
export const cleanTemps = () => temps.forEach((d) => rmSync(d, { recursive: true, force: true, maxRetries: 5 }));

/** Diskte gerçek klasör açar. files: { yol: metin | { mb } } */
export function makeFolder(name, files) {
  const parent = mkdtempSync(join(tmpdir(), 'farkal-e2e-'));
  temps.push(parent);
  const root = join(parent, name);
  mkdirSync(root);
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    if (typeof content === 'string') writeFileSync(full, content);
    else {
      const fd = openSync(full, 'w');
      for (let i = 0; i < content.mb; i++) writeSync(fd, randomBytes(1024 * 1024));
      closeSync(fd);
    }
  }
  return root;
}

/** Klasörün içeriği: { yol: "boyut:sha256" } */
export function snapshot(root) {
  return Object.fromEntries(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => join(e.parentPath, e.name))
      .map((p) => {
        const data = readFileSync(p);
        return [p.slice(root.length + 1).replaceAll('\\', '/'), `${data.length}:${createHash('sha256').update(data).digest('hex')}`];
      }),
  );
}

export async function pickFolder(page, dir) {
  // Arkadaki sekmede dosya seçimi bekler; kullanıcı da zaten öndeki sekmede seçer.
  await page.bringToFront();
  await page.locator('input[type=file]').setInputFiles(dir);
}

/** Klasör yazma penceresi yerine, içeriği verilen gizli bir klasör açar (gerçek pencere otomatik denenemez). */
export async function fakeWritableFolder(page, name, files) {
  await page.evaluate(
    async ([n, list]) => {
      const top = await (await navigator.storage.getDirectory()).getDirectoryHandle(n, { create: true });
      for (const [path, content] of Object.entries(list)) {
        const parts = path.split('/');
        const file = parts.pop();
        let dir = top;
        for (const p of parts) dir = await dir.getDirectoryHandle(p, { create: true });
        const w = await (await dir.getFileHandle(file, { create: true })).createWritable();
        await w.write(content);
        await w.close();
      }
      window.showDirectoryPicker = async () => top;
    },
    [name, files],
  );
}

export const readFakeFolder = (page, name) =>
  page.evaluate(async (n) => {
    const out = {};
    const walk = async (dir, prefix) => {
      for await (const [k, h] of dir.entries()) {
        if (h.kind === 'directory') await walk(h, `${prefix}${k}/`);
        else out[prefix + k] = await (await h.getFile()).text();
      }
    };
    await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle(n), '');
    return out;
  }, name);
