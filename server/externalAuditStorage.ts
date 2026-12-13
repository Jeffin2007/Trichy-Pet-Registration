import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { LICENCE_CONFIG } from './config.ts';
import type { CheckpointRecord, LicenceAuditEventRow } from './auditService.ts';

export interface ExternalAnchorReceipt {
  seqNo: number;
  headHash: string;
  checkpointHash: string;
  endpointUrl: string;
  anchoredAt: string;
  httpStatus: number;
  witnessReceiptId: string | null;
  hmacSignature: string;
}

export interface WormReplicationResult {
  configured: boolean;
  ok: boolean;
  endpointUrl: string | null;
  httpStatus?: number;
  error?: string;
}

/**
 * Replicates a single committed audit event to an external WORM / append-only HTTP endpoint
 * (e.g., S3 Object Lock proxy or immutable municipal log store) when AUDIT_WORM_ENDPOINT_URL is set.
 */
export async function replicateEventToExternalWorm(
  row: LicenceAuditEventRow,
): Promise<WormReplicationResult> {
  const baseUrl = LICENCE_CONFIG.auditWormEndpointUrl;
  if (!baseUrl) {
    return { configured: false, ok: true, endpointUrl: null };
  }
  const key = `${row.utc_timestamp.slice(0, 7)}/${String(row.seq_no).padStart(10, '0')}_${row.event_id}.json`;
  const targetUrl = `${baseUrl.replace(/\/+$/, '')}/${key}`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Audit-Event-Seq': String(row.seq_no),
    'X-Audit-Event-Hash': row.current_event_hash,
    'If-None-Match': '*', // enforce write-once / reject overwrite on S3/HTTP WORM endpoints
  };
  if (LICENCE_CONFIG.auditWormBearerToken) {
    headers.Authorization = `Bearer ${LICENCE_CONFIG.auditWormBearerToken}`;
  }
  try {
    const res = await fetch(targetUrl, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        backup_format: 1,
        replicated_at: new Date().toISOString(),
        event: row,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok && res.status !== 409 && res.status !== 412) {
      return {
        configured: true,
        ok: false,
        endpointUrl: targetUrl,
        httpStatus: res.status,
        error: `External WORM endpoint responded HTTP ${res.status}`,
      };
    }
    return { configured: true, ok: true, endpointUrl: targetUrl, httpStatus: res.status };
  } catch (err) {
    return {
      configured: true,
      ok: false,
      endpointUrl: targetUrl,
      error: err instanceof Error ? err.message : 'network error',
    };
  }
}

/**
 * Publishes an HMAC-signed checkpoint anchor to AUDIT_ANCHOR_WEBHOOK_URL and records the external
 * witness receipt in the independent audit vault (`anchors/receipts.jsonl`).
 */
export async function anchorCheckpointExternally(
  record: CheckpointRecord,
  hmacKey: Buffer,
): Promise<{ configured: boolean; ok: boolean; receipt?: ExternalAnchorReceipt; error?: string }> {
  const url = LICENCE_CONFIG.auditAnchorWebhookUrl;
  if (!url) return { configured: false, ok: true };

  const payload = JSON.stringify({
    seq: record.seq_no,
    head_hash: record.head_hash,
    checkpoint_hash: record.checkpoint_hash,
    prev_checkpoint_hash: record.prev_checkpoint_hash,
    created_at: record.created_at,
  });
  const sig = crypto.createHmac('sha256', hmacKey).update(payload).digest('hex');

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Audit-Anchor-Signature': `sha256=${sig}`,
      },
      body: payload,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      return { configured: true, ok: false, error: `Anchor webhook responded HTTP ${res.status}` };
    }
    let witnessReceiptId: string | null = null;
    try {
      const body = (await res.json()) as { receiptId?: string; id?: string };
      witnessReceiptId = body.receiptId ?? body.id ?? null;
    } catch {
      witnessReceiptId = res.headers.get('x-receipt-id');
    }
    const receipt: ExternalAnchorReceipt = {
      seqNo: record.seq_no,
      headHash: record.head_hash,
      checkpointHash: record.checkpoint_hash,
      endpointUrl: url,
      anchoredAt: new Date().toISOString(),
      httpStatus: res.status,
      witnessReceiptId,
      hmacSignature: sig,
    };
    const receiptsFile = path.join(LICENCE_CONFIG.auditVaultDir, 'anchors', 'receipts.jsonl');
    fs.mkdirSync(path.dirname(receiptsFile), { recursive: true });
    fs.appendFileSync(receiptsFile, `${JSON.stringify(receipt)}\n`, { mode: 0o600 });
    return { configured: true, ok: true, receipt };
  } catch (err) {
    return {
      configured: true,
      ok: false,
      error: err instanceof Error ? err.message : 'network error',
    };
  }
}

export function readExternalAnchorReceipts(): ExternalAnchorReceipt[] {
  const receiptsFile = path.join(LICENCE_CONFIG.auditVaultDir, 'anchors', 'receipts.jsonl');
  if (!fs.existsSync(receiptsFile)) return [];
  return fs
    .readFileSync(receiptsFile, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line) as ExternalAnchorReceipt);
}
