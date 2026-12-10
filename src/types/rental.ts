export type DossierStatus = 'en_cours' | 'eligible' | 'non_eligible';

export type ProjectIntent = 'louer' | 'acheter' | 'les_deux' | 'inconnu';

export type DocumentKind = 'feuille_de_paie' | 'avis_imposition' | 'autre';

export type SmsStatus = 'non_envoye' | 'envoye_twilio' | 'simule' | 'erreur';

export type SmsDeliveryMode = 'twilio' | 'simulation';

export type SmsLogStatus = 'delivre' | 'simule' | 'echec';

export interface Apartment {
  id: string;
  title: string;
  neighborhood: string;
  rent: number;
  purchasePrice: number;
  surface: number;
  rooms: number;
  imageUrl: string;
  available: boolean;
}

export interface UploadedDocumentMeta {
  kind: DocumentKind;
  fileName: string;
  mimeType: string;
  verified: boolean;
  summary: string;
  extractedMonthlyNet?: number | null;
  extractedAnnualTaxIncome?: number | null;
  contractType?: string | null;
}

export interface ExtractedFields {
  prospectName: string | null;
  projectIntent: ProjectIntent;
  budget: number | null;
  surface: number | null;
  monthlyIncome: number | null;
  annualTaxIncome: number | null;
  contractType: string | null;
  hasGuarantor: boolean | null;
  payslipVerified: boolean;
  taxNoticeVerified: boolean;
  payslipSummary: string;
  taxNoticeSummary: string;
}

export interface RentBuyVerdict {
  ready: boolean;
  missingItems: ('budget' | 'surface' | 'feuille_de_paie' | 'avis_imposition')[];
  rentEligible: boolean;
  buyEligible: boolean;
  overallStatus: DossierStatus;
  rentReason: string;
  buyReason: string;
  estimatedMonthlyMortgage: number;
  maxAffordablePurchasePrice: number;
  summaryReason: string;
}

export interface WhatsAppAttachment {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  previewUrl?: string;
  docKind?: DocumentKind;
}

export interface WhatsAppMessage {
  id: string;
  sender: 'prospect' | 'agent';
  text: string;
  timestamp: string;
  attachment?: WhatsAppAttachment;
}

export interface WhatsAppConversation {
  id: string;
  phone: string;
  apartmentId: string;
  extracted: ExtractedFields;
  verdict: RentBuyVerdict;
  messages: WhatsAppMessage[];
  smsSent: boolean;
  smsStatus: SmsStatus;
  smsBody: string;
  smsDeliveryMode?: SmsDeliveryMode;
  smsProviderSid?: string;
  updatedAt: number;
}

export interface AgentTurnResponse {
  reply: string;
  extracted: ExtractedFields;
  documentAnalysis: UploadedDocumentMeta | null;
  verdict: RentBuyVerdict;
  smsDispatch: {
    triggered: boolean;
    deliveryMode: SmsDeliveryMode;
    status: SmsStatus;
    message: string;
    providerSid: string;
    error?: string;
  } | null;
}

export interface ServerConfigStatus {
  twilioConfigured: boolean;
  whatsappVerifyConfigured: boolean;
  webhookUrl: string;
}
