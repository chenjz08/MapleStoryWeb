import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const backend = process.env.MAPLESTORY_BACKEND || 'http://127.0.0.1:8000';

export default defineConfig({
  root: fileURLToPath(new URL('./public', import.meta.url)),
  publicDir: false,
  plugins: [{
    name: 'legacy-bookmark',
    transformIndexHtml: {
      order: 'pre',
      handler: html => html.replace('src="/game.js"', 'src="/game.ts"')
    },
    configureServer(server) {
      server.middlewares.use((request, _response, next) => {
        const legacy = '/legacy.html';
        if (request.url?.split('?')[0] === legacy) {
          request.url = '/index.html' + request.url.slice(legacy.length);
        }
        next();
      });
    }
  }],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: Object.fromEntries(['/game/client/', '/api/', '/play/', '/shop/'].map(path => [path, backend]))
  }
});
