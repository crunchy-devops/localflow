import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCheck,
  CheckCircle2,
  Cloud,
  FileText,
  LogOut,
  Menu,
  Paperclip,
  Phone,
  Plus,
  RotateCcw,
  Send,
  Smartphone,
  Upload,
  Webhook,
  X,
  XCircle,
} from 'lucide-react';
import {
  ADVISOR_AVATAR_URL,
  AGENCY_NAME,
  PORTFOLIO_APARTMENTS,
  isValidPhone,
  normalizeFrenchPhone,
} from '../lib/eligibility';
import {
  SAMPLE_DOC_SPECS,
  generateSampleDocumentDataUrl,
  type SampleDocSpec,
} from '../lib/sampleDocuments';
import type {
  Apartment,
  WhatsAppConversation,
} from '../types/rental';

interface PendingFile {
  fileName: string;
  mimeType: string;
  base64: string;
  sizeBytes: number;
  previewUrl?: string;
}

interface Props {
  conversations: WhatsAppConversation[];
  activeConversation: WhatsAppConversation;
  userEmail: string | null;
  onSignInGoogle: () => Promise<void>;
  onSignOutGoogle: () => Promise<void>;
  onSelectConversation: (id: string) => void;
  onNewConversation: (apartmentId?: string) => void;
  onChangeApartment: (apartmentId: string) => void;
  onChangePhone: (phone: string) => void;
  onSendTurn: (text: string, attachment?: PendingFile | null) => Promise<void>;
  onOpenWebhookModal: () => void;
  smsBanner: {
    phone: string;
    message: string;
    deliveryMode: 'twilio' | 'simulation';
  } | null;
  onDismissSmsBanner: () => void;
}

const ACCEPTED_MIME = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

function ApartmentMiniThumb({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div className="w-10 h-10 rounded-lg bg-slate-200 flex items-center justify-center text-[10px] font-medium text-slate-600 shrink-0">
        Bien
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="w-10 h-10 rounded-lg object-cover shrink-0 border border-slate-200"
    />
  );
}

function verdictLabel(conv: WhatsAppConversation): { text: string; color: string } {
  if (!conv.verdict.ready) {
    const count =
      (conv.extracted.payslipVerified ? 1 : 0) + (conv.extracted.taxNoticeVerified ? 1 : 0);
    return { text: `Pièces ${count}/2`, color: 'text-amber-700' };
  }
  if (conv.verdict.rentEligible && conv.verdict.buyEligible) {
    return { text: 'Éligible location & achat', color: 'text-emerald-700' };
  }
  if (conv.verdict.rentEligible) {
    return { text: 'Éligible location', color: 'text-emerald-700' };
  }
  if (conv.verdict.buyEligible) {
    return { text: 'Éligible achat', color: 'text-emerald-700' };
  }
  return { text: 'Non éligible', color: 'text-red-600' };
}

export function WhatsAppWorkspace({
  conversations,
  activeConversation,
  userEmail,
  onSignInGoogle,
  onSignOutGoogle,
  onSelectConversation,
  onNewConversation,
  onChangeApartment,
  onChangePhone,
  onSendTurn,
  onOpenWebhookModal,
  smsBanner,
  onDismissSmsBanner,
}: Props) {
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [pendingFile, setPendingFile] = useState<PendingFile | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const activeApartment: Apartment =
    PORTFOLIO_APARTMENTS.find((a) => a.id === activeConversation.apartmentId) ||
    PORTFOLIO_APARTMENTS[1];

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [activeConversation.messages.length, sending, activeConversation.id]);

  const readFileAsAttachment = (file: File): Promise<PendingFile> => {
    return new Promise((resolve, reject) => {
      if (!ACCEPTED_MIME.has(file.type)) {
        reject(new Error('Format non supporté. Joignez un PDF, PNG, JPG ou WEBP.'));
        return;
      }
      if (file.size > 6 * 1024 * 1024) {
        reject(new Error('Le fichier dépasse 6 Mo.'));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const base64 = result.split(',')[1] || '';
        resolve({
          fileName: file.name,
          mimeType: file.type,
          base64,
          sizeBytes: file.size,
          previewUrl: file.type.startsWith('image/') ? result : undefined,
        });
      };
      reader.onerror = () => reject(new Error('Impossible de lire le fichier sélectionné.'));
      reader.readAsDataURL(file);
    });
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAttachMenuOpen(false);
    setErrorMsg(null);
    try {
      const att = await readFileAsAttachment(file);
      await dispatchTurn(inputText.trim(), att);
      setInputText('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur lors du chargement du fichier.');
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (!file || sending) return;
    setErrorMsg(null);
    try {
      const att = await readFileAsAttachment(file);
      await dispatchTurn(inputText.trim(), att);
      setInputText('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur lors du dépôt du fichier.');
    }
  };

  const handleAttachSampleDoc = async (spec: SampleDocSpec) => {
    setAttachMenuOpen(false);
    setErrorMsg(null);
    try {
      const generated = generateSampleDocumentDataUrl(spec);
      const att: PendingFile = {
        fileName: spec.fileName,
        mimeType: generated.mimeType,
        base64: generated.base64,
        sizeBytes: generated.sizeBytes,
        previewUrl: generated.dataUrl,
      };
      const caption =
        spec.kind === 'feuille_de_paie'
          ? 'Voici ma feuille de paie.'
          : "Voici mon dernier avis d'imposition.";
      await dispatchTurn(caption, att);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Impossible de générer le document.');
    }
  };

  const dispatchTurn = async (text: string, attachment?: PendingFile | null) => {
    if (sending) return;
    if (!text && !attachment) return;
    if (!isValidPhone(activeConversation.phone)) {
      setErrorMsg('Renseignez un numéro valide dans l’en-tête pour le SMS (ex: +33612345678).');
      return;
    }
    setSending(true);
    setErrorMsg(null);
    setPendingFile(null);
    try {
      await onSendTurn(text, attachment ?? null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "L'agent WhatsApp n'a pas pu répondre.",
      );
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = inputText.trim();
    if (!text && !pendingFile) return;
    const fileToSend = pendingFile;
    setInputText('');
    await dispatchTurn(text, fileToSend);
  };

  const ext = activeConversation.extracted;

  return (
    <div className="h-screen w-screen overflow-hidden bg-[#EAE6DF] flex flex-col">
      {/* Subtle floating SMS confirmation banner (appears briefly when verdict triggers SMS) */}
      {smsBanner && (
        <div className="fixed top-4 right-4 z-50 max-w-sm w-full bg-slate-900 text-slate-100 rounded-xl shadow-lg border border-slate-700 p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-400">
              <Smartphone className="w-4 h-4 shrink-0" />
              <span>
                SMS envoyé · {smsBanner.deliveryMode === 'twilio' ? 'Twilio' : 'Simulation'}
              </span>
            </div>
            <button
              type="button"
              onClick={onDismissSmsBanner}
              aria-label="Fermer la notification SMS"
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-400">
            Destinataire : {smsBanner.phone}
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-100">{smsBanner.message}</p>
        </div>
      )}

      {/* Full-viewport WhatsApp Web 2-pane frame */}
      <div className="flex-1 flex min-h-0 max-w-[1600px] w-full mx-auto bg-white shadow-sm border-x border-slate-200/80 overflow-hidden">
        {/* Left Pane: WhatsApp Conversations & Property Switcher */}
        <aside
          className={`${
            mobileSidebarOpen ? 'fixed inset-0 z-40 flex' : 'hidden'
          } lg:static lg:flex w-full lg:w-[360px] shrink-0 bg-white border-r border-slate-200 flex-col`}
        >
          {/* WhatsApp Web Left Header */}
          <div className="h-16 px-4 bg-[#F0F2F5] border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              {avatarFailed ? (
                <div className="w-9 h-9 rounded-full bg-[#008069] text-white flex items-center justify-center text-xs font-semibold shrink-0">
                  LF
                </div>
              ) : (
                <img
                  src={ADVISOR_AVATAR_URL}
                  alt="Claire — LocaFlow"
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarFailed(true)}
                  className="w-9 h-9 rounded-full object-cover shrink-0 border border-slate-200"
                />
              )}
              <span className="text-base font-bold tracking-tight text-slate-900 font-[var(--font-display)] truncate">
                LocaFlow
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onOpenWebhookModal}
                title="Configurer Webhook WhatsApp / Twilio"
                className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer"
              >
                <Webhook className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  onNewConversation(activeApartment.id);
                  setMobileSidebarOpen(false);
                }}
                title="Nouvelle conversation WhatsApp"
                className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setMobileSidebarOpen(false)}
                aria-label="Fermer la liste"
                className="lg:hidden p-2 text-slate-600 hover:text-slate-900 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Target Apartment Selector (Rent + Purchase Price) */}
          <div className="p-3.5 border-b border-slate-200 bg-white">
            <div className="text-xs font-medium text-slate-500 mb-2">
              Logement ciblé dans WhatsApp
            </div>
            <div className="space-y-2">
              {PORTFOLIO_APARTMENTS.map((apt) => {
                const selected = apt.id === activeApartment.id;
                return (
                  <button
                    key={apt.id}
                    type="button"
                    onClick={() => onChangeApartment(apt.id)}
                    className={`w-full text-left p-2 rounded-lg border transition-colors flex items-center gap-2.5 cursor-pointer ${
                      selected
                        ? 'border-[#008069] bg-emerald-50/40'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <ApartmentMiniThumb src={apt.imageUrl} alt={apt.title} />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-slate-900 truncate">
                        {apt.title}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-600 mt-0.5 truncate">
                        {apt.surface} m² · Louer {apt.rent.toLocaleString('fr-FR')} € · Acheter{' '}
                        {Math.round(apt.purchasePrice / 1000)} k€
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* WhatsApp Conversations List */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {conversations.map((conv) => {
              const isSelected = conv.id === activeConversation.id;
              const lastMsg = conv.messages[conv.messages.length - 1];
              const statusMeta = verdictLabel(conv);
              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => {
                    onSelectConversation(conv.id);
                    setMobileSidebarOpen(false);
                  }}
                  className={`w-full text-left px-4 py-3.5 transition-colors flex items-start justify-between gap-3 cursor-pointer ${
                    isSelected ? 'bg-[#F0F2F5]' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900 truncate">
                        {conv.extracted.prospectName || conv.phone}
                      </span>
                      <span className={`text-[11px] font-medium shrink-0 ${statusMeta.color}`}>
                        {statusMeta.text}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500 truncate">
                      {lastMsg?.text || 'Conversation prête'}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Optional Cloud Sync Footer */}
          <div className="px-4 py-3 bg-[#F0F2F5] border-t border-slate-200 flex items-center justify-between gap-2 text-xs">
            {userEmail ? (
              <>
                <span className="text-slate-600 truncate inline-flex items-center gap-1.5">
                  <Cloud className="w-3.5 h-3.5 text-[#008069] shrink-0" />
                  <span className="truncate">{userEmail}</span>
                </span>
                <button
                  type="button"
                  onClick={() => void onSignOutGoogle()}
                  className="text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Quitter
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => void onSignInGoogle()}
                className="w-full text-left text-slate-600 hover:text-slate-900 inline-flex items-center gap-2 cursor-pointer"
              >
                <Cloud className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>Synchroniser les dossiers (Connexion Google)</span>
              </button>
            )}
          </div>
        </aside>

        {/* Right Pane: 100% WhatsApp Chat Canvas */}
        <main
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => void handleDrop(e)}
          className="flex-1 flex flex-col min-w-0 relative"
        >
          {/* Drag-and-drop overlay */}
          {dragActive && (
            <div className="absolute inset-0 z-30 bg-[#008069]/15 backdrop-blur-[1px] border-2 border-dashed border-[#008069] m-3 rounded-xl flex flex-col items-center justify-center pointer-events-none">
              <Upload className="w-9 h-9 text-[#008069] mb-2" />
              <p className="text-sm font-semibold text-slate-900">
                Déposez votre feuille de paie ou avis d&apos;imposition ici
              </p>
              <p className="text-xs text-slate-600 mt-1">PDF, PNG, JPG ou WEBP (max 6 Mo)</p>
            </div>
          )}

          {/* WhatsApp Chat Header */}
          <header className="h-16 px-4 sm:px-6 bg-[#F0F2F5] border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileSidebarOpen(true)}
                aria-label="Afficher les discussions"
                className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-lg"
              >
                <Menu className="w-5 h-5" />
              </button>
              {avatarFailed ? (
                <div className="w-10 h-10 rounded-full bg-[#008069] text-white flex items-center justify-center text-sm font-semibold shrink-0">
                  CL
                </div>
              ) : (
                <img
                  src={ADVISOR_AVATAR_URL}
                  alt="Claire — Agent WhatsApp"
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarFailed(true)}
                  className="w-10 h-10 rounded-full object-cover shrink-0 border border-slate-200"
                />
              )}
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900 truncate">
                  Claire · {AGENCY_NAME}
                </div>
                <div className="text-xs text-slate-500 font-mono tabular-nums truncate">
                  {activeApartment.title} · {activeApartment.rent.toLocaleString('fr-FR')} €/mois ou{' '}
                  {activeApartment.purchasePrice.toLocaleString('fr-FR')} €
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <div className="hidden sm:flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
                <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <input
                  type="tel"
                  value={activeConversation.phone}
                  onChange={(e) => onChangePhone(e.target.value)}
                  aria-label="Numéro WhatsApp / SMS du candidat"
                  className="text-xs font-mono tabular-nums text-slate-800 w-32 focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => onNewConversation(activeApartment.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Nouveau dossier
              </button>
            </div>
          </header>

          {/* Compact 1-Line WhatsApp Progress Bar (unboxed text metadata, zero pills) */}
          <div className="px-4 sm:px-6 py-2 bg-white border-b border-slate-200 flex items-center justify-between gap-4 text-xs overflow-x-auto shrink-0">
            <div className="flex items-center gap-3 text-slate-600 whitespace-nowrap shrink-0">
              <span className={ext.budget ? 'text-emerald-700 font-medium' : 'text-slate-400'}>
                {ext.budget ? `Budget ${ext.budget.toLocaleString('fr-FR')} €` : 'Budget ?'}
              </span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span className={ext.surface ? 'text-emerald-700 font-medium' : 'text-slate-400'}>
                {ext.surface ? `Surface ${ext.surface} m²` : 'Surface ?'}
              </span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span className={ext.payslipVerified ? 'text-emerald-700 font-medium' : 'text-slate-400'}>
                {ext.payslipVerified
                  ? `Feuille de paie ✓${ext.monthlyIncome ? ` (${ext.monthlyIncome.toLocaleString('fr-FR')} €)` : ''}`
                  : 'Feuille de paie attendue'}
              </span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span className={ext.taxNoticeVerified ? 'text-emerald-700 font-medium' : 'text-slate-400'}>
                {ext.taxNoticeVerified
                  ? `Avis d'imposition ✓${ext.annualTaxIncome ? ` (${ext.annualTaxIncome.toLocaleString('fr-FR')} €/an)` : ''}`
                  : "Avis d'imposition attendu"}
              </span>
            </div>

            {activeConversation.verdict.ready && (
              <div className="flex items-center gap-3 whitespace-nowrap shrink-0 font-medium">
                <span
                  className={`inline-flex items-center gap-1 ${
                    activeConversation.verdict.rentEligible ? 'text-emerald-700' : 'text-red-600'
                  }`}
                >
                  {activeConversation.verdict.rentEligible ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5" />
                  )}
                  Louer
                </span>
                <span
                  className={`inline-flex items-center gap-1 ${
                    activeConversation.verdict.buyEligible ? 'text-emerald-700' : 'text-red-600'
                  }`}
                >
                  {activeConversation.verdict.buyEligible ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5" />
                  )}
                  Acheter
                </span>
              </div>
            )}
          </div>

          {/* WhatsApp Chat Thread */}
          <div
            ref={scrollRef}
            className="flex-1 wa-wallpaper px-4 sm:px-8 py-6 overflow-y-auto space-y-3"
          >
            <div className="max-w-3xl mx-auto space-y-3">
              {activeConversation.messages.map((msg) => {
                const isProspect = msg.sender === 'prospect';
                return (
                  <div
                    key={msg.id}
                    className={`flex ${isProspect ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[85%] sm:max-w-[76%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed shadow-xs whitespace-pre-line ${
                        isProspect
                          ? 'bg-[#D9FDD3] text-slate-900 rounded-tr-xs'
                          : 'bg-white text-slate-900 rounded-tl-xs border border-black/5'
                      }`}
                    >
                      {/* Attachment Card Inside WhatsApp Bubble */}
                      {msg.attachment && (
                        <div className="mb-2 overflow-hidden rounded-lg border border-black/10 bg-white/80">
                          {msg.attachment.previewUrl ? (
                            <img
                              src={msg.attachment.previewUrl}
                              alt={msg.attachment.fileName}
                              referrerPolicy="no-referrer"
                              className="max-h-56 w-full object-contain bg-slate-50 border-b border-black/5"
                            />
                          ) : null}
                          <div className="px-3 py-2 flex items-center gap-2.5">
                            <FileText className="w-4 h-4 text-[#008069] shrink-0" />
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-medium text-slate-900 truncate">
                                {msg.attachment.fileName}
                              </div>
                              <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                                {msg.attachment.mimeType === 'application/pdf' ? 'PDF' : 'Image'} ·{' '}
                                {formatFileSize(msg.attachment.sizeBytes)}
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

                      {msg.text && <div>{msg.text}</div>}

                      <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-slate-500 font-mono tabular-nums">
                        <span>{msg.timestamp}</span>
                        {isProspect ? (
                          <CheckCheck className="w-3.5 h-3.5 text-sky-600" />
                        ) : (
                          <Check className="w-3 h-3 text-slate-400" />
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}

              {sending && (
                <div className="flex justify-start">
                  <div className="bg-white border border-black/5 rounded-xl rounded-tl-xs px-4 py-2.5 text-xs text-slate-500">
                    Claire vérifie vos informations et documents…
                  </div>
                </div>
              )}
            </div>
          </div>

          {errorMsg && (
            <div className="px-5 py-2.5 bg-red-50 border-t border-red-200 text-xs text-red-700 flex items-center justify-between gap-3">
              <span>{errorMsg}</span>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                className="text-red-500 hover:text-red-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* WhatsApp Attachment Popover (Real File Upload + Sample Payslip/Tax Notice PNGs) */}
          {attachMenuOpen && (
            <div className="absolute bottom-[72px] left-4 sm:left-6 z-30 w-[340px] max-w-[calc(100%-2rem)] bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900">
                  Joindre une pièce dans WhatsApp
                </span>
                <button
                  type="button"
                  onClick={() => setAttachMenuOpen(false)}
                  className="text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="p-3 border-b border-slate-100">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium text-white bg-[#008069] hover:bg-[#006c59] rounded-lg transition-colors cursor-pointer"
                >
                  <Upload className="w-4 h-4 shrink-0" />
                  <span>Importer un document (PDF, PNG, JPG)</span>
                </button>
              </div>

              <div className="p-3 max-h-64 overflow-y-auto">
                <div className="text-[11px] font-medium text-slate-500 px-1 mb-2">
                  Ou envoyer un justificatif de test (analysé par IA) :
                </div>
                <div className="space-y-1">
                  {SAMPLE_DOC_SPECS.map((spec) => (
                    <button
                      key={spec.id}
                      type="button"
                      disabled={sending}
                      onClick={() => void handleAttachSampleDoc(spec)}
                      className="w-full text-left px-2.5 py-2 text-xs text-slate-700 hover:bg-slate-50 rounded-md flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <FileText className="w-3.5 h-3.5 text-[#008069] shrink-0" />
                      <span className="truncate">{spec.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Hidden native file input */}
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,image/png,image/jpeg,image/webp"
            onChange={(e) => void handleFileInputChange(e)}
            className="hidden"
          />

          {/* WhatsApp Bottom Composer */}
          <form
            onSubmit={handleSubmit}
            className="px-4 sm:px-6 py-3 bg-[#F0F2F5] border-t border-slate-200 flex items-center gap-2.5 shrink-0"
          >
            <button
              type="button"
              disabled={sending}
              onClick={() => setAttachMenuOpen((v) => !v)}
              aria-label="Joindre une feuille de paie ou un avis d'imposition"
              title="Joindre feuille de paie / avis d'imposition"
              className={`p-2.5 rounded-full transition-colors shrink-0 cursor-pointer disabled:opacity-50 ${
                attachMenuOpen
                  ? 'bg-[#008069] text-white'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/80'
              }`}
            >
              <Paperclip className="w-5 h-5" />
            </button>

            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              disabled={sending}
              placeholder="Message WhatsApp (budget, surface) ou cliquez sur 📎 pour envoyer feuille de paie & avis d'imposition..."
              className="flex-1 text-sm px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#008069]"
            />

            <button
              type="submit"
              disabled={sending || (!inputText.trim() && !pendingFile)}
              aria-label="Envoyer sur WhatsApp"
              className="inline-flex items-center justify-center w-10 h-10 text-white bg-[#008069] hover:bg-[#006c59] rounded-full transition-colors shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </main>
      </div>
    </div>
  );
}
