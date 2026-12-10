/**
 * Generates realistic French payslip (Bulletin de Paie) and tax notice (Avis d'Imposition)
 * PNG documents on an offscreen HTML5 Canvas so users can test real Gemini multimodal OCR
 * directly inside WhatsApp without needing personal PDF/JPG files on hand.
 */

export interface SampleDocSpec {
  id: string;
  label: string;
  fileName: string;
  kind: 'feuille_de_paie' | 'avis_imposition';
  profile: 'solide' | 'location_seule' | 'insuffisant';
}

export const SAMPLE_DOC_SPECS: SampleDocSpec[] = [
  {
    id: 'payslip_solide',
    label: 'Feuille de paie (6 400 € net · CDI)',
    fileName: 'Bulletin_Paie_Camille_Laurent_Nov2026.png',
    kind: 'feuille_de_paie',
    profile: 'solide',
  },
  {
    id: 'tax_solide',
    label: "Avis d'imposition (76 800 €/an)",
    fileName: 'Avis_Imposition_2026_Camille_Laurent.png',
    kind: 'avis_imposition',
    profile: 'solide',
  },
  {
    id: 'payslip_loc',
    label: 'Feuille de paie (3 800 € net · CDI)',
    fileName: 'Bulletin_Paie_Thomas_Dupont_Nov2026.png',
    kind: 'feuille_de_paie',
    profile: 'location_seule',
  },
  {
    id: 'tax_loc',
    label: "Avis d'imposition (45 600 €/an)",
    fileName: 'Avis_Imposition_2026_Thomas_Dupont.png',
    kind: 'avis_imposition',
    profile: 'location_seule',
  },
  {
    id: 'payslip_low',
    label: 'Feuille de paie (1 650 € net · CDD)',
    fileName: 'Bulletin_Paie_Lucas_Moreau_Nov2026.png',
    kind: 'feuille_de_paie',
    profile: 'insuffisant',
  },
  {
    id: 'tax_low',
    label: "Avis d'imposition (19 800 €/an)",
    fileName: 'Avis_Imposition_2026_Lucas_Moreau.png',
    kind: 'avis_imposition',
    profile: 'insuffisant',
  },
];

export function generateSampleDocumentDataUrl(spec: SampleDocSpec): {
  dataUrl: string;
  base64: string;
  mimeType: string;
  sizeBytes: number;
} {
  const canvas = document.createElement('canvas');
  canvas.width = 840;
  canvas.height = 1080;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D indisponible');
  }

  // Crisp paper background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle paper border
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2;
  ctx.strokeRect(28, 28, canvas.width - 56, canvas.height - 56);

  const profileData =
    spec.profile === 'solide'
      ? {
          name: 'MME CAMILLE LAURENT',
          role: 'Directrice Produit · CDI',
          employer: 'SOLARIS TECH SAS — 42 Rue La Boétie, 75008 PARIS',
          brut: '8 310,00 €',
          net: '6 400,00 €',
          rfr: '76 800 €',
          parts: '1,00',
        }
      : spec.profile === 'location_seule'
        ? {
            name: 'M. THOMAS DUPONT',
            role: 'Ingénieur Études · CDI',
            employer: 'ATELIER NUMÉRIQUE SA — 18 Rue de Turenne, 75004 PARIS',
            brut: '4 920,00 €',
            net: '3 800,00 €',
            rfr: '45 600 €',
            parts: '1,00',
          }
        : {
            name: 'M. LUCAS MOREAU',
            role: 'Assistant Administratif · CDD',
            employer: 'BUREAU SERVICES SARL — 10 Rue Oberkampf, 75011 PARIS',
            brut: '2 115,00 €',
            net: '1 650,00 €',
            rfr: '19 800 €',
            parts: '1,00',
          };

  if (spec.kind === 'feuille_de_paie') {
    // Header bar
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(56, 56, 728, 86);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 28px sans-serif';
    ctx.fillText('BULLETIN DE PAIE', 80, 108);
    ctx.font = '16px monospace';
    ctx.fillText('PÉRIODE : NOVEMBRE 2026', 540, 106);

    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText('EMPLOYEUR', 64, 195);
    ctx.font = '16px sans-serif';
    ctx.fillStyle = '#334155';
    ctx.fillText(profileData.employer, 64, 224);
    ctx.fillText('SIRET : 842 910 331 00024 · APE 6201Z', 64, 250);

    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText('SALARIÉ(E)', 64, 315);
    ctx.font = 'bold 20px sans-serif';
    ctx.fillText(profileData.name, 64, 348);
    ctx.font = '16px sans-serif';
    ctx.fillStyle = '#334155';
    ctx.fillText(`Emploi / Contrat : ${profileData.role}`, 64, 376);
    ctx.fillText('Date d’entrée : 04/09/2022 · Temps plein (151,67 h)', 64, 404);

    // Table divider
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(64, 450);
    ctx.lineTo(776, 450);
    ctx.stroke();

    const rows = [
      ['Salaire de base (151,67 h)', profileData.brut],
      ['Total Brut Mensuel', profileData.brut],
      ['Cotisations sociales salariales (Santé, Retraite, CSG)', '- 23,0 %'],
      ['Net social mensuel', profileData.net],
    ];

    ctx.font = '17px monospace';
    rows.forEach(([label, val], idx) => {
      const y = 495 + idx * 54;
      ctx.fillStyle = '#1E293B';
      ctx.fillText(label, 72, y);
      ctx.fillStyle = '#0F172A';
      ctx.fillText(val, 620, y);
      ctx.strokeStyle = '#E2E8F0';
      ctx.beginPath();
      ctx.moveTo(64, y + 18);
      ctx.lineTo(776, y + 18);
      ctx.stroke();
    });

    // Net à payer box
    ctx.fillStyle = '#F0FDF4';
    ctx.fillRect(64, 760, 712, 110);
    ctx.strokeStyle = '#15803D';
    ctx.lineWidth = 2;
    ctx.strokeRect(64, 760, 712, 110);

    ctx.fillStyle = '#166534';
    ctx.font = 'bold 20px sans-serif';
    ctx.fillText('NET À PAYER AVANT IMPÔT SUR LE REVENU', 88, 808);
    ctx.font = 'bold 34px monospace';
    ctx.fillText(profileData.net, 520, 845);

    ctx.fillStyle = '#64748B';
    ctx.font = '14px sans-serif';
    ctx.fillText('Document de démonstration généré pour test de qualification immobilière.', 64, 980);
  } else {
    // Avis d'imposition
    ctx.fillStyle = '#1E3A8A';
    ctx.fillRect(56, 56, 728, 92);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 24px sans-serif';
    ctx.fillText('DIRECTION GÉNÉRALE DES FINANCES PUBLIQUES', 80, 96);
    ctx.font = '18px sans-serif';
    ctx.fillText("AVIS D'IMPÔT SUR LES REVENUS 2025 (ÉTABLI EN 2026)", 80, 128);

    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText('CONTRIBUABLE', 64, 210);
    ctx.font = 'bold 22px sans-serif';
    ctx.fillText(profileData.name, 64, 244);
    ctx.font = '16px sans-serif';
    ctx.fillStyle = '#334155';
    ctx.fillText('Numéro fiscal : 26 48 910 384 112', 64, 274);
    ctx.fillText('Situation : Célibataire · Nombre de parts : ' + profileData.parts, 64, 302);
    ctx.fillText('Centre des Finances Publiques : SIP Paris', 64, 330);

    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(64, 375);
    ctx.lineTo(776, 375);
    ctx.stroke();

    const taxRows = [
      ['Salaires et traitements déclarés', profileData.rfr],
      ['Revenu brut global', profileData.rfr],
      ['Revenu imposable', profileData.rfr],
      ['Nombre de parts fiscales', profileData.parts],
    ];

    ctx.font = '17px monospace';
    taxRows.forEach(([label, val], idx) => {
      const y = 430 + idx * 58;
      ctx.fillStyle = '#1E293B';
      ctx.fillText(label, 72, y);
      ctx.fillStyle = '#0F172A';
      ctx.fillText(val, 610, y);
      ctx.strokeStyle = '#E2E8F0';
      ctx.beginPath();
      ctx.moveTo(64, y + 20);
      ctx.lineTo(776, y + 20);
      ctx.stroke();
    });

    // Highlighted Revenu Fiscal de Référence box
    ctx.fillStyle = '#EFF6FF';
    ctx.fillRect(64, 710, 712, 120);
    ctx.strokeStyle = '#1D4ED8';
    ctx.lineWidth = 2;
    ctx.strokeRect(64, 710, 712, 120);

    ctx.fillStyle = '#1E3A8A';
    ctx.font = 'bold 20px sans-serif';
    ctx.fillText('REVENU FISCAL DE RÉFÉRENCE (ANNUEL)', 88, 758);
    ctx.font = 'bold 36px monospace';
    ctx.fillText(profileData.rfr, 540, 804);

    ctx.fillStyle = '#64748B';
    ctx.font = '14px sans-serif';
    ctx.fillText('Document de démonstration généré pour test de qualification immobilière.', 64, 980);
  }

  const dataUrl = canvas.toDataURL('image/png');
  const base64 = dataUrl.split(',')[1] || '';
  const sizeBytes = Math.round((base64.length * 3) / 4);
  return {
    dataUrl,
    base64,
    mimeType: 'image/png',
    sizeBytes,
  };
}
