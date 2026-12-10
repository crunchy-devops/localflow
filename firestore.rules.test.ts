/**
 * LocaFlow Firestore Security Rules Test Suite (Dirty Dozen Adversarial Verification)
 * Run with Firebase Emulator Suite & @firebase/rules-unit-testing.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  collectionPath: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
  payload?: Record<string, unknown>;
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Identity Spoofing on Dossier Create',
    collectionPath: 'dossiers/dos_evil_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: {
      ownerId: 'victim_uid',
      prospectName: 'Spoofed',
      phone: '+33612345678',
      budget: 1500,
      surface: 40,
      monthlyIncome: null,
      hasGuarantor: null,
      status: 'en_cours',
      eligibilityReason: 'Init',
      matchedApartmentIds: [],
      smsSent: false,
      smsStatus: 'non_envoye',
      smsBody: '',
      smsSentAt: null,
    },
  },
  {
    id: 2,
    name: 'PII Cross-Tenant Read on Dossier',
    collectionPath: 'dossiers/dos_user_a',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Unscoped List Query on Dossiers',
    collectionPath: 'dossiers',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Shadow Field Injection on Apartment Create',
    collectionPath: 'apartments/apt_ghost',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: {
      ownerId: 'user_a',
      title: 'Studio',
      neighborhood: 'Paris 3e',
      rent: 1100,
      surface: 25,
      rooms: 1,
      imageUrl: '',
      available: true,
      isAdminApproved: true,
    },
  },
  {
    id: 5,
    name: 'Shadow Update Field on Dossier',
    collectionPath: 'dossiers/dos_user_a',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: {
      creditScore: 999,
    },
  },
  {
    id: 6,
    name: 'Terminal State Bypass on Closed Dossier',
    collectionPath: 'dossiers/dos_closed',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: {
      status: 'eligible',
    },
  },
  {
    id: 7,
    name: 'Value Poisoning Oversized SMS Body',
    collectionPath: 'dossiers/dos_closed',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: {
      smsSent: true,
      smsStatus: 'simule',
      smsBody: 'A'.repeat(2000),
      smsSentAt: '2026-12-10T10:00:00Z',
    },
  },
  {
    id: 8,
    name: 'Path ID Poisoning with Oversized Document ID',
    collectionPath: `apartments/${'x'.repeat(160)}`,
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Client Timestamp Spoofing on Create',
    collectionPath: 'dossiers/dos_time_spoof',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: {
      createdAt: '2020-01-01T00:00:00Z',
    },
  },
  {
    id: 10,
    name: 'Orphaned Subcollection Message Write',
    collectionPath: 'dossiers/missing_parent/messages/msg_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: {
      ownerId: 'user_a',
      dossierId: 'missing_parent',
      sender: 'prospect',
      text: 'Orphaned message',
    },
  },
  {
    id: 11,
    name: 'Unverified Email Admin Spoofing',
    collectionPath: 'dossiers/dos_user_a',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Immutable SMS Audit Log Tampering',
    collectionPath: 'smsLogs/sms_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: {
      message: 'Tampered SMS',
    },
  },
];
