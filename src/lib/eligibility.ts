import type {
  Apartment,
  ExtractedFields,
  RentBuyVerdict,
} from '../types/rental';

export const AGENCY_NAME = 'Atelier Haussmann Immobilier';
export const ADVISOR_AVATAR_URL = '/src/assets/images/avatar_agency_advisor_1796909892793.jpg';

export const PORTFOLIO_APARTMENTS: Apartment[] = [
  {
    id: 'apt-studio-marais',
    title: 'Studio lumineux — Rue de Bretagne',
    neighborhood: 'Paris 3e · Haut-Marais',
    rent: 1120,
    purchasePrice: 285000,
    surface: 26,
    rooms: 1,
    imageUrl: '/src/assets/images/apt_studio_marais_1796909891421.jpg',
    available: true,
  },
  {
    id: 'apt-t2-batignolles',
    title: 'T2 Haussmannien — Square des Batignolles',
    neighborhood: 'Paris 17e · Batignolles',
    rent: 1650,
    purchasePrice: 465000,
    surface: 48,
    rooms: 2,
    imageUrl: '/src/assets/images/apt_t2_batignolles_1796909893511.jpg',
    available: true,
  },
  {
    id: 'apt-t3-monceau',
    title: 'T3 avec balcon — Boulevard Malesherbes',
    neighborhood: 'Paris 8e · Monceau',
    rent: 2450,
    purchasePrice: 740000,
    surface: 74,
    rooms: 3,
    imageUrl: '/src/assets/images/apt_t3_monceau_1796909890891.jpg',
    available: true,
  },
];

export const INITIAL_EXTRACTED: ExtractedFields = {
  prospectName: null,
  projectIntent: 'inconnu',
  budget: null,
  surface: null,
  monthlyIncome: null,
  annualTaxIncome: null,
  contractType: null,
  hasGuarantor: null,
  payslipVerified: false,
  taxNoticeVerified: false,
  payslipSummary: '',
  taxNoticeSummary: '',
};

export function createWelcomeGreeting(apartment: Apartment): string {
  return `Bonjour ! Je suis Claire, l'agent immobilier WhatsApp d'${AGENCY_NAME}.\n\nVous consultez actuellement : ${apartment.title} (${apartment.surface} m² · Location ${apartment.rent.toLocaleString('fr-FR')} €/mois · Achat ${apartment.purchasePrice.toLocaleString('fr-FR')} €).\n\nPour vérifier si votre dossier est éligible à la location et/ou à l'achat :\n1. Indiquez-moi votre budget et la surface souhaitée\n2. Envoyez directement ici (trombone 📎) votre feuille de paie et votre dernier avis d'imposition.`;
}

/**
 * Standard French 25-year mortgage monthly payment (3.6% annual nominal rate, 10% down payment assumed).
 */
export function estimateMonthlyMortgage(purchasePrice: number): number {
  const principal = purchasePrice * 0.9;
  const monthlyRate = 0.036 / 12;
  const n = 25 * 12;
  const factor = Math.pow(1 + monthlyRate, n);
  return Math.round((principal * monthlyRate * factor) / (factor - 1));
}

export function estimateMaxAffordablePrice(monthlyNetIncome: number): number {
  const maxMonthlyPayment = monthlyNetIncome * 0.35;
  const monthlyRate = 0.036 / 12;
  const n = 25 * 12;
  const factor = Math.pow(1 + monthlyRate, n);
  const maxPrincipal = (maxMonthlyPayment * (factor - 1)) / (monthlyRate * factor);
  return Math.round(maxPrincipal / 0.9);
}

/**
 * Deterministic French real-estate eligibility evaluation for BOTH renting (louer) and buying (acheter).
 * Requires budget, surface, feuille de paie, and avis d'imposition to issue a final verdict.
 */
export function evaluateRentAndBuyEligibility(
  extracted: ExtractedFields,
  apartment: Apartment,
): RentBuyVerdict {
  const missingItems: ('budget' | 'surface' | 'feuille_de_paie' | 'avis_imposition')[] = [];

  if (extracted.budget === null || !Number.isFinite(extracted.budget) || extracted.budget <= 0) {
    missingItems.push('budget');
  }
  if (extracted.surface === null || !Number.isFinite(extracted.surface) || extracted.surface <= 0) {
    missingItems.push('surface');
  }
  if (!extracted.payslipVerified) {
    missingItems.push('feuille_de_paie');
  }
  if (!extracted.taxNoticeVerified) {
    missingItems.push('avis_imposition');
  }

  const estimatedMonthlyMortgage = estimateMonthlyMortgage(apartment.purchasePrice);

  if (missingItems.length > 0) {
    return {
      ready: false,
      missingItems,
      rentEligible: false,
      buyEligible: false,
      overallStatus: 'en_cours',
      rentReason: 'En attente des pièces justificatives et critères.',
      buyReason: 'En attente des pièces justificatives et critères.',
      estimatedMonthlyMortgage,
      maxAffordablePurchasePrice: 0,
      summaryReason: `Éléments restants à fournir sur WhatsApp : ${missingItems.join(', ')}.`,
    };
  }

  // Derive verified monthly net income from payslip & avis d'imposition
  const fromPayslip =
    extracted.monthlyIncome && extracted.monthlyIncome > 0 ? extracted.monthlyIncome : 0;
  const fromTax =
    extracted.annualTaxIncome && extracted.annualTaxIncome > 0
      ? Math.round(extracted.annualTaxIncome / 12)
      : 0;

  // Conservative verified income when both are extracted
  const verifiedMonthlyIncome =
    fromPayslip > 0 && fromTax > 0
      ? Math.round((fromPayslip + fromTax) / 2)
      : Math.max(fromPayslip, fromTax);

  const budget = extracted.budget as number;
  const surface = extracted.surface as number;

  // Check if budget was expressed as monthly (< 15 000 €) or purchase price (>= 15 000 €)
  const monthlyBudgetForRent = budget < 15000 ? budget : Math.round(budget / 250);
  const purchaseBudget = budget >= 15000 ? budget : 0;

  // 1. Rental Eligibility (Louer):
  // - Verified income >= 3x monthly rent (or >= 2.5x with guarantor)
  // - Stated monthly budget covers rent (within 5% tolerance) if they expressed a monthly budget
  // - Surface match (apartment surface >= 75% of requested surface)
  const requiredRentIncome = apartment.rent * 3;
  const incomeCoversRent =
    verifiedMonthlyIncome >= requiredRentIncome ||
    (Boolean(extracted.hasGuarantor) && verifiedMonthlyIncome >= apartment.rent * 2.4);
  const budgetCoversRent = budget >= 15000 || monthlyBudgetForRent >= Math.round(apartment.rent * 0.95);
  const surfaceCompatible = apartment.surface >= Math.round(surface * 0.75);

  const rentIssues: string[] = [];
  if (!incomeCoversRent) {
    rentIssues.push(
      `revenus nets vérifiés (${verifiedMonthlyIncome.toLocaleString('fr-FR')} €/mois) inférieurs à 3× le loyer (${requiredRentIncome.toLocaleString('fr-FR')} € requis)`,
    );
  }
  if (!budgetCoversRent) {
    rentIssues.push(
      `budget mensuel déclaré (${monthlyBudgetForRent.toLocaleString('fr-FR')} €) inférieur au loyer (${apartment.rent.toLocaleString('fr-FR')} €)`,
    );
  }
  if (!surfaceCompatible) {
    rentIssues.push(
      `surface souhaitée (${surface} m²) supérieure à celle du logement (${apartment.surface} m²)`,
    );
  }
  const rentEligible = rentIssues.length === 0;
  const rentReason = rentEligible
    ? `Éligible à la location : revenus vérifiés (${verifiedMonthlyIncome.toLocaleString('fr-FR')} €/mois ≥ 3× le loyer de ${apartment.rent.toLocaleString('fr-FR')} €).`
    : `Non éligible à la location : ${rentIssues.join(' ; ')}.`;

  // 2. Purchase Eligibility (Acheter - HCSF 35% max debt-to-income ratio):
  const maxMonthlyMortgageCapacity = Math.round(verifiedMonthlyIncome * 0.35);
  const maxAffordablePurchasePrice = estimateMaxAffordablePrice(verifiedMonthlyIncome);
  const incomeCoversMortgage = maxMonthlyMortgageCapacity >= estimatedMonthlyMortgage;
  const purchaseBudgetCompatible =
    purchaseBudget === 0 || purchaseBudget >= Math.round(apartment.purchasePrice * 0.95);

  const buyIssues: string[] = [];
  if (!incomeCoversMortgage) {
    buyIssues.push(
      `capacité d'emprunt mensuelle à 35% (${maxMonthlyMortgageCapacity.toLocaleString('fr-FR')} €/mois) inférieure à la mensualité estimée (${estimatedMonthlyMortgage.toLocaleString('fr-FR')} €/mois sur 25 ans, budget max estimé ${maxAffordablePurchasePrice.toLocaleString('fr-FR')} €)`,
    );
  }
  if (!purchaseBudgetCompatible) {
    buyIssues.push(
      `budget d'achat déclaré (${purchaseBudget.toLocaleString('fr-FR')} €) inférieur au prix du bien (${apartment.purchasePrice.toLocaleString('fr-FR')} €)`,
    );
  }
  if (!surfaceCompatible) {
    buyIssues.push(`surface du bien (${apartment.surface} m²) inférieure à votre souhait (${surface} m²)`);
  }

  const buyEligible = buyIssues.length === 0;
  const buyReason = buyEligible
    ? `Éligible à l'achat : capacité mensuelle (${maxMonthlyMortgageCapacity.toLocaleString('fr-FR')} €/mois) couvre la mensualité estimée (${estimatedMonthlyMortgage.toLocaleString('fr-FR')} €/mois pour ${apartment.purchasePrice.toLocaleString('fr-FR')} €).`
    : `Non éligible à l'achat : ${buyIssues.join(' ; ')}.`;

  const overallStatus = rentEligible || buyEligible ? 'eligible' : 'non_eligible';
  let summaryReason = '';
  if (rentEligible && buyEligible) {
    summaryReason = `Éligible pour LOUER et ACHETER ce logement (${apartment.title}).`;
  } else if (rentEligible) {
    summaryReason = `Éligible pour LOUER ce logement, mais non éligible à l'achat (${buyIssues[0]}).`;
  } else if (buyEligible) {
    summaryReason = `Éligible pour ACHETER ce logement, mais non éligible à la location (${rentIssues[0]}).`;
  } else {
    summaryReason = `Non éligible à la location ni à l'achat sur ce bien (${rentIssues[0] || buyIssues[0]}).`;
  }

  return {
    ready: true,
    missingItems: [],
    rentEligible,
    buyEligible,
    overallStatus,
    rentReason,
    buyReason,
    estimatedMonthlyMortgage,
    maxAffordablePurchasePrice,
    summaryReason,
  };
}

export function buildSmsConfirmationText(
  verdict: RentBuyVerdict,
  prospectName: string,
  apartment: Apartment,
): string {
  const nom = (prospectName || 'Madame, Monsieur').slice(0, 50);
  if (verdict.rentEligible && verdict.buyEligible) {
    return `[${AGENCY_NAME}] Bonjour ${nom}, vos justificatifs (feuille de paie + avis d'imposition) sont validés : votre dossier est ÉLIGIBLE pour LOUER (${apartment.rent} €/mois) et ACHETER (${apartment.purchasePrice.toLocaleString('fr-FR')} €) le bien "${apartment.title}".`;
  }
  if (verdict.rentEligible) {
    return `[${AGENCY_NAME}] Bonjour ${nom}, vos justificatifs sont validés : votre dossier est ÉLIGIBLE pour LOUER "${apartment.title}" (${apartment.rent} €/mois), mais non éligible à l'achat pour ce prix. Un conseiller vous recontacte.`;
  }
  if (verdict.buyEligible) {
    return `[${AGENCY_NAME}] Bonjour ${nom}, vos justificatifs sont validés : votre dossier est ÉLIGIBLE pour ACHETER "${apartment.title}" (${apartment.purchasePrice.toLocaleString('fr-FR')} €). Un conseiller vous recontacte.`;
  }
  return `[${AGENCY_NAME}] Bonjour ${nom}, après analyse de votre feuille de paie et avis d'imposition, votre dossier n'est pas éligible pour louer ou acheter "${apartment.title}".`;
}

export function normalizeFrenchPhone(raw: string): string {
  const cleaned = raw.replace(/[^\d+]/g, '');
  if (cleaned.startsWith('00')) {
    return '+' + cleaned.slice(2);
  }
  if (cleaned.startsWith('0') && cleaned.length === 10) {
    return '+33' + cleaned.slice(1);
  }
  if (!cleaned.startsWith('+') && cleaned.length >= 9) {
    return '+' + cleaned;
  }
  return cleaned;
}

export function isValidPhone(phone: string): boolean {
  return /^\+[1-9]\d{7,14}$/.test(normalizeFrenchPhone(phone));
}
