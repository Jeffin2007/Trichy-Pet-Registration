import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { LICENCE_CONFIG } from './config.ts';
import { ensurePrivateDir, isStrictlyInside } from './fsSecurity.ts';
import { maybeFault } from './faults.ts';

export interface StoredPdfArtefact {
  relPath: string;
  absPath: string;
  sha256: string;
  byteLength: number;
}

export function computeSha256Hex(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function sanitizeSegment(seg: string): string {
  return seg.replace(/[^A-Za-z0-9._-]/g, '_');
}

function writeDurable(file: string, bytes: Buffer): void {
  const fd = fs.openSync(file, 'wx', 0o600);
  try {
    fs.writeSync(fd, bytes);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Write-once, atomic storage of an issued PDF.
 *  1. Bytes go to a uniquely named staging file (exclusive create + fsync).
 *  2. The staging file is hard-linked to the final path. link() fails with EEXIST if the target
 *     exists, so an existing document can never be replaced, and the final file appears atomically
 *     with complete content (never partially written).
 *  3. The stored file is re-read and its SHA-256 verified; a mismatch is quarantined.
 */
export function storeImmutableLicencePdf(params: {
  licenceNumber: string;
  versionNumber: number;
  variant: 'official' | 'print-ready';
  pdfBytes: Buffer;
}): StoredPdfArtefact {
  const safeLicenceNo = sanitizeSegment(params.licenceNumber);
  const fileName =
    params.variant === 'official'
      ? `${safeLicenceNo}_v${params.versionNumber}_OFFICIAL.pdf`
      : `${safeLicenceNo}_v${params.versionNumber}_PRINT_READY_300DPI.pdf`;
  const relDir = path.join('licences', safeLicenceNo, `v${params.versionNumber}`);
  const absDir = path.join(LICENCE_CONFIG.privateObjectStoreDir, relDir);
  ensurePrivateDir(LICENCE_CONFIG.privateObjectStoreDir);
  ensurePrivateDir(LICENCE_CONFIG.stagingDir);
  fs.mkdirSync(absDir, { recursive: true });

  const relPath = path.join(relDir, fileName).replace(/\\/g, '/');
  const absPath = path.join(absDir, fileName);
  const expectedSha = computeSha256Hex(params.pdfBytes);
  const staging = path.join(LICENCE_CONFIG.stagingDir, `${crypto.randomUUID()}.tmp`);

  try {
    writeDurable(staging, params.pdfBytes);
    if (computeSha256Hex(fs.readFileSync(staging)) !== expectedSha) {
      throw new Error('STORAGE_WRITE_FAILED: staged bytes do not match.');
    }
    maybeFault(params.variant === 'official' ? 'store-signed' : 'store-print');
    try {
      fs.linkSync(staging, absPath); // atomic, refuses to replace
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'EEXIST') throw err;
      if (code === 'EPERM' || code === 'ENOTSUP' || code === 'EXDEV' || code === 'EMLINK') {
        fs.copyFileSync(staging, absPath, fs.constants.COPYFILE_EXCL); // exclusive fallback
      } else {
        throw err;
      }
    }
    try {
      fs.chmodSync(absPath, 0o444);
    } catch {
      // best effort on platforms without POSIX modes
    }
    const stored = fs.readFileSync(absPath);
    if (stored.length !== params.pdfBytes.length || computeSha256Hex(stored) !== expectedSha) {
      quarantineStoredFile(relPath, 'post-write verification failed');
      throw new Error('STORAGE_INTEGRITY_FAILURE: stored document failed post-write verification.');
    }
  } finally {
    try {
      fs.unlinkSync(staging);
    } catch {
      // already removed
    }
  }
  return { relPath, absPath, sha256: expectedSha, byteLength: params.pdfBytes.length };
}

/** Resolves a stored relative path, rejecting traversal, absolute paths, odd characters and links. */
export function resolveStoredPath(relPath: string): string {
  if (
    typeof relPath !== 'string' ||
    relPath.length === 0 ||
    relPath.includes('\0') ||
    relPath.includes('\\') ||
    path.isAbsolute(relPath) ||
    relPath.split('/').some((seg) => seg === '..' || seg === '.' || seg === '')
  ) {
    throw new Error('STORAGE_SECURITY_ERROR: Invalid storage path.');
  }
  const root = path.resolve(LICENCE_CONFIG.privateObjectStoreDir);
  const abs = path.resolve(root, relPath);
  if (!isStrictlyInside(root, abs)) throw new Error('STORAGE_SECURITY_ERROR: Path traversal rejected.');
  if (fs.existsSync(abs)) {
    const real = fs.realpathSync(abs);
    if (!isStrictlyInside(fs.realpathSync(root), real)) throw new Error('STORAGE_SECURITY_ERROR: Path escapes the object store.');
  }
  return abs;
}

/** Reads a stored document and verifies it against the recorded SHA-256 / length. */
export function readStoredLicencePdf(relPath: string, expectedSha256: string, expectedBytes?: number): Buffer {
  const abs = resolveStoredPath(relPath);
  if (!fs.existsSync(abs)) throw new Error('STORAGE_NOT_FOUND: The authoritative document is missing from storage.');
  const bytes = fs.readFileSync(abs);
  if ((expectedBytes !== undefined && bytes.length !== expectedBytes) || computeSha256Hex(bytes) !== expectedSha256) {
    throw new Error('STORAGE_INTEGRITY_FAILURE: The stored document does not match its recorded SHA-256.');
  }
  return bytes;
}

export function storedFileMatches(relPath: string, expectedSha256: string): boolean {
  try {
    readStoredLicencePdf(relPath, expectedSha256);
    return true;
  } catch {
    return false;
  }
}

/** Moves a file out of the object store into quarantine. Evidence is kept, never deleted. */
export function quarantineStoredFile(relPath: string, reason: string): string | null {
  try {
    const abs = resolveStoredPath(relPath);
    if (!fs.existsSync(abs)) return null;
    ensurePrivateDir(LICENCE_CONFIG.quarantineDir);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const target = path.join(LICENCE_CONFIG.quarantineDir, `${stamp}_${crypto.randomBytes(3).toString('hex')}_${path.basename(abs)}`);
    try {
      fs.chmodSync(abs, 0o600);
    } catch {
      // ignore
    }
    fs.renameSync(abs, target);
    fs.writeFileSync(`${target}.reason.txt`, `${reason}\nquarantined_at=${new Date().toISOString()}\noriginal=${relPath}\n`, { flag: 'wx' });
    return path.basename(target);
  } catch {
    return null;
  }
}

/** Lists files under the object store that no version record references, plus stale staging files. */
export function scanObjectStore(referenced: Set<string>): { orphans: string[]; stagingLeftovers: string[] } {
  const orphans: string[] = [];
  const root = LICENCE_CONFIG.privateObjectStoreDir;
  const walk = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.pdf')) {
        const rel = path.relative(root, full).replace(/\\/g, '/');
        if (!referenced.has(rel)) orphans.push(rel);
      }
    }
  };
  walk(root);
  const stagingLeftovers: string[] = [];
  if (fs.existsSync(LICENCE_CONFIG.stagingDir)) {
    for (const f of fs.readdirSync(LICENCE_CONFIG.stagingDir)) stagingLeftovers.push(path.join(LICENCE_CONFIG.stagingDir, f));
  }
  return { orphans, stagingLeftovers };
}
