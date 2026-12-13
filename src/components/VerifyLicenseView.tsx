import { useEffect, useState, type ChangeEvent } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  FileUp,
  ShieldAlert,
  ShieldCheck,
  AlertTriangle,
} from 'lucide-react';
import { verifyLicenseRecord } from '../services/api';
import {
  verifyPublicLicenceToken,
  verifyUploadedPdfFile,
  type PublicLicenceVerification,
  type UploadedPdfVerification,
} from '../services/licenceApi';

interface VerifyLicenseViewProps {
  /** Opaque verification token from QR code */
  verifyToken?: string;
  /** Legacy fallback params if an older QR link is opened */
  referenceNo?: string;
  sig?: string;
  onBackToPortal: () => void;
}

export function VerifyLicenseView({
  verifyToken,
  referenceNo,
  sig,
  onBackToPortal,
}: VerifyLicenseViewProps) {
  const [loading, setLoading] = useState(true);
  const [result, setResult] = useState<PublicLicenceVerification | null>(null);
  const [pdfCheck, setPdfCheck] = useState<UploadedPdfVerification | null>(null);
  const [pdfChecking, setPdfChecking] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        if (verifyToken) {
          const res = await verifyPublicLicenceToken(verifyToken);
          if (!cancelled) setResult(res);
        } else if (referenceNo && sig) {
          const legacy = await verifyLicenseRecord(referenceNo, sig);
          if (!cancelled) {
            setResult(
              legacy.pet
                ? {
                    found: true,
                    authentic: legacy.valid && legacy.pet.status === 'Approved',
                    licenceNumber: legacy.pet.referenceNo,
                    petName: legacy.pet.petName,
                    petSpecies: legacy.pet.species,
                    issuingCorporation: 'Tiruchirappalli City Municipal Corporation',
                    issueDate: legacy.pet.submittedAt,
                    expiryDate: legacy.pet.validUntil,
                    currentStatus:
                      legacy.pet.lifecycleStatus === 'Active' ? 'ACTIVE' : 'REVOKED',
                    documentVersion: 1,
                    warning: 'Legacy verification link.',
                  }
                : {
                    found: false,
                    authentic: false,
                    warning: 'Unknown or invalid verification token.',
                  },
            );
          }
        } else {
          if (!cancelled) {
            setResult({
              found: false,
              authentic: false,
              warning: 'Missing verification token.',
            });
          }
        }
      } catch (err) {
        if (!cancelled) {
          setResult({
            found: false,
            authentic: false,
            warning: err instanceof Error ? err.message : 'Verification service unavailable.',
          });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [verifyToken, referenceNo, sig]);

  const handlePdfUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPdfChecking(true);
    setPdfError(null);
    setPdfCheck(null);
    try {
      const res = await verifyUploadedPdfFile(file);
      setPdfCheck(res);
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'Failed to verify PDF file.');
    } finally {
      setPdfChecking(false);
      e.target.value = '';
    }
  };

  return (
    <div
      style={{
        minHeight: '100dvh',
        background: 'var(--canvas)',
        display: 'grid',
        placeItems: 'center',
        padding: '24px 16px',
      }}
    >
      <div className="auth-card" style={{ maxWidth: 640, width: '100%' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            paddingBottom: 16,
            marginBottom: 18,
            borderBottom: '1px solid var(--border)',
          }}
        >
          <img
            src="/assets/trichy_emblem.png"
            alt="Tiruchirappalli City Municipal Corporation Emblem"
            style={{ width: 52, height: 52, borderRadius: '50%', objectFit: 'contain' }}
          />
          <div>
            <h1 style={{ fontSize: 18, color: '#0F2342' }}>
              Official Pet Licence Verification
            </h1>
            <p style={{ fontSize: 12.5, color: 'var(--ink-500)' }}>
              Tiruchirappalli City Municipal Corporation · Public Health &amp; Veterinary Wing
            </p>
          </div>
        </div>

        {loading ? (
          <p style={{ textAlign: 'center', padding: 24, color: 'var(--ink-500)' }}>
            Verifying against official municipal licence register...
          </p>
        ) : result?.found ? (
          <div className="form-stack">
            <div
              className={`alert ${result.authentic ? 'alert-info' : 'alert-error'}`}
              style={
                result.authentic
                  ? {
                      background: '#e7f5ee',
                      borderColor: '#9dd5b8',
                      color: '#0e4f31',
                    }
                  : undefined
              }
            >
              {result.authentic ? (
                <ShieldCheck size={22} style={{ flexShrink: 0 }} />
              ) : (
                <AlertTriangle size={22} style={{ flexShrink: 0 }} />
              )}
              <div>
                <strong>
                  {result.authentic
                    ? 'Valid Official Municipal Pet Licence'
                    : `Licence Status: ${result.currentStatus ?? 'INACTIVE'}`}
                </strong>
                <div style={{ fontSize: 12.5, marginTop: 2 }}>
                  {result.warning ||
                    'Verified against the Tiruchirappalli City Municipal Corporation official register.'}
                </div>
              </div>
            </div>

            {/* Public Non-PII Official Verification Record */}
            <div
              className="form-grid form-grid--2"
              style={{
                background: '#FAF6EC',
                padding: 16,
                borderRadius: 10,
                border: '1px solid #D9BE7C',
                fontSize: 13.5,
              }}
            >
              <div>
                <span className="field-hint">Licence Number</span>
                <div>
                  <strong style={{ fontFamily: 'monospace', color: '#7A1E1E' }}>
                    {result.licenceNumber}
                  </strong>
                </div>
              </div>
              <div>
                <span className="field-hint">Current Licence Status</span>
                <div>
                  <span
                    className={`badge ${
                      result.currentStatus === 'ACTIVE' ? 'badge-approved' : 'badge-rejected'
                    }`}
                  >
                    <CheckCircle2 size={12} /> {result.currentStatus}
                  </span>
                </div>
              </div>
              <div>
                <span className="field-hint">Registered Pet Name</span>
                <div>
                  <strong>{result.petName}</strong>
                </div>
              </div>
              <div>
                <span className="field-hint">Pet Species</span>
                <div>
                  <strong>{result.petSpecies}</strong>
                </div>
              </div>
              <div style={{ gridColumn: '1 / -1' }}>
                <span className="field-hint">Issuing Authority</span>
                <div>
                  <strong>
                    {result.issuingDepartment
                      ? `${result.issuingDepartment}, ${result.issuingCorporation}`
                      : result.issuingCorporation}
                  </strong>
                </div>
              </div>
              {result.approvedByName && (
                <div style={{ gridColumn: '1 / -1' }}>
                  <span className="field-hint">Approved By</span>
                  <div>
                    <strong>{result.approvedByName}</strong>
                    {result.approvedByDesignation ? ` — ${result.approvedByDesignation}` : ''}
                  </div>
                </div>
              )}
              {result.approvalReference && (
                <div>
                  <span className="field-hint">Approval Reference</span>
                  <div>
                    <strong style={{ fontFamily: 'monospace' }}>{result.approvalReference}</strong>
                  </div>
                </div>
              )}
              <div>
                <span className="field-hint">Approval Date</span>
                <div>
                  <strong>{(result.approvalDate || result.issueDate)?.slice(0, 10) || '—'}</strong>
                </div>
              </div>
              <div>
                <span className="field-hint">Valid Until</span>
                <div>
                  <strong>{result.expiryDate?.slice(0, 10) || '—'}</strong>
                </div>
              </div>
              {result.documentVersion && (
                <div>
                  <span className="field-hint">Document Version</span>
                  <div>
                    <strong>
                      v{result.documentVersion}
                      {result.latestVersion && result.latestVersion !== result.documentVersion
                        ? ` (Superseded — Latest: v${result.latestVersion})`
                        : ' (Latest)'}
                    </strong>
                  </div>
                </div>
              )}
            </div>

            <div style={{ fontSize: 12, color: 'var(--ink-500)' }}>
              Verified against the Tiruchirappalli City Municipal Corporation register. Personal
              owner information is withheld on public verification.
            </div>
          </div>
        ) : (
          <div className="alert alert-error">
            <ShieldAlert size={22} style={{ flexShrink: 0 }} />
            <div>
              <strong>Unknown or Invalid Verification Token</strong>
              <div style={{ fontSize: 13, marginTop: 4 }}>
                {result?.warning ||
                  'No matching official pet registration licence was found for this QR code.'}
              </div>
            </div>
          </div>
        )}

        {/* Original PDF SHA-256 Integrity Check */}
        <div
          style={{
            marginTop: 20,
            paddingTop: 16,
            borderTop: '1px solid var(--border)',
          }}
        >
          <h2 style={{ fontSize: 15, color: '#0F2342', marginBottom: 4 }}>
            Verify PDF File Against Original Issued Licence (SHA-256 Check)
          </h2>
          <p style={{ fontSize: 12.5, color: 'var(--ink-500)', marginBottom: 10 }}>
            Upload a Pet Registration Licence PDF to compare its SHA-256 hash with the original
            document stored in the Municipal Corporation register.
          </p>

          <label
            className="btn btn-secondary btn-sm"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}
          >
            <FileUp size={15} />
            {pdfChecking ? 'Comparing file SHA-256...' : 'Upload Licence PDF to Verify'}
            <input
              type="file"
              accept="application/pdf,.pdf"
              onChange={handlePdfUpload}
              style={{ display: 'none' }}
            />
          </label>

          {pdfError && (
            <div className="alert alert-error" style={{ marginTop: 10 }}>
              <ShieldAlert size={16} />
              <span>{pdfError}</span>
            </div>
          )}

          {pdfCheck && (
            <div
              className={`alert ${
                pdfCheck.verdict === 'EXACT_ORIGINAL_MATCH_ACTIVE' ? 'alert-info' : 'alert-error'
              }`}
              style={{
                marginTop: 12,
                ...(pdfCheck.verdict === 'EXACT_ORIGINAL_MATCH_ACTIVE'
                  ? { background: '#e7f5ee', borderColor: '#9dd5b8', color: '#0e4f31' }
                  : {}),
              }}
            >
              {pdfCheck.verdict === 'EXACT_ORIGINAL_MATCH_ACTIVE' ? (
                <ShieldCheck size={20} style={{ flexShrink: 0 }} />
              ) : (
                <ShieldAlert size={20} style={{ flexShrink: 0 }} />
              )}
              <div style={{ fontSize: 12.5 }}>
                <strong>
                  {pdfCheck.verdict === 'EXACT_ORIGINAL_MATCH_ACTIVE'
                    ? 'Exact Original PDF Match — Active Licence'
                    : pdfCheck.verdict === 'EXACT_ORIGINAL_MATCH_INACTIVE'
                      ? 'Exact Original PDF Match — Licence Not Active'
                      : 'PDF Does Not Match Original Issued Record'}
                </strong>
                <div style={{ marginTop: 2 }}>{pdfCheck.summary}</div>
              </div>
            </div>
          )}
        </div>

        <div style={{ marginTop: 20, display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-primary" onClick={onBackToPortal}>
            <ArrowLeft size={15} /> Back to Portal
          </button>
        </div>
      </div>
    </div>
  );
}
