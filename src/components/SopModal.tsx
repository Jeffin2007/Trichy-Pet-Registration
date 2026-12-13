import { BookOpen, X } from 'lucide-react';
import { SOP_STEPS } from '../data/tcmcData';
import type { Language } from '../types';

interface SopModalProps {
  open: boolean;
  lang: Language;
  onClose: () => void;
}

export function SopModal({ open, lang, onClose }: SopModalProps) {
  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sop-modal-title"
      onClick={onClose}
    >
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            marginBottom: 16,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div className="section-icon">
              <BookOpen size={18} />
            </div>
            <div>
              <h2 id="sop-modal-title" style={{ fontSize: 18 }}>
                {lang === 'en' ? 'Standard Operating Procedure' : 'நிலையான செயல்பாட்டு முறை (SOP)'}
              </h2>
              <p style={{ fontSize: 12.5, color: 'var(--ink-500)' }}>
                Tiruchirappalli City Municipal Corporation — Pet Animal Registration
              </p>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onClose}
            aria-label="Close user guide"
          >
            <X size={16} />
          </button>
        </div>

        <ol
          style={{
            listStyle: 'none',
            padding: 0,
            margin: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          {SOP_STEPS.map((item) => (
            <li
              key={item.step}
              style={{
                display: 'flex',
                gap: 12,
                padding: '12px 14px',
                borderRadius: 'var(--radius-md)',
                background: 'var(--canvas)',
                border: '1px solid var(--border)',
              }}
            >
              <span className="step-num" style={{ marginTop: 2 }}>
                {item.step}
              </span>
              <div>
                <strong style={{ display: 'block', fontSize: 14 }}>
                  {item.en}
                  <span className="tamil-sub"> / {item.ta}</span>
                </strong>
                <p style={{ fontSize: 13, color: 'var(--ink-700)', marginTop: 3 }}>
                  {item.detail}
                </p>
              </div>
            </li>
          ))}
        </ol>

        <div style={{ marginTop: 18, display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            {lang === 'en' ? 'Got it' : 'புரிந்தது'}
          </button>
        </div>
      </div>
    </div>
  );
}
