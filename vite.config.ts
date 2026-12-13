import { defineConfig } from 'vite';

export default defineConfig({
  // відносні шляхи: сайт працює і з vt-school.github.io/mind-map/, і з будь-якої іншої адреси
  base: './',
  build: {
    target: 'es2022',
    // шрифти не вбудовувати в CSS як data: — хай кешуються окремими файлами
    assetsInlineLimit: 0,
  },
  server: { port: 4173 },
  preview: { port: 4173, strictPort: true },
});
