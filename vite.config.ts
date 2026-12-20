import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';

const API_ROUTES = new Set(['/api/create-order', '/api/verify-payment']);

function localApiMiddlewarePlugin(mode: string): Plugin {
  const env = loadEnv(mode, process.cwd(), '');
  for (const [key, value] of Object.entries(env)) {
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }

  return {
    name: 'razorpay-local-api-middleware',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const pathname = (req.url || '').split('?')[0];
        if (!API_ROUTES.has(pathname)) {
          next();
          return;
        }

        const adaptedRes = res as ServerResponse & {
          status: (code: number) => typeof adaptedRes;
          json: (payload: unknown) => void;
        };
        adaptedRes.status = (code: number) => {
          adaptedRes.statusCode = code;
          return adaptedRes;
        };
        adaptedRes.json = (payload: unknown) => {
          if (!adaptedRes.headersSent) {
            adaptedRes.setHeader('Content-Type', 'application/json');
          }
          adaptedRes.end(JSON.stringify(payload));
        };

        try {
          const mod = await server.ssrLoadModule(`.${pathname}.js`);
          await mod.default(req as IncomingMessage, adaptedRes);
        } catch (error) {
          if (!adaptedRes.headersSent) {
            adaptedRes.status(500).json({
              error: error instanceof Error ? error.message : 'Local API route error.',
            });
          }
        }
      });
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react(), localApiMiddlewarePlugin(mode)],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: {
    sourcemap: 'hidden',
  },
  optimizeDeps: {
    exclude: ['lucide-react'],
  },
}));
