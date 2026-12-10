import React, { useState } from 'react';
import { Check, Copy, Terminal, X } from 'lucide-react';
import type { ServerConfigStatus } from '../types/rental';

interface Props {
  configStatus: ServerConfigStatus | null;
  onClose: () => void;
}

export function WebhookModal({ configStatus, onClose }: Props) {
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testOutput, setTestOutput] = useState<string | null>(null);

  const webhookUrl =
    configStatus?.webhookUrl || `${window.location.origin}/api/webhook/whatsapp`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(webhookUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Clipboard blocked in iframe
    }
  };

  const runLiveTest = async () => {
    setTesting(true);
    setTestOutput(null);
    try {
      const formBody = new URLSearchParams({
        From: 'whatsapp:+33699887766',
        ProfileName: 'Test WhatsApp',
        Body: 'Bonjour, je cherche 48 m2 pour un budget de 1700 euros par mois.',
      });
      const res = await fetch('/api/webhook/whatsapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody.toString(),
      });
      const text = await res.text();
      setTestOutput(`HTTP ${res.status}\n${text}`);
    } catch (err) {
      setTestOutput(err instanceof Error ? err.message : 'Erreur réseau');
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-xl w-full overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 className="text-base font-semibold text-slate-900">
            Connexion WhatsApp Business &amp; SMS Twilio
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5 text-sm">
          <div>
            <div className="text-xs font-medium text-slate-700 mb-1.5">
              URL du Webhook WhatsApp (textes + pièces jointes PDF/images)
            </div>
            <div className="flex items-center gap-2">
              <code className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 overflow-x-auto">
                {webhookUrl}
              </code>
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedUrl ? 'Copié' : 'Copier'}
              </button>
            </div>
          </div>

          <div className="space-y-2 text-xs text-slate-600 leading-relaxed border-t border-slate-100 pt-4">
            <p>
              <strong className="text-slate-900">WhatsApp Twilio :</strong> Collez cette URL dans
              Sandbox WhatsApp (<code className="font-mono">When a message comes in</code>). Les
              photos et PDF de feuilles de paie / avis d&apos;imposition envoyés via WhatsApp sont
              analysés automatiquement.
            </p>
            <p>
              <strong className="text-slate-900">Confirmation SMS :</strong>{' '}
              {configStatus?.twilioConfigured
                ? 'Twilio SMS est actif sur ce serveur.'
                : 'Mode simulation actif. Définissez TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN et TWILIO_SMS_FROM dans les secrets pour envoyer des SMS réels.'}
            </p>
          </div>

          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              disabled={testing}
              onClick={() => void runLiveTest()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Terminal className="w-3.5 h-3.5" />
              {testing ? 'Test en cours…' : 'Tester le webhook'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
            >
              Fermer
            </button>
          </div>

          {testOutput && (
            <pre className="p-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-800 overflow-x-auto whitespace-pre-wrap">
              {testOutput}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}
