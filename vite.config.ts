import { defineConfig, type Plugin } from 'vite';
import { createHash } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

// Робота без інтернету: після збирання пишемо sw.js зі списком усіх файлів сайту.
// Версія кешу — хеш цього списку, тож кожне нове збирання оновлює кеш.
function offline(): Plugin {
  const listFiles = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? listFiles(full) : [full];
  });
  return {
    name: 'mind-map-offline',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const publicDir = 'public';
      const files = [
        ...Object.keys(bundle),
        ...listFiles(publicDir).map((f) => relative(publicDir, f).split('\\').join('/')),
      ].filter((f) => f !== 'sw.js' && !f.endsWith('.txt'));
      const version = createHash('sha256').update(files.sort().join('\n')).update(
        String((bundle['index.html'] as { source?: string } | undefined)?.source ?? ''),
      ).digest('hex').slice(0, 12);
      const source = `// Згенеровано під час збирання (vite.config.ts). Не редагувати.
const CACHE = 'mind-map-${version}';
const FILES = ${JSON.stringify(['./', ...files.map((f) => './' + f)], null, 2)};

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('mind-map-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (req.mode === 'navigate') {
    // сторінка — спершу з мережі (щоб приходили оновлення), без мережі — з кешу
    event.respondWith(
      fetch(req)
        .then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put('./', copy)); return res; })
        .catch(() => caches.match('./', { ignoreSearch: true, ignoreVary: true })),
    );
    return;
  }
  // файли з хешем в імені не змінюються — спершу з кешу
  event.respondWith(caches.match(req, { ignoreVary: true }).then((hit) => hit || fetch(req)));
});
`;
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

export default defineConfig({
  // відносні шляхи: сайт працює і з vt-school.github.io/mind-map/, і з будь-якої іншої адреси
  base: './',
  plugins: [offline()],
  build: {
    target: 'es2022',
    // шрифти не вбудовувати в CSS як data: — хай кешуються окремими файлами
    assetsInlineLimit: 0,
  },
  server: { port: 4173 },
  preview: { port: 4173, strictPort: true },
});
