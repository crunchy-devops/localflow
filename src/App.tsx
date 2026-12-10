import React, { useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth, googleProvider } from './lib/firebase';
import { recordSmsLog, syncConversationToFirestore } from './lib/firestoreService';
import {
  INITIAL_EXTRACTED,
  PORTFOLIO_APARTMENTS,
  createWelcomeGreeting,
  evaluateRentAndBuyEligibility,
} from './lib/eligibility';
import { WhatsAppWorkspace } from './components/WhatsAppWorkspace';
import { WebhookModal } from './components/WebhookModal';
import type {
  AgentTurnResponse,
  ServerConfigStatus,
  WhatsAppConversation,
} from './types/rental';

function nowTimeLabel(): string {
  return new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

function makeConvId(): string {
  return `wa_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function createInitialConversation(apartmentId = PORTFOLIO_APARTMENTS[1].id): WhatsAppConversation {
  const apt = PORTFOLIO_APARTMENTS.find((a) => a.id === apartmentId) || PORTFOLIO_APARTMENTS[1];
  return {
    id: makeConvId(),
    phone: '+33612345678',
    apartmentId: apt.id,
    extracted: { ...INITIAL_EXTRACTED },
    verdict: evaluateRentAndBuyEligibility(INITIAL_EXTRACTED, apt),
    messages: [
      {
        id: `msg_welcome_${Date.now()}`,
        sender: 'agent',
        text: createWelcomeGreeting(apt),
        timestamp: nowTimeLabel(),
      },
    ],
    smsSent: false,
    smsStatus: 'non_envoye',
    smsBody: '',
    updatedAt: Date.now(),
  };
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [conversations, setConversations] = useState<WhatsAppConversation[]>(() => [
    createInitialConversation(PORTFOLIO_APARTMENTS[1].id),
  ]);
  const [activeId, setActiveId] = useState<string>(() => conversations[0].id);
  const [configStatus, setConfigStatus] = useState<ServerConfigStatus | null>(null);
  const [webhookModalOpen, setWebhookModalOpen] = useState(false);
  const [smsBanner, setSmsBanner] = useState<{
    phone: string;
    message: string;
    deliveryMode: 'twilio' | 'simulation';
  } | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
    });
    return unsub;
  }, []);

  useEffect(() => {
    fetch('/api/config/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: ServerConfigStatus | null) => {
        if (data) setConfigStatus(data);
      })
      .catch(() => {
        // Ignore config status error
      });
  }, []);

  const activeConversation =
    conversations.find((c) => c.id === activeId) || conversations[0];

  const updateActiveConversation = (
    updater: (prev: WhatsAppConversation) => WhatsAppConversation,
  ) => {
    setConversations((prevList) =>
      prevList.map((c) => (c.id === activeConversation.id ? updater(c) : c)),
    );
  };

  const handleNewConversation = (apartmentId?: string) => {
    const fresh = createInitialConversation(apartmentId || activeConversation.apartmentId);
    setConversations((prev) => [fresh, ...prev]);
    setActiveId(fresh.id);
    setSmsBanner(null);
  };

  const handleChangeApartment = (apartmentId: string) => {
    const apt = PORTFOLIO_APARTMENTS.find((a) => a.id === apartmentId) || PORTFOLIO_APARTMENTS[1];
    updateActiveConversation((prev) => {
      const nextVerdict = evaluateRentAndBuyEligibility(prev.extracted, apt);
      const onlyWelcome = prev.messages.length === 1 && prev.messages[0].sender === 'agent';
      return {
        ...prev,
        apartmentId: apt.id,
        verdict: nextVerdict,
        messages: onlyWelcome
          ? [
              {
                ...prev.messages[0],
                text: createWelcomeGreeting(apt),
              },
            ]
          : prev.messages,
        updatedAt: Date.now(),
      };
    });
  };

  const handleChangePhone = (phone: string) => {
    updateActiveConversation((prev) => ({ ...prev, phone }));
  };

  const handleSendTurn = async (
    text: string,
    attachment?: {
      fileName: string;
      mimeType: string;
      base64: string;
      sizeBytes: number;
      previewUrl?: string;
    } | null,
  ) => {
    const targetConv = activeConversation;
    const targetApt =
      PORTFOLIO_APARTMENTS.find((a) => a.id === targetConv.apartmentId) || PORTFOLIO_APARTMENTS[1];

    const prospectMessageId = `msg_p_${Date.now()}`;
    const prospectMsg = {
      id: prospectMessageId,
      sender: 'prospect' as const,
      text: text || '',
      timestamp: nowTimeLabel(),
      attachment: attachment
        ? {
            fileName: attachment.fileName,
            mimeType: attachment.mimeType,
            sizeBytes: attachment.sizeBytes,
            previewUrl: attachment.previewUrl,
          }
        : undefined,
    };

    // Append prospect message immediately to WhatsApp thread
    setConversations((prevList) =>
      prevList.map((c) =>
        c.id === targetConv.id
          ? { ...c, messages: [...c.messages, prospectMsg], updatedAt: Date.now() }
          : c,
      ),
    );

    const historyForApi = targetConv.messages.map((m) => ({
      sender: m.sender,
      text:
        m.text ||
        (m.attachment ? `[Document joint : ${m.attachment.fileName}]` : ''),
    }));

    const res = await fetch('/api/agent/message', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        history: historyForApi,
        message: text,
        phone: targetConv.phone,
        apartment: targetApt,
        currentExtracted: targetConv.extracted,
        alreadySentSms: targetConv.smsSent,
        attachment: attachment
          ? {
              fileName: attachment.fileName,
              mimeType: attachment.mimeType,
              base64: attachment.base64,
            }
          : null,
      }),
    });

    const data = (await res.json()) as AgentTurnResponse & { error?: string };
    if (!res.ok) {
      throw new Error(data.error || `Erreur serveur HTTP ${res.status}`);
    }

    const agentMsg = {
      id: `msg_a_${Date.now()}`,
      sender: 'agent' as const,
      text: data.reply,
      timestamp: nowTimeLabel(),
    };

    const smsTriggered = Boolean(data.smsDispatch?.triggered);
    const updatedConv: WhatsAppConversation = {
      ...targetConv,
      extracted: data.extracted,
      verdict: data.verdict,
      messages: [...targetConv.messages, prospectMsg, agentMsg],
      smsSent: smsTriggered ? data.smsDispatch!.status !== 'erreur' : targetConv.smsSent,
      smsStatus: smsTriggered ? data.smsDispatch!.status : targetConv.smsStatus,
      smsBody: smsTriggered ? data.smsDispatch!.message : targetConv.smsBody,
      smsDeliveryMode: smsTriggered ? data.smsDispatch!.deliveryMode : targetConv.smsDeliveryMode,
      smsProviderSid: smsTriggered ? data.smsDispatch!.providerSid : targetConv.smsProviderSid,
      updatedAt: Date.now(),
    };

    setConversations((prevList) =>
      prevList.map((c) => (c.id === targetConv.id ? updatedConv : c)),
    );

    if (smsTriggered && data.smsDispatch) {
      setSmsBanner({
        phone: updatedConv.phone,
        message: data.smsDispatch.message,
        deliveryMode: data.smsDispatch.deliveryMode,
      });
    }

    // Persist to Firestore automatically if signed in
    if (user?.uid && user.emailVerified) {
      void syncConversationToFirestore(user.uid, updatedConv).catch((err) => {
        console.error('Sync dossier failed:', err);
      });
      if (smsTriggered && data.smsDispatch && data.verdict.ready) {
        void recordSmsLog(user.uid, {
          dossierId: updatedConv.id,
          prospectName: updatedConv.extracted.prospectName || 'Candidat WhatsApp',
          phone: updatedConv.phone,
          eligibilityStatus:
            data.verdict.overallStatus === 'eligible' ? 'eligible' : 'non_eligible',
          message: data.smsDispatch.message,
          deliveryMode: data.smsDispatch.deliveryMode,
          status:
            data.smsDispatch.status === 'envoye_twilio'
              ? 'delivre'
              : data.smsDispatch.status === 'simule'
                ? 'simule'
                : 'echec',
          providerSid: data.smsDispatch.providerSid || '',
        }).catch((err) => {
          console.error('Record SMS log failed:', err);
        });
      }
    }
  };

  const handleSignIn = async () => {
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      console.error('Google Sign-In error:', err);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  return (
    <>
      <WhatsAppWorkspace
        conversations={conversations}
        activeConversation={activeConversation}
        userEmail={user?.email ?? null}
        onSignInGoogle={handleSignIn}
        onSignOutGoogle={handleSignOut}
        onSelectConversation={(id) => {
          setActiveId(id);
          setSmsBanner(null);
        }}
        onNewConversation={handleNewConversation}
        onChangeApartment={handleChangeApartment}
        onChangePhone={handleChangePhone}
        onSendTurn={handleSendTurn}
        onOpenWebhookModal={() => setWebhookModalOpen(true)}
        smsBanner={smsBanner}
        onDismissSmsBanner={() => setSmsBanner(null)}
      />

      {webhookModalOpen && (
        <WebhookModal
          configStatus={configStatus}
          onClose={() => setWebhookModalOpen(false)}
        />
      )}
    </>
  );
}
