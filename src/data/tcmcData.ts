export const ZONES = [
  { id: '1', label: 'Zone 1 — Srirangam' },
  { id: '2', label: 'Zone 2 — Ariyamangalam' },
  { id: '3', label: 'Zone 3 — Ponmalai' },
  { id: '4', label: 'Zone 4 — K. Abishekapuram' },
  { id: '5', label: 'Zone 5 — Thiruverumbur' },
] as const;

export const WARDS_BY_ZONE: Record<string, string[]> = {
  '1': ['1', '2', '3', '4', '5', '6', '7', '12', '13', '14', '15', '19', '21'],
  '2': ['17', '18', '20', '30', '31', '32', '33', '34', '47', '48', '49', '50', '59'],
  '3': ['16', '35', '36', '37', '38', '39', '40', '41', '42', '43', '44', '45', '46'],
  '4': ['51', '52', '53', '54', '56', '57', '58', '60', '61', '62', '63', '64', '65'],
  '5': ['8', '9', '10', '11', '22', '23', '24', '25', '26', '27', '28', '29', '55'],
};

export const DEFAULT_STREETS_BY_ZONE: Record<string, string[]> = {
  '1': [
    'Ammamandapam Road (Srirangam)',
    'Gandhi Road (Srirangam)',
    'Thiruvanaikoil Trunk Road',
    'Melur Main Road',
    'Nelson Road',
  ],
  '2': [
    'Thanjavur Main Road',
    'Ariyamangalam Main Road',
    'Palakarai Main Road',
    'Kamaraj Nagar 1st Street',
    'Senthanneerpuram Road',
  ],
  '3': [
    'K.K. Nagar Main Road',
    'Ponmalai Bazaar Road',
    'Crawford Colony Main Road',
    'TVS Tolgate Road',
    'Subramaniyapuram 2nd Street',
  ],
  '4': [
    'Thillai Nagar 1st Cross Street',
    'Tennur High Road',
    'Cantonment Williams Road',
    'Woraiyur Salai Road',
    'Puthur High Road',
  ],
  '5': [
    'BHEL Main Road',
    'Thiruverumbur Bazaar Road',
    'Anna Nagar Main Road',
    'Kattur Main Road',
    'Tiruverumbur Bypass Road',
  ],
};

export const SPECIES_BREEDS: Record<string, string[]> = {
  Dog: [
    'Indian Pariah / Indie',
    'Labrador Retriever',
    'Golden Retriever',
    'German Shepherd',
    'Beagle',
    'Pomeranian',
    'Shih Tzu',
    'Pug',
    'Rottweiler',
    'Dobermann',
    'Rajapalayam',
    'Chippiparai',
    'Kombai',
    'Other',
  ],
  Cat: [
    'Indian Domestic Shorthair',
    'Persian',
    'Siamese',
    'Maine Coon',
    'British Shorthair',
    'Bengal',
    'Other',
  ],
  Other: ['Other'],
};

export const ADDRESS_PROOF_TYPES = [
  'Aadhaar Card',
  'Voter ID (EPIC)',
  'Driving License',
  'Passport',
  'Ration Card / Smart Card',
  'Property Tax Receipt',
  'EB / Electricity Bill',
  'Other',
] as const;

export const PET_COLOURS = [
  'Black',
  'White',
  'Brown / Chocolate',
  'Golden / Fawn',
  'Cream',
  'Grey / Silver',
  'Black & White',
  'Brown & White',
  'Tricolour',
  'Tabby / Brindle',
];

export const OTHER_VACCINATIONS = [
  'None',
  'DHPPiL (9-in-1 / 7-in-1)',
  'Kennel Cough (Bordetella)',
  'FVRCP (Feline Core)',
  'Leptospirosis',
  'Parvovirus Booster',
];

export const SOP_STEPS = [
  {
    step: 1,
    en: 'Register as New User',
    ta: 'முதல் முறை உபயோகிப்பதற்கு பதிவு செய்யவும்',
    detail: 'Select "New User" on the sign-in screen to create your Pet Owner account.',
  },
  {
    step: 2,
    en: 'Enter Owner Information',
    ta: 'உரிமையாளரின் தகவலைப் பதிவு செய்யுங்கள்',
    detail: 'Provide your title, name, 10-digit mobile number, and email address.',
  },
  {
    step: 3,
    en: 'Select Mandatory Zone, Ward & Street',
    ta: 'மண்டலம், வார்டு தவறாமல் பதிவு செய்யவும்',
    detail: 'Choose your Tiruchirappalli Zone (1–5), Ward (1–65), Street (or add a custom street), Door No, Locality, and PIN Code.',
  },
  {
    step: 4,
    en: 'Generate 6-Digit Login PIN',
    ta: 'உள் நுழைவு எண்ணை உருவாக்கவும்',
    detail: 'Create and confirm your 6-digit numeric login PIN and submit.',
  },
  {
    step: 5,
    en: 'Sign In with Mobile Number & PIN',
    ta: 'மொபைல் எண் மற்றும் பின் பயன்படுத்தி உள்நுழையவும்',
    detail: 'Select "Pet Owner", enter your mobile number and 6-digit PIN to sign in.',
  },
  {
    step: 6,
    en: 'Enter Pet Details',
    ta: 'செல்லப்பிராணி விவரங்களை உள்ளிடவும்',
    detail: 'Fill in pet name, species, breed, colour, sex, age, sterilization, adoption, and vaccination history.',
  },
  {
    step: 7,
    en: 'Enter Veterinary Consultant Details',
    ta: 'சிகிச்சை அளிக்கும் கால்நடை மருத்துவரின் விவரங்களை உள்ளிடவும்',
    detail: 'Provide treating vet name, mobile number, and TNVC / IVC registration number.',
  },
  {
    step: 8,
    en: 'Upload 4 Documents & Confirm',
    ta: 'ஆவணங்களைப் பதிவேற்றவும் மற்றும் இறுதியாக உறுதிப்படுத்தவும்',
    detail: 'Upload Owner Photo, Address Proof, Pet Photo, and Rabies Vaccination Certificate, then confirm.',
  },
  {
    step: 9,
    en: 'Track Status in Pet Details',
    ta: 'விவரங்கள் மற்றும் உங்கள் விண்ணப்பத்தின் நிலையை அறியவும்',
    detail: 'Open the Pet Details tab to check approval status and print your Tiruchirappalli Pet License.',
  },
];
