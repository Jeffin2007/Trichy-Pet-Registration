import { LICENCE_CONFIG } from './config.ts';
import { getDb, runInTransaction } from './db.ts';
import { appendAuditEvent, SYSTEM_AUDIT_ID } from './auditService.ts';

export interface ActorRef {
  id: string;
  name: string;
  role: string;
}

interface AuthorisationRow {
  user_id: string;
  role: string;
  can_sign: number; // reused as can_approve for backward schema compatibility
  can_manage_signers: number; // reused as can_manage_approvers
  granted_by: string;
  granted_at: string;
  revoked_at: string | null;
}

function actorIdentity(actor: ActorRef): string {
  return `${actor.name} (${actor.id})`;
}

function getAuthorisation(userId: string): AuthorisationRow | undefined {
  return getDb()
    .prepare('SELECT * FROM signing_authorisations WHERE user_id = ? AND revoked_at IS NULL')
    .get(userId) as unknown as AuthorisationRow | undefined;
}

/** Seeds bootstrap approver and approver-manager permissions (development defaults only). */
export function ensureBootstrapAuthorisations(): void {
  const db = getDb();
  const seed = (list: string, canApprove: number, canManage: number) => {
    for (const entry of list.split(',').map((s) => s.trim()).filter(Boolean)) {
      const [userId, role] = entry.split(':');
      if (!userId || !role) continue;
      const existing = db.prepare('SELECT 1 FROM signing_authorisations WHERE user_id = ?').get(userId);
      if (!existing) {
        db.prepare(
          `INSERT INTO signing_authorisations (user_id, role, can_sign, can_manage_signers, granted_by, granted_at)
           VALUES (?, ?, ?, ?, 'bootstrap-configuration', ?)`,
        ).run(userId, role, canApprove, canManage, new Date().toISOString());
      }
    }
  };
  seed(LICENCE_CONFIG.bootstrapApprovers, 1, 0);
  seed(LICENCE_CONFIG.bootstrapApproverManagers, 0, 1);
}

/** True only when the authenticated officer is explicitly authorised to approve & issue licences. */
export function canApproveLicences(actor: ActorRef): boolean {
  const a = getAuthorisation(actor.id);
  return Boolean(a && a.can_sign === 1 && a.role === actor.role);
}

/** True only when the authenticated administrator is authorised to manage approvers & audit ops. */
export function canManageApprovers(actor: ActorRef): boolean {
  const a = getAuthorisation(actor.id);
  return Boolean(a && a.can_manage_signers === 1 && a.role === actor.role);
}

/** True when the officer can suspend/revoke/manage an existing licence. */
export function canOperateLicences(actor: ActorRef): boolean {
  const a = getAuthorisation(actor.id);
  return Boolean(a && a.role === actor.role && (a.can_sign === 1 || a.can_manage_signers === 1));
}

export function grantApproverAuthorisation(params: {
  granter: ActorRef;
  userId: string;
  role: string;
  canApprove: boolean;
  canManageApprovers?: boolean;
}): void {
  if (!canManageApprovers(params.granter)) {
    throw new Error('APPROVAL_AUTH_DENIED: Only an authorised administrator may grant approval permissions.');
  }
  runInTransaction(() => {
    getDb()
      .prepare(
        `INSERT INTO signing_authorisations (user_id, role, can_sign, can_manage_signers, granted_by, granted_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET role = excluded.role, can_sign = excluded.can_sign,
           can_manage_signers = excluded.can_manage_signers, granted_by = excluded.granted_by,
           granted_at = excluded.granted_at, revoked_at = NULL, revoked_by = NULL`,
      )
      .run(
        params.userId,
        params.role,
        params.canApprove ? 1 : 0,
        params.canManageApprovers ? 1 : 0,
        actorIdentity(params.granter),
        new Date().toISOString(),
      );
    appendAuditEvent({
      licenceId: SYSTEM_AUDIT_ID,
      licenceNumber: SYSTEM_AUDIT_ID,
      registrationRef: SYSTEM_AUDIT_ID,
      eventType: 'APPROVER_AUTHORISED',
      actorIdentity: actorIdentity(params.granter),
      actorRole: params.granter.role,
      metadata: {
        userId: params.userId,
        role: params.role,
        canApprove: params.canApprove,
        canManageApprovers: Boolean(params.canManageApprovers),
      },
    });
  });
}

export function revokeApproverAuthorisation(params: {
  revoker: ActorRef;
  userId: string;
  reason: string;
}): void {
  if (!canManageApprovers(params.revoker)) {
    throw new Error('APPROVAL_AUTH_DENIED: Only an authorised administrator may revoke approval permissions.');
  }
  runInTransaction(() => {
    getDb()
      .prepare('UPDATE signing_authorisations SET revoked_at = ?, revoked_by = ? WHERE user_id = ? AND revoked_at IS NULL')
      .run(new Date().toISOString(), actorIdentity(params.revoker), params.userId);
    appendAuditEvent({
      licenceId: SYSTEM_AUDIT_ID,
      licenceNumber: SYSTEM_AUDIT_ID,
      registrationRef: SYSTEM_AUDIT_ID,
      eventType: 'APPROVER_REVOKED',
      actorIdentity: actorIdentity(params.revoker),
      actorRole: params.revoker.role,
      metadata: { userId: params.userId, reason: params.reason },
    });
  });
}
