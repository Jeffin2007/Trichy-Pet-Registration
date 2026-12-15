<?php
declare(strict_types=1);

namespace Tcmc\PetLicence;

/**
 * Centralised Role-Based Access Control (RBAC) & Object-Level Authorization (IDOR prevention).
 *
 * Roles:
 *  - Pet Owner: owns and manages only their own pet registrations & licences.
 *  - Official (Zone Veterinary Officer): inspects & reviews applications in their assigned Zone;
 *    approves/issues/amends/renews licences only when can_approve_licences = 1.
 *  - Admin (TCMC Administrator): city-wide visibility (Zones 1-5), manages Officials, Streets,
 *    Approver permissions (can_manage_approvers = 1), and Audit integrity verification.
 */
final class Rbac
{
    /** @param array<string, mixed> $actor */
    public static function isAdmin(array $actor): bool
    {
        return ($actor['role'] ?? '') === 'Admin';
    }

    /** @param array<string, mixed> $actor */
    public static function isOfficial(array $actor): bool
    {
        return ($actor['role'] ?? '') === 'Official';
    }

    /** @param array<string, mixed> $actor */
    public static function canApproveLicences(array $actor): bool
    {
        return filter_var($actor['can_approve_licences'] ?? false, FILTER_VALIDATE_BOOLEAN)
            && in_array($actor['role'] ?? '', ['Official', 'Admin'], true);
    }

    /** @param array<string, mixed> $actor */
    public static function canManageApprovers(array $actor): bool
    {
        return filter_var($actor['can_manage_approvers'] ?? false, FILTER_VALIDATE_BOOLEAN)
            && ($actor['role'] ?? '') === 'Admin';
    }

    /** @param array<string, mixed> $actor */
    public static function canOperateLicences(array $actor): bool
    {
        return self::canApproveLicences($actor) || self::canManageApprovers($actor);
    }

    /** @param array<string, mixed> $actor */
    public static function requireRole(array $actor, array $allowedRoles): void
    {
        if (!in_array($actor['role'] ?? '', $allowedRoles, true)) {
            Security::jsonError(403, 'You do not have permission to perform this action.', 'FORBIDDEN');
        }
    }

    /** @param array<string, mixed> $actor */
    public static function requireApprover(array $actor): void
    {
        if (!self::canApproveLicences($actor)) {
            Security::jsonError(403, 'Your account is not authorised to approve or issue licences.', 'APPROVAL_AUTH_DENIED');
        }
    }

    /** @param array<string, mixed> $actor */
    public static function requireApproverManager(array $actor): void
    {
        if (!self::canManageApprovers($actor)) {
            Security::jsonError(403, 'Administrator permission required for this operation.', 'FORBIDDEN');
        }
    }

    /**
     * Object-level authorization check for a Pet Application (blocks cross-owner IDOR & cross-zone Official access).
     *
     * @param array<string, mixed> $actor
     * @param array<string, mixed> $petRow
     */
    public static function assertCanAccessPet(array $actor, array $petRow): void
    {
        if (self::isAdmin($actor)) {
            return;
        }
        if (self::isOfficial($actor)) {
            if ((string)$petRow['zone'] === (string)$actor['zone']) {
                return;
            }
            Security::jsonError(403, 'Veterinary Officials can only access applications within their assigned Zone.', 'ZONE_FORBIDDEN');
        }
        if ((string)$petRow['owner_id'] === (string)$actor['id']) {
            return;
        }
        Security::jsonError(403, 'You are not authorised to access another citizen’s pet record.', 'ACCESS_DENIED');
    }

    /**
     * Object-level authorization check for a Licence record or PDF download.
     *
     * @param array<string, mixed> $actor
     * @param array<string, mixed> $licenceRow
     */
    public static function assertCanAccessLicence(array $actor, array $licenceRow): void
    {
        if (self::isAdmin($actor)) {
            return;
        }
        $ownerSnap = json_decode((string)$licenceRow['owner_snapshot_json'], true);
        if (self::isOfficial($actor) && self::canOperateLicences($actor)) {
            if (is_array($ownerSnap) && (string)($ownerSnap['zone'] ?? '') === (string)$actor['zone']) {
                return;
            }
            Security::jsonError(403, 'Veterinary Officials can only access licences within their assigned Zone.', 'ZONE_FORBIDDEN');
        }

        if (is_array($ownerSnap) && (string)($ownerSnap['ownerId'] ?? '') === (string)$actor['id']) {
            return;
        }
        Security::jsonError(403, 'You are not authorised to access another citizen’s licence.', 'ACCESS_DENIED');
    }
}
