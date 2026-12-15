/**
 * Hardened Standalone Production Server (Zero Vite Dev Server Dependency)
 *
 * Serves:
 *  - Built static frontend from `dist/` with strict security headers & path-traversal protection
 *  - Backend `/api/auth/*`, `/api/licences/*`, `/api/verify/*` endpoints with rate limiting
 *  - Native HTTPS when TLS_CERT_PATH + TLS_KEY_PATH are set (or HTTP behind Nginx TLS termination)
 *  - Explicitly blocks all sensitive paths (server-data, server, scripts, .p12, .pem, .sqlite, .env)
 */
import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LICENCE_CONFIG, PROJECT_ROOT, isProductionMode } from './config.ts';
import { ensureLicenceBackendReady } from './bootstrap.ts';
import { handleLicenceApiRequest } from './httpHandler.ts';
import { closeRenderer } from './pdfRenderer.ts';
import { isStrictlyInside } from './fsSecurity.ts';

const DIST_DIR = path.join(PROJECT_ROOT, 'dist');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf',
};

const SENSITIVE_PATH_RE =
  /(^|\/)(server-data[^/]*|server|php-backend|storage|sql|cli|scripts|deploy|brag-output|keystore|object-store|audit-vault|audit-backups|quarantine|\.git|\.htaccess)(\/|$)|\.(p12|pfx|pem|key|crt|cer|sqlite|sqlite-wal|sqlite-shm|secret|env|sql|jsonl|bak|php)(\?|$)|(^|\/)\.env/i;

export function applySecurityHeaders(res: ServerResponse, isHttps: boolean): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN'); // allows same-origin PDF iframe preview while blocking clickjacking
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; frame-src 'self' blob:; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self';",
  );
  if (isHttps || isProductionMode()) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

export function createProductionRequestHandler(opts: { isHttps: boolean; distDir?: string }) {
  const staticRoot = path.resolve(opts.distDir ?? DIST_DIR);

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    applySecurityHeaders(res, opts.isHttps);

    const rawUrl = req.url || '/';
    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(rawUrl.split('?')[0]).replace(/\\/g, '/');
    } catch {
      res.statusCode = 400;
      res.end('Bad request');
      return;
    }

    // Never expose sensitive backend/data paths
    if (!decodedPath.startsWith('/api/') && SENSITIVE_PATH_RE.test(decodedPath)) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('Not found');
      return;
    }

    // Backend API routes
    if (
      decodedPath.startsWith('/api/auth') ||
      decodedPath.startsWith('/api/licences') ||
      decodedPath.startsWith('/api/verify')
    ) {
      const handled = await handleLicenceApiRequest(req, res);
      if (handled) return;
    }

    // Static built frontend from dist/
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405;
      res.end('Method not allowed');
      return;
    }

    const rel = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
    const candidate = path.resolve(staticRoot, rel);

    let fileToServe: string | null = null;
    if (isStrictlyInside(staticRoot, candidate) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      const realRoot = fs.realpathSync(staticRoot);
      const realCandidate = fs.realpathSync(candidate);
      if (isStrictlyInside(realRoot, realCandidate)) {
        fileToServe = realCandidate;
      }
    } else if (!rel.includes('.')) {
      // SPA fallback to index.html
      const indexHtml = path.join(staticRoot, 'index.html');
      if (fs.existsSync(indexHtml)) fileToServe = indexHtml;
    }

    if (!fileToServe) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('Not found');
      return;
    }

    const ext = path.extname(fileToServe).toLowerCase();
    res.statusCode = 200;
    res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
    if (rel.startsWith('assets/')) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else {
      res.setHeader('Cache-Control', 'no-cache');
    }
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(fs.readFileSync(fileToServe));
  };
}

export async function startProductionServer(opts?: {
  port?: number;
  host?: string;
  distDir?: string;
}): Promise<{ server: http.Server | https.Server; url: string; close: () => Promise<void> }> {
  await ensureLicenceBackendReady();

  const port = opts?.port ?? Number(process.env.PORT || 8443);
  const host = opts?.host ?? process.env.HOST ?? '127.0.0.1';
  const useTls = Boolean(LICENCE_CONFIG.tlsCertPath && LICENCE_CONFIG.tlsKeyPath);

  if (isProductionMode() && !useTls && !LICENCE_CONFIG.trustProxy) {
    throw new Error(
      'STARTUP_ABORTED: Production server requires either native TLS (TLS_CERT_PATH + TLS_KEY_PATH) or a trusted TLS-terminating reverse proxy (TRUST_PROXY=1).',
    );
  }

  const handler = createProductionRequestHandler({ isHttps: useTls, distDir: opts?.distDir });
  const server = useTls
    ? https.createServer(
        {
          cert: fs.readFileSync(LICENCE_CONFIG.tlsCertPath),
          key: fs.readFileSync(LICENCE_CONFIG.tlsKeyPath),
          minVersion: 'TLSv1.2',
        },
        handler,
      )
    : http.createServer(handler);

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  const proto = useTls ? 'https' : 'http';
  const url = `${proto}://${host}:${actualPort}`;

  return {
    server,
    url,
    close: async () => {
      await closeRenderer();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

// CLI entry point
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
) {
  startProductionServer()
    .then(({ url, close }) => {
      console.log(`[TCMC Production Server] Listening on ${url}`);
      process.on('SIGINT', async () => {
        await close();
        process.exit(0);
      });
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : 'STARTUP_ABORTED');
      process.exit(1);
    });
}
