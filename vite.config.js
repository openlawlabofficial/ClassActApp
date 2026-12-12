import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { handleRecapRequest } from './server.mjs';

/** Serves /api/recap/* from the same handler `npm start` uses. */
function recapProxyPlugin() {
  const middleware = async (request, response, next) => {
    if (!request.url?.startsWith('/api/recap/')) return next();
    if (await handleRecapRequest(request, response) === false) next();
  };
  return {
    name: 'recap-proxy',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

/**
 * The collaboration runtime (native/) on the dev or preview server's own
 * origin, for `vite --mode collab`. It runs in this local Node process, like
 * the desktop app's main process would; nothing is hosted remotely.
 */
function collabRuntimePlugin(mode) {
  if (mode !== 'collab' && process.env.CLASSACT_NATIVE !== '1') return { name: 'classact-collab-runtime' };
  const attach = async (server) => {
    if (!server.httpServer) return;
    try {
      const { attachNativeEndpoint, lazyHost } = await import('./native/endpoint.js');
      const dataDir = process.env.CLASSACT_DATA_DIR || fileURLToPath(new URL('./.classact-native', import.meta.url));
      attachNativeEndpoint(server.httpServer, lazyHost({ dataDir, log: (...args) => console.warn('[collaboration]', ...args) }));
      server.config.logger.info(`  Collaboration runtime enabled (data in ${dataDir}).`);
    } catch (error) {
      server.config.logger.warn(`  Collaboration runtime not available: ${error.message}`);
    }
  };
  return {
    name: 'classact-collab-runtime',
    configureServer: attach,
    configurePreviewServer: attach,
  };
}

// Vite builds the page and its worker separately. Point both at the same
// versioned asset so the browser only downloads and precaches one lexicon.
function sharedRealizer({ emit = false } = {}) {
  const require = createRequire(import.meta.url);
  const id = require.resolve('jsrealb');
  const { version } = JSON.parse(readFileSync(require.resolve('jsrealb/package.json'), 'utf8'));
  const filename = `jsrealb-${version}.js`;
  return {
    name: 'classact-shared-realizer',
    apply: 'build',
    enforce: 'pre',
    ...(emit ? {
      buildStart() {
        this.emitFile({ type: 'chunk', id, fileName: `assets/${filename}`, preserveSignature: 'strict' });
      },
    } : {}),
    resolveId(source) {
      if (source === 'jsrealb') return { id: `./${filename}`, external: true };
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [
    recapProxyPlugin(),
    collabRuntimePlugin(mode),
    sharedRealizer({ emit: true }),
    VitePWA({
      // Keep the URL of the service worker this replaces, so existing
      // installs update in place instead of keeping the old one.
      filename: 'service-worker.js',
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['icon.svg', 'theme-init.js', 'apple-touch-icon.png', 'templates/*.csv'],
      manifest: {
        name: 'ClassAct',
        short_name: 'ClassAct',
        description: 'Plan class actions: campaigns, participants, evidence, deadlines and court submissions, stored on this device.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#f4f1ea',
        theme_color: '#182632',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        sourcemap: false,
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,ttf,csv,webmanifest}'],
        // DuckDB-Wasm (~34 MB) is fetched only when the SQL query backend is
        // first used, then cached for offline use rather than precached.
        globIgnores: ['**/duckdb-*.wasm'],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => /\/assets\/duckdb-.*\.wasm$/.test(url.pathname),
            handler: 'CacheFirst',
            options: { cacheName: 'classact-duckdb', expiration: { maxEntries: 2 } },
          },
        ],
        // pdf.js and its worker are large and only needed for PDF imports.
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  resolve: {
    alias: {
      // DuckDB-Wasm's synchronous browser build, used inside the analysis
      // worker; not listed in the package's exports map.
      'duckdb-wasm-blocking': fileURLToPath(new URL('./node_modules/@duckdb/duckdb-wasm/dist/duckdb-browser-blocking.mjs', import.meta.url)),
    },
  },
  worker: {
    // ES module workers so the analysis worker can lazy-load DuckDB.
    format: 'es',
    plugins: () => [sharedRealizer()],
  },
  build: {
    sourcemap: true,
  },
}));
