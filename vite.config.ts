import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { handleLicenceApiRequest } from './server/httpHandler.ts';

/**
 * Paths that must NEVER be served to a browser: private data (keystore, database, audit vault,
 * issued PDFs), server source and credential file types. Enforced twice: by a middleware that runs
 * before Vite's static file serving, and by Vite's own `server.fs.deny` list.
 */
const SENSITIVE_PATH =
  /(^|\/)(server-data[^/]*|server|scripts|keystore|object-store|audit-vault|audit-backups|quarantine|\.git|node_modules\/\.vite-temp)(\/|$)|\.(p12|pfx|pem|key|crt|cer|sqlite|sqlite-wal|sqlite-shm|secret|env)(\?|$)|(^|\/)\.env/i;

function licenceBackendPlugin(): Plugin {
  const guard = (
    req: { url?: string },
    res: { statusCode: number; setHeader(k: string, v: string): void; end(b?: string): void },
    next: (err?: unknown) => void,
  ) => {
    const rawUrl = req.url ?? '/';
    let decoded = rawUrl;
    try {
      decoded = decodeURIComponent(rawUrl);
    } catch {
      res.statusCode = 400;
      res.end('Bad request');
      return;
    }
    const pathOnly = decoded.split('?')[0].replace(/\\/g, '/');
    if (!pathOnly.startsWith('/api/') && SENSITIVE_PATH.test(pathOnly)) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('Not found');
      return;
    }
    if (
      pathOnly.startsWith('/api/auth') ||
      pathOnly.startsWith('/api/licences') ||
      pathOnly.startsWith('/api/verify')
    ) {
      handleLicenceApiRequest(req as never, res as never)
        .then((handled) => {
          if (!handled) next();
        })
        .catch(next);
      return;
    }
    next();
  };

  return {
    name: 'tcmc-licence-backend',
    configureServer(server) {
      server.middlewares.use(guard as never);
    },
    configurePreviewServer(server) {
      server.middlewares.use(guard as never);
    },
  };
}

export default defineConfig({
  plugins: [react(), licenceBackendPlugin()],
  server: {
    fs: {
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem,p12,pfx,key,cer,sqlite,secret}',
        '**/.git/**',
        '**/server-data*/**',
        '**/server/**',
        '**/scripts/**',
      ],
    },
  },
});
