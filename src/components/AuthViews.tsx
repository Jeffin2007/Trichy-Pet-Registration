import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  MapPin,
  PawPrint,
  Phone,
  Plus,
  ShieldCheck,
  User,
  UserCheck,
} from 'lucide-react';
import { ZONES } from '../data/tcmcData';
import {
  checkDuplicateEmail,
  checkDuplicateMobile,
  checkLogin,
  getStreets,
  getWards,
  registerPetOwner,
  saveStreetName,
  verifyAndResetPin,
} from '../services/api';
import type { AuthView, Language, UserAccount, UserRole } from '../types';

interface AuthViewsProps {
  view: AuthView;
  lang: Language;
  onLangChange: (lang: Language) => void;
  onNavigate: (view: AuthView) => void;
  onOpenSop: () => void;
  onAuthenticated: (user: UserAccount) => void | Promise<void>;
}

const onlyDigits = (val: string, max: number) => val.replace(/\D/g, '').slice(0, max);

export function AuthViews({
  view,
  lang,
  onLangChange,
  onNavigate,
  onOpenSop,
  onAuthenticated,
}: AuthViewsProps) {
  const [postRegisterNotice, setPostRegisterNotice] = useState<{
    mobile: string;
    message: string;
  } | null>(null);

  const handleAccountCreated = (registeredMobile: string) => {
    setPostRegisterNotice({
      mobile: registeredMobile,
      message:
        lang === 'en'
          ? 'Account created successfully! Please sign in with your registered mobile number and 6-digit PIN.'
          : 'கணக்கு வெற்றிகரமாக உருவாக்கப்பட்டது! உங்கள் மொபைல் எண் மற்றும் 6 இலக்க பின் எண்ணுடன் உள்நுழையவும்.',
    });
    onNavigate('login');
    window.scrollTo(0, 0);
  };
  return (
    <div className="auth-shell">
      <aside className="auth-brand-panel">
        <div className="auth-brand-inner">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
            <div className="civic-crest-row">
              <img
                src="/assets/trichy_emblem.png"
                alt="Tiruchirappalli City Municipal Corporation Emblem"
                className="civic-crest"
              />
              <div>
                <div className="civic-eyebrow">
                  <ShieldCheck size={14} /> Public Health Dept.
                </div>
                <h1 className="civic-title">Tiruchirappalli City Municipal Corporation</h1>
              </div>
            </div>
            <div className="lang-toggle" role="group" aria-label="Language toggle">
              <button
                type="button"
                className={lang === 'en' ? 'active' : ''}
                onClick={() => onLangChange('en')}
              >
                EN
              </button>
              <button
                type="button"
                className={lang === 'ta' ? 'active' : ''}
                onClick={() => onLangChange('ta')}
              >
                தமிழ்
              </button>
            </div>
          </div>

          <div className="auth-hero-copy">
            <h2>
              {lang === 'en' ? (
                <>
                  Pet Animal Registration &amp; <em>Digital Licensing</em>
                </>
              ) : (
                'செல்லப்பிராணி பதிவு மற்றும் உரிமம்'
              )}
            </h2>
            <p>
              {lang === 'en'
                ? 'Register your companion animals online, submit veterinary & anti-rabies records, and receive your official Tiruchirappalli digital license.'
                : 'உங்கள் செல்லப்பிராணிகளை ஆன்லைனில் பதிவு செய்து, கால்நடை மருத்துவ தடுப்பூசி ஆவணங்களைப் பதிவேற்றி உரிமம் பெறுங்கள்.'}
            </p>
          </div>

          <div className="auth-steps-preview">
            <div className="step-pill">
              <span className="step-num">1</span>
              <div>
                <strong>Owner Account & Address</strong>
                <span>Zones 1–5, Ward & Street verification with a 6-digit PIN</span>
              </div>
            </div>
            <div className="step-pill">
              <span className="step-num">2</span>
              <div>
                <strong>Pet & Veterinary Records</strong>
                <span>Species, breed, ARV vaccination date & TNVC/IVC vet registration</span>
              </div>
            </div>
            <div className="step-pill">
              <span className="step-num">3</span>
              <div>
                <strong>Digital License Tracking</strong>
                <span>Upload 4 documents once and track approval status anytime</span>
              </div>
            </div>
          </div>
        </div>

        <div className="auth-brand-footer">
          <span>Zones 1–5 · Wards 1–65 · Tiruchirappalli, Tamil Nadu</span>
          <button
            type="button"
            onClick={onOpenSop}
            style={{
              background: 'rgba(247, 148, 29, 0.16)',
              color: 'var(--p-accent)',
              border: '1px solid rgba(247, 148, 29, 0.4)',
              borderRadius: 'var(--radius-sm)',
              padding: '6px 12px',
              fontSize: 12.5,
              fontWeight: 600,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              cursor: 'pointer',
            }}
          >
            <BookOpen size={14} />
            {lang === 'en' ? 'User Guide (SOP)' : 'பயனர் வழிகாட்டி'}
          </button>
        </div>
      </aside>

      <main className="auth-form-panel">
        {view === 'login' && (
          <LoginCard
            lang={lang}
            initialMobile={postRegisterNotice?.mobile}
            successNotice={postRegisterNotice?.message ?? null}
            onClearNotice={() => setPostRegisterNotice(null)}
            onNavigate={(next) => {
              setPostRegisterNotice(null);
              onNavigate(next);
              window.scrollTo(0, 0);
            }}
            onOpenSop={onOpenSop}
            onAuthenticated={onAuthenticated}
          />
        )}
        {view === 'register' && (
          <RegisterCard
            lang={lang}
            onNavigate={(next) => {
              onNavigate(next);
              window.scrollTo(0, 0);
            }}
            onRegistered={handleAccountCreated}
          />
        )}
        {view === 'forgot-pin' && (
          <ForgotPinCard
            lang={lang}
            onNavigate={(next) => {
              onNavigate(next);
              window.scrollTo(0, 0);
            }}
          />
        )}
        <footer className="portal-footer portal-footer--auth">
          © {new Date().getFullYear()} Tiruchirappalli City Municipal Corporation · Developed by{' '}
          <strong>Jeffin Josva S</strong>
        </footer>
      </main>
    </div>
  );
}

function LoginCard({
  lang,
  initialMobile,
  successNotice,
  onClearNotice,
  onNavigate,
  onOpenSop,
  onAuthenticated,
}: {
  lang: Language;
  initialMobile?: string;
  successNotice: string | null;
  onClearNotice: () => void;
  onNavigate: (view: AuthView) => void;
  onOpenSop: () => void;
  onAuthenticated: (user: UserAccount) => void | Promise<void>;
}) {
  const [role, setRole] = useState<UserRole>('Pet Owner');
  const [mobile, setMobile] = useState(initialMobile ?? '');
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (signingIn) return;
    setError(null);
    if (mobile.length !== 10) {
      setError('Mobile number must be exactly 10 digits.');
      return;
    }
    if (pin.length !== 6) {
      setError('PIN must be exactly 6 digits.');
      return;
    }
    const res = checkLogin(role, mobile, pin);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setSigningIn(true);
    try {
      onClearNotice();
      await onAuthenticated(res.user);
    } finally {
      setSigningIn(false);
    }
  };

  const fillDemo = (demoRole: UserRole, demoMobile: string, demoPin: string) => {
    setRole(demoRole);
    setMobile(demoMobile);
    setPin(demoPin);
    setError(null);
  };

  return (
    <div className="auth-card">
      <div style={{ marginBottom: 20 }}>
        <h2 style={{ fontSize: 22 }}>
          {lang === 'en' ? 'Sign in to Portal' : 'போர்ட்டலில் உள்நுழையவும்'}
        </h2>
        <p style={{ fontSize: 13.5, color: 'var(--ink-500)', marginTop: 4 }}>
          {lang === 'en'
            ? 'Choose your role and enter your registered mobile number & 6-digit PIN.'
            : 'உங்கள் பயனர் வகையைத் தேர்ந்தெடுத்து மொபைல் எண் மற்றும் 6 இலக்க பின் எண்ணை உள்ளிடவும்.'}
        </p>
      </div>

      {successNotice && (
        <div className="alert alert-success" role="status" style={{ marginBottom: 16 }}>
          <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>{successNotice}</span>
        </div>
      )}

      {error && (
        <div className="alert alert-error" role="alert" style={{ marginBottom: 16 }}>
          <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>{error}</span>
        </div>
      )}

      <form className="form-stack" onSubmit={handleSubmit} noValidate>
        <div>
          <label
            style={{
              display: 'block',
              fontSize: 13.5,
              fontWeight: 600,
              marginBottom: 8,
            }}
          >
            {lang === 'en' ? 'Select User Role' : 'பயனர் வகை'}
          </label>
          <div className="role-grid" role="radiogroup" aria-label="User role">
            {(
              [
                {
                  value: 'Pet Owner',
                  label: lang === 'en' ? 'Pet Owner' : 'உரிமையாளர்',
                  icon: PawPrint,
                },
                {
                  value: 'Official',
                  label: lang === 'en' ? 'Official' : 'அதிகாரி',
                  icon: UserCheck,
                },
                {
                  value: 'Admin',
                  label: lang === 'en' ? 'Admin' : 'நிர்வாகி',
                  icon: ShieldCheck,
                },
              ] as const
            ).map(({ value, label, icon: Icon }) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={role === value}
                className={`role-btn ${role === value ? 'active' : ''}`}
                onClick={() => setRole(value)}
              >
                <Icon size={18} />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label htmlFor="login-mobile">
            Mobile Number <span className="tamil-sub">(கைபேசி எண்)</span>
            <span className="req">*</span>
          </label>
          <div className="input-wrap">
            <span className="input-icon">
              <Phone size={16} />
            </span>
            <input
              id="login-mobile"
              name="mobile_number"
              type="tel"
              inputMode="numeric"
              autoComplete="tel-national"
              className="input input--with-icon"
              placeholder="10-digit mobile number"
              value={mobile}
              onChange={(e) => setMobile(onlyDigits(e.target.value, 10))}
              required
            />
          </div>
        </div>

        <div className="field">
          <label htmlFor="login-pin">
            6-Digit PIN <span className="tamil-sub">(பின் எண்)</span>
            <span className="req">*</span>
          </label>
          <div className="input-wrap">
            <span className="input-icon">
              <KeyRound size={16} />
            </span>
            <input
              id="login-pin"
              name="pin"
              type={showPin ? 'text' : 'password'}
              inputMode="numeric"
              autoComplete="current-password"
              className="input input--with-icon input--with-action"
              placeholder="••••••"
              value={pin}
              onChange={(e) => setPin(onlyDigits(e.target.value, 6))}
              required
            />
            <button
              type="button"
              className="input-action-btn"
              onClick={() => setShowPin((s) => !s)}
              aria-label={showPin ? 'Hide PIN' : 'Show PIN'}
            >
              {showPin ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            fontSize: 13.5,
          }}
        >
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ padding: '4px 6px' }}
            onClick={() => onNavigate('forgot-pin')}
          >
            {lang === 'en' ? 'Forgot PIN?' : 'பின் மறந்துவிட்டதா?'}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ padding: '4px 6px' }}
            onClick={() => onNavigate('register')}
          >
            {lang === 'en' ? 'New User? Register' : 'புதிய பயனர் பதிவு'}
          </button>
        </div>

        <button type="submit" className="btn btn-primary btn-full" disabled={signingIn}>
          <span>
            {signingIn
              ? lang === 'en'
                ? 'Signing in...'
                : 'உள்நுழைகிறது...'
              : lang === 'en'
                ? 'Sign In'
                : 'உள்நுழைக'}
          </span>
          <ArrowRight size={17} />
        </button>
      </form>

      <div style={{ marginTop: 14, textAlign: 'center' }}>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          style={{ color: 'var(--danger-700)' }}
          onClick={onOpenSop}
        >
          <BookOpen size={15} />
          {lang === 'en' ? 'Read User Guide (SOP)' : 'பயனர் வழிகாட்டி (SOP)'}
        </button>
      </div>

      <div className="demo-box">
        <div className="demo-box-title">Quick Demo Accounts (One-Click Fill)</div>
        <div className="demo-chips">
          <button
            type="button"
            className="demo-chip"
            onClick={() => fillDemo('Pet Owner', '9876543210', '123456')}
          >
            Pet Owner
          </button>
          <button
            type="button"
            className="demo-chip"
            onClick={() => fillDemo('Official', '9000011111', '111111')}
          >
            Vet Official
          </button>
          <button
            type="button"
            className="demo-chip"
            onClick={() => fillDemo('Admin', '9999900000', '000000')}
          >
            Trichy Admin
          </button>
        </div>
      </div>
    </div>
  );
}

function RegisterCard({
  lang,
  onNavigate,
  onRegistered,
}: {
  lang: Language;
  onNavigate: (view: AuthView) => void;
  onRegistered: (mobileNumber: string) => void;
}) {
  const [title, setTitle] = useState<'Mr' | 'Mrs' | 'Miss' | ''>('');
  const [ownerName, setOwnerName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [email, setEmail] = useState('');
  const [zone, setZone] = useState('');
  const [wardNo, setWardNo] = useState('');
  const [streetId, setStreetId] = useState('');
  const [customStreet, setCustomStreet] = useState('');
  const [streets, setStreets] = useState<string[]>([]);
  const [doorNo, setDoorNo] = useState('');
  const [locality, setLocality] = useState('');
  const [pinCode, setPinCode] = useState('');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');

  const [dupMobile, setDupMobile] = useState<boolean | null>(null);
  const [dupEmail, setDupEmail] = useState<boolean | null>(null);
  const [streetSavedMsg, setStreetSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const wards = zone ? getWards(zone) : [];

  const handleZoneChange = (nextZone: string) => {
    setZone(nextZone);
    setWardNo('');
    setStreetId('');
    setStreets([]);
    setStreetSavedMsg(null);
  };

  const handleWardChange = (nextWard: string) => {
    setWardNo(nextWard);
    setStreetId('');
    setStreets(nextWard ? getStreets(zone, nextWard) : []);
    setStreetSavedMsg(null);
  };

  const handleAddCustomStreet = () => {
    if (!zone || !wardNo || !customStreet.trim()) return;
    const updated = saveStreetName(zone, wardNo, customStreet.trim());
    setStreets(updated);
    setStreetId(customStreet.trim());
    setCustomStreet('');
    setStreetSavedMsg('Custom street added and selected.');
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!title || !ownerName.trim()) {
      setError('Please enter your title and full name.');
      return;
    }
    if (mobileNumber.length !== 10) {
      setError('Mobile number must be exactly 10 digits.');
      return;
    }
    if (checkDuplicateMobile(mobileNumber)) {
      setDupMobile(true);
      setError('This mobile number is already registered.');
      return;
    }
    if (!email.includes('@')) {
      setError('Please enter a valid email address.');
      return;
    }
    if (checkDuplicateEmail(email)) {
      setDupEmail(true);
      setError('This email address is already registered.');
      return;
    }
    const finalStreet = streetId === 'Other' ? customStreet.trim() : streetId;
    if (!zone || !wardNo || !finalStreet || !doorNo.trim() || !locality.trim()) {
      setError('Please complete all required address fields (Zone, Ward, Street, Door No, Locality).');
      return;
    }
    if (pinCode.length !== 6) {
      setError('PIN Code must be exactly 6 digits.');
      return;
    }
    if (pin.length !== 6 || pin !== confirmPin) {
      setError('Login PIN must be 6 digits and both PIN fields must match.');
      return;
    }

    const res = registerPetOwner({
      title,
      ownerName: ownerName.trim(),
      mobileNumber,
      email: email.trim(),
      pin,
      address: {
        state: 'Tamilnadu / தமிழ்நாடு',
        zone,
        wardNo,
        streetName: finalStreet,
        doorNo: doorNo.trim(),
        localityBuildingName: locality.trim(),
        pinCode,
      },
    });
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onRegistered(res.user.mobileNumber);
  };

  return (
    <div className="auth-card auth-card--wide">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 10,
          marginBottom: 20,
        }}
      >
        <div>
          <h2 style={{ fontSize: 22 }}>
            {lang === 'en' ? 'Pet Owner Registration' : 'செல்லப்பிராணி உரிமையாளர் பதிவு'}
          </h2>
          <p style={{ fontSize: 13.5, color: 'var(--ink-500)', marginTop: 4 }}>
            Create your Tiruchirappalli City Municipal Corporation citizen account.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => onNavigate('login')}
        >
          <ArrowLeft size={15} /> Back to Sign In
        </button>
      </div>

      {error && (
        <div className="alert alert-error" role="alert" style={{ marginBottom: 18 }}>
          <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>{error}</span>
        </div>
      )}

      <form className="form-stack" onSubmit={handleSubmit} noValidate>
        {/* Section 1: Personal Info */}
        <div>
          <div className="card-section-header">
            <div className="section-icon">
              <User size={18} />
            </div>
            <div>
              <h2>Personal Information</h2>
              <span>உரிமையாளர் விவரங்கள்</span>
            </div>
          </div>

          <div className="form-grid form-grid--2">
            <div className="field">
              <label htmlFor="reg-title">
                Title <span className="tamil-sub">(தலைப்பு)</span>
                <span className="req">*</span>
              </label>
              <select
                id="reg-title"
                className="select"
                value={title}
                onChange={(e) => setTitle(e.target.value as 'Mr' | 'Mrs' | 'Miss' | '')}
                required
              >
                <option value="">Select Title</option>
                <option value="Mr">Mr (திரு)</option>
                <option value="Mrs">Mrs (திருமதி)</option>
                <option value="Miss">Miss (குமாரி)</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="reg-name">
                Name <span className="tamil-sub">(பெயர்)</span>
                <span className="req">*</span>
              </label>
              <input
                id="reg-name"
                type="text"
                className="input"
                placeholder="Full Name"
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                required
              />
            </div>

            <div className="field">
              <label htmlFor="reg-mobile">
                Mobile Number <span className="tamil-sub">(கைபேசி எண்)</span>
                <span className="req">*</span>
              </label>
              <input
                id="reg-mobile"
                type="tel"
                inputMode="numeric"
                className="input"
                placeholder="10-digit mobile number"
                value={mobileNumber}
                onChange={(e) => {
                  const val = onlyDigits(e.target.value, 10);
                  setMobileNumber(val);
                  setDupMobile(val.length === 10 ? checkDuplicateMobile(val) : null);
                }}
                required
              />
              {dupMobile === true && (
                <span className="field-error">
                  <AlertCircle size={13} /> Mobile number already registered.
                </span>
              )}
              {dupMobile === false && (
                <span className="field-success">
                  <CheckCircle2 size={13} /> Mobile number available.
                </span>
              )}
            </div>

            <div className="field">
              <label htmlFor="reg-email">
                Email <span className="tamil-sub">(மின்னஞ்சல்)</span>
                <span className="req">*</span>
              </label>
              <input
                id="reg-email"
                type="email"
                className="input"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setDupEmail(null);
                }}
                onBlur={() => {
                  if (email.includes('@')) setDupEmail(checkDuplicateEmail(email));
                }}
                required
              />
              {dupEmail === true && (
                <span className="field-error">
                  <AlertCircle size={13} /> Email already registered.
                </span>
              )}
              {dupEmail === false && (
                <span className="field-success">
                  <CheckCircle2 size={13} /> Email available.
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Section 2: Address */}
        <div style={{ marginTop: 8 }}>
          <div className="card-section-header">
            <div className="section-icon">
              <MapPin size={18} />
            </div>
            <div>
              <h2>Address</h2>
              <span>முகவரி விவரங்கள்</span>
            </div>
          </div>

          <div className="form-grid form-grid--3">
            <div className="field">
              <label htmlFor="reg-state">
                State <span className="tamil-sub">(மாநிலம்)</span>
              </label>
              <select id="reg-state" className="select" disabled value="TN">
                <option value="TN">Tamilnadu / தமிழ்நாடு</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="reg-zone">
                Zone <span className="tamil-sub">(மண்டலம்)</span>
                <span className="req">*</span>
              </label>
              <select
                id="reg-zone"
                className="select"
                value={zone}
                onChange={(e) => handleZoneChange(e.target.value)}
                required
              >
                <option value="">Select Zone</option>
                {ZONES.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="reg-ward">
                Ward <span className="tamil-sub">(வார்டு)</span>
                <span className="req">*</span>
              </label>
              <select
                id="reg-ward"
                className="select"
                value={wardNo}
                onChange={(e) => handleWardChange(e.target.value)}
                disabled={!zone}
                required
              >
                <option value="">{zone ? 'Select Ward' : 'Select Zone first'}</option>
                {wards.map((w) => (
                  <option key={w} value={w}>
                    Ward {w}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="reg-street">
                Street Name <span className="tamil-sub">(தெரு)</span>
                <span className="req">*</span>
              </label>
              <select
                id="reg-street"
                className="select"
                value={streetId}
                onChange={(e) => {
                  setStreetId(e.target.value);
                  setStreetSavedMsg(null);
                }}
                disabled={!wardNo}
                required
              >
                <option value="">{wardNo ? 'Select Street' : 'Select Zone & Ward'}</option>
                {streets.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
                {wardNo && <option value="Other">+ Other (Add New Street)</option>}
              </select>
              {streetSavedMsg && (
                <span className="field-success">
                  <CheckCircle2 size={13} /> {streetSavedMsg}
                </span>
              )}
            </div>

            {streetId === 'Other' && (
              <div className="field">
                <label htmlFor="reg-custom-street">
                  Add Street Name <span className="tamil-sub">(புதிய தெருவின் பெயர்)</span>{' '}
                  <span className="req">*</span>
                </label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    id="reg-custom-street"
                    type="text"
                    className="input"
                    placeholder="Enter street name"
                    value={customStreet}
                    onChange={(e) => setCustomStreet(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-accent btn-sm"
                    onClick={handleAddCustomStreet}
                  >
                    <Plus size={15} /> Save
                  </button>
                </div>
              </div>
            )}

            <div className="field">
              <label htmlFor="reg-door">
                Door No <span className="tamil-sub">(கதவு எண்)</span>
                <span className="req">*</span>
              </label>
              <input
                id="reg-door"
                type="text"
                maxLength={10}
                className="input"
                placeholder="e.g. 14B"
                value={doorNo}
                onChange={(e) => setDoorNo(e.target.value)}
                required
              />
            </div>

            <div className="field">
              <label htmlFor="reg-locality">
                Locality / Building <span className="tamil-sub">(இருப்பிடம் / கட்டிடத்தின் பெயர்)</span>
                <span className="req">*</span>
              </label>
              <input
                id="reg-locality"
                type="text"
                className="input"
                placeholder="Locality or apartment name"
                value={locality}
                onChange={(e) => setLocality(e.target.value)}
                required
              />
            </div>

            <div className="field">
              <label htmlFor="reg-pincode">
                PIN Code <span className="tamil-sub">(அஞ்சல் குறியீடு எண்)</span>
                <span className="req">*</span>
              </label>
              <input
                id="reg-pincode"
                type="tel"
                inputMode="numeric"
                className="input"
                placeholder="620001"
                value={pinCode}
                onChange={(e) => setPinCode(onlyDigits(e.target.value, 6))}
                required
              />
            </div>
          </div>
        </div>

        {/* Section 3: PIN Generate */}
        <div style={{ marginTop: 8 }}>
          <div className="card-section-header">
            <div className="section-icon">
              <KeyRound size={18} />
            </div>
            <div>
              <h2>Generate Login PIN</h2>
              <span>நுழைவு ஆறு இலக்க பின் எண்ணை பதிவிடவும் (6 Digits)</span>
            </div>
          </div>

          <div className="form-grid form-grid--2">
            <div className="field">
              <label htmlFor="reg-pin">
                6-Digit Login PIN <span className="tamil-sub">(நுழைவு 6 இலக்க பின் எண்)</span>{' '}
                <span className="req">*</span>
              </label>
              <input
                id="reg-pin"
                type="password"
                inputMode="numeric"
                className="input"
                placeholder="Enter 6-digit PIN"
                value={pin}
                onChange={(e) => setPin(onlyDigits(e.target.value, 6))}
                required
              />
            </div>

            <div className="field">
              <label htmlFor="reg-confirm-pin">
                Confirm PIN <span className="tamil-sub">(பின்னை உறுதிப்படுத்தவும்)</span>
                <span className="req">*</span>
              </label>
              <input
                id="reg-confirm-pin"
                type="password"
                inputMode="numeric"
                className="input"
                placeholder="Re-enter 6-digit PIN"
                value={confirmPin}
                onChange={(e) => setConfirmPin(onlyDigits(e.target.value, 6))}
                required
              />
              {confirmPin.length > 0 && pin !== confirmPin && (
                <span className="field-error">
                  <AlertCircle size={13} /> PINs do not match!
                </span>
              )}
              {confirmPin.length === 6 && pin === confirmPin && (
                <span className="field-success">
                  <CheckCircle2 size={13} /> PINs match.
                </span>
              )}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, marginTop: 8 }}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => onNavigate('login')}
          >
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            <Building2 size={16} />
            <span>Register & Sign In</span>
          </button>
        </div>
      </form>
    </div>
  );
}

function ForgotPinCard({
  lang,
  onNavigate,
}: {
  lang: Language;
  onNavigate: (view: AuthView) => void;
}) {
  const [mobile, setMobile] = useState('');
  const [email, setEmail] = useState('');
  const [verified, setVerified] = useState(false);
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (mobile.length !== 10) {
      setError('Mobile number must be exactly 10 digits.');
      return;
    }
    if (!email.includes('@')) {
      setError('Please enter your registered email address.');
      return;
    }

    if (!verified) {
      const res = verifyAndResetPin(mobile, email);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setVerified(true);
      setSuccess(res.message);
      return;
    }

    if (newPin.length !== 6 || newPin !== confirmPin) {
      setError('New PIN must be 6 digits and match Confirm PIN.');
      return;
    }

    const res = verifyAndResetPin(mobile, email, newPin);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setSuccess(res.message);
  };

  return (
    <div className="auth-card">
      <div style={{ marginBottom: 20 }}>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          style={{ padding: '4px 6px', marginBottom: 8 }}
          onClick={() => onNavigate('login')}
        >
          <ArrowLeft size={15} /> Back to Sign In
        </button>
        <h2 style={{ fontSize: 22 }}>
          {lang === 'en' ? 'Reset Login PIN' : 'பின் எண்ணை மீட்டமைக்கவும்'}
        </h2>
        <p style={{ fontSize: 13.5, color: 'var(--ink-500)', marginTop: 4 }}>
          Verify your registered mobile number and email to set a new 6-digit PIN.
        </p>
      </div>

      {error && (
        <div className="alert alert-error" role="alert" style={{ marginBottom: 16 }}>
          <AlertCircle size={18} style={{ flexShrink: 0 }} />
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div className="alert alert-success" role="status" style={{ marginBottom: 16 }}>
          <CheckCircle2 size={18} style={{ flexShrink: 0 }} />
          <span>{success}</span>
        </div>
      )}

      <form className="form-stack" onSubmit={handleSubmit} noValidate>
        <div className="field">
          <label htmlFor="fp-mobile">
            Mobile Number <span className="tamil-sub">(கைபேசி எண்)</span>
            <span className="req">*</span>
          </label>
          <div className="input-wrap">
            <span className="input-icon">
              <Phone size={16} />
            </span>
            <input
              id="fp-mobile"
              type="tel"
              inputMode="numeric"
              className="input input--with-icon"
              placeholder="10-digit mobile number"
              value={mobile}
              disabled={verified}
              onChange={(e) => setMobile(onlyDigits(e.target.value, 10))}
              required
            />
          </div>
        </div>

        <div className="field">
          <label htmlFor="fp-email">
            Email <span className="tamil-sub">(மின்னஞ்சல்)</span>
            <span className="req">*</span>
          </label>
          <div className="input-wrap">
            <span className="input-icon">
              <Mail size={16} />
            </span>
            <input
              id="fp-email"
              type="email"
              className="input input--with-icon"
              placeholder="you@example.com"
              value={email}
              disabled={verified}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
        </div>

        {verified && (
          <>
            <div className="field">
              <label htmlFor="fp-new-pin">
                New 6-Digit PIN <span className="req">*</span>
              </label>
              <input
                id="fp-new-pin"
                type="password"
                inputMode="numeric"
                className="input"
                placeholder="Enter new 6-digit PIN"
                value={newPin}
                onChange={(e) => setNewPin(onlyDigits(e.target.value, 6))}
                required
              />
            </div>

            <div className="field">
              <label htmlFor="fp-confirm-pin">
                Confirm New PIN <span className="req">*</span>
              </label>
              <input
                id="fp-confirm-pin"
                type="password"
                inputMode="numeric"
                className="input"
                placeholder="Re-enter new 6-digit PIN"
                value={confirmPin}
                onChange={(e) => setConfirmPin(onlyDigits(e.target.value, 6))}
                required
              />
            </div>
          </>
        )}

        <button type="submit" className="btn btn-primary btn-full">
          <span>{verified ? 'Update PIN' : 'Verify Account'}</span>
          <ArrowRight size={17} />
        </button>
      </form>
    </div>
  );
}
