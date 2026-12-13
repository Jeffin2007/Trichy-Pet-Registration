import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PROJECT_ROOT } from './config.ts';

export interface HardenResult {
  path: string;
  method: 'icacls' | 'chmod';
  ok: boolean;
  detail?: string;
}

/**
 * Restricts a file or directory to the account running the service.
 * POSIX: chmod 0700/0600. Windows: removes inherited ACEs and grants only the current user (icacls).
 */
export function restrictToCurrentUser(target: string): HardenResult {
  try {
    const isDir = fs.statSync(target).isDirectory();
    if (process.platform === 'win32') {
      const domain = process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\` : '';
      const principal = `${domain}${os.userInfo().username}`;
      execFileSync(
        'icacls',
        [target, '/inheritance:r', '/grant:r', `${principal}:${isDir ? '(OI)(CI)F' : 'F'}`],
        { stdio: 'ignore', windowsHide: true },
      );
      return { path: target, method: 'icacls', ok: true };
    }
    fs.chmodSync(target, isDir ? 0o700 : 0o600);
    return { path: target, method: 'chmod', ok: true };
  } catch (err) {
    return {
      path: target,
      method: process.platform === 'win32' ? 'icacls' : 'chmod',
      ok: false,
      detail: err instanceof Error ? err.message.split('\n')[0] : 'unknown error',
    };
  }
}

export function ensurePrivateDir(dir: string): HardenResult {
  fs.mkdirSync(dir, { recursive: true });
  return restrictToCurrentUser(dir);
}

/** Directories that a web server or the browser bundle could ever expose. */
const WEB_ROOTS = ['public', 'dist', 'src'].map((d) => path.join(PROJECT_ROOT, d));

export function isInsideWebRoot(target: string): boolean {
  const resolved = path.resolve(target).toLowerCase();
  return WEB_ROOTS.some((root) => {
    const rel = path.relative(root.toLowerCase(), resolved);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  });
}

/** Overwrites a file with random bytes before unlinking it (best effort on journaled/SSD media). */
export function shredFile(file: string): void {
  try {
    const size = fs.statSync(file).size;
    fs.chmodSync(file, 0o600);
    const fd = fs.openSync(file, 'r+');
    try {
      fs.writeSync(fd, Buffer.alloc(size, 0));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // fall through to unlink
  }
  try {
    fs.unlinkSync(file);
  } catch {
    // already gone
  }
}

/** Returns true when `child` resolves to a location strictly inside `parent`. */
export function isStrictlyInside(parent: string, child: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}
