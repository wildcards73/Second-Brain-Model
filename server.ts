import fs from 'fs';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { createSecondBrainApp } from './server/appFactory.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.SECOND_BRAIN_PORT || process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';
const HOST = process.env.SECOND_BRAIN_HOST?.trim() || (isProd ? '127.0.0.1' : '0.0.0.0');

async function startServer() {
  const { app, hermesControl } = createSecondBrainApp();

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexHtml = path.join(distDir, 'index.html');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      if (!fs.existsSync(indexHtml)) {
        res
          .status(503)
          .type('text/plain')
          .send('Frontend bundle not built yet. Run "npm run build" or double-click launch-windows.bat.');
        return;
      }
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.sendFile(indexHtml);
    });
  }

  const listener = app.listen(PORT, HOST, () => {
    hermesControl.startResearchWatchdog();
    console.log(`Second Brain OS running on http://${HOST}:${PORT}`);
  });
  listener.on('close', () => hermesControl.stopResearchWatchdog());
}

startServer();
