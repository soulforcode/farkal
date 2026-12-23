import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { DEFAULT_RELAYS } from './src/relays.ts';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const relays = (env.VITE_RELAYS || DEFAULT_RELAYS.join(',')).split(',');

  // Yayımlanan sayfa yalnızca kendi dosyalarını çalıştırabilsin ve yalnızca
  // bilinen aktarıcılara bağlanabilsin.
  const csp: Plugin = {
    name: 'csp',
    apply: 'build',
    transformIndexHtml: (html) =>
      html.replace(
        '<meta charset="UTF-8" />',
        `<meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self' data:; worker-src 'self'; connect-src 'self' ${relays.join(' ')}; object-src 'none'; base-uri 'none'; form-action 'none'" />`,
      ),
  };

  return {
    base: './',
    plugins: [csp],
    worker: { format: 'es' as const },
    build: { target: 'es2022' },
    test: { include: ['tests/**/*.test.ts'] },
  };
});
