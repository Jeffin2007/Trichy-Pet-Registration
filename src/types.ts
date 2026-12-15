export type UserRole = 'Pet Owner' | 'Official' | 'Admin';

export type Language = 'en' | 'ta';

export type AuthView = 'login' | 'register';

export type DashboardTab =
  | 'register-pet'
  | 'pet-details'
  | 'profile'
  | 'review-queue'
  | 'admin-overview'
  | 'manage-users';

export interface UserAccount {
  id: string;
  role: UserRole;
  title: 'Mr' | 'Mrs' | 'Miss';
  ownerName: string;
  mobileNumber: string;
  email: string;
  pin: string;
  address: {
    state: string;
    zone: string;
    wardNo: string;
    streetName: string;
    doorNo: string;
    localityBuildingName: string;
    pinCode: string;
  };
  createdAt: string;
}

export interface AttachmentFile {
  name: string;
  type: string;
  size: number;
  dataUrl: string;
}

export type PetLifecycleStatus = 'Active' | 'Lost' | 'Deceased';

export interface PendingTransfer {
  fromOwnerId: string;
  fromOwnerName: string;
  fromOwnerMobile: string;
  fromZone: string;
  fromWardNo: string;
  toOwnerId: string;
  toOwnerName: string;
  toOwnerMobile: string;
  toZone: string;
  toWardNo: string;
  reason: string;
  requestedAt: string;
  nocDocument: AttachmentFile | null;
}

export interface TransferHistoryEntry {
  fromOwnerName: string;
  fromOwnerMobile: string;
  toOwnerName: string;
  toOwnerMobile: string;
  reason: string;
  transferredAt: string;
  approvedBy: string;
}

export interface PetApplication {
  id: string;
  referenceNo: string;
  ownerId: string;
  ownerName: string;
  ownerMobile: string;
  ownerDetails?: {
    title: string;
    ownerName: string;
    mobileNumber: string;
    email: string;
    address: {
      doorNo: string;
      localityBuildingName: string;
      streetName: string;
      zone: string;
      wardNo: string;
      pinCode: string;
    };
  };
  zone: string;
  wardNo: string;
  status: 'Pending Verification' | 'Approved' | 'Action Needed';
  lifecycleStatus: PetLifecycleStatus;
  lifecycleNote?: string;
  reviewNote?: string;
  pendingTransfer?: PendingTransfer | null;
  transferHistory: TransferHistoryEntry[];
  submittedAt: string;
  validUntil: string;
  renewalCount: number;
  // Pet Details (from SOP_Pet_Animal.pdf + TN Municipal Bylaws)
  petName: string;
  species: string;
  identificationMark: string;
  breed: string;
  colour: string;
  sex: 'Male' | 'Female';
  ageYears: string;
  ageMonths: string;
  isSterilized: 'Yes' | 'No';
  isAdoptedFromStreet: 'Yes' | 'No';
  isMicrochipped: 'Yes' | 'No';
  microchipNumber: string;
  isArvAdministered: 'Yes' | 'No';
  arvDate: string;
  lastDewormingDate: string;
  otherVaccination: string;
  previousLicenseNo: string;
  // Veterinary Consultant Details
  govtDispensaryName: string;
  vetDoctorName: string;
  vetDoctorMobile: string;
  vetCouncilNumber: string;
  // Address Proof Metadata
  addressProofType: string;
  addressProofNumber: string;
  // Attachments
  attachments: {
    ownerPhoto: AttachmentFile | null;
    addressProof: AttachmentFile | null;
    petPhoto: AttachmentFile | null;
    rabiesCert: AttachmentFile | null;
    sterilizationCert: AttachmentFile | null;
  };
}
