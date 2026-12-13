import { LICENCE_CONFIG, isProductionMode } from './config.ts';
import { ensurePrivateDir, isInsideWebRoot, isStrictlyInside } from './fsSecurity.ts';
import { getDb } from './db.ts';
import { backfillMissingBackups, ensureAuditVault } from './auditService.ts';
import { ensureBootstrapAuthorisations } from './approvalAuthService.ts';
import { ensureDefaultAuthUsers } from './authService.ts';
import { recoverInterruptedIssuances } from './licenceService.ts';

/** Returns human-readable problems (never including secret values). */
export function collectStartupProblems(): { problems: string[]; warnings: string[] } {
  const problems: string[] = [];
  const warnings: string[] = [];
  const prod = isProductionMode();
  const add = (cond: boolean, msg: string) => {
    if (cond) (prod ? problems : warnings).push(msg);
  };

  add(isInsideWebRoot(LICENCE_CONFIG.privateDataDir), 'LICENCE_DATA_DIR must not be inside a web-served directory (public/, dist/, src/).');
  add(isInsideWebRoot(LICENCE_CONFIG.auditVaultDir), 'LICENCE_AUDIT_VAULT_DIR must not be inside a web-served directory.');
  add(
    isStrictlyInside(LICENCE_CONFIG.privateDataDir, LICENCE_CONFIG.auditVaultDir) ||
      isStrictlyInside(LICENCE_CONFIG.auditVaultDir, LICENCE_CONFIG.privateDataDir),
    'The audit vault must be a separate directory tree from the primary data directory.',
  );
  add(process.env.LICENCE_TEST_FAULTS === '1', 'LICENCE_TEST_FAULTS must not be enabled.');

  if (prod) {
    if (!process.env.LICENCE_AUDIT_VAULT_DIR) {
      problems.push('LICENCE_AUDIT_VAULT_DIR must be set explicitly (separate volume / append-only storage).');
    }
    if (!process.env.LICENCE_DATA_DIR) problems.push('LICENCE_DATA_DIR must be set explicitly.');
    if (LICENCE_CONFIG.auditAnchorKey.length < 32) problems.push('AUDIT_ANCHOR_KEY must be at least 32 characters.');
    if (LICENCE_CONFIG.authJwtSecret.length < 32) problems.push('AUTH_JWT_SECRET must be at least 32 characters.');
    if (!/^https:\/\//i.test(LICENCE_CONFIG.publicBaseUrl)) problems.push('PUBLIC_PORTAL_URL must be an https:// URL.');
  } else {
    warnings.push('Development mode: local development secrets are in use. Not suitable for live municipal deployment.');
  }
  return { problems, warnings };
}

export function assertStartupReadiness(): string[] {
  const { problems, warnings } = collectStartupProblems();
  if (problems.length > 0) {
    throw new Error(`STARTUP_ABORTED: refusing to start with insecure configuration:\n - ${problems.join('\n - ')}`);
  }
  return warnings;
}

let readyFor = '';
let initPromise: Promise<void> | null = null;

export function resetBackendReadiness(): void {
  readyFor = '';
  initPromise = null;
}

/** Idempotent initialisation shared by the standalone server and the Vite plugin. */
export function ensureLicenceBackendReady(): Promise<void> {
  const signature = `${LICENCE_CONFIG.privateDataDir}|${LICENCE_CONFIG.auditVaultDir}`;
  if (readyFor === signature) return Promise.resolve();
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const warnings = assertStartupReadiness();
    for (const w of warnings) console.warn(`[startup] ${w}`);
    ensurePrivateDir(LICENCE_CONFIG.privateDataDir);
    ensurePrivateDir(LICENCE_CONFIG.keystoreDir);
    ensurePrivateDir(LICENCE_CONFIG.privateObjectStoreDir);
    ensureAuditVault();
    getDb();
    ensureDefaultAuthUsers();
    ensureBootstrapAuthorisations();
    const recovery = recoverInterruptedIssuances();
    if (recovery.staleRequests || recovery.quarantined.length) {
      console.warn(
        `[startup] recovery: ${recovery.staleRequests} stale request(s), ${recovery.quarantined.length} orphan file(s) quarantined`,
      );
    }
    const healed = backfillMissingBackups();
    if (healed > 0) console.warn(`[startup] wrote ${healed} missing audit backup(s)`);
    readyFor = signature;
  })().finally(() => {
    initPromise = null;
  });
  return initPromise;
}
