import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  UserPlus,
  Users,
} from 'lucide-react';
import { ZONES } from '../data/tcmcData';
import {
  createOfficialAccount,
  getAllUsers,
  getWards,
} from '../services/api';
import {
  phpCreateOfficial,
  phpListUsers,
} from '../services/phpApi';
import type { PetApplication, UserAccount } from '../types';

const onlyDigits = (val: string, max: number) => val.replace(/\D/g, '').slice(0, max);

export function AdminOverviewView({
  pets,
  onOpenApplications,
}: {
  pets: PetApplication[];
  onOpenApplications: () => void;
}) {
  const [users, setUsers] = useState<UserAccount[]>(() => getAllUsers());
  useEffect(() => {
    void (async () => {
      const remote = await phpListUsers();
      if (remote.mode === 'php' && remote.ok) {
        setUsers(remote.data.users);
      }
    })();
  }, []);
  const totalOwners = users.filter((u) => u.role === 'Pet Owner').length;
  const totalOfficials = users.filter((u) => u.role === 'Official').length;
  const approved = pets.filter((p) => p.status === 'Approved').length;
  const pending = pets.filter((p) => p.status === 'Pending Verification').length;

  return (
    <div className="form-stack">
      <div className="page-header">
        <div>
          <h1>
            TCC Admin Overview <span className="tamil-sub">/ நிர்வாகத் தொகுப்பு</span>
          </h1>
          <p>
            City-wide governance across all 5 Tiruchirappalli Zones, veterinary officials, and
            citizen licenses.
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={onOpenApplications}>
          View All Applications ({pets.length})
        </button>
      </div>

      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">Total Applications</div>
          <div className="stat-value">{pets.length}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Approved Licenses</div>
          <div className="stat-value" style={{ color: 'var(--success-700)' }}>
            {approved}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Pending Vet Review</div>
          <div className="stat-value" style={{ color: 'var(--warning-700)' }}>
            {pending}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Owners / Vet Officials</div>
          <div className="stat-value">
            {totalOwners} / {totalOfficials}
          </div>
        </div>
      </div>

      <section className="card">
        <div className="card-section-header">
          <div className="section-icon">
            <BarChart3 size={18} />
          </div>
          <div>
            <h2>Zone-Wise Licensing Summary</h2>
            <span>Tiruchirappalli City Municipal Corporation (Zones 1–5)</span>
          </div>
        </div>

        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Zone</th>
                <th>Total Pets</th>
                <th>Approved</th>
                <th>Pending</th>
                <th>Action Needed</th>
              </tr>
            </thead>
            <tbody>
              {ZONES.map((z) => {
                const zPets = pets.filter((p) => p.zone === z.id);
                return (
                  <tr key={z.id}>
                    <td>
                      <strong>{z.label}</strong>
                    </td>
                    <td>{zPets.length}</td>
                    <td style={{ color: 'var(--success-700)', fontWeight: 600 }}>
                      {zPets.filter((p) => p.status === 'Approved').length}
                    </td>
                    <td style={{ color: 'var(--warning-700)', fontWeight: 600 }}>
                      {zPets.filter((p) => p.status === 'Pending Verification').length}
                    </td>
                    <td style={{ color: 'var(--danger-700)', fontWeight: 600 }}>
                      {zPets.filter((p) => p.status === 'Action Needed').length}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export function ManageUsersView() {
  const [users, setUsers] = useState<UserAccount[]>(() => getAllUsers());
  useEffect(() => {
    void (async () => {
      const remote = await phpListUsers();
      if (remote.mode === 'php' && remote.ok) {
        setUsers(remote.data.users);
      }
    })();
  }, []);
  const [title, setTitle] = useState<'Mr' | 'Mrs' | 'Miss'>('Mr');
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [email, setEmail] = useState('');
  const [zone, setZone] = useState('1');
  const [wardNo, setWardNo] = useState('1');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const wards = getWards(zone);

  const handleZoneChange = (nextZone: string) => {
    setZone(nextZone);
    const nextWards = getWards(nextZone);
    setWardNo(nextWards[0] ?? '');
  };

  const handleCreateOfficial = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!name.trim()) {
      setError('Official name is required.');
      return;
    }
    if (mobile.length !== 10) {
      setError('Mobile number must be 10 digits.');
      return;
    }
    if (!email.includes('@')) {
      setError('Valid email is required.');
      return;
    }
    if (pin.length !== 6) {
      setError('6-digit PIN is required.');
      return;
    }

    const payload = {
      title,
      ownerName: name,
      mobileNumber: mobile,
      email,
      zone,
      wardNo,
      pin,
    };

    const remote = await phpCreateOfficial(payload);
    if (remote.mode === 'php') {
      if (!remote.ok) {
        setError(remote.error);
        return;
      }
      setUsers((prev) => [remote.data.user, ...prev]);
      setName('');
      setMobile('');
      setEmail('');
      setPin('');
      setSuccess(`Vet Official "${remote.data.user.ownerName}" assigned to Zone ${zone}.`);
      return;
    }

    const res = createOfficialAccount(payload);

    if (!res.ok) {
      setError(res.error);
      return;
    }

    setUsers(getAllUsers());
    setName('');
    setMobile('');
    setEmail('');
    setPin('');
    setSuccess(`Vet Official "${res.user.ownerName}" assigned to Zone ${zone}.`);
  };

  return (
    <div className="form-stack">
      <div className="page-header">
        <div>
          <h1>
            Users &amp; Vet Officials <span className="tamil-sub">/ பயனர் நிர்வாகம்</span>
          </h1>
          <p>Provision zone-assigned Veterinary Officials and audit registered citizen accounts.</p>
        </div>
      </div>

      <section className="card">
        <div className="card-section-header">
          <div className="section-icon">
            <UserPlus size={18} />
          </div>
          <div>
            <h2>Add New Vet Official</h2>
            <span>Assign a Veterinary Officer to review applications for a specific Zone</span>
          </div>
        </div>

        {error && (
          <div className="alert alert-error" style={{ marginBottom: 14 }}>
            <AlertCircle size={18} />
            <span>{error}</span>
          </div>
        )}
        {success && (
          <div className="alert alert-success" style={{ marginBottom: 14 }}>
            <CheckCircle2 size={18} />
            <span>{success}</span>
          </div>
        )}

        <form className="form-stack" onSubmit={handleCreateOfficial} noValidate>
          <div className="form-grid form-grid--3">
            <div className="field">
              <label htmlFor="off-title">Title</label>
              <select
                id="off-title"
                className="select"
                value={title}
                onChange={(e) => setTitle(e.target.value as 'Mr' | 'Mrs' | 'Miss')}
              >
                <option value="Mr">Mr</option>
                <option value="Mrs">Mrs</option>
                <option value="Miss">Miss</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="off-name">Official Name *</label>
              <input
                id="off-name"
                type="text"
                className="input"
                placeholder="Dr. Full Name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="off-mobile">Mobile Number *</label>
              <input
                id="off-mobile"
                type="tel"
                inputMode="numeric"
                className="input"
                placeholder="10-digit mobile"
                value={mobile}
                onChange={(e) => setMobile(onlyDigits(e.target.value, 10))}
              />
            </div>

            <div className="field">
              <label htmlFor="off-email">Email *</label>
              <input
                id="off-email"
                type="email"
                className="input"
                placeholder="officer@trichycorp.example"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="off-zone">Assigned Zone *</label>
              <select
                id="off-zone"
                className="select"
                value={zone}
                onChange={(e) => handleZoneChange(e.target.value)}
              >
                {ZONES.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="off-ward">Base Ward</label>
              <select
                id="off-ward"
                className="select"
                value={wardNo}
                onChange={(e) => setWardNo(e.target.value)}
              >
                {wards.map((w) => (
                  <option key={w} value={w}>
                    Ward {w}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="off-pin">Login PIN (6 Digits) *</label>
              <input
                id="off-pin"
                type="password"
                inputMode="numeric"
                className="input"
                placeholder="••••••"
                value={pin}
                onChange={(e) => setPin(onlyDigits(e.target.value, 6))}
              />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" className="btn btn-primary">
              <UserPlus size={16} /> Create Vet Official
            </button>
          </div>
        </form>
      </section>

      <section className="card">
        <div className="card-section-header">
          <div className="section-icon">
            <Users size={18} />
          </div>
          <div>
            <h2>Registered Accounts ({users.length})</h2>
            <span>All Admins, Veterinary Officials, and Pet Owners</span>
          </div>
        </div>

        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Zone / Ward</th>
                <th>Mobile</th>
                <th>Email</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td>
                    <strong>
                      {u.title}. {u.ownerName}
                    </strong>
                  </td>
                  <td>
                    <span
                      className={`badge ${
                        u.role === 'Admin'
                          ? 'badge-rejected'
                          : u.role === 'Official'
                            ? 'badge-pending'
                            : 'badge-approved'
                      }`}
                    >
                      {u.role}
                    </span>
                  </td>
                  <td>
                    Zone {u.address.zone} · Ward {u.address.wardNo}
                  </td>
                  <td>{u.mobileNumber}</td>
                  <td>{u.email}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
