import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { CLOUD_MEDIA_DIR } from './server/db.ts';
import { createApiRouter } from './server/routes.ts';
import { attachWebSocketHub } from './server/wsHub.ts';

const PORT = parseInt(process.env.PORT || '3000', 10);
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '5mb' }));

  // Mount REST API for Admin Dashboard & Local Bridge
  app.use('/api', createApiRouter());

  // Serve store media preview assets with path confinement
  app.get('/media/:storeId/:filename', (req, res) => {
    try {
      const storeDir = path.resolve(CLOUD_MEDIA_DIR, path.basename(req.params.storeId));
      const target = path.resolve(storeDir, path.basename(req.params.filename));
      if (!target.startsWith(storeDir + path.sep)) {
        res.status(400).end();
        return;
      }
      res.sendFile(target, (err) => {
        if (err && !res.headersSent) res.status(404).end();
      });
    } catch {
      res.status(400).end();
    }
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  attachWebSocketHub(httpServer);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[Server Online] RC Game Zone Hybrid Billing listening on http://0.0.0.0:${PORT}`);
    console.log(`[Server Online] WebSocket endpoints: /ws/bridge (Local Bridge) and /ws/admin (Dashboard)`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Server Online:', err);
  process.exit(1);
});
