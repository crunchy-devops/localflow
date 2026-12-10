import 'dotenv/config';
import crypto from 'crypto';
import path from 'path';
import express, { type Request, type Response, type NextFunction } from 'express';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import {
  AGENCY_NAME,
  INITIAL_EXTRACTED,
  PORTFOLIO_APARTMENTS,
  buildSmsConfirmationText,
  evaluateRentAndBuyEligibility,
  isValidPhone,
  normalizeFrenchPhone,
} from './src/lib/eligibility.ts';
import type {
  Apartment,
  DocumentKind,
  ExtractedFields,
  ProjectIntent,
  SmsDeliveryMode,
  SmsStatus,
  UploadedDocumentMeta,
} from './src/types/rental.ts';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
]);
const MAX_ATTACHMENT_BYTES = 6 * 1024 * 1024; // 6 MB

// Server-side Gemini client (strictly server-only)
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Sliding-window rate limiter per IP
const rateBucket = new Map<string, number[]>();
function rateLimit(maxPerMinute: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const recent = (rateBucket.get(ip) || []).filter((ts) => now - ts < 60_000);
    if (recent.length >= maxPerMinute) {
      res.status(429).json({ error: 'Trop de requêtes. Veuillez patienter quelques instants.' });
      return;
    }
    recent.push(now);
    rateBucket.set(ip, recent);
    if (rateBucket.size > 2000) {
      rateBucket.clear();
    }
    next();
  };
}

function escapeXml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function timingSafeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isAllowedTwilioMediaUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'api.twilio.com' || host.endsWith('.twiliocdn.com');
  } catch {
    return false;
  }
}

async function fetchTwilioMediaAttachment(
  mediaUrl: string,
  contentType: string,
): Promise<{ fileName: string; mimeType: string; base64: string } | null> {
  if (!isAllowedTwilioMediaUrl(mediaUrl) || !ALLOWED_MIME_TYPES.has(contentType)) {
    return null;
  }
  const sid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const token = process.env.TWILIO_AUTH_TOKEN?.trim();
  const headers: Record<string, string> = {};
  if (sid && token && new URL(mediaUrl).hostname === 'api.twilio.com') {
    headers.Authorization = `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`;
  }

  const response = await fetch(mediaUrl, { headers });
  if (!response.ok) return null;
  const buf = Buffer.from(await response.arrayBuffer());
  if (buf.length === 0 || buf.length > MAX_ATTACHMENT_BYTES) return null;

  const ext = contentType === 'application/pdf' ? 'pdf' : contentType.split('/')[1] || 'jpg';
  return {
    fileName: `piece_whatsapp.${ext}`,
    mimeType: contentType,
    base64: buf.toString('base64'),
  };
}

async function dispatchSmsServer(
  rawPhone: string,
  body: string,
): Promise<{
  deliveryMode: SmsDeliveryMode;
  status: SmsStatus;
  providerSid: string;
  error?: string;
}> {
  const phone = normalizeFrenchPhone(rawPhone);
  if (!isValidPhone(phone)) {
    return {
      deliveryMode: 'simulation',
      status: 'erreur',
      providerSid: '',
      error: 'Numéro de téléphone invalide (format E.164 requis, ex: +33612345678).',
    };
  }

  const cleanBody = body.trim().slice(0, 480);
  if (!cleanBody) {
    return {
      deliveryMode: 'simulation',
      status: 'erreur',
      providerSid: '',
      error: 'Le contenu du SMS est vide.',
    };
  }

  const sid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const token = process.env.TWILIO_AUTH_TOKEN?.trim();
  const from = process.env.TWILIO_SMS_FROM?.trim();

  if (sid && token && from) {
    try {
      const twilioUrl = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`;
      const formBody = new URLSearchParams({
        To: phone,
        From: from,
        Body: cleanBody,
      });
      const authHeader = Buffer.from(`${sid}:${token}`).toString('base64');
      const twilioRes = await fetch(twilioUrl, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authHeader}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: formBody.toString(),
      });

      const twilioJson = (await twilioRes.json()) as { sid?: string; message?: string };
      if (!twilioRes.ok) {
        return {
          deliveryMode: 'twilio',
          status: 'erreur',
          providerSid: '',
          error: twilioJson.message || `Erreur Twilio HTTP ${twilioRes.status}`,
        };
      }

      return {
        deliveryMode: 'twilio',
        status: 'envoye_twilio',
        providerSid: twilioJson.sid || `SM${crypto.randomBytes(8).toString('hex')}`,
      };
    } catch (err) {
      return {
        deliveryMode: 'twilio',
        status: 'erreur',
        providerSid: '',
        error: err instanceof Error ? err.message : 'Erreur réseau lors de l’envoi Twilio.',
      };
    }
  }

  return {
    deliveryMode: 'simulation',
    status: 'simule',
    providerSid: `SIM-${crypto.randomBytes(6).toString('hex').toUpperCase()}`,
  };
}

interface IncomingAttachment {
  fileName: string;
  mimeType: string;
  base64: string;
}

interface IncomingAgentPayload {
  history: { sender: 'prospect' | 'agent'; text: string }[];
  message: string;
  phone: string;
  apartment: Apartment;
  currentExtracted: ExtractedFields;
  alreadySentSms?: boolean;
  attachment?: IncomingAttachment | null;
}

async function runWhatsAppQualificationAgent(payload: IncomingAgentPayload) {
  const { history, message, phone, apartment, currentExtracted, alreadySentSms, attachment } =
    payload;

  const recentHistory = history.slice(-14).map((m) => ({
    role: m.sender === 'prospect' ? 'Candidat' : 'Agent',
    text: String(m.text || '').slice(0, 700),
  }));

  const systemInstruction = `Tu es Claire, l'agent immobilier automatisé sur WhatsApp pour "${AGENCY_NAME}".
Tout le dialogue avec le candidat se passe UNIQUEMENT sur WhatsApp, en français naturel, concis et professionnel (sans markdown complexe ni tableaux).

Bien concerné :
- ${apartment.title} (${apartment.neighborhood})
- Surface : ${apartment.surface} m² (${apartment.rooms} pièce(s))
- Loyer location : ${apartment.rent} €/mois charges comprises
- Prix d'achat : ${apartment.purchasePrice} €

Pour décider si le candidat est éligible pour LOUER et/ou ACHETER ce logement, tu dois impérativement recueillir :
1. Son budget (mensuel ou budget d'achat)
2. La surface souhaitée (en m²)
3. Sa feuille de paie (bulletin de salaire joint en photo ou PDF dans WhatsApp)
4. Son dernier avis d'imposition (joint en photo ou PDF dans WhatsApp)

État actuel du dossier :
- Nom : ${currentExtracted.prospectName ?? 'inconnu'}
- Projet : ${currentExtracted.projectIntent}
- Budget : ${currentExtracted.budget !== null ? `${currentExtracted.budget} €` : 'manquant'}
- Surface : ${currentExtracted.surface !== null ? `${currentExtracted.surface} m²` : 'manquante'}
- Salaire net mensuel extrait : ${currentExtracted.monthlyIncome !== null ? `${currentExtracted.monthlyIncome} €` : 'non vérifié'}
- Revenu fiscal de référence (annuel) extrait : ${currentExtracted.annualTaxIncome !== null ? `${currentExtracted.annualTaxIncome} €` : 'non vérifié'}
- Contrat : ${currentExtracted.contractType ?? 'inconnu'}
- Feuille de paie reçue & vérifiée : ${currentExtracted.payslipVerified ? 'OUI' : 'NON'}
- Avis d'imposition reçu & vérifié : ${currentExtracted.taxNoticeVerified ? 'OUI' : 'NON'}

Instructions d'analyse :
- Si un document (image ou PDF) est joint à ce tour, examine attentivement son contenu :
  * Détermine s'il s'agit d'une "feuille_de_paie" (bulletin de paie / salaire), d'un "avis_imposition" (DGFiP, avis d'impôt sur le revenu, revenu fiscal de référence), ou "autre".
  * Extrais le nom complet, le salaire net mensuel (pour une feuille de paie), le revenu fiscal de référence annuel (pour un avis d'imposition), et le type de contrat (CDI, CDD, etc.) s'ils figurent sur le document.
  * Mets documentVerified à true si c'est bien une feuille de paie ou un avis d'imposition lisible avec un montant de revenus exploitable.
  * Rédige un court documentSummary (ex: "Feuille de paie vérifiée : 3 800 € net/mois (CDI)").
- Conserve toutes les valeurs déjà collectées dans l'état actuel si elles ne sont pas remplacées.
- Dans followUpReply, réponds directement sur WhatsApp en 2 à 3 phrases courtes : accuse réception des éléments reçus (budget, surface ou document analysé avec le montant lu) et demande précisément UNIQUEMENT les éléments encore manquants (budget, surface, feuille de paie et/ou avis d'imposition).`;

  const transcript = [
    ...recentHistory.map((m) => `${m.role}: ${m.text}`),
    `Candidat: ${message || (attachment ? `[Pièce jointe envoyée : ${attachment.fileName}]` : '')}`,
  ].join('\n');

  const contentParts: Array<
    { text: string } | { inlineData: { mimeType: string; data: string } }
  > = [];

  if (attachment) {
    contentParts.push({
      inlineData: {
        mimeType: attachment.mimeType,
        data: attachment.base64,
      },
    });
  }

  contentParts.push({
    text: `Conversation WhatsApp en cours :\n\n${transcript}\n\n${
      attachment
        ? `Le candidat vient de joindre le fichier "${attachment.fileName}" (${attachment.mimeType}). Analyse ce document et mets à jour le dossier.`
        : 'Analyse le message du candidat et mets à jour le dossier.'
    }`,
  });

  const extractionResponse = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: { parts: contentParts },
    config: {
      systemInstruction,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          prospectName: {
            type: Type.STRING,
            description: 'Nom complet du candidat si mentionné ou lu sur un document, sinon vide.',
          },
          projectIntent: {
            type: Type.STRING,
            description: '"louer", "acheter", "les_deux", ou "inconnu".',
          },
          budget: {
            type: Type.NUMBER,
            description: 'Budget mentionné en euros (loyer mensuel ou prix achat), sinon 0.',
          },
          surface: {
            type: Type.NUMBER,
            description: 'Surface souhaitée en m², sinon 0.',
          },
          monthlyIncome: {
            type: Type.NUMBER,
            description: 'Salaire net mensuel en euros lu sur la feuille de paie ou déclaré, sinon 0.',
          },
          annualTaxIncome: {
            type: Type.NUMBER,
            description: "Revenu fiscal de référence annuel en euros lu sur l'avis d'imposition, sinon 0.",
          },
          contractType: {
            type: Type.STRING,
            description: 'Type de contrat (ex: CDI, CDD, Indépendant) si connu, sinon vide.',
          },
          hasGuarantor: {
            type: Type.STRING,
            description: '"oui", "non", ou "inconnu".',
          },
          detectedDocumentKind: {
            type: Type.STRING,
            description: '"feuille_de_paie", "avis_imposition", "autre", ou "aucun".',
          },
          documentVerified: {
            type: Type.BOOLEAN,
            description: 'true si une pièce justificative valide a été lue dans ce tour.',
          },
          documentSummary: {
            type: Type.STRING,
            description: 'Résumé court en français du document lu dans ce tour (vide si aucun).',
          },
          followUpReply: {
            type: Type.STRING,
            description:
              'Réponse WhatsApp courte et naturelle en français demandant les éléments encore manquants.',
          },
        },
        required: [
          'prospectName',
          'projectIntent',
          'budget',
          'surface',
          'monthlyIncome',
          'annualTaxIncome',
          'contractType',
          'hasGuarantor',
          'detectedDocumentKind',
          'documentVerified',
          'documentSummary',
          'followUpReply',
        ],
      },
    },
  });

  const rawText = (extractionResponse.text ?? '').trim();
  if (!rawText) {
    throw new Error('Réponse vide du modèle Gemini.');
  }

  const parsed = JSON.parse(rawText) as {
    prospectName?: string;
    projectIntent?: string;
    budget?: number;
    surface?: number;
    monthlyIncome?: number;
    annualTaxIncome?: number;
    contractType?: string;
    hasGuarantor?: string;
    detectedDocumentKind?: string;
    documentVerified?: boolean;
    documentSummary?: string;
    followUpReply?: string;
  };

  const validIntents: ProjectIntent[] = ['louer', 'acheter', 'les_deux', 'inconnu'];
  const nextIntent: ProjectIntent = validIntents.includes(parsed.projectIntent as ProjectIntent)
    ? (parsed.projectIntent as ProjectIntent)
    : currentExtracted.projectIntent;

  const isPayslipNow =
    Boolean(attachment) &&
    parsed.detectedDocumentKind === 'feuille_de_paie' &&
    Boolean(parsed.documentVerified);
  const isTaxNoticeNow =
    Boolean(attachment) &&
    parsed.detectedDocumentKind === 'avis_imposition' &&
    Boolean(parsed.documentVerified);

  const mergedExtracted: ExtractedFields = {
    prospectName:
      parsed.prospectName && parsed.prospectName.trim().length > 0
        ? parsed.prospectName.trim().slice(0, 80)
        : currentExtracted.prospectName,
    projectIntent:
      nextIntent !== 'inconnu' ? nextIntent : currentExtracted.projectIntent,
    budget:
      typeof parsed.budget === 'number' && Number.isFinite(parsed.budget) && parsed.budget > 0
        ? Math.round(parsed.budget)
        : currentExtracted.budget,
    surface:
      typeof parsed.surface === 'number' && Number.isFinite(parsed.surface) && parsed.surface > 0
        ? Math.round(parsed.surface)
        : currentExtracted.surface,
    monthlyIncome:
      typeof parsed.monthlyIncome === 'number' &&
      Number.isFinite(parsed.monthlyIncome) &&
      parsed.monthlyIncome > 0
        ? Math.round(parsed.monthlyIncome)
        : currentExtracted.monthlyIncome,
    annualTaxIncome:
      typeof parsed.annualTaxIncome === 'number' &&
      Number.isFinite(parsed.annualTaxIncome) &&
      parsed.annualTaxIncome > 0
        ? Math.round(parsed.annualTaxIncome)
        : currentExtracted.annualTaxIncome,
    contractType:
      parsed.contractType && parsed.contractType.trim().length > 0
        ? parsed.contractType.trim().slice(0, 40)
        : currentExtracted.contractType,
    hasGuarantor:
      parsed.hasGuarantor === 'oui'
        ? true
        : parsed.hasGuarantor === 'non'
          ? false
          : currentExtracted.hasGuarantor,
    payslipVerified: currentExtracted.payslipVerified || isPayslipNow,
    taxNoticeVerified: currentExtracted.taxNoticeVerified || isTaxNoticeNow,
    payslipSummary: isPayslipNow
      ? (parsed.documentSummary || `Feuille de paie vérifiée`).slice(0, 180)
      : currentExtracted.payslipSummary,
    taxNoticeSummary: isTaxNoticeNow
      ? (parsed.documentSummary || `Avis d'imposition vérifié`).slice(0, 180)
      : currentExtracted.taxNoticeSummary,
  };

  let documentAnalysis: UploadedDocumentMeta | null = null;
  if (attachment) {
    const kind: DocumentKind =
      parsed.detectedDocumentKind === 'feuille_de_paie'
        ? 'feuille_de_paie'
        : parsed.detectedDocumentKind === 'avis_imposition'
          ? 'avis_imposition'
          : 'autre';
    documentAnalysis = {
      kind,
      fileName: attachment.fileName.slice(0, 120),
      mimeType: attachment.mimeType,
      verified: Boolean(parsed.documentVerified) && kind !== 'autre',
      summary: (parsed.documentSummary || 'Document reçu').slice(0, 200),
      extractedMonthlyNet: mergedExtracted.monthlyIncome,
      extractedAnnualTaxIncome: mergedExtracted.annualTaxIncome,
      contractType: mergedExtracted.contractType,
    };
  }

  const verdict = evaluateRentAndBuyEligibility(mergedExtracted, apartment);

  if (!verdict.ready) {
    return {
      reply:
        parsed.followUpReply?.trim() ||
        "Merci ! Pour finaliser l'étude de votre dossier, merci de préciser votre budget et la surface souhaitée, et de joindre votre feuille de paie ainsi que votre avis d'imposition.",
      extracted: mergedExtracted,
      documentAnalysis,
      verdict,
      smsDispatch: null,
    };
  }

  // All criteria + both required documents (feuille de paie + avis d'imposition) verified -> issue rent & buy verdict + SMS!
  const smsText = buildSmsConfirmationText(
    verdict,
    mergedExtracted.prospectName || 'Madame, Monsieur',
    apartment,
  );

  let smsDispatch: {
    triggered: boolean;
    deliveryMode: SmsDeliveryMode;
    status: SmsStatus;
    message: string;
    providerSid: string;
    error?: string;
  } | null = null;

  if (!alreadySentSms) {
    const dispatchRes = await dispatchSmsServer(phone, smsText);
    smsDispatch = {
      triggered: true,
      deliveryMode: dispatchRes.deliveryMode,
      status: dispatchRes.status,
      message: smsText,
      providerSid: dispatchRes.providerSid,
      error: dispatchRes.error,
    };
  }

  const candidateLabel = mergedExtracted.prospectName ? ` ${mergedExtracted.prospectName}` : '';
  const rentLine = verdict.rentEligible
    ? `• Location (${apartment.rent.toLocaleString('fr-FR')} €/mois) : ÉLIGIBLE — ${verdict.rentReason}`
    : `• Location (${apartment.rent.toLocaleString('fr-FR')} €/mois) : NON ÉLIGIBLE — ${verdict.rentReason}`;
  const buyLine = verdict.buyEligible
    ? `• Achat (${apartment.purchasePrice.toLocaleString('fr-FR')} €) : ÉLIGIBLE — ${verdict.buyReason}`
    : `• Achat (${apartment.purchasePrice.toLocaleString('fr-FR')} €) : NON ÉLIGIBLE — ${verdict.buyReason}`;

  const docsSummary = [
    mergedExtracted.payslipSummary ||
      `Feuille de paie vérifiée (${mergedExtracted.monthlyIncome?.toLocaleString('fr-FR') ?? '—'} € net/mois)`,
    mergedExtracted.taxNoticeSummary ||
      `Avis d'imposition vérifié (${mergedExtracted.annualTaxIncome?.toLocaleString('fr-FR') ?? '—'} €/an)`,
  ].join('\n• ');

  const finalReply = `Merci${candidateLabel} ! J'ai bien analysé vos deux justificatifs pour ${apartment.title} (${apartment.surface} m²) :\n\nPièces vérifiées :\n• ${docsSummary}\n\nVerdict d'éligibilité :\n${rentLine}\n${buyLine}\n\nUn SMS de confirmation vient également de vous être envoyé au ${normalizeFrenchPhone(phone)}.`;

  return {
    reply: finalReply,
    extracted: mergedExtracted,
    documentAnalysis,
    verdict,
    smsDispatch,
  };
}

// In-memory state for live Twilio / Meta WhatsApp Webhook sessions
interface WebhookSession {
  history: { sender: 'prospect' | 'agent'; text: string }[];
  extracted: ExtractedFields;
  apartment: Apartment;
  smsSent: boolean;
  updatedAt: number;
}
const webhookSessions = new Map<string, WebhookSession>();

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '9mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));

  app.get('/api/config/status', (req: Request, res: Response) => {
    const appUrl =
      process.env.APP_URL?.trim() || `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
    res.json({
      twilioConfigured: Boolean(
        process.env.TWILIO_ACCOUNT_SID &&
          process.env.TWILIO_AUTH_TOKEN &&
          process.env.TWILIO_SMS_FROM,
      ),
      whatsappVerifyConfigured: Boolean(process.env.WHATSAPP_VERIFY_TOKEN),
      webhookUrl: `${appUrl.replace(/\/$/, '')}/api/webhook/whatsapp`,
    });
  });

  app.post('/api/agent/message', rateLimit(60), async (req: Request, res: Response) => {
    try {
      const body = req.body as Partial<IncomingAgentPayload>;
      const rawMessage = typeof body?.message === 'string' ? body.message.trim().slice(0, 800) : '';

      let safeAttachment: IncomingAttachment | null = null;
      if (body?.attachment && typeof body.attachment === 'object') {
        const mime = String(body.attachment.mimeType || '').toLowerCase();
        const b64 = String(body.attachment.base64 || '');
        const fileName = String(body.attachment.fileName || 'document').slice(0, 120);
        if (!ALLOWED_MIME_TYPES.has(mime)) {
          res.status(400).json({
            error: 'Format de document non pris en charge. Utilisez un fichier PDF, PNG, JPG ou WEBP.',
          });
          return;
        }
        const estimatedBytes = Math.floor((b64.length * 3) / 4);
        if (estimatedBytes <= 0 || estimatedBytes > MAX_ATTACHMENT_BYTES) {
          res.status(400).json({
            error: 'Le document dépasse la limite autorisée de 6 Mo.',
          });
          return;
        }
        safeAttachment = { fileName, mimeType: mime, base64: b64 };
      }

      if (!rawMessage && !safeAttachment) {
        res.status(400).json({ error: 'Envoyez un message ou une pièce justificative.' });
        return;
      }

      const cleanPhone =
        typeof body?.phone === 'string' ? body.phone.trim().slice(0, 24) : '+33612345678';

      const safeHistory = Array.isArray(body?.history)
        ? body.history
            .slice(-14)
            .filter(
              (m): m is { sender: 'prospect' | 'agent'; text: string } =>
                Boolean(m) &&
                (m.sender === 'prospect' || m.sender === 'agent') &&
                typeof m.text === 'string',
            )
            .map((m) => ({ sender: m.sender, text: m.text.slice(0, 700) }))
        : [];

      const cur = body?.currentExtracted;
      const safeExtracted: ExtractedFields = {
        prospectName: typeof cur?.prospectName === 'string' ? cur.prospectName.slice(0, 80) : null,
        projectIntent:
          cur?.projectIntent === 'louer' ||
          cur?.projectIntent === 'acheter' ||
          cur?.projectIntent === 'les_deux'
            ? cur.projectIntent
            : 'inconnu',
        budget: typeof cur?.budget === 'number' && Number.isFinite(cur.budget) ? cur.budget : null,
        surface:
          typeof cur?.surface === 'number' && Number.isFinite(cur.surface) ? cur.surface : null,
        monthlyIncome:
          typeof cur?.monthlyIncome === 'number' && Number.isFinite(cur.monthlyIncome)
            ? cur.monthlyIncome
            : null,
        annualTaxIncome:
          typeof cur?.annualTaxIncome === 'number' && Number.isFinite(cur.annualTaxIncome)
            ? cur.annualTaxIncome
            : null,
        contractType: typeof cur?.contractType === 'string' ? cur.contractType.slice(0, 40) : null,
        hasGuarantor: typeof cur?.hasGuarantor === 'boolean' ? cur.hasGuarantor : null,
        payslipVerified: Boolean(cur?.payslipVerified),
        taxNoticeVerified: Boolean(cur?.taxNoticeVerified),
        payslipSummary: typeof cur?.payslipSummary === 'string' ? cur.payslipSummary.slice(0, 180) : '',
        taxNoticeSummary:
          typeof cur?.taxNoticeSummary === 'string' ? cur.taxNoticeSummary.slice(0, 180) : '',
      };

      const rawApt = body?.apartment;
      const fallbackApt = PORTFOLIO_APARTMENTS[1];
      const safeApartment: Apartment = {
        id: typeof rawApt?.id === 'string' ? rawApt.id.slice(0, 64) : fallbackApt.id,
        title:
          typeof rawApt?.title === 'string' && rawApt.title.trim()
            ? rawApt.title.trim().slice(0, 120)
            : fallbackApt.title,
        neighborhood:
          typeof rawApt?.neighborhood === 'string'
            ? rawApt.neighborhood.trim().slice(0, 120)
            : fallbackApt.neighborhood,
        rent:
          typeof rawApt?.rent === 'number' && Number.isFinite(rawApt.rent) && rawApt.rent > 0
            ? Math.round(rawApt.rent)
            : fallbackApt.rent,
        purchasePrice:
          typeof rawApt?.purchasePrice === 'number' &&
          Number.isFinite(rawApt.purchasePrice) &&
          rawApt.purchasePrice > 0
            ? Math.round(rawApt.purchasePrice)
            : fallbackApt.purchasePrice,
        surface:
          typeof rawApt?.surface === 'number' && Number.isFinite(rawApt.surface) && rawApt.surface > 0
            ? Math.round(rawApt.surface)
            : fallbackApt.surface,
        rooms:
          typeof rawApt?.rooms === 'number' && Number.isFinite(rawApt.rooms) && rawApt.rooms > 0
            ? Math.round(rawApt.rooms)
            : fallbackApt.rooms,
        imageUrl: '',
        available: true,
      };

      const result = await runWhatsAppQualificationAgent({
        history: safeHistory,
        message: rawMessage,
        phone: cleanPhone,
        apartment: safeApartment,
        currentExtracted: safeExtracted,
        alreadySentSms: Boolean(body?.alreadySentSms),
        attachment: safeAttachment,
      });

      res.json(result);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Erreur interne du serveur Gemini.';
      console.error('Agent error:', msg);
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/sms/send', rateLimit(30), async (req: Request, res: Response) => {
    const { phone, message } = req.body as { phone?: unknown; message?: unknown };
    if (typeof phone !== 'string' || typeof message !== 'string') {
      res.status(400).json({ error: 'Paramètres phone et message requis.' });
      return;
    }

    const result = await dispatchSmsServer(phone, message);
    if (result.status === 'erreur') {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  // Meta WhatsApp Cloud API Webhook Verification
  app.get('/api/webhook/whatsapp', (req: Request, res: Response) => {
    const mode = typeof req.query['hub.mode'] === 'string' ? req.query['hub.mode'] : '';
    const token = typeof req.query['hub.verify_token'] === 'string' ? req.query['hub.verify_token'] : '';
    const challenge = typeof req.query['hub.challenge'] === 'string' ? req.query['hub.challenge'] : '';
    const expected = process.env.WHATSAPP_VERIFY_TOKEN?.trim() || '';

    if (mode === 'subscribe' && expected && token && timingSafeCompare(token, expected)) {
      res.status(200).type('text/plain').send(challenge);
      return;
    }
    res.status(403).json({ error: 'Vérification webhook refusée.' });
  });

  // Live WhatsApp Webhook (supports Twilio WhatsApp text + media PDF/images, and Meta JSON)
  app.post('/api/webhook/whatsapp', rateLimit(120), async (req: Request, res: Response) => {
    try {
      let fromPhone = '';
      let incomingText = '';
      let profileName: string | null = null;
      let isTwilio = false;
      let webhookAttachment: IncomingAttachment | null = null;

      if (typeof req.body?.From === 'string') {
        isTwilio = true;
        fromPhone = req.body.From.replace(/^whatsapp:/i, '').trim();
        incomingText = typeof req.body.Body === 'string' ? req.body.Body.trim().slice(0, 800) : '';
        if (typeof req.body.ProfileName === 'string' && req.body.ProfileName.trim()) {
          profileName = req.body.ProfileName.trim().slice(0, 80);
        }
        const numMedia = Number(req.body.NumMedia || 0);
        if (
          numMedia > 0 &&
          typeof req.body.MediaUrl0 === 'string' &&
          typeof req.body.MediaContentType0 === 'string'
        ) {
          webhookAttachment = await fetchTwilioMediaAttachment(
            req.body.MediaUrl0,
            req.body.MediaContentType0.toLowerCase(),
          );
        }
      } else if (req.body?.entry?.[0]?.changes?.[0]?.value?.messages?.[0]) {
        const value = req.body.entry[0].changes[0].value;
        const msgObj = value.messages[0];
        fromPhone = normalizeFrenchPhone(String(msgObj.from || ''));
        incomingText = String(msgObj.text?.body || '').trim().slice(0, 800);
        const contactName = value.contacts?.[0]?.profile?.name;
        if (typeof contactName === 'string' && contactName.trim()) {
          profileName = contactName.trim().slice(0, 80);
        }
      } else {
        res.status(400).json({ error: 'Format de payload WhatsApp non reconnu.' });
        return;
      }

      if ((!incomingText && !webhookAttachment) || !fromPhone) {
        res.status(200).json({ ok: true, ignored: true });
        return;
      }

      if (webhookSessions.size > 500) {
        const oldestKey = webhookSessions.keys().next().value;
        if (oldestKey) webhookSessions.delete(oldestKey);
      }

      const sessionKey = normalizeFrenchPhone(fromPhone);
      const session: WebhookSession = webhookSessions.get(sessionKey) || {
        history: [],
        extracted: { ...INITIAL_EXTRACTED, prospectName: profileName },
        apartment: PORTFOLIO_APARTMENTS[1],
        smsSent: false,
        updatedAt: Date.now(),
      };

      const result = await runWhatsAppQualificationAgent({
        history: session.history,
        message: incomingText,
        phone: sessionKey,
        apartment: session.apartment,
        currentExtracted: session.extracted,
        alreadySentSms: session.smsSent,
        attachment: webhookAttachment,
      });

      session.history = [
        ...session.history.slice(-12),
        {
          sender: 'prospect',
          text: incomingText || `[Document joint : ${webhookAttachment?.fileName ?? 'pièce'}]`,
        },
        { sender: 'agent', text: result.reply },
      ];
      session.extracted = result.extracted;
      if (result.smsDispatch?.triggered) {
        session.smsSent = true;
      }
      session.updatedAt = Date.now();
      webhookSessions.set(sessionKey, session);

      if (isTwilio) {
        res
          .status(200)
          .type('text/xml')
          .send(
            `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${escapeXml(result.reply)}</Message></Response>`,
          );
        return;
      }

      res.status(200).json({
        ok: true,
        from: sessionKey,
        reply: result.reply,
        verdict: result.verdict,
        documentAnalysis: result.documentAnalysis,
        smsDispatch: result.smsDispatch,
      });
    } catch (error) {
      console.error('Webhook WhatsApp error:', error);
      res.status(500).json({ error: 'Erreur lors du traitement du webhook WhatsApp.' });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`LocaFlow server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
