import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Ban,
  Download,
  FileCheck2,
  FilePenLine,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { PetApplication, UserAccount } from '../types';
import {
  amendOfficialLicence,
  fetchLicenceByRegistrationRef,
  getLicencePdfUrl,
  issueOfficialLicence,
  renewOfficialLicence,
  updateOfficialLicenceStatus,
  type LicenceDetail,
} from '../services/licenceApi';

interface LicenceCertificateModalProps {
  pet: PetApplication;
  user: UserAccount;
  onClose: () => void;
}

function formatDisplayDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function LicenceCertificateModal({
  pet,
  user,
  onClose,
}: LicenceCertificateModalProps) {
  const [licence, setLicence] = useState<LicenceDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showManage, setShowManage] = useState(false);

  // Official/Admin lifecycle action state (hidden unless toggled)
  const [amendReason, setAmendReason] = useState('');
  const [amendMark, setAmendMark] = useState(pet.identificationMark || '');
  const [amendMicrochip, setAmendMicrochip] = useState(pet.microchipNumber || '');
  const [statusReason, setStatusReason] = useState('');

  const isAuthorizedOfficer = user.role === 'Official' || user.role === 'Admin';

  const loadLicence = async () => {
    setLoading(true);
    setError(null);
    try {
      const existing = await fetchLicenceByRegistrationRef(pet.referenceNo);
      setLicence(existing);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load licence record.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadLicence();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pet.referenceNo]);

  const handleIssueNow = async () => {
    setBusyAction('Generating official Pet Registration Licence...');
    setError(null);
    try {
      const issued = await issueOfficialLicence({
        pet,
        actor: user,
        approvalNote: pet.reviewNote || 'Approved by authorised municipal officer',
      });
      setLicence(issued);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to issue official licence.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAmendSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!licence) return;
    if (!amendReason.trim()) {
      setError('Please enter a reason for the amendment.');
      return;
    }
    setBusyAction('Issuing amended licence...');
    setError(null);
    try {
      const updated = await amendOfficialLicence({
        licenceId: licence.licenceId,
        actor: user,
        reason: amendReason.trim(),
        petUpdates: {
          identificationMark: amendMark.trim() || 'None recorded',
          microchipNumber: amendMicrochip.trim() || null,
        },
      });
      setLicence(updated);
      setAmendReason('');
      setShowManage(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Amendment failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRenewNow = async () => {
    if (!licence) return;
    setBusyAction('Issuing renewed licence...');
    setError(null);
    try {
      const updated = await renewOfficialLicence({
        licenceId: licence.licenceId,
        actor: user,
        reason: 'Annual municipal licence renewal verified and authorised',
      });
      setLicence(updated);
      setShowManage(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Renewal failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleStatusChange = async (targetStatus: 'ACTIVE' | 'SUSPENDED' | 'REVOKED') => {
    if (!licence) return;
    if (!statusReason.trim()) {
      setError(`Please enter an official reason before updating status to ${targetStatus}.`);
      return;
    }
    setBusyAction(`Updating licence status to ${targetStatus}...`);
    setError(null);
    try {
      const updated = await updateOfficialLicenceStatus({
        licenceId: licence.licenceId,
        status: targetStatus,
        reason: statusReason.trim(),
        actor: user,
      });
      setLicence(updated);
      setStatusReason('');
      setShowManage(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Status update failed.');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="licence-modal-title"
      onClick={onClose}
    >
      <div
        className="modal-card"
        style={{ maxWidth: 920, width: '96vw' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Clean Official Header */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            marginBottom: 14,
          }}
        >
          <div>
            <h2 id="licence-modal-title" style={{ fontSize: 18, color: '#0F2342' }}>
              Pet Registration Licence
            </h2>
            <p style={{ fontSize: 12.5, color: 'var(--ink-500)', marginTop: 2 }}>
              Tiruchirappalli City Municipal Corporation · Public Health &amp; Veterinary Wing
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onClose}
            aria-label="Close licence modal"
          >
            <X size={16} />
          </button>
        </div>

        {error && (
          <div className="alert alert-error" style={{ marginBottom: 14 }}>
            <AlertCircle size={18} />
            <span>{error}</span>
          </div>
        )}

        {busyAction && (
          <div className="alert alert-info" style={{ marginBottom: 14 }}>
            <RefreshCw size={16} />
            <span>{busyAction}</span>
          </div>
        )}

        {loading ? (
          <div style={{ padding: 36, textAlign: 'center', color: 'var(--ink-500)' }}>
            Loading official licence...
          </div>
        ) : !licence ? (
          <div
            className="card"
            style={{
              background: '#FAF6EC',
              border: '1px solid #D9BE7C',
              textAlign: 'center',
              padding: '28px 20px',
            }}
          >
            <ShieldCheck size={30} style={{ color: '#0F2342', marginBottom: 8 }} />
            <h3 style={{ fontSize: 16, color: '#0F2342' }}>Licence Pending Issuance</h3>
            <p
              style={{
                fontSize: 13.5,
                color: 'var(--ink-700)',
                maxWidth: 480,
                margin: '8px auto 16px',
              }}
            >
              Registration <strong>{pet.referenceNo}</strong> is approved and awaiting official
              licence generation by the Municipal Officer.
            </p>
            {isAuthorizedOfficer ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={Boolean(busyAction)}
                onClick={handleIssueNow}
              >
                <FileCheck2 size={16} /> Issue Official Licence
              </button>
            ) : (
              <p style={{ fontSize: 12.5, color: 'var(--ink-500)' }}>
                Your licence will be available for download once issued by your Zone Veterinary
                Officer.
              </p>
            )}
          </div>
        ) : (
          <div className="form-stack">
            {/* Minimal Official Summary Bar */}
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '10px 14px',
                borderRadius: 8,
                background: '#FAF6EC',
                border: '1px solid #D9BE7C',
                fontSize: 13,
              }}
            >
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'center' }}>
                <div>
                  <span style={{ color: '#8A6A26', fontSize: 11, fontWeight: 700, display: 'block' }}>
                    LICENCE NO.
                  </span>
                  <strong style={{ color: '#7A1E1E', fontSize: 14 }}>{licence.licenceNumber}</strong>
                </div>
                <div>
                  <span style={{ color: '#8A6A26', fontSize: 11, fontWeight: 700, display: 'block' }}>
                    STATUS
                  </span>
                  <span
                    className={`badge ${
                      licence.effectiveStatus === 'ACTIVE' ? 'badge-approved' : 'badge-rejected'
                    }`}
                  >
                    {licence.effectiveStatus}
                  </span>
                </div>
                <div>
                  <span style={{ color: '#8A6A26', fontSize: 11, fontWeight: 700, display: 'block' }}>
                    VALID UNTIL
                  </span>
                  <strong style={{ color: '#0F2342' }}>{formatDisplayDate(licence.expiresAt)}</strong>
                </div>
              </div>

              <a
                href={getLicencePdfUrl({
                  licenceId: licence.licenceId,
                  type: 'official',
                  version: licence.currentVersion,
                  actor: user,
                })}
                className="btn btn-primary btn-sm"
              >
                <Download size={15} /> Download Official Licence (PDF)
              </a>
            </div>

            {/* Official A4 Landscape Certificate Preview */}
            {!showManage ? (
              <div
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: 8,
                  overflow: 'hidden',
                  background: '#FAF6EC',
                  height: 540,
                }}
              >
                <iframe
                  title={`Pet Registration Licence ${licence.licenceNumber}`}
                  src={`${getLicencePdfUrl({
                    licenceId: licence.licenceId,
                    type: 'official',
                    version: licence.currentVersion,
                    inline: true,
                    actor: user,
                  })}#toolbar=0&navpanes=0&view=Fit`}
                  style={{ width: '100%', height: '100%', border: 'none' }}
                />
              </div>
            ) : (
              isAuthorizedOfficer && (
                <div className="form-stack">
                  {licence.storedStatus === 'REVOKED' ? (
                    <div className="alert alert-error">
                      <Ban size={18} />
                      <span>
                        This licence is permanently <strong>REVOKED</strong> ({licence.statusReason}
                        ).
                      </span>
                    </div>
                  ) : (
                    <>
                      <form
                        onSubmit={handleAmendSubmit}
                        className="card"
                        style={{ padding: 14, background: 'var(--canvas)' }}
                      >
                        <h3 style={{ fontSize: 15, marginBottom: 10 }}>
                          Amend or Renew Licence
                        </h3>
                        <div className="form-grid form-grid--2" style={{ marginBottom: 10 }}>
                          <div className="field">
                            <label htmlFor="amend-mark">Identifying Marks</label>
                            <input
                              id="amend-mark"
                              className="input"
                              value={amendMark}
                              onChange={(e) => setAmendMark(e.target.value)}
                            />
                          </div>
                          <div className="field">
                            <label htmlFor="amend-chip">Microchip Number</label>
                            <input
                              id="amend-chip"
                              className="input"
                              value={amendMicrochip}
                              onChange={(e) => setAmendMicrochip(e.target.value)}
                            />
                          </div>
                        </div>
                        <div className="field" style={{ marginBottom: 10 }}>
                          <label htmlFor="amend-reason">Reason for Amendment *</label>
                          <input
                            id="amend-reason"
                            className="input"
                            placeholder="e.g. Updated microchip number after verification"
                            value={amendReason}
                            onChange={(e) => setAmendReason(e.target.value)}
                            required
                          />
                        </div>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                          <button
                            type="submit"
                            className="btn btn-primary btn-sm"
                            disabled={Boolean(busyAction)}
                          >
                            <FilePenLine size={14} /> Issue Amended Licence
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={Boolean(busyAction)}
                            onClick={handleRenewNow}
                          >
                            <RefreshCw size={14} /> Renew (+1 Year)
                          </button>
                        </div>
                      </form>

                      <div className="card" style={{ padding: 14, background: 'var(--canvas)' }}>
                        <h3 style={{ fontSize: 15, marginBottom: 8 }}>
                          Suspend or Revoke Licence
                        </h3>
                        <div className="field" style={{ marginBottom: 10 }}>
                          <label htmlFor="status-reason">Official Order / Reason *</label>
                          <input
                            id="status-reason"
                            className="input"
                            placeholder="Enter official municipal order or reason..."
                            value={statusReason}
                            onChange={(e) => setStatusReason(e.target.value)}
                          />
                        </div>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                          {licence.storedStatus === 'ACTIVE' && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={Boolean(busyAction)}
                              onClick={() => handleStatusChange('SUSPENDED')}
                            >
                              Suspend Licence
                            </button>
                          )}
                          {licence.storedStatus === 'SUSPENDED' && (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={Boolean(busyAction)}
                              onClick={() => handleStatusChange('ACTIVE')}
                            >
                              Reactivate Licence
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-danger-outline btn-sm"
                            disabled={Boolean(busyAction)}
                            onClick={() => handleStatusChange('REVOKED')}
                          >
                            <Ban size={14} /> Revoke Licence
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )
            )}
          </div>
        )}

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginTop: 14,
          }}
        >
          <div>
            {licence && isAuthorizedOfficer && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowManage((prev) => !prev)}
              >
                <FilePenLine size={14} />{' '}
                {showManage ? 'Back to Certificate' : 'Officer Actions'}
              </button>
            )}
          </div>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
