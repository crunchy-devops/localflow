import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { normalizeFrenchPhone } from './eligibility';
import type {
  SmsDeliveryMode,
  SmsLogStatus,
  WhatsAppConversation,
} from '../types/rental';

function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export async function syncConversationToFirestore(
  uid: string,
  conv: WhatsAppConversation,
): Promise<void> {
  const path = `dossiers/${conv.id}`;
  try {
    await setDoc(
      doc(db, 'dossiers', conv.id),
      {
        ownerId: uid,
        prospectName: (conv.extracted.prospectName || 'Candidat WhatsApp').slice(0, 80),
        phone: normalizeFrenchPhone(conv.phone).slice(0, 24) || '+33612345678',
        apartmentId: conv.apartmentId.slice(0, 64),
        projectIntent: conv.extracted.projectIntent,
        budget: conv.extracted.budget,
        surface: conv.extracted.surface,
        monthlyIncome: conv.extracted.monthlyIncome,
        annualTaxIncome: conv.extracted.annualTaxIncome,
        contractType: conv.extracted.contractType,
        payslipVerified: Boolean(conv.extracted.payslipVerified),
        taxNoticeVerified: Boolean(conv.extracted.taxNoticeVerified),
        rentEligible: Boolean(conv.verdict.rentEligible),
        buyEligible: Boolean(conv.verdict.buyEligible),
        status: conv.verdict.overallStatus,
        eligibilityReason: conv.verdict.summaryReason.slice(0, 400),
        smsSent: Boolean(conv.smsSent),
        smsStatus: conv.smsStatus,
        smsBody: conv.smsBody.slice(0, 480),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function recordSmsLog(
  uid: string,
  log: {
    dossierId: string;
    prospectName: string;
    phone: string;
    eligibilityStatus: 'eligible' | 'non_eligible';
    message: string;
    deliveryMode: SmsDeliveryMode;
    status: SmsLogStatus;
    providerSid: string;
  },
): Promise<void> {
  const logId = makeSafeId('sms');
  const path = `smsLogs/${logId}`;
  try {
    await setDoc(doc(db, 'smsLogs', logId), {
      ownerId: uid,
      dossierId: log.dossierId.slice(0, 128),
      prospectName: log.prospectName.trim().slice(0, 80) || 'Candidat',
      phone: normalizeFrenchPhone(log.phone).slice(0, 24),
      eligibilityStatus: log.eligibilityStatus,
      message: log.message.slice(0, 480),
      deliveryMode: log.deliveryMode,
      status: log.status,
      providerSid: log.providerSid.slice(0, 120),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchSavedDossiersCount(uid: string): Promise<number> {
  const path = 'dossiers';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.size;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
