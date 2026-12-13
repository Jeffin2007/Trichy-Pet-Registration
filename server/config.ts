import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PROJECT_ROOT = path.resolve(__dirname, '..');

const env = (name: string, fallback = ''): string => (process.env[name] ?? fallback).trim();

/**
 * Production mode is explicit: LICENCE_ENV=production, or NODE_ENV=production when LICENCE_ENV
 * is not set. In production the service refuses to start with any insecure fallback.
 */
export function isProductionMode(): boolean {
  const explicit = env('LICENCE_ENV').toLowerCase();
  if (explicit) return explicit === 'production';
  return env('NODE_ENV').toLowerCase() === 'production';
}

export const LICENCE_CONFIG = {
  /** Configurable municipal prefix (e.g. TCMC-2026-000001) */
  get licencePrefix(): string {
    return env('LICENCE_PREFIX', 'TCMC').toUpperCase();
  },
  get corporationName(): string {
    return env('MUNICIPAL_CORPORATION_NAME', 'Tiruchirappalli City Municipal Corporation');
  },
  get corporationNameTamil(): string {
    return env('MUNICIPAL_CORPORATION_NAME_TA', 'திருச்சிராப்பள்ளி மாநகராட்சி');
  },
  get departmentName(): string {
    return env('MUNICIPAL_DEPARTMENT_NAME', 'Public Health & Veterinary Wing');
  },
  get issuingAuthorityTitle(): string {
    return env(
      'ISSUING_AUTHORITY_TITLE',
      'Public Health & Veterinary Wing, Tiruchirappalli City Municipal Corporation',
    );
  },
  get defaultOfficerDesignation(): string {
    return env('DEFAULT_SIGNATORY_DESIGNATION', 'City Health & Veterinary Officer');
  },
  /** Authentic supplied municipal emblem path */
  get emblemFilePath(): string {
    return env('MUNICIPAL_EMBLEM_PATH') || path.join(PROJECT_ROOT, 'public', 'assets', 'trichy_emblem.png');
  },

  /* ----------------------------- private storage ---------------------------- */
  /** Private backend data directory. Must never be web accessible. */
  get privateDataDir(): string {
    return path.resolve(env('LICENCE_DATA_DIR') || path.join(PROJECT_ROOT, 'server-data'));
  },
  get sqliteDbPath(): string {
    return path.join(this.privateDataDir, 'db', 'pet_licences.sqlite');
  },
  get privateObjectStoreDir(): string {
    return path.join(this.privateDataDir, 'object-store');
  },
  get stagingDir(): string {
    return path.join(this.privateDataDir, 'object-store-staging');
  },
  get quarantineDir(): string {
    return path.join(this.privateDataDir, 'quarantine');
  },
  get keystoreDir(): string {
    return path.join(this.privateDataDir, 'keystore');
  },
  /** Independent audit vault (event backups, checkpoints, anchors, evidence snapshots). */
  get auditVaultDir(): string {
    const explicit = env('LICENCE_AUDIT_VAULT_DIR');
    if (explicit) return path.resolve(explicit);
    const data = this.privateDataDir;
    return path.join(path.dirname(data), `${path.basename(data)}-audit-vault`);
  },

  /* --------------------------------- audit --------------------------------- */
  /** HMAC key protecting audit checkpoints. Required (>=32 chars) in production. */
  get auditAnchorKey(): string {
    return process.env.AUDIT_ANCHOR_KEY ?? '';
  },
  get auditAnchorWebhookUrl(): string {
    return env('AUDIT_ANCHOR_WEBHOOK_URL');
  },
  /** Optional external WORM/append-only HTTP endpoint for off-host audit event replication. */
  get auditWormEndpointUrl(): string {
    return env('AUDIT_WORM_ENDPOINT_URL');
  },
  get auditWormBearerToken(): string {
    return process.env.AUDIT_WORM_BEARER_TOKEN ?? '';
  },

  /* ---------------------------------- api ---------------------------------- */
  /** Optional gateway service token (X-Service-Token) when fronted by an API gateway. */
  get apiBearerToken(): string {
    return process.env.LICENCE_API_TOKEN ?? '';
  },
  /** Signing secret for HS256 authentication session JWTs. Required (>=32 chars) in production. */
  get authJwtSecret(): string {
    return process.env.AUTH_JWT_SECRET ?? '';
  },
  /** Optional previous JWT secret accepted during a zero-downtime key rotation window. */
  get authJwtPreviousSecret(): string {
    return process.env.AUTH_JWT_PREVIOUS_SECRET ?? '';
  },
  /** Session lifetime in seconds (default 8 hours). */
  get authSessionTtlSeconds(): number {
    return Number(env('AUTH_SESSION_TTL_SECONDS', String(8 * 60 * 60)));
  },
  /** Production HTTPS TLS paths (when terminating TLS directly in Node). */
  get tlsCertPath(): string {
    return env('TLS_CERT_PATH');
  },
  get tlsKeyPath(): string {
    return env('TLS_KEY_PATH');
  },
  get trustProxy(): boolean {
    return env('TRUST_PROXY') === '1' || env('TRUST_PROXY').toLowerCase() === 'true';
  },
  get publicBaseUrl(): string {
    return env('PUBLIC_PORTAL_URL', 'http://127.0.0.1:5173');
  },
  get chromeExecutablePath(): string {
    return env('CHROME_EXECUTABLE_PATH', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');
  },
  /** Comma-separated "userId:Role" bootstrap approvers (development default only). */
  get bootstrapApprovers(): string {
    const v = process.env.LICENCE_BOOTSTRAP_APPROVERS ?? process.env.LICENCE_BOOTSTRAP_SIGNERS;
    if (v !== undefined) return v.trim();
    return isProductionMode() ? '' : 'usr-official-1:Official';
  },
  get bootstrapApproverManagers(): string {
    const v =
      process.env.LICENCE_BOOTSTRAP_APPROVER_MANAGERS ??
      process.env.LICENCE_BOOTSTRAP_SIGNER_MANAGERS;
    if (v !== undefined) return v.trim();
    return isProductionMode() ? '' : 'usr-admin-1:Admin';
  },
  get issuanceStaleMs(): number {
    return Number(env('LICENCE_ISSUANCE_STALE_MS', String(10 * 60 * 1000)));
  },
};
