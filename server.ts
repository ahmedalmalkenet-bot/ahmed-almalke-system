import express from 'express';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { initDatabaseManager } from './server/dbManager.ts';
import { apiRouter } from './server/routes.ts';
import { startAutoSyncScheduler } from './server/syncEngine.ts';

dotenv.config();

async function startServer() {
  await initDatabaseManager();
  startAutoSyncScheduler();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '25mb' }));

  app.use('/api', apiRouter);
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  const isProd = process.env.NODE_ENV === 'production' || process.env.SERVE_DIST === '1';
  const distDir = path.resolve(process.cwd(), 'dist');
  let usedVite = false;

  if (!isProd) {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
      usedVite = true;
    } catch (err) {
      if (!fs.existsSync(path.join(distDir, 'index.html'))) {
        throw err;
      }
      console.warn('Vite dev middleware unavailable; serving static dist/ build.');
    }
  }

  if (!usedVite && fs.existsSync(distDir)) {
    app.use(express.static(distDir, { maxAge: '1d', index: false }));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  const HOST = process.env.HOST || '0.0.0.0';
  app.listen(PORT, HOST, () => {
    console.log(`TCMS Enterprise server listening on http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
