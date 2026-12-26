import { defineConfig, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// 공개 첫 페이지를 고르는 nginx.conf 의 규칙을 개발 서버와 preview 에서도 똑같이 쓴다.
const publicHome: Connect.NextHandleFunction = (req, _res, next) => {
  const [path, query] = (req.url ?? '').split('?');
  if (path === '/en' || path === '/ja') req.url = `${path}.html`;
  if (path === '/') {
    const signedIn = /(?:^|;\s*)refresh_token=[^;]/.test(req.headers.cookie ?? '');
    const home = query === 'home' || (query !== 'app' && !signedIn);
    req.url = home ? '/home.html' : '/index.html';
  }
  next();
};
const publicHomePlugin: Plugin = {
  name: 'public-home',
  configureServer: (server) => void server.middlewares.use(publicHome),
  configurePreviewServer: (server) => void server.middlewares.use(publicHome),
};

export default defineConfig({
  plugins: [react(), publicHomePlugin],
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.VITE_API_URL ?? 'http://localhost:3001',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api/, ''),
      },
    },
  },
  build: {
    rollupOptions: {
      input: { index: 'index.html', home: 'home.html', en: 'en.html', ja: 'ja.html' },
      output: {
        // Manual chunks so the size-limit budget can police each vendor
        // independently — a transitive bump to Radix shouldn't blow the
        // React chunk's ceiling, etc.
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-radix': [
            '@radix-ui/react-dialog',
            '@radix-ui/react-dropdown-menu',
            '@radix-ui/react-tooltip',
            '@radix-ui/react-popover',
          ],
          'vendor-query': ['@tanstack/react-query'],
          'vendor-socket': ['socket.io-client'],
          'vendor-dnd': ['@dnd-kit/core', '@dnd-kit/sortable', '@dnd-kit/utilities'],
          'vendor-form': ['react-hook-form', '@hookform/resolvers', 'zod'],
        },
      },
    },
  },
});
