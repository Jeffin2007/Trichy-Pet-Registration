import http from 'node:http';
import { handleLicenceApiRequest } from './httpHandler.ts';
import { ensureLicenceBackendReady } from './bootstrap.ts';
import { closeRenderer } from './pdfRenderer.ts';

const PORT = Number(process.env.LICENCE_API_PORT || 4001);
const HOST = process.env.LICENCE_API_HOST || '127.0.0.1';

try {
  await ensureLicenceBackendReady();
} catch (err) {
  console.error(err instanceof Error ? err.message : 'STARTUP_ABORTED');
  process.exit(1);
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  const handled = await handleLicenceApiRequest(req, res);
  if (!handled) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Not found' }));
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[TCMC Licence Service] Listening on http://${HOST}:${PORT} (Authorised Officer Approval model)`);
});

process.on('SIGINT', async () => {
  await closeRenderer();
  server.close(() => process.exit(0));
});
