import {
  BarChart3,
  BookOpen,
  ClipboardCheck,
  FileText,
  LogOut,
  MapPin,
  PawPrint,
  User,
  Users,
} from 'lucide-react';
import type {
  AttachmentFile,
  DashboardTab,
  Language,
  PetApplication,
  PetLifecycleStatus,
  UserAccount,
} from '../types';
import {
  AdminOverviewView,
  ManageUsersView,
} from './AdminPanel';
import { PetDetailsView } from './PetDetailsView';
import { PetRegisterForm } from './PetRegisterForm';

interface DashboardShellProps {
  user: UserAccount;
  lang: Language;
  activeTab: DashboardTab;
  pets: PetApplication[];
  editingPet: PetApplication | null;
  onTabChange: (tab: DashboardTab) => void;
  onOpenSop: () => void;
  onLogout: () => void;
  onSubmitBatch: Parameters<typeof PetRegisterForm>[0]['onSubmitBatch'];
  onStartEditPet: (pet: PetApplication) => void;
  onCancelEditPet: () => void;
  onResubmitPet: NonNullable<Parameters<typeof PetRegisterForm>[0]['onResubmit']>;
  onReviewPet: (
    petId: string,
    status: 'Approved' | 'Action Needed',
    note: string,
  ) => void | Promise<{ ok: boolean; message?: string; error?: string }>;
  onRenewPet: (
    petId: string,
    payload: {
      arvDate: string;
      vetDoctorName: string;
      vetCouncilNumber: string;
      rabiesCert: AttachmentFile | null;
    },
  ) => void;
  onUpdateLifecycle: (
    petId: string,
    lifecycleStatus: PetLifecycleStatus,
    lifecycleNote: string,
  ) => void | Promise<{ ok: boolean; message?: string; error?: string }>;
  onRequestTransfer: (
    petId: string,
    toOwnerMobile: string,
    reason: string,
    nocDocument: AttachmentFile | null,
  ) =>
    | { ok: true }
    | { ok: false; error: string }
    | Promise<{ ok: true } | { ok: false; error: string }>;
  onResolveTransfer: (
    petId: string,
    decision: 'approve' | 'reject',
    note?: string,
  ) => void | Promise<{ ok: boolean; message?: string; error?: string }>;
}

export function DashboardShell({
  user,
  activeTab,
  pets,
  editingPet,
  onTabChange,
  onOpenSop,
  onLogout,
  onSubmitBatch,
  onStartEditPet,
  onCancelEditPet,
  onResubmitPet,
  onReviewPet,
  onRenewPet,
  onUpdateLifecycle,
  onRequestTransfer,
  onResolveTransfer,
}: DashboardShellProps) {
  const isOfficial = user.role === 'Official';
  const isAdmin = user.role === 'Admin';
  const isStaff = isOfficial || isAdmin;

  const navItems: Array<{
    id: DashboardTab;
    label: string;
    shortLabel: string;
    icon: typeof PawPrint;
    badge?: number;
  }> = isAdmin
    ? [
        { id: 'admin-overview', label: 'Admin Overview', shortLabel: 'Overview', icon: BarChart3 },
        {
          id: 'pet-details',
          label: 'All Applications',
          shortLabel: 'Apps',
          icon: FileText,
          badge: pets.length,
        },
        { id: 'manage-users', label: 'Users & Officials', shortLabel: 'Users', icon: Users },
        { id: 'profile', label: 'Profile', shortLabel: 'Profile', icon: User },
      ]
    : isOfficial
      ? [
          {
            id: 'review-queue',
            label: `Zone ${user.address.zone} Vet Queue`,
            shortLabel: `Zone ${user.address.zone}`,
            icon: ClipboardCheck,
            badge: pets.filter((p) => p.status === 'Pending Verification').length,
          },
          { id: 'profile', label: 'Profile', shortLabel: 'Profile', icon: User },
        ]
      : [
          {
            id: 'pet-details',
            label: 'Pet Details',
            shortLabel: 'My Pets',
            icon: FileText,
            badge: pets.length,
          },
          { id: 'profile', label: 'Profile', shortLabel: 'Profile', icon: User },
        ];

  return (
    <div className="app-shell">
      {/* Desktop Sidebar */}
      <aside className="sidebar" aria-label="Primary navigation">
        <div className="sidebar-brand">
          <img src="/assets/trichy_emblem.png" alt="Tiruchirappalli Corporation Emblem" />
          <div>
            <strong>Tiruchirappalli Corp.</strong>
            <span>Pet Registration Portal</span>
          </div>
        </div>

        <div className="sidebar-user">
          <div className="sidebar-user-name">
            {user.title}. {user.ownerName}
          </div>
          <span className="sidebar-user-role">{user.role}</span>
        </div>

        <nav className="sidebar-nav">
          {navItems.map(({ id, label, icon: Icon, badge }) => (
            <button
              key={id}
              type="button"
              className={`nav-item ${activeTab === id ? 'active' : ''}`}
              onClick={() => onTabChange(id)}
            >
              <Icon size={18} />
              <span>{label}</span>
              {typeof badge === 'number' && badge > 0 && <span className="nav-badge">{badge}</span>}
            </button>
          ))}
        </nav>

        <div className="sidebar-footer">
          <button type="button" className="nav-item" onClick={onOpenSop}>
            <BookOpen size={18} />
            <span>User Guide (SOP)</span>
          </button>
          <button type="button" className="nav-item" onClick={onLogout}>
            <LogOut size={18} />
            <span>Logout</span>
          </button>
        </div>
      </aside>

      {/* Mobile Topbar */}
      <header className="mobile-topbar">
        <div className="mobile-topbar-left">
          <img src="/assets/trichy_emblem.png" alt="Tiruchirappalli Corporation Emblem" />
          <div style={{ minWidth: 0 }}>
            <div className="mobile-topbar-title">Tiruchirappalli Pet Registration</div>
            <div className="mobile-topbar-sub">
              {user.ownerName} · {user.role}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            className="btn btn-sm"
            style={{
              background: 'rgba(255,255,255,0.12)',
              color: '#fff',
              padding: '6px 10px',
            }}
            onClick={onOpenSop}
            aria-label="Open User Guide"
          >
            <BookOpen size={16} />
          </button>
          <button
            type="button"
            className="btn btn-sm"
            style={{
              background: 'rgba(255,255,255,0.12)',
              color: '#fff',
              padding: '6px 10px',
            }}
            onClick={onLogout}
            aria-label="Logout"
          >
            <LogOut size={16} />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="app-main">
        <div className="app-container">
          {activeTab === 'register-pet' && (
            <PetRegisterForm
              ownerId={user.id}
              editingPet={editingPet}
              onCancelEdit={onCancelEditPet}
              onResubmit={onResubmitPet}
              onSubmitBatch={onSubmitBatch}
            />
          )}

          {activeTab === 'admin-overview' && isAdmin && (
            <AdminOverviewView
              pets={pets}
              onOpenApplications={() => onTabChange('pet-details')}
            />
          )}

          {activeTab === 'manage-users' && isAdmin && <ManageUsersView />}

          {activeTab === 'pet-details' && (
            <PetDetailsView
              user={user}
              pets={pets}
              mode={isStaff ? 'reviewer' : 'owner'}
              onAddNew={() => {
                onCancelEditPet();
                onTabChange('register-pet');
              }}
              onEditFlagged={!isStaff ? onStartEditPet : undefined}
              onReview={isStaff ? onReviewPet : undefined}
              onRenew={!isStaff ? onRenewPet : undefined}
              onUpdateLifecycle={onUpdateLifecycle}
              onRequestTransfer={!isStaff ? onRequestTransfer : undefined}
              onResolveTransfer={isStaff ? onResolveTransfer : undefined}
            />
          )}

          {activeTab === 'review-queue' && (
            <PetDetailsView
              user={user}
              pets={pets}
              mode="reviewer"
              onReview={onReviewPet}
              onUpdateLifecycle={onUpdateLifecycle}
              onResolveTransfer={onResolveTransfer}
            />
          )}

          {activeTab === 'profile' && <ProfileView user={user} onLogout={onLogout} />}

          <footer className="portal-footer">
            © {new Date().getFullYear()} Tiruchirappalli City Municipal Corporation · Developed by{' '}
            <strong>Jeffin Josva S</strong>
          </footer>
        </div>
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="mobile-bottomnav" aria-label="Mobile navigation">
        {navItems.map(({ id, shortLabel, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className={`bottomnav-btn ${activeTab === id ? 'active' : ''}`}
            onClick={() => onTabChange(id)}
          >
            <Icon size={20} />
            <span>{shortLabel}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

function ProfileView({ user, onLogout }: { user: UserAccount; onLogout: () => void }) {
  return (
    <div className="form-stack">
      <div className="page-header">
        <div>
          <h1>
            Profile <span className="tamil-sub">/ சுயவிவரம்</span>
          </h1>
          <p>Your registered Tiruchirappalli City Municipal Corporation account details.</p>
        </div>
      </div>

      <section className="card">
        <div className="card-section-header">
          <div className="section-icon">
            <User size={18} />
          </div>
          <div>
            <h2>
              {user.title}. {user.ownerName}
            </h2>
            <span>
              {user.role} · Mobile: {user.mobileNumber} · Email: {user.email}
            </span>
          </div>
        </div>

        <div className="form-grid form-grid--2" style={{ fontSize: 14 }}>
          <div style={{ display: 'flex', gap: 10 }}>
            <MapPin size={18} color="var(--ink-900)" style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong style={{ display: 'block', marginBottom: 4 }}>Registered Address</strong>
              <div>
                Door No {user.address.doorNo}, {user.address.localityBuildingName}
              </div>
              <div>{user.address.streetName}</div>
              <div>
                Zone {user.address.zone}, Ward {user.address.wardNo} — {user.address.pinCode}
              </div>
              <div style={{ color: 'var(--ink-500)', fontSize: 13 }}>{user.address.state}</div>
            </div>
          </div>
        </div>

        <div style={{ marginTop: 22, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
          <button type="button" className="btn btn-danger-outline" onClick={onLogout}>
            <LogOut size={16} /> Sign Out
          </button>
        </div>
      </section>
    </div>
  );
}
