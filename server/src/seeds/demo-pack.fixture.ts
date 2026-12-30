/**
 * Synthetic development fixture pack aligned with Roadmap Section 6.1 and
 * Pre-P012 guardrails (AGENTS.md).
 *
 * Strictly SYNTHETIC_DEV_ONLY — zero real client data, zero real passwords.
 * Real bcryptjs password hashing is wired when auth/user models land (P013/P016).
 */

export const SYNTHETIC_DEV_PACK_VERSION = '1.0.0' as const;
export const SYNTHETIC_DATA_LABEL = 'SYNTHETIC_DEV_ONLY' as const;

export const DEMO_PLATFORM_ADMIN = {
  dataLabel: SYNTHETIC_DATA_LABEL,
  adminName: 'Platform Admin (Synthetic)',
  email: 'superadmin@lexdev.local',
  normalizedEmail: 'superadmin@lexdev.local',
  actorType: 'platformAdmin',
  firmId: null,
  status: 'active',
  passwordPlaceholder: 'DEV_ONLY_SET_IN_P013',
} as const;

export const DEMO_FIRMS = [
  {
    firmCode: 'FA',
    shortCode: 'FA',
    legalName: 'Verma & Associates LLP',
    displayName: 'Verma & Associates',
    status: 'active',
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    financialYearStartMonth: 4,
    privacyFlags: { allowGroupFinanceSummary: false },
    approvalFlags: {
      expense: false,
      counselFeeOverride: true,
      invoiceFinalization: true,
      financialAdjustment: true,
      creditNote: true,
    },
  },
  {
    firmCode: 'FB',
    shortCode: 'FB',
    legalName: 'Mehta Legal Chambers',
    displayName: 'Mehta Legal Chambers',
    status: 'active',
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    financialYearStartMonth: 4,
    privacyFlags: { allowGroupFinanceSummary: false },
    approvalFlags: {
      expense: false,
      counselFeeOverride: true,
      invoiceFinalization: true,
      financialAdjustment: true,
      creditNote: true,
    },
  },
  {
    firmCode: 'FC',
    shortCode: 'FC',
    legalName: 'Kapoor Litigation Practice',
    displayName: 'Kapoor Litigation',
    status: 'active',
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    financialYearStartMonth: 4,
    privacyFlags: { allowGroupFinanceSummary: false },
    approvalFlags: {
      expense: false,
      counselFeeOverride: true,
      invoiceFinalization: true,
      financialAdjustment: true,
      creditNote: true,
    },
  },
] as const;

/**
 * Intentionally overlaps `advocate.shared@lexdev.local` and `+919800000001`
 * across Firm A (FA) and Firm B (FB) to verify L-07 firm-scoped uniqueness.
 */
export const DEMO_USERS = [
  {
    firmCode: 'FA',
    userType: 'firmAdmin',
    fullName: 'Aarav Verma (Synthetic)',
    email: 'admin.fa@lexdev.local',
    mobile: '+919800000101',
    passwordPlaceholder: 'DEV_ONLY_SET_IN_P016',
  },
  {
    firmCode: 'FA',
    userType: 'user',
    fullName: 'Neha Sharma (Synthetic)',
    email: 'advocate.shared@lexdev.local',
    mobile: '+919800000001',
    passwordPlaceholder: 'DEV_ONLY_SET_IN_P016',
  },
  {
    firmCode: 'FA',
    userType: 'staff',
    fullName: 'Rohan Das (Synthetic)',
    email: 'clerk.fa@lexdev.local',
    mobile: '+919800000103',
    passwordPlaceholder: 'DEV_ONLY_SET_IN_P016',
  },
  {
    firmCode: 'FB',
    userType: 'firmAdmin',
    fullName: 'Vikram Mehta (Synthetic)',
    email: 'admin.fb@lexdev.local',
    mobile: '+919800000201',
    passwordPlaceholder: 'DEV_ONLY_SET_IN_P016',
  },
  {
    firmCode: 'FB',
    userType: 'user',
    fullName: 'Neha Sharma (Synthetic)',
    email: 'advocate.shared@lexdev.local',
    mobile: '+919800000001',
    passwordPlaceholder: 'DEV_ONLY_SET_IN_P016',
  },
  {
    firmCode: 'FB',
    userType: 'staff',
    fullName: 'Kiran Nair (Synthetic)',
    email: 'clerk.fb@lexdev.local',
    mobile: '+919800000203',
    passwordPlaceholder: 'DEV_ONLY_SET_IN_P016',
  },
  {
    firmCode: 'FC',
    userType: 'firmAdmin',
    fullName: 'Meera Kapoor (Synthetic)',
    email: 'admin.fc@lexdev.local',
    mobile: '+919800000301',
    passwordPlaceholder: 'DEV_ONLY_SET_IN_P016',
  },
  {
    firmCode: 'FC',
    userType: 'user',
    fullName: 'Siddharth Rao (Synthetic)',
    email: 'associate.fc@lexdev.local',
    mobile: '+919800000302',
    passwordPlaceholder: 'DEV_ONLY_SET_IN_P016',
  },
  {
    firmCode: 'FC',
    userType: 'staff',
    fullName: 'Pooja Iyer (Synthetic)',
    email: 'clerk.fc@lexdev.local',
    mobile: '+919800000303',
    passwordPlaceholder: 'DEV_ONLY_SET_IN_P016',
  },
] as const;

export const DEMO_SHARED_CLIENTS = [
  {
    sharedClientCode: 'SC-0001',
    clientType: 'corporate',
    clientName: 'Deccan Infrastructure Pvt Ltd (Synthetic)',
    phone: '+912240001100',
    email: 'legal@deccan-synth.example',
    city: 'Mumbai',
    sharingConsent: true,
    privateOwnerFirmCode: null,
  },
  {
    sharedClientCode: 'SC-0002',
    clientType: 'individual',
    clientName: 'Private Family Trust Client (Synthetic)',
    phone: '+919822223333',
    email: 'private.client@synth.example',
    city: 'Delhi',
    sharingConsent: false,
    privateOwnerFirmCode: 'FA',
  },
  {
    sharedClientCode: 'SC-0003',
    clientType: 'individual',
    clientName: 'Arjun Malhotra (Synthetic)',
    phone: '+919811112222',
    email: 'arjun.m@synth.example',
    city: 'Delhi',
    sharingConsent: true,
    privateOwnerFirmCode: null,
  },
  {
    sharedClientCode: 'SC-0004',
    clientType: 'individual',
    clientName: 'Priya Malhotra (Synthetic)',
    // Deliberately shares phone with SC-0003 to test soft duplicate warnings
    phone: '+919811112222',
    email: 'priya.m@synth.example',
    city: 'Delhi',
    sharingConsent: true,
    privateOwnerFirmCode: null,
  },
] as const;

export const DEMO_SHARED_CASES = [
  {
    sharedCaseCode: 'SCA-0001',
    causeTitle: 'Deccan Infrastructure v. State Highway Authority (Synthetic)',
    caseNumber: 'CS(COMM) 104/2026',
    caseYear: 2026,
    filingDiaryNumber: 'D-1102',
    diaryYear: 2026,
    isRestricted: false,
    creatorFirmCode: 'FA',
    authorizedFirmCodes: [] as readonly string[],
    appealParentSharedCaseCode: null,
    linkType: null,
  },
  {
    sharedCaseCode: 'SCA-0002',
    causeTitle: 'Northwind Logistics Pre-Filing Petition (Synthetic)',
    caseNumber: null,
    caseYear: null,
    filingDiaryNumber: 'D-4421',
    diaryYear: 2026,
    isRestricted: false,
    creatorFirmCode: 'FB',
    authorizedFirmCodes: [] as readonly string[],
    appealParentSharedCaseCode: null,
    linkType: null,
  },
  {
    sharedCaseCode: 'SCA-0003',
    causeTitle: 'In-Camera Commercial Arbitration Matter (Synthetic)',
    caseNumber: 'ARB.P. 77/2026',
    caseYear: 2026,
    filingDiaryNumber: 'D-5190',
    diaryYear: 2026,
    isRestricted: true,
    creatorFirmCode: 'FA',
    authorizedFirmCodes: ['FC'] as readonly string[],
    appealParentSharedCaseCode: null,
    linkType: null,
  },
  {
    sharedCaseCode: 'SCA-0004',
    causeTitle: 'State Highway Authority v. Deccan Infrastructure — Appeal (Synthetic)',
    caseNumber: 'FAO(OS)(COMM) 19/2026',
    caseYear: 2026,
    filingDiaryNumber: 'D-6012',
    diaryYear: 2026,
    isRestricted: false,
    creatorFirmCode: 'FA',
    authorizedFirmCodes: [] as readonly string[],
    appealParentSharedCaseCode: 'SCA-0001',
    linkType: 'appealOf',
  },
] as const;

export interface DemoPackSummary {
  packVersion: string;
  dataLabel: string;
  counts: {
    platformAdmins: number;
    firms: number;
    users: number;
    sharedClients: number;
    optOutClients: number;
    sharedCases: number;
    preFilingCases: number;
    restrictedCases: number;
    appealLinkedCases: number;
    overlappingEmailsAcrossFirms: number;
  };
}

export function getDemoPackSummary(): DemoPackSummary {
  const emailFirmMap = new Map<string, Set<string>>();
  for (const user of DEMO_USERS) {
    const set = emailFirmMap.get(user.email) ?? new Set<string>();
    set.add(user.firmCode);
    emailFirmMap.set(user.email, set);
  }
  const overlappingEmailsAcrossFirms = [...emailFirmMap.values()].filter(
    (firms) => firms.size > 1,
  ).length;

  return {
    packVersion: SYNTHETIC_DEV_PACK_VERSION,
    dataLabel: SYNTHETIC_DATA_LABEL,
    counts: {
      platformAdmins: 1,
      firms: DEMO_FIRMS.length,
      users: DEMO_USERS.length,
      sharedClients: DEMO_SHARED_CLIENTS.length,
      optOutClients: DEMO_SHARED_CLIENTS.filter((c) => !c.sharingConsent).length,
      sharedCases: DEMO_SHARED_CASES.length,
      preFilingCases: DEMO_SHARED_CASES.filter((c) => c.caseNumber === null).length,
      restrictedCases: DEMO_SHARED_CASES.filter((c) => c.isRestricted).length,
      appealLinkedCases: DEMO_SHARED_CASES.filter((c) => c.appealParentSharedCaseCode !== null)
        .length,
      overlappingEmailsAcrossFirms,
    },
  };
}
