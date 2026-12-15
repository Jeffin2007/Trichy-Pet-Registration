import { useEffect, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  FileCheck2,
  FileText,
  PawPrint,
  Plus,
  RotateCcw,
  ShieldAlert,
  Stethoscope,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ADDRESS_PROOF_TYPES,
  OTHER_VACCINATIONS,
  PET_COLOURS,
  SPECIES_BREEDS,
} from '../data/tcmcData';
import { isDuplicatePetForOwner, type NewPetDraft } from '../services/api';
import type { PetApplication } from '../types';
import { getTodayIso, readAndOptimizeAttachment } from '../utils/fileUpload';

type DraftPet = NewPetDraft;

const EMPTY_DRAFT: DraftPet = {
  petName: '',
  species: '',
  identificationMark: '',
  breed: '',
  colour: '',
  sex: 'Male',
  ageYears: '',
  ageMonths: '',
  isSterilized: '' as never,
  isAdoptedFromStreet: '' as never,
  isMicrochipped: '' as never,
  microchipNumber: '',
  isArvAdministered: '' as never,
  arvDate: '',
  lastDewormingDate: '',
  otherVaccination: 'None',
  previousLicenseNo: '',
  govtDispensaryName: '',
  vetDoctorName: '',
  vetDoctorMobile: '',
  vetCouncilNumber: '',
  addressProofType: '',
  addressProofNumber: '',
  attachments: {
    ownerPhoto: null,
    addressProof: null,
    petPhoto: null,
    rabiesCert: null,
    sterilizationCert: null,
  },
};

export function validateArvDateWithin365Days(arvDate: string): string | null {
  if (!arvDate) return 'Please select the Anti-Rabies Vaccination (ARV) administered date.';
  const selected = new Date(`${arvDate}T00:00:00`);
  if (Number.isNaN(selected.getTime())) return 'Invalid ARV vaccination date.';
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diffDays = Math.floor((today.getTime() - selected.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) return 'ARV administered date cannot be in the future.';
  if (diffDays > 365) {
    return `ARV vaccination is ${diffDays} days old (exceeds the 365-day municipal limit). Please get a booster shot before registering.`;
  }
  return null;
}

interface PetRegisterFormProps {
  ownerId: string;
  editingPet?: PetApplication | null;
  onCancelEdit?: () => void;
  onResubmit?: (
    petId: string,
    pet: DraftPet,
  ) => { ok: true } | { ok: false; error: string } | Promise<{ ok: true } | { ok: false; error: string }>;
  onSubmitBatch: (
    pets: DraftPet[],
  ) => { ok: true } | { ok: false; error: string } | Promise<{ ok: true } | { ok: false; error: string }>;
}

const onlyDigits = (val: string, max: number) => val.replace(/\D/g, '').slice(0, max);

function buildInitialEditState(pet: PetApplication): {
  draft: DraftPet;
  customSpecies: string;
  customBreed: string;
  customAddressProofType: string;
} {
  const knownSpecies = Object.keys(SPECIES_BREEDS);
  const isKnownSpecies = knownSpecies.includes(pet.species);
  const speciesBreeds = isKnownSpecies ? SPECIES_BREEDS[pet.species] ?? [] : [];
  const isKnownBreed = isKnownSpecies && speciesBreeds.includes(pet.breed);
  const isKnownAddrProof = (ADDRESS_PROOF_TYPES as readonly string[]).includes(pet.addressProofType);

  return {
    draft: {
      petName: pet.petName,
      species: isKnownSpecies ? pet.species : 'Other',
      identificationMark: pet.identificationMark,
      breed: isKnownBreed ? pet.breed : 'Other',
      colour: pet.colour,
      sex: pet.sex,
      ageYears: String(pet.ageYears),
      ageMonths: String(pet.ageMonths),
      isSterilized: pet.isSterilized,
      isAdoptedFromStreet: pet.isAdoptedFromStreet,
      isMicrochipped: pet.isMicrochipped,
      microchipNumber: pet.microchipNumber,
      isArvAdministered: pet.isArvAdministered,
      arvDate: pet.arvDate,
      lastDewormingDate: pet.lastDewormingDate,
      otherVaccination: pet.otherVaccination || 'None',
      previousLicenseNo: pet.previousLicenseNo,
      govtDispensaryName: pet.govtDispensaryName,
      vetDoctorName: pet.vetDoctorName,
      vetDoctorMobile: pet.vetDoctorMobile,
      vetCouncilNumber: pet.vetCouncilNumber,
      addressProofType: !pet.addressProofType
        ? ''
        : isKnownAddrProof
          ? pet.addressProofType
          : 'Other',
      addressProofNumber: pet.addressProofNumber,
      attachments: {
        ownerPhoto: pet.attachments.ownerPhoto,
        addressProof: pet.attachments.addressProof,
        petPhoto: pet.attachments.petPhoto,
        rabiesCert: pet.attachments.rabiesCert,
        sterilizationCert: pet.attachments.sterilizationCert,
      },
    },
    customSpecies: isKnownSpecies ? '' : pet.species,
    customBreed: isKnownBreed ? '' : pet.breed,
    customAddressProofType: !pet.addressProofType || isKnownAddrProof ? '' : pet.addressProofType,
  };
}

export function PetRegisterForm({
  ownerId,
  editingPet,
  onCancelEdit,
  onResubmit,
  onSubmitBatch,
}: PetRegisterFormProps) {
  const isEditing = Boolean(editingPet);
  const initialEdit = editingPet ? buildInitialEditState(editingPet) : null;

  const [draft, setDraft] = useState<DraftPet>(initialEdit ? initialEdit.draft : EMPTY_DRAFT);
  const [customSpecies, setCustomSpecies] = useState(initialEdit ? initialEdit.customSpecies : '');
  const [customBreed, setCustomBreed] = useState(initialEdit ? initialEdit.customBreed : '');
  const [customAddressProofType, setCustomAddressProofType] = useState(
    initialEdit ? initialEdit.customAddressProofType : '',
  );
  const [staged, setStaged] = useState<Array<{ tempRef: string; pet: DraftPet }>>([]);
  const [declared, setDeclared] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (editingPet) {
      const next = buildInitialEditState(editingPet);
      setDraft(next.draft);
      setCustomSpecies(next.customSpecies);
      setCustomBreed(next.customBreed);
      setCustomAddressProofType(next.customAddressProofType);
      setStaged([]);
      setDeclared(false);
      setError(null);
      setNotice(null);
    } else {
      setDraft(EMPTY_DRAFT);
      setCustomSpecies('');
      setCustomBreed('');
      setCustomAddressProofType('');
    }
  }, [editingPet?.id]);

  const breeds = draft.species ? SPECIES_BREEDS[draft.species] ?? [] : [];

  const updateField = <K extends keyof DraftPet>(key: K, value: DraftPet[K]) => {
    setDraft((prev) => ({
      ...prev,
      [key]: value,
      ...(key === 'species'
        ? { breed: value === 'Other' ? 'Other' : '' }
        : {}),
      ...(key === 'isMicrochipped' && value === 'No' ? { microchipNumber: '' } : {}),
    }));
    if (key === 'species') {
      if (value !== 'Other') setCustomSpecies('');
      setCustomBreed('');
    }
    if (key === 'breed' && value !== 'Other') {
      setCustomBreed('');
    }
    if (key === 'addressProofType' && value !== 'Other') {
      setCustomAddressProofType('');
    }
  };

  const handleFileChange = async (
    slot: keyof DraftPet['attachments'],
    e: ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const res = await readAndOptimizeAttachment(file);
    if (!res.ok) {
      e.target.value = '';
      setError(res.error);
      return;
    }
    setDraft((prev) => ({
      ...prev,
      attachments: { ...prev.attachments, [slot]: res.attachment },
    }));
    setError(null);
  };

  const resolveDraft = (d: DraftPet): DraftPet => ({
    ...d,
    species: d.species === 'Other' ? customSpecies.trim() : d.species,
    breed: d.breed === 'Other' ? customBreed.trim() : d.breed,
    addressProofType:
      d.addressProofType === 'Other' ? customAddressProofType.trim() : d.addressProofType,
    addressProofNumber: d.addressProofNumber.trim(),
  });

  const validateDraft = (d: DraftPet): string | null => {
    if (!d.petName.trim()) return 'Pet Name is required.';
    if (!d.species) return 'Pet Type / Species is required.';
    if (d.species === 'Other' && !customSpecies.trim()) {
      return 'Please specify the custom Pet Type / Species name.';
    }
    if (!d.breed) return 'Breed is required.';
    if (d.breed === 'Other' && !customBreed.trim()) {
      return 'Please specify the custom Breed name.';
    }
    if (!d.colour) return 'Colour is required.';
    if (d.ageYears === '' || d.ageMonths === '') return 'Age (Years and Months) is required.';
    if (!d.isSterilized) return 'Please select Yes or No for Pet Sterilized.';
    if (!d.isAdoptedFromStreet) return 'Please select Yes or No for Street Adopted.';
    if (!d.isMicrochipped) return 'Please select Yes or No for 15-Digit RFID Microchip.';
    if (
      d.isMicrochipped === 'Yes' &&
      d.microchipNumber.length > 0 &&
      d.microchipNumber.length !== 15
    ) {
      return 'ISO RFID Microchip Number must be exactly 15 digits (or leave blank if unavailable).';
    }
    if (!d.isArvAdministered) {
      return 'Please select Yes or No for Anti-Rabies Vaccination (ARV).';
    }
    if (d.isArvAdministered === 'Yes') {
      const arvErr = validateArvDateWithin365Days(d.arvDate);
      if (arvErr) return arvErr;
    }
    if (d.lastDewormingDate && d.lastDewormingDate > getTodayIso()) {
      return 'Last Date of De-Worming cannot be in the future.';
    }
    if (!d.vetDoctorName.trim()) return 'Treating Veterinary Doctor Name is required.';
    if (d.vetDoctorMobile.length !== 10) return 'Veterinary Doctor Mobile Number must be 10 digits.';
    if (!d.vetCouncilNumber.trim()) return 'TNVC / IVC Registration Number is required.';
    if (!d.addressProofType) return 'Please select the Address Proof Document Type.';
    if (d.addressProofType === 'Other' && !customAddressProofType.trim()) {
      return 'Please specify the Address Proof Document Type.';
    }
    if (!d.addressProofNumber.trim()) {
      return 'Address Proof Document Number is required.';
    }
    if (
      !d.attachments.ownerPhoto ||
      !d.attachments.addressProof ||
      !d.attachments.petPhoto ||
      (d.isArvAdministered === 'Yes' && !d.attachments.rabiesCert)
    ) {
      return d.isArvAdministered === 'Yes'
        ? 'All 4 attachments (Owner Photo, Address Proof, Pet Photo, Rabies Certificate) are required.'
        : 'Owner Photo, Address Proof, and Pet Photo are required.';
    }
    return null;
  };

  const resetDraftState = () => {
    setDraft(EMPTY_DRAFT);
    setCustomSpecies('');
    setCustomBreed('');
    setCustomAddressProofType('');
  };

  const checkDuplicateAgainstExistingAndStaged = (resolved: DraftPet): string | null => {
    const norm = (s: string) => s.trim().toLowerCase();
    if (
      isDuplicatePetForOwner(
        ownerId,
        resolved.petName,
        resolved.species,
        resolved.breed,
        editingPet?.id,
      )
    ) {
      return `Duplicate pet: "${resolved.petName}" (${resolved.species} - ${resolved.breed}) is already registered under your account.`;
    }
    const inStaged = staged.some(
      (item) =>
        norm(item.pet.petName) === norm(resolved.petName) &&
        norm(item.pet.species) === norm(resolved.species) &&
        norm(item.pet.breed) === norm(resolved.breed),
    );
    if (inStaged) {
      return `Duplicate pet: "${resolved.petName}" (${resolved.species} - ${resolved.breed}) is already in your staged list below.`;
    }
    return null;
  };

  const handleSaveAndAddMore = () => {
    setError(null);
    setNotice(null);
    const err = validateDraft(draft);
    if (err) {
      setError(err);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const resolved = resolveDraft(draft);
    const dupErr = checkDuplicateAgainstExistingAndStaged(resolved);
    if (dupErr) {
      setError(dupErr);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const tempRef = `Pending #${staged.length + 1}`;
    setStaged((prev) => [...prev, { tempRef, pet: resolved }]);
    resetDraftState();
    setNotice(
      `"${resolved.petName}" added to your submission list. Add another pet or click Confirm and Upload below.`,
    );
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleClear = () => {
    resetDraftState();
    setError(null);
    setNotice(null);
  };

  const handleFinalSubmit = async () => {
    if (submitting) return;
    setError(null);
    setNotice(null);

    if (editingPet && onResubmit) {
      const err = validateDraft(draft);
      if (err) {
        setError(err);
        return;
      }
      const resolved = resolveDraft(draft);
      const dupErr = checkDuplicateAgainstExistingAndStaged(resolved);
      if (dupErr) {
        setError(dupErr);
        return;
      }
      if (!declared) {
        setError('Please check the declaration box before resubmitting your application.');
        return;
      }
      setSubmitting(true);
      try {
        const res = await onResubmit(editingPet.id, resolved);
        if (!res.ok) {
          setError(res.error);
          return;
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    let toSubmit = staged.map((s) => s.pet);

    // If user filled the current form without clicking "Save and Add More", include it if valid
    const hasDraftInput = draft.petName.trim().length > 0;
    if (toSubmit.length === 0 || hasDraftInput) {
      const err = validateDraft(draft);
      if (err) {
        setError(err);
        return;
      }
      const resolved = resolveDraft(draft);
      const dupErr = checkDuplicateAgainstExistingAndStaged(resolved);
      if (dupErr) {
        setError(dupErr);
        return;
      }
      toSubmit = [...toSubmit, resolved];
    }

    if (!declared) {
      setError('Please check the declaration box before confirming and uploading.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await onSubmitBatch(toSubmit);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      resetDraftState();
      setStaged([]);
      setDeclared(false);
    } finally {
      setSubmitting(false);
    }
  };

  const uploadSlots: Array<{
    key: keyof DraftPet['attachments'];
    num: number;
    en: string;
    ta: string;
    required: boolean;
  }> = [
    { key: 'ownerPhoto', num: 1, en: 'Pet Owner Photo', ta: 'செல்லப்பிராணி உரிமையாளர் புகைப்படம்', required: true },
    { key: 'addressProof', num: 2, en: 'Pet Owner Address Proof', ta: 'உரிமையாளர் முகவரி ஆதாரம்', required: true },
    { key: 'petPhoto', num: 3, en: 'Pet Photo', ta: 'செல்லப்பிராணியின் புகைப்படம்', required: true },
    { key: 'rabiesCert', num: 4, en: 'Rabies Vaccination Certification', ta: 'வெறிநாய் கடிநோய் தடுப்பூசி சான்றிதழ்', required: true },
    { key: 'sterilizationCert', num: 5, en: 'Sterilization / ABC Certificate (Optional)', ta: 'கருத்தடை சான்றிதழ் (விருப்பம்)', required: false },
  ];

  const visibleUploadSlots = uploadSlots.filter((slot) => {
    if (slot.key === 'rabiesCert') return draft.isArvAdministered === 'Yes';
    if (slot.key === 'sterilizationCert') return draft.isSterilized === 'Yes';
    return true;
  });
  const requiredUploadCount = visibleUploadSlots.filter((s) => s.required).length;

  return (
    <div className="form-stack">
      <div className="page-header">
        <div>
          <h1>
            {isEditing ? (
              <>
                Edit &amp; Resubmit Application — {editingPet?.petName}{' '}
                <span className="tamil-sub">/ விண்ணப்பத்தைத் திருத்தி மீண்டும் சமர்ப்பிக்கவும்</span>
              </>
            ) : (
              <>
                Pet Register <span className="tamil-sub">/ செல்லப்பிராணி பதிவு</span>
              </>
            )}
          </h1>
          <p>
            {isEditing
              ? `Reference No: ${editingPet?.referenceNo} — Update any required pet details, veterinary records, or uploaded documents and resubmit for verification.`
              : 'Enter pet details, veterinary consultant credentials, and upload all 4 required documents.'}
          </p>
        </div>
        {isEditing && onCancelEdit && (
          <button type="button" className="btn btn-secondary" onClick={onCancelEdit}>
            <ArrowLeft size={16} /> Back to Pet Details
          </button>
        )}
      </div>

      {isEditing && editingPet?.reviewNote && (
        <div className="alert alert-warning" role="alert">
          <ShieldAlert size={18} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>
            <strong>Veterinary Officer Remarks (Action Needed):</strong> {editingPet.reviewNote}
          </span>
        </div>
      )}

      {error && (
        <div className="alert alert-error" role="alert">
          <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="alert alert-success" role="status">
          <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>{notice}</span>
        </div>
      )}

      {/* Section 1: Pet Details */}
      <section className="card">
        <div className="card-section-header">
          <div className="section-icon">
            <PawPrint size={18} />
          </div>
          <div>
            <h2>Pet Details</h2>
            <span>செல்லப்பிராணி விவரம்</span>
          </div>
        </div>

        <div className="form-grid form-grid--3">
          <div className="field">
            <label htmlFor="pet-name">
              Pet Name <span className="tamil-sub">(பெயர்)</span>
              <span className="req">*</span>
            </label>
            <input
              id="pet-name"
              type="text"
              className="input"
              placeholder="e.g. Bruno"
              value={draft.petName}
              onChange={(e) => updateField('petName', e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="pet-species">
              Pet Type / Species <span className="tamil-sub">(இனம்)</span>
              <span className="req">*</span>
            </label>
            <select
              id="pet-species"
              className="select"
              value={draft.species}
              onChange={(e) => updateField('species', e.target.value)}
            >
              <option value="">Select Pet Type</option>
              {Object.keys(SPECIES_BREEDS).map((sp) => (
                <option key={sp} value={sp}>
                  {sp}
                </option>
              ))}
            </select>
          </div>

          {draft.species === 'Other' && (
            <div className="field">
              <label htmlFor="pet-custom-species">
                Specify Pet Type <span className="tamil-sub">(பிற இனம்)</span>
                <span className="req">*</span>
              </label>
              <input
                id="pet-custom-species"
                type="text"
                className="input"
                placeholder="e.g. Rabbit, Bird, Tortoise"
                value={customSpecies}
                onChange={(e) => setCustomSpecies(e.target.value)}
              />
            </div>
          )}

          <div className="field">
            <label htmlFor="pet-breed">
              Breed <span className="tamil-sub">(வகை)</span>
              <span className="req">*</span>
            </label>
            <select
              id="pet-breed"
              className="select"
              value={draft.breed}
              onChange={(e) => updateField('breed', e.target.value)}
              disabled={!draft.species}
            >
              <option value="">{draft.species ? 'Select Breed' : 'Select Pet Type first'}</option>
              {breeds.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </div>

          {draft.breed === 'Other' && (
            <div className="field">
              <label htmlFor="pet-custom-breed">
                Specify Breed Name <span className="tamil-sub">(பிற வகை)</span>
                <span className="req">*</span>
              </label>
              <input
                id="pet-custom-breed"
                type="text"
                className="input"
                placeholder="Type exact breed name"
                value={customBreed}
                onChange={(e) => setCustomBreed(e.target.value)}
              />
            </div>
          )}

          <div className="field">
            <label htmlFor="pet-colour">
              Colour <span className="tamil-sub">(நிறம்)</span>
              <span className="req">*</span>
            </label>
            <select
              id="pet-colour"
              className="select"
              value={draft.colour}
              onChange={(e) => updateField('colour', e.target.value)}
            >
              <option value="">Select Colour</option>
              {PET_COLOURS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="pet-mark">
              Identification Mark <span className="tamil-sub">(அடையாளக் குறி)</span>
            </label>
            <input
              id="pet-mark"
              type="text"
              className="input"
              placeholder="Optional distinguishing mark"
              value={draft.identificationMark}
              onChange={(e) => updateField('identificationMark', e.target.value)}
            />
          </div>

          <div className="field">
            <label>
              Sex <span className="tamil-sub">(பாலினம்)</span>
              <span className="req">*</span>
            </label>
            <div className="radio-group">
              {(['Male', 'Female'] as const).map((sex) => (
                <label key={sex} className={`radio-pill ${draft.sex === sex ? 'checked' : ''}`}>
                  <input
                    type="radio"
                    name="pet-sex"
                    checked={draft.sex === sex}
                    onChange={() => updateField('sex', sex)}
                  />
                  <span>{sex}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="field">
            <label htmlFor="pet-age-years">
              Age — Years <span className="tamil-sub">(வயது வருடம்)</span>
              <span className="req">*</span>
            </label>
            <select
              id="pet-age-years"
              className="select"
              value={draft.ageYears}
              onChange={(e) => updateField('ageYears', e.target.value)}
            >
              <option value="">Select</option>
              {Array.from({ length: 21 }, (_, i) => String(i)).map((y) => (
                <option key={y} value={y}>
                  {y} {y === '1' ? 'Year' : 'Years'}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="pet-age-months">
              Age — Months <span className="tamil-sub">(மாதம்)</span>
              <span className="req">*</span>
            </label>
            <select
              id="pet-age-months"
              className="select"
              value={draft.ageMonths}
              onChange={(e) => updateField('ageMonths', e.target.value)}
            >
              <option value="">Select</option>
              {Array.from({ length: 12 }, (_, i) => String(i)).map((m) => (
                <option key={m} value={m}>
                  {m} {m === '1' ? 'Month' : 'Months'}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="pet-prev-lic">
              Previous License No. (if any){' '}
              <span className="tamil-sub">(முந்தைய உரிம எண்)</span>
            </label>
            <input
              id="pet-prev-lic"
              type="text"
              className="input"
              placeholder="Optional"
              value={draft.previousLicenseNo}
              onChange={(e) => updateField('previousLicenseNo', e.target.value)}
            />
          </div>
        </div>

        <div className="form-grid form-grid--3" style={{ marginTop: 18 }}>
          <div className="field">
            <label>
              Sterilized? <span className="tamil-sub">(கருத்தடை செய்யப்பட்டதா?)</span>
              <span className="req">*</span>
            </label>
            <div className="radio-group">
              {(['Yes', 'No'] as const).map((v) => (
                <label key={v} className={`radio-pill ${draft.isSterilized === v ? 'checked' : ''}`}>
                  <input
                    type="radio"
                    name="pet-sterilized"
                    checked={draft.isSterilized === v}
                    onChange={() => updateField('isSterilized', v)}
                  />
                  <span>{v}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="field">
            <label>
              Adopted from Street? <span className="tamil-sub">(தெருவிலிருந்து தத்தெடுக்கப்பட்டதா?)</span>
              <span className="req">*</span>
            </label>
            <div className="radio-group">
              {(['Yes', 'No'] as const).map((v) => (
                <label
                  key={v}
                  className={`radio-pill ${draft.isAdoptedFromStreet === v ? 'checked' : ''}`}
                >
                  <input
                    type="radio"
                    name="pet-adopted"
                    checked={draft.isAdoptedFromStreet === v}
                    onChange={() => updateField('isAdoptedFromStreet', v)}
                  />
                  <span>{v}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="field">
            <label>
              Microchipped? <span className="tamil-sub">(மைக்ரோசிப் பொருத்தப்பட்டதா? — Optional)</span>
            </label>
            <div className="radio-group">
              {(['Yes', 'No'] as const).map((v) => (
                <label
                  key={v}
                  className={`radio-pill ${draft.isMicrochipped === v ? 'checked' : ''}`}
                >
                  <input
                    type="radio"
                    name="pet-microchipped"
                    checked={draft.isMicrochipped === v}
                    onChange={() => updateField('isMicrochipped', v)}
                  />
                  <span>{v}</span>
                </label>
              ))}
            </div>
          </div>

          {draft.isMicrochipped === 'Yes' && (
            <div className="field">
              <label htmlFor="pet-microchip-no">
                15-Digit ISO Microchip Number (Optional){' '}
                <span className="tamil-sub">(15 இலக்க மைக்ரோசிப் எண்)</span>
              </label>
              <input
                id="pet-microchip-no"
                type="tel"
                inputMode="numeric"
                className="input"
                placeholder="e.g. 900118004521893"
                value={draft.microchipNumber}
                onChange={(e) => updateField('microchipNumber', onlyDigits(e.target.value, 15))}
              />
              {draft.microchipNumber.length > 0 && draft.microchipNumber.length < 15 && (
                <span className="field-hint">
                  {draft.microchipNumber.length} / 15 digits entered
                </span>
              )}
            </div>
          )}

          <div className="field">
            <label>
              Anti-Rabies Vaccination (ARV)?{' '}
              <span className="tamil-sub">(வெறிநாய் கடிநோய் தடுப்பூசி செலுத்தப்பட்டதா?)</span>
              <span className="req">*</span>
            </label>
            <div className="radio-group">
              {(['Yes', 'No'] as const).map((v) => (
                <label
                  key={v}
                  className={`radio-pill ${draft.isArvAdministered === v ? 'checked' : ''}`}
                >
                  <input
                    type="radio"
                    name="pet-arv"
                    checked={draft.isArvAdministered === v}
                    onChange={() => updateField('isArvAdministered', v)}
                  />
                  <span>{v}</span>
                </label>
              ))}
            </div>
          </div>

          {draft.isArvAdministered === 'Yes' && (
            <div className="field">
              <label htmlFor="pet-arv-date">
                ARV Administered Date{' '}
                <span className="tamil-sub">(தடுப்பூசி செலுத்தப்பட்ட தேதி — 365 நாட்களுக்குள்)</span>
                <span className="req">*</span>
              </label>
              <input
                id="pet-arv-date"
                type="date"
                max={getTodayIso()}
                className="input"
                value={draft.arvDate}
                onChange={(e) => updateField('arvDate', e.target.value)}
              />
            </div>
          )}

          <div className="field">
            <label htmlFor="pet-deworm-date">
              Last Date of De-Worming{' '}
              <span className="tamil-sub">(குடல் புழு நீக்க மருந்து செலுத்தப்பட்ட தேதி)</span>
            </label>
            <input
              id="pet-deworm-date"
              type="date"
              max={getTodayIso()}
              className="input"
              value={draft.lastDewormingDate}
              onChange={(e) => updateField('lastDewormingDate', e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="pet-other-vax">
              Other Vaccination Given <span className="tamil-sub">(வேறு ஏதேனும் தடுப்பூசி)</span>
            </label>
            <select
              id="pet-other-vax"
              className="select"
              value={draft.otherVaccination}
              onChange={(e) => updateField('otherVaccination', e.target.value)}
            >
              {OTHER_VACCINATIONS.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* Section 2: Veterinary Consultant Details */}
      <section className="card">
        <div className="card-section-header">
          <div className="section-icon">
            <Stethoscope size={18} />
          </div>
          <div>
            <h2>Veterinary Consultant Details</h2>
            <span>சிகிச்சை அளிக்கும் கால்நடை மருத்துவரின் விவரம்</span>
          </div>
        </div>

        <div className="form-grid form-grid--2">
          <div className="field">
            <label htmlFor="vet-dispensary">
              Government Veterinary Dispensary{' '}
              <span className="tamil-sub">(அரசு கால்நடை மருந்தகம் — ஏதேனும் இருந்தால்)</span>
            </label>
            <input
              id="vet-dispensary"
              type="text"
              className="input"
              placeholder="Mention Name of the Dispensary (optional)"
              value={draft.govtDispensaryName}
              onChange={(e) => updateField('govtDispensaryName', e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="vet-name">
              Veterinary Doctor Name <span className="tamil-sub">(கால்நடை மருத்துவரின் பெயர்)</span>
              <span className="req">*</span>
            </label>
            <input
              id="vet-name"
              type="text"
              className="input"
              placeholder="Dr. Full Name"
              value={draft.vetDoctorName}
              onChange={(e) => updateField('vetDoctorName', e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="vet-mobile">
              Veterinary Doctor Mobile Number{' '}
              <span className="tamil-sub">(கால்நடை மருத்துவரின் கைபேசி எண்)</span>
              <span className="req">*</span>
            </label>
            <input
              id="vet-mobile"
              type="tel"
              inputMode="numeric"
              className="input"
              placeholder="10-digit mobile number"
              value={draft.vetDoctorMobile}
              onChange={(e) => updateField('vetDoctorMobile', onlyDigits(e.target.value, 10))}
            />
          </div>

          <div className="field">
            <label htmlFor="vet-council">
              TNVC / Indian Veterinary Council Number{' '}
              <span className="tamil-sub">(கால்நடை மருத்துவ பேரவை பதிவு எண்)</span>
              <span className="req">*</span>
            </label>
            <input
              id="vet-council"
              type="text"
              className="input"
              placeholder="e.g. TNVC-4821"
              value={draft.vetCouncilNumber}
              onChange={(e) => updateField('vetCouncilNumber', e.target.value)}
            />
          </div>
        </div>
      </section>

      {/* Section 3: Address Proof Document Details (Separate Menu) */}
      <section className="card">
        <div className="card-section-header">
          <div className="section-icon">
            <FileText size={18} />
          </div>
          <div>
            <h2>Address Proof Document Details</h2>
            <span>முகவரி ஆதார ஆவண வகை மற்றும் எண்</span>
          </div>
        </div>

        <div className="form-grid form-grid--2">
          <div className="field">
            <label htmlFor="addr-doc-type">
              Address Proof Document Type <span className="tamil-sub">(ஆவண வகை)</span>
              <span className="req">*</span>
            </label>
            <select
              id="addr-doc-type"
              className="select"
              value={draft.addressProofType}
              onChange={(e) => updateField('addressProofType', e.target.value)}
            >
              <option value="">Select Document Type</option>
              {ADDRESS_PROOF_TYPES.map((docType) => (
                <option key={docType} value={docType}>
                  {docType}
                </option>
              ))}
            </select>
          </div>

          {draft.addressProofType === 'Other' && (
            <div className="field">
              <label htmlFor="addr-custom-doc-type">
                Specify Document Type <span className="tamil-sub">(பிற ஆவண வகை)</span>{' '}
                <span className="req">*</span>
              </label>
              <input
                id="addr-custom-doc-type"
                type="text"
                className="input"
                placeholder="e.g. Gas Bill, Rental Agreement"
                value={customAddressProofType}
                onChange={(e) => setCustomAddressProofType(e.target.value)}
              />
            </div>
          )}

          <div className="field">
            <label htmlFor="addr-doc-number">
              Document Number <span className="tamil-sub">(ஆவண எண்)</span>
              <span className="req">*</span>
            </label>
            <input
              id="addr-doc-number"
              type="text"
              className="input"
              placeholder="Enter document ID / reference number"
              value={draft.addressProofNumber}
              onChange={(e) => updateField('addressProofNumber', e.target.value)}
            />
          </div>
        </div>
      </section>

      {/* Section 4: Attachment Details */}
      <section className="card">
        <div className="card-section-header">
          <div className="section-icon">
            <Upload size={18} />
          </div>
          <div>
            <h2>Attachment Details ({requiredUploadCount} Required)</h2>
            <span>இணைக்கப்பட வேண்டிய விவரங்கள் (JPG, PNG, or PDF — max 5 MB each)</span>
          </div>
        </div>

        <div className="upload-grid">
          {visibleUploadSlots.map(({ key, en, ta, required }, idx) => {
            const file = draft.attachments[key];
            const isImage = file?.type.startsWith('image/');
            return (
              <div key={key} className={`upload-box ${file ? 'has-file' : ''}`}>
                <label htmlFor={`file-${key}`} style={{ fontWeight: 600, fontSize: 13.5 }}>
                  {idx + 1}. {en} {required && <span className="req">*</span>}
                  <span className="tamil-sub" style={{ display: 'block', marginLeft: 0 }}>
                    {ta}
                  </span>
                </label>

                {file ? (
                  <div className="upload-preview-row">
                    {isImage ? (
                      <img src={file.dataUrl} alt={en} className="upload-thumb" />
                    ) : (
                      <div className="upload-thumb" style={{ display: 'grid', placeItems: 'center' }}>
                        <FileCheck2 size={22} color="var(--success-700)" />
                      </div>
                    )}
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        style={{
                          fontSize: 13,
                          fontWeight: 600,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {file.name}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--ink-500)' }}>
                        {(file.size / 1024).toFixed(1)} KB
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-danger-outline btn-sm"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          attachments: { ...prev.attachments, [key]: null },
                        }))
                      }
                      aria-label={`Remove ${en}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ) : (
                  <input
                    id={`file-${key}`}
                    type="file"
                    accept="image/*,.pdf"
                    onChange={(e) => handleFileChange(key, e)}
                    style={{ fontSize: 13 }}
                  />
                )}
              </div>
            );
          })}
        </div>

        {!isEditing && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 18 }}>
            <button type="button" className="btn btn-accent" onClick={handleSaveAndAddMore}>
              <Plus size={16} />
              <span>Save and Add More</span>
            </button>
            <button type="button" className="btn btn-secondary" onClick={handleClear}>
              <RotateCcw size={15} />
              <span>Clear Form</span>
            </button>
          </div>
        )}
      </section>

      {/* Staged Pets Table (mirrors SOP SN / Reference No table) */}
      {!isEditing && staged.length > 0 && (
        <section className="card">
          <h3 style={{ fontSize: 16, marginBottom: 12 }}>
            Staged Pets Ready for Upload ({staged.length})
          </h3>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>SN</th>
                  <th>Reference No</th>
                  <th>Pet Name</th>
                  <th>Species / Breed</th>
                  <th>Vet Doctor</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {staged.map((item, idx) => (
                  <tr key={item.tempRef}>
                    <td>{idx + 1}</td>
                    <td>{item.tempRef}</td>
                    <td>
                      <strong>{item.pet.petName}</strong>
                    </td>
                    <td>
                      {item.pet.species} · {item.pet.breed}
                    </td>
                    <td>{item.pet.vetDoctorName}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-danger-outline btn-sm"
                        onClick={() => setStaged((prev) => prev.filter((_, i) => i !== idx))}
                        aria-label={`Remove ${item.pet.petName}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Declaration & Public Safety Undertaking */}
      <section className="card">
        <h3 style={{ fontSize: 16, marginBottom: 10 }}>
          Declaration &amp; Public Safety Undertaking{' '}
          <span className="tamil-sub">/ உறுதிமொழி மற்றும் பொதுப் பாதுகாப்பு ஒப்புதல்</span>
        </h3>

        <label
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 10,
            cursor: 'pointer',
            fontSize: 14,
            marginBottom: 14,
          }}
        >
          <input
            type="checkbox"
            checked={declared}
            onChange={(e) => setDeclared(e.target.checked)}
            style={{ width: 18, height: 18, marginTop: 2, accentColor: 'var(--ink-900)' }}
          />
          <span>
            I hereby declare that all details furnished above are true to my knowledge. I undertake
            to keep my pet on a leash in public spaces, prevent public nuisance, renew Anti-Rabies
            Vaccination (ARV) annually, and never abandon my pet under Tiruchirappalli City
            Municipal Corporation &amp; ABC Rules.
            <span className="tamil-sub" style={{ display: 'block', marginLeft: 0, marginTop: 4 }}>
              மேலே அளிக்கப்பட்ட அனைத்து தகவல்களும் உண்மை என்று உறுதியளிக்கிறேன். பொது இடங்களில்
              செல்லப்பிராணியை பாதுகாப்பாக வழிநடத்துவேன், ஆண்டுதோறும் வெறிநாய் தடுப்பூசி
              புதுப்பிப்பேன், மேலும் செல்லப்பிராணியை ஒருபோதும் கைவிடமாட்டேன் என உறுதியளிக்கிறேன்.
            </span>
          </span>
        </label>

        <div className="alert alert-warning" style={{ marginBottom: 18 }}>
          <ShieldAlert size={18} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>
            <strong>Before uploading:</strong> make sure all details are accurate. Once uploaded,
            submitted applications cannot be edited.
          </span>
        </div>

        {error && (
          <div className="alert alert-error" role="alert" style={{ marginBottom: 14 }}>
            <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{error}</span>
          </div>
        )}

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {isEditing && onCancelEdit && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={submitting}
              onClick={onCancelEdit}
            >
              Cancel
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary btn-full"
            style={{ flex: 1 }}
            disabled={submitting}
            onClick={handleFinalSubmit}
          >
            <CheckCircle2 size={18} />
            <span>
              {submitting
                ? 'Submitting...'
                : isEditing
                  ? 'Save & Resubmit Full Application'
                  : 'Confirm and Upload Application'}
            </span>
          </button>
        </div>
      </section>
    </div>
  );
}
