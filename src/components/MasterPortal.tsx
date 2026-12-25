import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  Award,
  Bell,
  Bot,
  Briefcase,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  Copy,
  ExternalLink,
  History,
  KeyRound,
  Landmark,
  Link2,
  List,
  MapPin,
  MapPinned,
  MessageSquare,
  MessageSquareText,
  Minus,
  Navigation,
  Percent,
  Phone,
  Plus,
  PlusCircle,
  Receipt,
  RefreshCw,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Star,
  Trophy,
  UserPlus,
  Users,
  Volume2,
  Wallet,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useChat } from '../context/ChatContext';
import { authorizedFetch } from '../lib/apiClient';
import {
  PHOTO_LEAKY_FAUCET,
  PHOTO_PIPE_LEAK,
  PHOTO_TOWEL_RAIL,
  PHOTO_WATER_METERS,
} from '../data/seedData';
import type {
  AvitoIntegrationMode,
  AvitoParsedOrderResult,
  LeadChannel,
  MasterBoosterType,
  MasterIntegration,
  Order,
  OrderUrgency,
  OrderWorkItem,
  PaymentReceiptTargetType,
  ScreenshotParsedOrderResult,
} from '../types/domain';
import {
  BOOSTER_MILESTONES,
  buildClientReferralUrl,
  buildMasterReferralUrl,
  buildSbpTransferSummary,
  calculateLeadEconomics,
  calculateMinimumOrderPrice,
  calculateOrderTotal,
  canMasterClaimOrder,
  computeMasterSettlementBreakdown,
  computeSupplierReceivablesBreakdown,
  DEFAULT_CITY,
  evaluateMasterDebtBlocking,
  filterOrdersByCity,
  formatFullAddress,
  formatMasterRatingDisplay,
  formatRub,
  getEffectiveLeagueLimits,
  getEffectivePlatformFeePercent,
  findBestPayoutRequestForMaster,
  getLeagueProgress,
  getMasterLeague,
  getMasterXp,
  getOrderEarlyAccessStatus,
  getOrderPhotos,
  type GoogleUserClaimsInput,
  isValidEmailAddress,
  isValidTelegramChatId,
  MAX_ORDER_PHOTOS,
  maskAddressForExchange,
  maskReferrerNameForMaster,
  matchesAvitoTriggerPhrase,
  normalizeAvitoParsedOrder,
  normalizeCity,
  normalizeClientPayoutKey,
  normalizeOptionalCity,
  normalizePhoneDigits,
  normalizeScreenshotParsedOrder,
  normalizeTelegramUsername,
  parseStreetAndHouseInput,
  resolveReferralInviter,
  RUSSIAN_SBP_BANKS,
  shouldShowMasterAuthGate,
  sortExchangeOrdersWithTurbo,
  validateLeadTransferConsent,
  validatePersonalDataConsent,
} from '../utils/exchangeLogic';
import { ChatWorkspace } from './ChatWorkspace';
import { CitySelect } from './CitySelect';
import { MasterAuthCard, type MasterGoogleCompletionState } from './MasterAuthCard';
import { OrderPhoto } from './OrderPhoto';
import { OrdersMapView } from './OrdersMapView';
import { PWAInstallButton } from './PWAInstallButton';
import { ScreenshotOrderParserCard } from './ScreenshotOrderParserCard';
import { SupplierReceivablesModal } from './SupplierReceivablesModal';

const DEMO_ORDER_PHOTOS = [
  { label: 'Течёт смеситель', url: PHOTO_LEAKY_FAUCET },
  { label: 'Протечка трубы', url: PHOTO_PIPE_LEAK },
  { label: 'Счётчики воды', url: PHOTO_WATER_METERS },
  { label: 'Полотенцесушитель', url: PHOTO_TOWEL_RAIL },
];

type MasterTab = 'exchange' | 'post' | 'active' | 'chat' | 'profile';
type ExchangeFilter = 'all' | 'emergency' | 'master' | 'client';

const CANCEL_PRESETS = [
  'Клиент не открыл дверь / не отвечает',
  'Клиент отказался от стоимости работ',
  'Клиент перенёс выезд до моего прибытия',
];

export const MasterPortal: React.FC = () => {
  const {
    activeMaster,
    masters,
    isMasterAuthenticated,
    logoutAppUser,
    priceList,
    orders,
    settings,
    transactions,
    paymentReceipts,
    notifications,
    claimOrder,
    createOrder,
    advanceOrderStatus,
    uploadJobPhoto,
    attachOrderAfterPhoto,
    completeOrder,
    cancelOrderByMaster,
    startGoogleAuth,
    completeGoogleAuth,
    pendingFirebaseEmail,
    incomingEmailLinkPrompt,
    pendingAutoEmailCompletion,
    consumeAutoEmailCompletion,
    emailLinkAutoBusy,
    sendFirebaseEmailAuthLink,
    requestPhoneEmailAuth,
    verifyFirebaseEmailLink,
    clearPendingFirebaseEmail,
    updateMasterCity,
    updateMasterSbp,
    submitPaymentReceipt,
    confirmP2pReceipt,
    activateMasterBooster,
    bindMasterTelegram,
    integrations,
    saveMasterAvitoIntegration,
    disconnectMasterAvito,
    openPrivacyModal,
    recordLocalPdnConsent,
    requestedOrderId,
    requestOpenOrder,
    pendingRefCode,
    refEntryIntent,
    consumeRefEntryIntent,
    payoutRequests,
    markPayoutRequestTransferred,
    clientPayoutProfiles,
  } = useApp();

  const {
    totalUnreadCount: chatUnreadTotal,
    unreadNoticesCount,
    personalNotices,
    threads: chatThreads,
    activeMasterBan,
    setActiveThreadId,
    sendMessage: sendChatMessage,
    setChatPanelOpen,
    requestedThreadId,
    requestOpenThread,
    markNoticeRead,
    pushSupported,
    pushPermission,
    pushEnabled,
    isIosNonStandalone,
    togglePushNotifications,
    sendTestPush,
  } = useChat();

  const [tab, setTab] = useState<MasterTab>('exchange');
  const [exchangeView, setExchangeView] = useState<'list' | 'map'>('list');
  const [exchangeFilter, setExchangeFilter] = useState<ExchangeFilter>('all');
  const [cityScope, setCityScope] = useState<'my_city' | 'all'>('my_city');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Auth & Registration state
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register'>('login');
  const [loginChannel, setLoginChannel] = useState<'email_link' | 'phone'>('email_link');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [pendingEmailCodeInput, setPendingEmailCodeInput] = useState('');
  const [pendingConfirmEmail, setPendingConfirmEmail] = useState('');
  const [pendingEmailBusy, setPendingEmailBusy] = useState(false);
  const [pendingEmailError, setPendingEmailError] = useState('');
  const [pendingEmailNotice, setPendingEmailNotice] = useState('');
  const [incomingEmailValue, setIncomingEmailValue] = useState('');
  const [incomingEmailError, setIncomingEmailError] = useState('');
  const [masterGooglePending, setMasterGooglePending] = useState<{
    form: MasterGoogleCompletionState;
    idToken: string;
    claims: GoogleUserClaimsInput;
  } | null>(null);
  const [regName, setRegName] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regCity, setRegCity] = useState('');
  const [regInvite, setRegInvite] = useState('');
  const [regConsentAccepted, setRegConsentAccepted] = useState(true);
  const [regError, setRegError] = useState('');
  const lastPrefilledRefCodeRef = useRef<string | null>(null);

  useEffect(() => {
    if (refEntryIntent === 'master') {
      setAuthModalMode('register');
      consumeRefEntryIntent();
    }
  }, [refEntryIntent, consumeRefEntryIntent]);

  useEffect(() => {
    if (!pendingRefCode) return;
    if (lastPrefilledRefCodeRef.current === pendingRefCode) return;
    lastPrefilledRefCodeRef.current = pendingRefCode;
    setRegInvite((prev) => (prev.trim() ? prev : pendingRefCode));
  }, [pendingRefCode]);

  const regInviterPreview = useMemo(() => {
    const inviter = resolveReferralInviter(
      masters,
      regInvite || pendingRefCode,
      undefined,
      clientPayoutProfiles
    );
    if (!inviter) return null;
    return {
      fullName: inviter.fullName,
      inviteCode: inviter.inviteCode,
      city: normalizeOptionalCity(inviter.city) || undefined,
    };
  }, [masters, regInvite, pendingRefCode, clientPayoutProfiles]);

  useEffect(() => {
    if (pendingAutoEmailCompletion?.role === 'master') {
      setMasterGooglePending({
        form: {
          email: pendingAutoEmailCompletion.prefill.email,
          fullName: pendingAutoEmailCompletion.prefill.fullName,
          phone: pendingAutoEmailCompletion.prefill.phone,
          city: pendingAutoEmailCompletion.prefill.city || '',
          inviteCode: regInvite || pendingRefCode || '',
          consentAccepted: true,
          error: '',
          source: 'email',
        },
        idToken: pendingAutoEmailCompletion.idToken,
        claims: pendingAutoEmailCompletion.claims,
      });
      consumeAutoEmailCompletion();
    }
  }, [pendingAutoEmailCompletion, consumeAutoEmailCompletion, regInvite, pendingRefCode]);

  // P2P post order state
  const [postWorks, setPostWorks] = useState<OrderWorkItem[]>([]);
  const [postCity, setPostCity] = useState(normalizeCity(activeMaster?.city));
  const [postDistrict, setPostDistrict] = useState('');
  const [postStreet, setPostStreet] = useState('');
  const [postApartment, setPostApartment] = useState('');
  const [postClientPhone, setPostClientPhone] = useState('');
  const [postClientName, setPostClientName] = useState('');
  const [postUrgency, setPostUrgency] = useState<OrderUrgency>('planned');
  const [postLeadChannel, setPostLeadChannel] = useState<LeadChannel>('direct');
  const [postComment, setPostComment] = useState('');
  const [postPhotos, setPostPhotos] = useState<string[]>([]);
  const [postPhotosUploading, setPostPhotosUploading] = useState(false);
  const [postLeadConsentAccepted, setPostLeadConsentAccepted] = useState(true);
  const [postError, setPostError] = useState('');
  const [profileCitySaving, setProfileCitySaving] = useState(false);

  // Editable final check amounts, PIN codes, and errors for orders in work
  const [finalAmounts, setFinalAmounts] = useState<Record<string, string>>({});
  const [pinInputs, setPinInputs] = useState<Record<string, string>>({});
  const [completionErrors, setCompletionErrors] = useState<Record<string, string>>({});
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [copiedClientLink, setCopiedClientLink] = useState(false);
  const [copiedMasterLink, setCopiedMasterLink] = useState(false);
  const [referralsExpanded, setReferralsExpanded] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [turboPickerBoosterId, setTurboPickerBoosterId] = useState<string | null>(null);
  const [selectedTurboOrderId, setSelectedTurboOrderId] = useState('');
  const [activatingBoosterId, setActivatingBoosterId] = useState<string | null>(null);
  const [boosterFeedback, setBoosterFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [xpHistoryExpanded, setXpHistoryExpanded] = useState(false);

  useEffect(() => {
    if (tab !== 'exchange') return;
    setNowTick(Date.now());
    const id = window.setInterval(() => {
      setNowTick(Date.now());
    }, 5000);
    return () => window.clearInterval(id);
  }, [tab]);

  const copyTextSafely = async (text: string): Promise<boolean> => {
    if (typeof window === 'undefined') return false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // fallback below
    }
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand('copy');
      document.body.removeChild(textarea);
      return copied;
    } catch {
      return false;
    }
  };

  const copyClientAppUrl = () => {
    if (typeof window === 'undefined') return;
    const clientUrl = buildClientReferralUrl(window.location.origin, activeMaster?.inviteCode);
    void copyTextSafely(clientUrl).then((ok) => {
      if (ok) {
        setCopiedClientLink(true);
        setFeedback({ type: 'ok', text: `Ссылка для клиента скопирована: ${clientUrl}` });
        setTimeout(() => setCopiedClientLink(false), 2500);
      }
    });
  };

  const copyMasterAppUrl = () => {
    if (typeof window === 'undefined') return;
    const masterUrl = buildMasterReferralUrl(window.location.origin, activeMaster?.inviteCode);
    void copyTextSafely(masterUrl).then((ok) => {
      if (ok) {
        setCopiedMasterLink(true);
        setFeedback({ type: 'ok', text: `Ссылка для мастера скопирована: ${masterUrl}` });
        setTimeout(() => setCopiedMasterLink(false), 2500);
      }
    });
  };

  // Cancel order modal state (anti-collusion)
  const [cancellingOrder, setCancellingOrder] = useState<Order | null>(null);
  const [cancelReasonInput, setCancelReasonInput] = useState(CANCEL_PRESETS[0]);
  const [cancelError, setCancelError] = useState('');

  // Master SBP Requisites (for receiving P2P fees from colleagues)
  const [sbpPhoneInput, setSbpPhoneInput] = useState(
    activeMaster?.sbpPhone || activeMaster?.phone || ''
  );
  const [sbpBankInput, setSbpBankInput] = useState(
    activeMaster?.sbpBankName || RUSSIAN_SBP_BANKS[0]
  );
  const [sbpSaving, setSbpSaving] = useState(false);
  const [sbpFeedback, setSbpFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [copiedSbpKey, setCopiedSbpKey] = useState<string | null>(null);
  const [selectedP2pBanks, setSelectedP2pBanks] = useState<Record<string, string>>({});
  const [selectedPlatformBank, setSelectedPlatformBank] = useState(
    settings.platformSbpBankName || RUSSIAN_SBP_BANKS[0]
  );
  const [confirmingP2pReceiptId, setConfirmingP2pReceiptId] = useState<string | null>(null);
  const [showSupplierReceivablesModal, setShowSupplierReceivablesModal] = useState(false);
  const [offsetReceiptUrl, setOffsetReceiptUrl] = useState('');
  const [offsetComment, setOffsetComment] = useState('');
  const [offsetSubmitting, setOffsetSubmitting] = useState(false);
  const [offsetFeedback, setOffsetFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [pendingGeneralChatDraft, setPendingGeneralChatDraft] = useState<{
    text: string;
    key: number;
  } | null>(null);

  // Payment receipt modal state (separated P2P & Platform SBP settlement)
  const [showReceiptModal, setShowReceiptModal] = useState(false);
  const [receiptTargetType, setReceiptTargetType] =
    useState<PaymentReceiptTargetType>('platform');
  const [receiptCreditorId, setReceiptCreditorId] = useState<string | undefined>(undefined);
  const [receiptCreditorName, setReceiptCreditorName] = useState('');
  const [receiptOrderId, setReceiptOrderId] = useState<string | undefined>(undefined);
  const [receiptOrderNumbers, setReceiptOrderNumbers] = useState<string[]>([]);
  const [receiptBankName, setReceiptBankName] = useState(
    settings.platformSbpBankName || RUSSIAN_SBP_BANKS[0]
  );
  const [receiptRecipientPhone, setReceiptRecipientPhone] = useState(
    settings.platformSbpPhone || '+7 (999) 777-55-33'
  );
  const [receiptAmountInput, setReceiptAmountInput] = useState('');
  const [receiptPhotoUrl, setReceiptPhotoUrl] = useState<string>(PHOTO_WATER_METERS);
  const [receiptComment, setReceiptComment] = useState('');
  const [receiptError, setReceiptError] = useState('');
  const [receiptSubmitting, setReceiptSubmitting] = useState(false);

  // Telegram binding inputs & live bot status
  const [tgChatIdInput, setTgChatIdInput] = useState('');
  const [tgUserInput, setTgUserInput] = useState('');
  const [tgFormError, setTgFormError] = useState('');
  const [tgStatus, setTgStatus] = useState<{
    loading: boolean;
    configured: boolean;
    botUsername: string | null;
    invalidToken?: boolean;
    hasWebhook?: boolean;
    hasExternalWebhook?: boolean;
    webhookUrl?: string;
    webhookLastError?: string;
    message?: string;
  }>({
    loading: false,
    configured: false,
    botUsername: normalizeTelegramUsername(import.meta.env.VITE_TELEGRAM_BOT_USERNAME as string | undefined) || null,
  });
  const [tgLinkSession, setTgLinkSession] = useState<{ token: string; deepLink: string | null } | null>(null);
  const [tgWaitingConfirm, setTgWaitingConfirm] = useState(false);
  const [tgChecking, setTgChecking] = useState(false);
  const [tgSwitchingMode, setTgSwitchingMode] = useState(false);
  const [tgTesting, setTgTesting] = useState(false);

  // Stage 4: Avito Messenger integration & Gemini AI parser state
  const activeIntegration = useMemo<MasterIntegration>(() => {
    const found = integrations.find((i) => i.masterId === activeMaster?.id);
    return (
      found ?? {
        masterId: activeMaster?.id ?? 'm-1',
        mode: 'manual_phrase',
        triggerPhrase: 'передам напарнику, #биржа',
        autoReplyText:
          'Здравствуйте! Сейчас я на объекте, передал ваш запрос проверенному коллеге — он свяжется с вами в течение 10 минут.',
        isActive: false,
        updatedAt: new Date().toISOString(),
      }
    );
  }, [integrations, activeMaster?.id]);

  const [avitoMode, setAvitoMode] = useState<AvitoIntegrationMode>(activeIntegration.mode);
  const [avitoTriggerPhrase, setAvitoTriggerPhrase] = useState(activeIntegration.triggerPhrase);
  const [avitoAutoReply, setAvitoAutoReply] = useState(activeIntegration.autoReplyText);
  const [avitoUserIdInput, setAvitoUserIdInput] = useState(activeIntegration.avitoUserId ?? '');
  const [avitoPhrasePreviewInput, setAvitoPhrasePreviewInput] = useState('Передам напарнику, он рядом');
  const [avitoConnecting, setAvitoConnecting] = useState(false);
  const [avitoOAuthGuide, setAvitoOAuthGuide] = useState<{
    redirectUri: string;
    message: string;
    authUrl?: string;
    gatewayJwtBlocked?: boolean;
  } | null>(null);
  const [avitoDiagnostics, setAvitoDiagnostics] = useState<{
    loading: boolean;
    hasAccessToken?: boolean;
    hasWebhookSecret?: boolean;
    edgeFunctionSecretValid?: boolean | null;
    edgeFunctionNotFound?: boolean;
    edgeFunctionError?: string | null;
    targetWebhookUrl?: string | null;
    targetWebhookSubscribed?: boolean;
    subscriptionsCheckOk?: boolean;
    subscriptions?: string[];
    subscriptionsError?: string | null;
    avitoChatsCheck?: { ok: boolean; status: number | null; paywallRequired?: boolean; error?: string } | null;
    duplicateMastersCount?: number;
    isNumericAvitoUserId?: boolean;
    avitoUserId?: string | null;
    tokenAccountId?: string | null;
    tariffActive?: boolean | null;
    mode?: string | null;
  }>({ loading: false });
  const [avitoSubscribingWebhook, setAvitoSubscribingWebhook] = useState(false);

  const [avitoTranscript, setAvitoTranscript] = useState('');
  const [avitoParsing, setAvitoParsing] = useState(false);
  const [avitoParseError, setAvitoParseError] = useState('');
  const [avitoParsedResult, setAvitoParsedResult] = useState<AvitoParsedOrderResult | null>(null);
  const [avitoPublishConsentAccepted, setAvitoPublishConsentAccepted] = useState(true);

  const refreshAvitoDiagnostics = async (masterIdForCheck?: string) => {
    const targetId = masterIdForCheck || activeMaster?.id;
    if (!targetId) return;
    setAvitoDiagnostics((prev) => ({ ...prev, loading: true }));
    try {
      const resp = await authorizedFetch(`/api/avito/status?masterId=${encodeURIComponent(targetId)}`);
      const contentType = resp.headers.get('content-type') || '';
      if (!resp.ok || !contentType.includes('application/json')) {
        setAvitoDiagnostics({ loading: false });
        return;
      }
      const data = await resp.json();
      setAvitoDiagnostics({ loading: false, ...data });
    } catch {
      setAvitoDiagnostics({ loading: false });
    }
  };

  useEffect(() => {
    setAvitoMode(activeIntegration.mode);
    setAvitoTriggerPhrase(activeIntegration.triggerPhrase);
    setAvitoAutoReply(activeIntegration.autoReplyText);
    setAvitoUserIdInput(activeIntegration.avitoUserId ?? '');
    setAvitoOAuthGuide(null);
  }, [
    activeIntegration.masterId,
    activeIntegration.mode,
    activeIntegration.triggerPhrase,
    activeIntegration.autoReplyText,
    activeIntegration.avitoUserId,
  ]);

  useEffect(() => {
    if (tab === 'profile' && activeMaster?.id) {
      void refreshAvitoDiagnostics(activeMaster.id);
    }
  }, [tab, activeMaster?.id, activeIntegration.isActive, activeIntegration.avitoUserId]);

  useEffect(() => {
    const handleOAuthMessage = (event: MessageEvent) => {
      if (!event.data || event.data.type !== 'AVITO_OAUTH_SUCCESS') return;
      const targetMasterId = String(event.data.masterId || activeMaster?.id || '');
      const avitoUserId = String(event.data.avitoUserId || 'avito-connected');
      if (!targetMasterId) return;
      saveMasterAvitoIntegration({
        masterId: targetMasterId,
        avitoUserId,
        mode: avitoMode === 'off' ? 'manual_phrase' : avitoMode,
        triggerPhrase: avitoTriggerPhrase,
        autoReplyText: avitoAutoReply,
        isActive: true,
      }).then(() => {
        setAvitoOAuthGuide(null);
        void refreshAvitoDiagnostics(targetMasterId);
        setFeedback({
          type: 'ok',
          text: `Профиль Авито (ID: ${avitoUserId}) подключён по OAuth 2.0.`,
        });
      });
    };
    window.addEventListener('message', handleOAuthMessage);
    return () => window.removeEventListener('message', handleOAuthMessage);
  }, [activeMaster?.id, avitoMode, avitoTriggerPhrase, avitoAutoReply, saveMasterAvitoIntegration]);

  const activeMasterCity = normalizeCity(activeMaster?.city);

  useEffect(() => {
    setPostCity(activeMasterCity);
  }, [activeMaster?.id, activeMasterCity]);

  useEffect(() => {
    setSbpPhoneInput(activeMaster?.sbpPhone || activeMaster?.phone || '');
    setSbpBankInput(activeMaster?.sbpBankName || RUSSIAN_SBP_BANKS[0]);
    setSbpFeedback(null);
  }, [activeMaster?.id, activeMaster?.sbpPhone, activeMaster?.sbpBankName, activeMaster?.phone]);

  useEffect(() => {
    if (settings.platformSbpBankName) {
      setSelectedPlatformBank(settings.platformSbpBankName);
    }
  }, [settings.platformSbpBankName]);

  const activePriceItems = useMemo(() => priceList.filter((p) => p.active), [priceList]);
  const parsedPostStreet = useMemo(() => parseStreetAndHouseInput(postStreet), [postStreet]);

  const allSearchingOrdersByFilter = useMemo(() => {
    const searching = orders.filter((o) => o.status === 'searching');
    return searching.filter((o) => {
      if (exchangeFilter === 'emergency') return o.urgency === 'emergency';
      if (exchangeFilter === 'master') return o.source === 'master';
      if (exchangeFilter === 'client') return o.source === 'client';
      return true;
    });
  }, [orders, exchangeFilter]);

  const exchangeOrders = useMemo(
    () =>
      sortExchangeOrdersWithTurbo(
        filterOrdersByCity(allSearchingOrdersByFilter, activeMasterCity, cityScope)
      ),
    [allSearchingOrdersByFilter, activeMasterCity, cityScope]
  );

  const openSentSearchingOrders = useMemo(
    () =>
      activeMaster?.id
        ? orders.filter(
            (o) =>
              !o.deletedAt &&
              o.status === 'searching' &&
              o.senderMasterId === activeMaster.id &&
              !o.isTurbo
          )
        : [],
    [orders, activeMaster?.id]
  );

  const handleActivateBooster = async (boosterId: string, boosterType: MasterBoosterType) => {
    setBoosterFeedback(null);
    if (boosterType === 'turbo_order') {
      if (openSentSearchingOrders.length === 0) {
        setBoosterFeedback({
          type: 'err',
          text: 'У вас пока нет активных переданных заказов в статусе поиска. Сначала передайте заказ на биржу во вкладке «Передать заказ».',
        });
        return;
      }
      setTurboPickerBoosterId(boosterId);
      setSelectedTurboOrderId(openSentSearchingOrders[0].id);
      return;
    }

    setActivatingBoosterId(boosterId);
    try {
      const res = await activateMasterBooster(boosterId);
      if (!res.ok) {
        setBoosterFeedback({ type: 'err', text: res.error });
        return;
      }
      setBoosterFeedback({
        type: 'ok',
        text:
          boosterType === 'shield_24h'
            ? 'Бустер «Щит на сутки» активирован: +24 часа к сроку погашения долга.'
            : 'Бустер «Скидка с площадки» активирован: следующие 3 прямых заказа с комиссией 1%.',
      });
    } finally {
      setActivatingBoosterId(null);
    }
  };

  const handleConfirmTurboBooster = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!turboPickerBoosterId || !selectedTurboOrderId) return;
    setActivatingBoosterId(turboPickerBoosterId);
    try {
      const res = await activateMasterBooster(turboPickerBoosterId, selectedTurboOrderId);
      if (!res.ok) {
        setBoosterFeedback({ type: 'err', text: res.error });
        return;
      }
      const chosen = openSentSearchingOrders.find((o) => o.id === selectedTurboOrderId);
      setBoosterFeedback({
        type: 'ok',
        text: `Турбо-режим активирован для заказа ${chosen?.number ?? ''}. Заказ поднят на самый верх ленты.`,
      });
      setTurboPickerBoosterId(null);
      setSelectedTurboOrderId('');
    } finally {
      setActivatingBoosterId(null);
    }
  };

  const activeMasterOrders = useMemo(
    () =>
      activeMaster?.id
        ? orders.filter(
            (o) => o.assignedMasterId === activeMaster.id && o.status !== 'completed'
          )
        : [],
    [orders, activeMaster?.id]
  );

  const completedMasterOrders = useMemo(
    () =>
      activeMaster?.id
        ? orders.filter(
            (o) => o.assignedMasterId === activeMaster.id && o.status === 'completed'
          )
        : [],
    [orders, activeMaster?.id]
  );

  const masterTransactions = useMemo(
    () => transactions.filter((t) => t.masterId === activeMaster?.id),
    [transactions, activeMaster?.id]
  );

  const postTotal = calculateOrderTotal(postWorks);
  const postEconomics = calculateLeadEconomics(postTotal, 'master', settings);

  const adjustPostWorkQty = (priceItemId: string, delta: number) => {
    const baseItem = activePriceItems.find((p) => p.id === priceItemId);
    if (!baseItem) return;
    setPostWorks((prev) => {
      const existing = prev.find((w) => w.priceItemId === priceItemId);
      if (!existing && delta > 0) {
        return [
          ...prev,
          {
            priceItemId: baseItem.id,
            title: baseItem.title,
            price: baseItem.basePrice,
            quantity: 1,
          },
        ];
      }
      if (!existing) return prev;
      const nextQty = existing.quantity + delta;
      if (nextQty <= 0) {
        return prev.filter((w) => w.priceItemId !== priceItemId);
      }
      return prev.map((w) =>
        w.priceItemId === priceItemId ? { ...w, quantity: nextQty } : w
      );
    });
  };

  const handleClaim = async (order: Order) => {
    const res = await claimOrder(order.id);
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.error });
      return;
    }
    setFeedback({
      type: 'ok',
      text: `Заказ ${order.number} закреплён за вами. Точный адрес и телефон открыты во вкладке «В работе».`,
    });
    setTab('active');
  };

  const handlePostPhotosUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const remainingSlots = Math.max(0, MAX_ORDER_PHOTOS - postPhotos.length);
    if (remainingSlots === 0) {
      setPostError(`Можно прикрепить не более ${MAX_ORDER_PHOTOS} фотографий.`);
      return;
    }
    const selectedFiles = Array.from(files).slice(0, remainingSlots);
    setPostPhotosUploading(true);
    setPostError('');
    try {
      const uploadScope = `draft-${activeMaster?.id || 'master'}`;
      const uploaded = await Promise.all(
        selectedFiles.map((file) => uploadJobPhoto(uploadScope, file))
      );
      setPostPhotos((prev) => {
        const merged = [...prev];
        for (const url of uploaded) {
          if (url && !merged.includes(url) && merged.length < MAX_ORDER_PHOTOS) {
            merged.push(url);
          }
        }
        return merged;
      });
      if (files.length > remainingSlots) {
        setPostError(`Добавлены первые ${remainingSlots} фото (максимум ${MAX_ORDER_PHOTOS}).`);
      }
    } catch {
      setPostError('Не удалось загрузить одно или несколько фото.');
    } finally {
      setPostPhotosUploading(false);
    }
  };

  const toggleDemoPostPhoto = (url: string) => {
    setPostError('');
    setPostPhotos((prev) => {
      if (prev.includes(url)) {
        return prev.filter((p) => p !== url);
      }
      if (prev.length >= MAX_ORDER_PHOTOS) {
        setPostError(`Можно прикрепить не более ${MAX_ORDER_PHOTOS} фотографий.`);
        return prev;
      }
      return [...prev, url];
    });
  };

  const removePostPhoto = (index: number) => {
    setPostPhotos((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handlePostLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMaster) return;
    if (postWorks.length === 0) {
      setPostError('Выберите хотя бы одну работу из прайс-листа');
      return;
    }
    if (!postStreet.trim() || !parsedPostStreet.streetName) {
      setPostError('Укажите улицу и номер дома, например: Горького 12');
      return;
    }
    if (!parsedPostStreet.hasHouseNumber) {
      setPostError('Укажите номер дома цифрой после названия улицы, например: Горького 12');
      return;
    }
    if (normalizePhoneDigits(postClientPhone).length < 10) {
      setPostError('Введите корректный телефон клиента');
      return;
    }
    const leadConsentCheck = validateLeadTransferConsent(postLeadConsentAccepted);
    if (!leadConsentCheck.ok) {
      setPostError(leadConsentCheck.error);
      return;
    }
    const created = await createOrder({
      source: 'master',
      leadChannel: postLeadChannel,
      senderMasterId: activeMaster.id,
      clientPhone: postClientPhone,
      clientName: postClientName,
      city: postCity,
      district: postDistrict.trim(),
      street: parsedPostStreet.normalized,
      apartment: postApartment,
      urgency: postUrgency,
      items: postWorks,
      description: postComment || 'Переданный заказ от мастера по единому прайсу.',
      photoUrl: postPhotos[0],
      photoUrls: postPhotos,
    });
    recordLocalPdnConsent('master_p2p_lead');
    setPostError('');
    setPostWorks([]);
    setPostCity(activeMasterCity);
    setPostDistrict('');
    setPostStreet('');
    setPostApartment('');
    setPostClientPhone('');
    setPostClientName('');
    setPostComment('');
    setPostPhotos([]);
    setPostLeadConsentAccepted(true);
    setPostLeadChannel('direct');
    setFeedback({
      type: 'ok',
      text: `Заказ ${created.number} (г. ${normalizeCity(created.city)}) размещён на бирже. После выполнения вам начислится ${formatRub(postEconomics.senderReward)}.`,
    });
    setTab('exchange');
  };

  const handleApplyScreenshotParsed = (result: ScreenshotParsedOrderResult) => {
    const normalized = normalizeScreenshotParsedOrder(result, activePriceItems);
    setPostWorks(normalized.items);
    if (normalized.city) {
      setPostCity(normalized.city);
    }
    setPostDistrict(normalized.district);
    if (normalized.street) {
      setPostStreet(normalized.street);
    }
    if (normalized.apartment) {
      setPostApartment(normalized.apartment);
    }
    if (normalized.clientPhone) {
      setPostClientPhone(normalized.clientPhone);
    }
    if (normalized.clientName) {
      setPostClientName(normalized.clientName);
    }
    setPostUrgency(normalized.isUrgent ? 'emergency' : 'planned');
    setPostLeadChannel(normalized.leadChannel);
    setPostComment(normalized.description);
    setPostError('');
  };

  const masterNotifications = useMemo(
    () => notifications.filter((n) => n.targetRole === 'master' && n.targetMasterId === activeMaster?.id),
    [notifications, activeMaster?.id]
  );

  const masterReceipts = useMemo(
    () => paymentReceipts.filter((r) => r.masterId === activeMaster?.id),
    [paymentReceipts, activeMaster?.id]
  );

  const incomingP2pReceipts = useMemo(
    () =>
      activeMaster
        ? paymentReceipts.filter(
            (r) =>
              r.status === 'pending' &&
              r.targetType === 'p2p_master' &&
              r.creditorMasterId === activeMaster.id
          )
        : [],
    [paymentReceipts, activeMaster]
  );

  const settlementBreakdown = useMemo(() => {
    if (!activeMaster) return null;
    return computeMasterSettlementBreakdown(activeMaster, orders, masters, transactions);
  }, [activeMaster, orders, masters, transactions]);

  const supplierReceivables = useMemo(() => {
    if (!activeMaster) return null;
    return computeSupplierReceivablesBreakdown(
      activeMaster,
      orders,
      masters,
      transactions,
      paymentReceipts
    );
  }, [activeMaster, orders, masters, transactions, paymentReceipts]);

  const generalChatThread = useMemo(
    () => chatThreads.find((t) => t.type === 'general') ?? null,
    [chatThreads]
  );

  const debtBlockStatus = activeMaster
    ? evaluateMasterDebtBlocking(activeMaster, settings)
    : { shouldBlock: false };



  useEffect(() => {
    setChatPanelOpen(tab === 'chat');
  }, [tab, setChatPanelOpen]);

  useEffect(() => {
    if (requestedThreadId) {
      setTab('chat');
      if (!requestedThreadId.startsWith('__direct_master__:')) {
        requestOpenThread(null);
      }
    }
  }, [requestedThreadId, requestOpenThread]);

  useEffect(() => {
    if (!requestedOrderId || !activeMaster?.id) return;
    const matched = orders.find((o) => o.id === requestedOrderId);
    if (matched) {
      if (matched.assignedMasterId === activeMaster.id && matched.status !== 'completed') {
        setTab('active');
      } else {
        setTab('exchange');
      }
    } else {
      setTab('exchange');
    }
    requestOpenOrder(null);
  }, [requestedOrderId, activeMaster?.id, orders, requestOpenOrder]);

  useEffect(() => {
    if (!tgWaitingConfirm || !activeMaster?.id) return;
    let cancelled = false;
    let attempts = 0;

    const poll = async () => {
      attempts += 1;
      if (attempts > 40) {
        if (!cancelled) setTgWaitingConfirm(false);
        return;
      }
      try {
        const resp = await authorizedFetch('/api/telegram/check-binding', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ masterId: activeMaster.id }),
        });
        if (!resp.ok) return;
        const data = (await resp.json()) as {
          bound?: boolean;
          chatId?: string;
          username?: string;
        };
        if (data.bound && data.chatId && !cancelled) {
          setTgWaitingConfirm(false);
          setTgFormError('');
          await bindMasterTelegram(activeMaster.id, data.chatId, data.username, true);
          const display = data.username ? `@${data.username.replace(/^@+/, '')}` : `ID ${data.chatId}`;
          setFeedback({
            type: 'ok',
            text: `Telegram-бот успешно привязан (${display}). Уведомления о заказах включены.`,
          });
        }
      } catch {
        // Ignore transient polling failure
      }
    };

    const timer = window.setInterval(() => {
      void poll();
    }, 3000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [tgWaitingConfirm, activeMaster?.id]);

  const handleCompleteOrder = async (order: Order) => {
    const raw = finalAmounts[order.id];
    const parsed = raw !== undefined && raw.trim() !== '' ? Number(raw) : order.totalPrice;
    const validTotal = Number.isFinite(parsed) ? parsed : order.totalPrice;
    const enteredPin = pinInputs[order.id] ?? '';

    const res = await completeOrder(order.id, {
      finalTotal: validTotal,
      enteredPin,
      afterPhotoUrl: order.afterPhotoUrl,
    });

    if (!res.ok) {
      setCompletionErrors((prev) => ({ ...prev, [order.id]: res.error }));
      return;
    }

    setCompletionErrors((prev) => {
      const copy = { ...prev };
      delete copy[order.id];
      return copy;
    });
    const econ = calculateLeadEconomics(validTotal, order.source, settings, activeMaster);
    setFeedback({
      type: 'ok',
      text: `Заказ ${order.number} завершён. Итоговый чек: ${formatRub(validTotal)}. Учетный долг увеличен на ${formatRub(econ.executorTotalDebt)}.`,
    });
  };

  const handleAfterPhotoUpload = async (orderId: string, file: File) => {
    const url = await uploadJobPhoto(orderId, file);
    attachOrderAfterPhoto(orderId, url);
    setCompletionErrors((prev) => {
      const copy = { ...prev };
      delete copy[orderId];
      return copy;
    });
  };

  const handleCancelOrderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancellingOrder) return;
    if (!cancelReasonInput.trim()) {
      setCancelError('Укажите причину отмены');
      return;
    }
    const res = await cancelOrderByMaster(cancellingOrder.id, cancelReasonInput);
    if (!res.ok) {
      setCancelError(res.error);
      return;
    }
    setCancelError('');
    setCancellingOrder(null);
    setFeedback({
      type: 'ok',
      text: `Заказ ${cancellingOrder.number} возвращён на биржу как повторный. Клиенту отправлен запрос подтверждения отмены.`,
    });
    setTab('exchange');
  };

  const handleReceiptFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeMaster) return;
    const url = await uploadJobPhoto(`receipt-${activeMaster.id}`, file);
    setReceiptPhotoUrl(url);
  };

  const copySbpValue = (key: string, value: string) => {
    if (!value) return;
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedSbpKey(key);
    setTimeout(() => {
      setCopiedSbpKey((prev) => (prev === key ? null : prev));
    }, 2000);
  };

  const openSbpReceiptModal = (opts: {
    targetType: PaymentReceiptTargetType;
    amount: number;
    creditorMasterId?: string;
    creditorName?: string;
    orderId?: string;
    orderNumbers?: string[];
    bankName?: string;
    recipientPhone?: string;
  }) => {
    const cleanBank =
      opts.bankName ||
      (opts.targetType === 'platform'
        ? settings.platformSbpBankName || RUSSIAN_SBP_BANKS[0]
        : RUSSIAN_SBP_BANKS[0]);
    const cleanPhone =
      opts.recipientPhone ||
      (opts.targetType === 'platform'
        ? settings.platformSbpPhone || '+7 (999) 777-55-33'
        : '');

    setReceiptTargetType(opts.targetType);
    setReceiptCreditorId(opts.creditorMasterId);
    setReceiptCreditorName(opts.creditorName || '');
    setReceiptOrderId(opts.orderId);
    setReceiptOrderNumbers(opts.orderNumbers || []);
    setReceiptBankName(cleanBank);
    setReceiptRecipientPhone(cleanPhone);
    setReceiptAmountInput(String(Math.max(1, Math.round(opts.amount || 0))));
    setReceiptComment('');
    setReceiptError('');
    setShowReceiptModal(true);
  };

  const handleSaveMasterSbp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMaster) return;
    setSbpFeedback(null);
    const digits = normalizePhoneDigits(sbpPhoneInput);
    if (sbpPhoneInput.trim() && digits.length < 10) {
      setSbpFeedback({
        type: 'err',
        text: 'Укажите корректный номер телефона для СБП (не менее 10 цифр).',
      });
      return;
    }
    setSbpSaving(true);
    try {
      const res = await updateMasterSbp(activeMaster.id, sbpPhoneInput.trim(), sbpBankInput);
      if (!res.ok) {
        setSbpFeedback({ type: 'err', text: res.error });
        return;
      }
      setSbpFeedback({
        type: 'ok',
        text: `Реквизиты СБП сохранены: ${res.sbpBankName || sbpBankInput}${res.sbpPhone ? `, ${res.sbpPhone}` : ''}.`,
      });
    } finally {
      setSbpSaving(false);
    }
  };

  const handleConfirmIncomingP2p = async (receiptId: string) => {
    if (!activeMaster) return;
    setConfirmingP2pReceiptId(receiptId);
    try {
      const res = await confirmP2pReceipt(receiptId, activeMaster.id);
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error });
        return;
      }
      setFeedback({
        type: 'ok',
        text: 'Получение оплаты по СБП подтверждено! Ваш баланс к получению и долг коллеги обновлены.',
      });
    } finally {
      setConfirmingP2pReceiptId(null);
    }
  };

  const handleReceiptSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMaster) return;
    const parsedAmount = Math.max(0, Math.round(Number(receiptAmountInput) || 0));
    if (parsedAmount <= 0) {
      setReceiptError('Укажите корректную сумму перевода (больше 0 ₽)');
      return;
    }
    if (!receiptPhotoUrl) {
      setReceiptError('Прикрепите скриншот чека перевода');
      return;
    }
    setReceiptSubmitting(true);
    try {
      const summaryLine = buildSbpTransferSummary({
        recipientTitle:
          receiptTargetType === 'p2p_master'
            ? receiptCreditorName || 'Мастер-поставщик'
            : 'Площадка «СантехБиржа»',
        phone: receiptRecipientPhone || 'Не указан',
        bankName: receiptBankName || RUSSIAN_SBP_BANKS[0],
        amount: parsedAmount,
        orderNumbers: receiptOrderNumbers,
      });
      const finalComment = receiptComment.trim()
        ? `${receiptComment.trim()} · ${summaryLine}`
        : summaryLine;

      await submitPaymentReceipt(activeMaster.id, parsedAmount, receiptPhotoUrl, finalComment, {
        targetType: receiptTargetType,
        creditorMasterId: receiptTargetType === 'p2p_master' ? receiptCreditorId : undefined,
        creditorMasterName: receiptTargetType === 'p2p_master' ? receiptCreditorName : undefined,
        orderId: receiptOrderId,
        bankName: receiptBankName,
        recipientPhone: receiptRecipientPhone,
      });
      setReceiptError('');
      setReceiptComment('');
      setShowReceiptModal(false);
      setFeedback({
        type: 'ok',
        text:
          receiptTargetType === 'p2p_master'
            ? `Чек перевода по СБП отправлен коллеге (${receiptCreditorName || 'поставщику'}) и администратору. После подтверждения долг по этому заказу будет списан.`
            : 'Чек оплаты комиссии площадки по СБП отправлен администратору. После проверки долг будет списан, а доступ сохранён.',
      });
    } finally {
      setReceiptSubmitting(false);
    }
  };



  const handleConnectAvitoOAuth = async () => {
    if (!activeMaster) return;
    setAvitoConnecting(true);
    setAvitoOAuthGuide(null);
    try {
      const res = await authorizedFetch(`/api/avito/auth/url?masterId=${encodeURIComponent(activeMaster.id)}`);
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        setAvitoOAuthGuide({
          redirectUri: `${window.location.origin}/auth/avito/callback`,
          message:
            'На статическом хостинге (GitHub Pages) сервер OAuth не запущен. Используйте демо-подключение песочницы или разверните серверную часть.',
        });
        return;
      }
      const data = (await res.json()) as {
        configured?: boolean;
        url?: string;
        redirectUri?: string;
        message?: string;
        error?: string;
        gatewayJwtBlocked?: boolean;
        edgeFunctionOutdated?: boolean;
        edgeFunctionNotFound?: boolean;
      };
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.error || 'Не удалось инициировать OAuth Авито.' });
        return;
      }
      if (!data.configured || !data.url) {
        setAvitoOAuthGuide({
          redirectUri: data.redirectUri || `${window.location.origin}/auth/avito/callback`,
          message:
            data.message ||
            'Серверные ключи AVITO_CLIENT_ID / AVITO_CLIENT_SECRET не заданы. Доступно демо-подключение песочницы.',
        });
        return;
      }
      if (data.edgeFunctionNotFound) {
        setAvitoOAuthGuide({
          redirectUri: data.redirectUri || `${window.location.origin}/auth/avito/callback`,
          authUrl: data.url,
          gatewayJwtBlocked: true,
          message:
            'Edge-функция avito-webhook-handler не найдена в Supabase (HTTP 404 NOT_FOUND). Откройте Supabase → Edge Functions: убедитесь, что функция создана со строгим именем avito-webhook-handler (не удалена и не переименована), вставьте код из supabase/functions/avito-webhook-handler/index.ts, отключите «Verify JWT» и нажмите Deploy.',
        });
        return;
      }
      if (data.gatewayJwtBlocked) {
        setAvitoOAuthGuide({
          redirectUri: data.redirectUri || `${window.location.origin}/auth/avito/callback`,
          authUrl: data.url,
          gatewayJwtBlocked: true,
          message:
            'Supabase отклоняет внешний редирект от Авито с ошибкой UNAUTHORIZED_NO_AUTH_HEADER. Откройте в Supabase: Edge Functions → avito-webhook-handler → Details / Settings и выключите «Verify JWT with legacy secret» (и убедитесь, что загружен актуальный код функции).',
        });
        return;
      }
      if (data.edgeFunctionOutdated) {
        setAvitoOAuthGuide({
          redirectUri: data.redirectUri || `${window.location.origin}/auth/avito/callback`,
          authUrl: data.url,
          gatewayJwtBlocked: true,
          message:
            'В Supabase развёрнута устаревшая версия функции avito-webhook-handler (отвечает 405 Method not allowed при возврате с Авито). Скопируйте актуальный код из файла supabase/functions/avito-webhook-handler/index.ts в редактор функции в Supabase и нажмите Deploy (сохранив выключенным Verify JWT).',
        });
        return;
      }
      const popup = window.open(data.url, 'avito_oauth', 'width=600,height=700');
      if (!popup) {
        setFeedback({
          type: 'err',
          text: 'Браузер заблокировал всплывающее окно авторизации Авито. Разрешите pop-up окна для этого сайта.',
        });
      }
    } catch {
      setAvitoOAuthGuide({
        redirectUri: `${window.location.origin}/auth/avito/callback`,
        message:
          'Сервер авторизации Авито недоступен. Активируйте демо-подключение песочницы для тестирования интерфейса.',
      });
    } finally {
      setAvitoConnecting(false);
    }
  };

  const handleSandboxConnectAvito = async () => {
    if (!activeMaster) return;
    const demoId = activeIntegration.avitoUserId || `avito-nn-${activeMaster.inviteCode.toLowerCase()}`;
    await saveMasterAvitoIntegration({
      masterId: activeMaster.id,
      avitoUserId: demoId,
      mode: avitoMode === 'off' ? 'manual_phrase' : avitoMode,
      triggerPhrase: avitoTriggerPhrase,
      autoReplyText: avitoAutoReply,
      isActive: true,
    });
    setAvitoOAuthGuide(null);
    setFeedback({
      type: 'ok',
      text: `Демо-подключение Авито (ID: ${demoId}) активировано.`,
    });
  };

  const handleDisconnectAvito = async () => {
    if (!activeMaster) return;
    await disconnectMasterAvito(activeMaster.id);
    setAvitoOAuthGuide(null);
    setFeedback({
      type: 'ok',
      text: 'Авто-сброс заказов с Авито отключён.',
    });
  };

  const handleSubscribeAvitoWebhook = async () => {
    if (!activeMaster) return;
    setAvitoSubscribingWebhook(true);
    try {
      const resp = await authorizedFetch('/api/avito/subscribe-webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ masterId: activeMaster.id }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        targetWebhookSubscribed?: boolean;
        error?: string;
      };
      await refreshAvitoDiagnostics(activeMaster.id);
      if (!resp.ok || !data.ok) {
        setFeedback({
          type: 'err',
          text: data.error || 'Не удалось подписать вебхук Авито.',
        });
        return;
      }
      setFeedback({
        type: 'ok',
        text: data.targetWebhookSubscribed
          ? 'Вебхук Авито успешно подписан и подтверждён!'
          : 'Запрос подписки вебхука отправлен в Авито. Проверьте статус ниже.',
      });
    } catch {
      setFeedback({ type: 'err', text: 'Ошибка сети при подписке вебхука Авито.' });
    } finally {
      setAvitoSubscribingWebhook(false);
    }
  };

  const handleSaveAvitoSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMaster) return;
    await saveMasterAvitoIntegration({
      masterId: activeMaster.id,
      avitoUserId: avitoUserIdInput.trim() || activeIntegration.avitoUserId,
      mode: avitoMode,
      triggerPhrase: avitoTriggerPhrase.trim() || 'передам напарнику, #биржа',
      autoReplyText:
        avitoAutoReply.trim() ||
        'Здравствуйте! Сейчас я на объекте, передал ваш запрос проверенному коллеге — он свяжется с вами в течение 10 минут.',
      isActive: avitoMode !== 'off' ? activeIntegration.isActive || true : false,
    });
    void refreshAvitoDiagnostics(activeMaster.id);
    setFeedback({
      type: 'ok',
      text:
        avitoMode === 'manual_phrase'
          ? 'Настройки перехватчика Авито сохранены (режим «По кодовой фразе»).'
          : avitoMode === 'auto_busy'
          ? 'Режим «Я на объекте (Авто-сброс)» сохранён.'
          : 'Сохранено: используется резервный канал через Telegram-бота.',
    });
  };



  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegError('');
    const cleanName = regName.trim();
    const cleanPhone = regPhone.trim();
    const cleanEmail = regEmail.trim().toLowerCase();
    const cleanCity = normalizeOptionalCity(regCity);
    const cleanInvite = regInvite.trim().toUpperCase();

    if (cleanName.length < 3) {
      setRegError('Введите ФИО мастера (минимум 3 символа)');
      return;
    }
    const cleanDigits = normalizePhoneDigits(cleanPhone);
    if (cleanDigits.length < 10) {
      setRegError('Укажите корректный номер телефона (минимум 10 цифр)');
      return;
    }
    if (!isValidEmailAddress(cleanEmail)) {
      setRegError('Укажите корректный адрес электронной почты (Email)');
      return;
    }
    if (!cleanCity) {
      setRegError('Выберите или введите город работы');
      return;
    }
    const consentCheck = validatePersonalDataConsent(regConsentAccepted, 'master_register');
    if (!consentCheck.ok) {
      setRegError(consentCheck.error);
      return;
    }
    if (masters.some((m) => m.email?.trim().toLowerCase() === cleanEmail)) {
      setRegError('Мастер с таким email уже зарегистрирован. Перейдите во вкладку «Вход».');
      return;
    }
    if (masters.some((m) => normalizePhoneDigits(m.phone) === cleanDigits)) {
      setRegError('Мастер с таким номером телефона уже зарегистрирован. Перейдите во вкладку «Вход».');
      return;
    }
    if (cleanInvite && !masters.some((m) => m.inviteCode.toUpperCase() === cleanInvite)) {
      setRegError('Инвайт-код не найден');
      return;
    }

    setPendingEmailBusy(true);
    setPendingEmailError('');
    setPendingEmailNotice('');
    try {
      const sent = await sendFirebaseEmailAuthLink({
        email: cleanEmail,
        role: 'master',
        mode: 'register',
        completion: {
          fullName: cleanName,
          phone: cleanPhone,
          city: cleanCity,
          inviteCode: cleanInvite,
        },
      });
      if (!sent.ok) {
        setRegError(sent.error);
        return;
      }
      setPendingEmailCodeInput('');
      setPendingEmailNotice('Письмо с кодом-ссылкой отправлено. Проверьте папку «Входящие» или «Спам».');
    } finally {
      setPendingEmailBusy(false);
    }
  };

  const handleEmailLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    const cleanEmail = loginEmail.trim().toLowerCase();
    if (!isValidEmailAddress(cleanEmail)) {
      setLoginError('Укажите корректный адрес электронной почты.');
      return;
    }
    setPendingEmailBusy(true);
    setPendingEmailError('');
    setPendingEmailNotice('');
    try {
      const sent = await sendFirebaseEmailAuthLink({
        email: cleanEmail,
        role: 'master',
        mode: 'login',
      });
      if (!sent.ok) {
        setLoginError(sent.error);
        return;
      }
      setPendingEmailCodeInput('');
      setPendingEmailNotice(
        'Письмо со ссылкой-кодом отправлено! Перейдите по ссылке из письма или вставьте код ниже. Если письма нет во «Входящих», проверьте папку «Спам».'
      );
    } finally {
      setPendingEmailBusy(false);
    }
  };

  const handleVerifyPendingMasterEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingFirebaseEmail || pendingFirebaseEmail.role !== 'master') return;
    const emailToVerify = (pendingFirebaseEmail.email || pendingConfirmEmail).trim().toLowerCase();
    if (!isValidEmailAddress(emailToVerify)) {
      setPendingEmailError('Укажите корректный email, на который было отправлено письмо.');
      return;
    }
    setPendingEmailError('');
    setPendingEmailNotice('');
    setPendingEmailBusy(true);
    try {
      const res = await verifyFirebaseEmailLink({
        role: 'master',
        email: emailToVerify,
        linkOrCode: pendingEmailCodeInput,
        completion: pendingFirebaseEmail.completion,
      });
      if (!res.ok) {
        setPendingEmailError(res.error);
        return;
      }
      if (res.status === 'needs_completion') {
        setMasterGooglePending({
          form: {
            email: res.prefill.email,
            fullName: res.prefill.fullName,
            phone: res.prefill.phone,
            city: res.prefill.city || '',
            inviteCode: regInvite,
            consentAccepted: true,
            error: '',
            source: 'email',
          },
          idToken: res.idToken,
          claims: res.claims,
        });
        return;
      }
      recordLocalPdnConsent('master_register');
      setPendingEmailCodeInput('');
      setPendingConfirmEmail('');
      setRegName('');
      setRegPhone('');
      setRegEmail('');
      setRegCity('');
      setRegInvite('');
      setRegConsentAccepted(true);
      setLoginEmail('');
      setLoginIdentifier('');
      setFeedback({
        type: 'ok',
        text: res.isAdmin
          ? `Вы вошли по email в профиль ${res.displayName}. Доступ к панели администратора открыт.`
          : res.isNewRegistration
          ? `Мастер ${res.displayName} успешно зарегистрирован по email!`
          : `Вы вошли по email в профиль мастера ${res.displayName}.`,
      });
    } finally {
      setPendingEmailBusy(false);
    }
  };

  const handleResendPendingMasterEmail = async () => {
    if (!pendingFirebaseEmail || pendingFirebaseEmail.role !== 'master') return;
    setPendingEmailError('');
    setPendingEmailNotice('');
    setPendingEmailBusy(true);
    try {
      if (pendingFirebaseEmail.email) {
        const sent = await sendFirebaseEmailAuthLink({
          email: pendingFirebaseEmail.email,
          role: 'master',
          mode: pendingFirebaseEmail.mode,
          completion: pendingFirebaseEmail.completion,
        });
        if (!sent.ok) {
          setPendingEmailError(sent.error);
          return;
        }
        setPendingEmailNotice('Новое письмо с паролем-ссылкой отправлено через Firebase.');
      } else if (pendingFirebaseEmail.initiatedPhone) {
        const sent = await requestPhoneEmailAuth({
          role: 'master',
          identifier: pendingFirebaseEmail.initiatedPhone,
        });
        if (!sent.ok) {
          setPendingEmailError(sent.error);
          return;
        }
        setPendingEmailNotice(
          `Новое письмо с паролем-ссылкой отправлено на ${sent.maskedEmail}.`
        );
      } else {
        setPendingEmailError('Вернитесь на шаг назад и запросите письмо повторно.');
      }
    } finally {
      setPendingEmailBusy(false);
    }
  };

  const handleIncomingMasterEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!incomingEmailLinkPrompt) return;
    setIncomingEmailError('');
    setPendingEmailBusy(true);
    try {
      const res = await verifyFirebaseEmailLink({
        role: 'master',
        email: incomingEmailValue,
        linkOrCode: incomingEmailLinkPrompt.linkUrl,
      });
      if (!res.ok) {
        setIncomingEmailError(res.error);
        return;
      }
      if (res.status === 'needs_completion') {
        setMasterGooglePending({
          form: {
            email: res.prefill.email,
            fullName: res.prefill.fullName,
            phone: res.prefill.phone,
            city: res.prefill.city || '',
            inviteCode: regInvite,
            consentAccepted: true,
            error: '',
            source: 'email',
          },
          idToken: res.idToken,
          claims: res.claims,
        });
        return;
      }
      setIncomingEmailValue('');
      setFeedback({
        type: 'ok',
        text: `Вы вошли по email в профиль мастера ${res.displayName}.`,
      });
    } finally {
      setPendingEmailBusy(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    setPendingEmailError('');
    setPendingEmailNotice('');
    setLoginBusy(true);
    try {
      const res = await requestPhoneEmailAuth({
        role: 'master',
        identifier: loginIdentifier,
      });
      if (!res.ok) {
        setLoginError(res.error);
        return;
      }
      setPendingEmailCodeInput('');
      setPendingConfirmEmail('');
      setLoginIdentifier('');
      setLoginError('');
      setPendingEmailNotice(
        `Пароль-ссылка для входа отправлена на зарегистрированную почту ${res.maskedEmail}.`
      );
    } finally {
      setLoginBusy(false);
    }
  };

  const handleStartMasterGoogleAuth = async () => {
    setLoginError('');
    setRegError('');
    setGoogleBusy(true);
    try {
      const res = await startGoogleAuth('master');
      if (!res.ok) {
        if (authModalMode === 'login') setLoginError(res.error);
        else setRegError(res.error);
        return;
      }
      if (res.status === 'needs_completion') {
        setMasterGooglePending({
          form: {
            email: res.prefill.email,
            fullName: res.prefill.fullName,
            phone: res.prefill.phone,
            city: res.prefill.city || '',
            inviteCode: regInvite || pendingRefCode || '',
            consentAccepted: true,
            error: '',
          },
          idToken: res.idToken,
          claims: res.claims,
        });
        return;
      }
      setMasterGooglePending(null);
      setFeedback({
        type: 'ok',
        text: res.isAdmin
          ? `Вы вошли через Google в профиль ${res.displayName}. Доступ к панели администратора открыт.`
          : `Вы вошли через Google в профиль мастера ${res.displayName}.`,
      });
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleSubmitMasterGoogleCompletion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!masterGooglePending) return;
    const { form, idToken, claims } = masterGooglePending;
    const cleanCity = normalizeOptionalCity(form.city);
    if (!cleanCity) {
      setMasterGooglePending((prev) =>
        prev ? { ...prev, form: { ...prev.form, error: 'Выберите или введите город работы' } } : null
      );
      return;
    }
    const consentCheck = validatePersonalDataConsent(form.consentAccepted, 'master_register');
    if (!consentCheck.ok) {
      setMasterGooglePending((prev) =>
        prev ? { ...prev, form: { ...prev.form, error: consentCheck.error } } : null
      );
      return;
    }

    setGoogleBusy(true);
    try {
      const res = await completeGoogleAuth({
        role: 'master',
        completion: {
          fullName: form.fullName,
          phone: form.phone,
          city: cleanCity,
          inviteCode: form.inviteCode,
        },
        fallbackIdToken: idToken,
        fallbackClaims: claims,
      });
      if (!res.ok) {
        setMasterGooglePending((prev) =>
          prev ? { ...prev, form: { ...prev.form, error: res.error } } : null
        );
        return;
      }
      recordLocalPdnConsent('master_register');
      setMasterGooglePending(null);
      const baseText = res.verifiedByInvite
        ? `Мастер ${res.displayName} зарегистрирован через Google по приглашению! Обоим мастерам начислено +5 баллов к рейтингу.`
        : `Вы вошли через Google в профиль мастера ${res.displayName}.`;
      setFeedback({
        type: 'ok',
        text: res.isAdmin ? `${baseText} Доступ к панели администратора открыт.` : baseText,
      });
    } finally {
      setGoogleBusy(false);
    }
  };

  const copyInviteCode = () => {
    if (!activeMaster) return;
    navigator.clipboard?.writeText(activeMaster.inviteCode).catch(() => {});
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 2000);
  };

  const unreadPersonalNotices = useMemo(() => {
    if (!activeMaster?.id) return [];
    return personalNotices.filter((n) => n.targetMasterId === activeMaster.id && !n.isRead);
  }, [personalNotices, activeMaster?.id]);

  const TABS: { id: MasterTab; label: string; shortLabel: string; icon: React.ReactNode; count?: number }[] = [
    {
      id: 'exchange',
      label: 'Биржа',
      shortLabel: 'Биржа',
      icon: <ClipboardList className="w-5 h-5" aria-hidden="true" />,
      count: exchangeOrders.length,
    },
    {
      id: 'post',
      label: '+ Скинуть заказ',
      shortLabel: 'Скинуть',
      icon: <PlusCircle className="w-5 h-5" aria-hidden="true" />,
    },
    {
      id: 'active',
      label: 'В работе',
      shortLabel: 'В работе',
      icon: <Briefcase className="w-5 h-5" aria-hidden="true" />,
      count: activeMasterOrders.length,
    },
    {
      id: 'chat',
      label: 'Чат',
      shortLabel: 'Чат',
      icon: <MessageSquare className="w-5 h-5" aria-hidden="true" />,
      count: chatUnreadTotal > 0 ? chatUnreadTotal : undefined,
    },
    {
      id: 'profile',
      label: 'Баланс и Профиль',
      shortLabel: 'Профиль',
      icon: <Wallet className="w-5 h-5" aria-hidden="true" />,
    },
  ];

  if (
    shouldShowMasterAuthGate({
      isMasterAuthenticated,
      hasActiveMaster: Boolean(activeMaster),
    })
  ) {
    return (
      <section className="max-w-md mx-auto px-4 py-8 sm:py-12 flex justify-center">
        <MasterAuthCard
          mode={authModalMode}
          onChangeMode={(nextMode) => {
            setAuthModalMode(nextMode);
            setLoginError('');
            setRegError('');
          }}
          loginChannel={loginChannel}
          onChangeLoginChannel={(ch) => {
            setLoginChannel(ch);
            setLoginError('');
          }}
          loginEmail={loginEmail}
          onChangeLoginEmail={setLoginEmail}
          onSubmitEmailLogin={handleEmailLoginSubmit}
          loginIdentifier={loginIdentifier}
          onChangeLoginIdentifier={setLoginIdentifier}
          loginError={loginError}
          loginBusy={loginBusy}
          onSubmitLogin={handleLoginSubmit}
          regName={regName}
          onChangeRegName={setRegName}
          regPhone={regPhone}
          onChangeRegPhone={setRegPhone}
          regEmail={regEmail}
          onChangeRegEmail={setRegEmail}
          regCity={regCity}
          onChangeRegCity={(nextCity) => {
            setRegCity(nextCity);
            setRegError('');
          }}
          regInvite={regInvite}
          onChangeRegInvite={setRegInvite}
          inviterPreview={regInviterPreview}
          regConsentAccepted={regConsentAccepted}
          onChangeRegConsentAccepted={(accepted) => {
            setRegConsentAccepted(accepted);
            if (accepted) setRegError('');
          }}
          regError={regError}
          onSubmitRegister={handleRegisterSubmit}
          pendingEmailAddress={
            pendingFirebaseEmail?.role === 'master' ? pendingFirebaseEmail.email : null
          }
          pendingEmailMasked={
            pendingFirebaseEmail?.role === 'master' ? pendingFirebaseEmail.maskedEmail || null : null
          }
          pendingConfirmEmail={pendingConfirmEmail}
          onChangePendingConfirmEmail={(val) => {
            setPendingConfirmEmail(val);
            setPendingEmailError('');
          }}
          pendingEmailCodeInput={pendingEmailCodeInput}
          onChangePendingEmailCodeInput={(val) => {
            setPendingEmailCodeInput(val);
            setPendingEmailError('');
          }}
          pendingEmailBusy={pendingEmailBusy}
          pendingEmailError={pendingEmailError}
          pendingEmailNotice={pendingEmailNotice}
          onVerifyPendingEmail={handleVerifyPendingMasterEmail}
          onResendPendingEmail={handleResendPendingMasterEmail}
          onCancelPendingEmail={() => {
            clearPendingFirebaseEmail();
            setPendingEmailCodeInput('');
            setPendingConfirmEmail('');
            setPendingEmailError('');
            setPendingEmailNotice('');
          }}
          incomingEmailLink={
            incomingEmailLinkPrompt?.role === 'master'
              ? {
                  hasErrorOnly: Boolean(incomingEmailLinkPrompt.error),
                  error: incomingEmailError || incomingEmailLinkPrompt.error,
                  maskedEmail: incomingEmailLinkPrompt.maskedEmail,
                  emailValue: incomingEmailValue,
                  onChangeEmailValue: (val) => {
                    setIncomingEmailValue(val);
                    setIncomingEmailError('');
                  },
                  onSubmit: handleIncomingMasterEmailSubmit,
                  onReset: () => {
                    clearPendingFirebaseEmail();
                    setIncomingEmailValue('');
                    setIncomingEmailError('');
                  },
                  busy: pendingEmailBusy,
                }
              : null
          }
          emailAutoBusy={emailLinkAutoBusy}
          googleBusy={googleBusy}
          onStartGoogleAuth={handleStartMasterGoogleAuth}
          googleCompletion={masterGooglePending?.form ?? null}
          onChangeGoogleCompletion={(patch) =>
            setMasterGooglePending((prev) =>
              prev ? { ...prev, form: { ...prev.form, ...patch } } : null
            )
          }
          onCancelGoogleCompletion={() => setMasterGooglePending(null)}
          onSubmitGoogleCompletion={handleSubmitMasterGoogleCompletion}
          onOpenPrivacy={openPrivacyModal}
          onBackToRoleSelect={() => {
            setMasterGooglePending(null);
            logoutAppUser();
          }}
        />
      </section>
    );
  }

  return (
    <section className="max-w-6xl mx-auto px-3 sm:px-6 pt-4 pb-24 md:pb-12 space-y-4">
      {/* Blocked Debtor / Grace Overdue Warning Banner */}
      {debtBlockStatus.shouldBlock && (
        <div
          role="alert"
          className="rounded-2xl bg-rose-600 text-white p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm"
        >
          <div className="flex items-start sm:items-center gap-3">
            <AlertOctagon className="w-5 h-5 shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
            <div className="text-sm font-bold">
              {debtBlockStatus.reason}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setTab('profile')}
            className="min-h-[38px] px-3.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            Оплатить комиссию
          </button>
        </div>
      )}

      {/* Sender Master Cancellation Notifications */}
      {masterNotifications.length > 0 && (
        <div className="rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-3.5 sm:px-5 space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-bold text-amber-900 dark:text-amber-200">
            <Bell className="w-4 h-4" aria-hidden="true" />
            <span>Уведомление по переданному вами заказу</span>
          </div>
          {masterNotifications.slice(0, 2).map((n) => (
            <p key={n.id} className="text-xs text-amber-800 dark:text-amber-300">
              {n.message}
            </p>
          ))}
        </div>
      )}

      {/* Personal Admin Notifications Banner (shown outside Chat tab when unread) */}
      {tab !== 'chat' && unreadNoticesCount > 0 && unreadPersonalNotices.length > 0 && (
        <div className="rounded-2xl bg-sky-50 dark:bg-sky-950/35 border border-sky-200 dark:border-sky-800 p-3.5 sm:px-5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-sky-900 dark:text-sky-200">
              <Bell className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Личное уведомление от администратора ({unreadPersonalNotices.length})</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setTab('chat')}
                className="min-h-[34px] px-3 rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 text-white text-xs font-bold cursor-pointer"
              >
                Открыть чат
              </button>
              <button
                type="button"
                onClick={() => void markNoticeRead(unreadPersonalNotices[0].id)}
                className="min-h-[34px] px-2.5 rounded-xl border border-sky-300 dark:border-sky-700 text-xs font-semibold text-sky-900 dark:text-sky-200 hover:bg-sky-100 dark:hover:bg-sky-900/40 cursor-pointer"
              >
                Прочитано
              </button>
            </div>
          </div>
          {unreadPersonalNotices.slice(0, 2).map((n) => (
            <p key={n.id} className="text-xs text-sky-900 dark:text-sky-200">
              <strong>{n.title}:</strong> {n.message}
            </p>
          ))}
        </div>
      )}

      {/* Desktop Sub-Nav Tabs */}
      <div
        role="tablist"
        aria-label="Разделы кабинета мастера"
        className="hidden md:grid grid-cols-5 gap-2 p-1.5 rounded-2xl bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
      >
        {TABS.map((t) => {
          const isActive = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setTab(t.id)}
              className={`min-h-[44px] px-4 rounded-xl text-sm font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer ${
                isActive
                  ? 'bg-white dark:bg-slate-800 text-sky-800 dark:text-sky-300 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
              {t.count !== undefined && (
                <span className="font-mono-num text-xs opacity-75">({t.count})</span>
              )}
            </button>
          );
        })}
      </div>

      {/* Transient Feedback Banner */}
      {feedback && (
        <div
          role="status"
          className={`rounded-2xl p-3.5 sm:px-5 border flex items-center justify-between gap-3 text-sm font-medium ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Закрыть уведомление"
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* TAB 1: EXCHANGE FEED */}
      {tab === 'exchange' && (
        <div className="space-y-4">
          {((pushSupported && !pushEnabled) || (isIosNonStandalone && !pushEnabled)) && (
            <div className="rounded-2xl bg-sky-50 dark:bg-sky-950/35 border border-sky-200 dark:border-sky-800 p-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start sm:items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-sky-100 dark:bg-sky-900/60 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0">
                  <Volume2 className="w-4 h-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-extrabold text-sky-950 dark:text-sky-100">
                    {isIosNonStandalone
                      ? 'Добавьте приложение на экран «Домой» для уведомлений'
                      : 'Включите звук и push-уведомления о новых заказах'}
                  </div>
                  <p className="text-xs text-sky-800/85 dark:text-sky-300/85">
                    {isIosNonStandalone
                      ? 'На iPhone нажмите «Поделиться» → «На экран Домой», чтобы заказы и чат будили экран.'
                      : pushPermission === 'denied'
                      ? 'Доступ к уведомлениям запрещён в браузере — разрешите их в настройках сайта.'
                      : 'Новые заявки, сообщения чата и отклики будут приходить даже на заблокированный экран.'}
                  </p>
                </div>
              </div>
              {!isIosNonStandalone && (
                <button
                  type="button"
                  onClick={async () => {
                    const res = await togglePushNotifications();
                    setFeedback({
                      type: res.ok ? 'ok' : 'err',
                      text:
                        res.message ||
                        (res.ok
                          ? 'Push-уведомления и звук включены.'
                          : 'Не удалось включить уведомления.'),
                    });
                  }}
                  className="min-h-[42px] px-4 rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Bell className="w-4 h-4" aria-hidden="true" />
                  <span>Включить push и звук</span>
                </button>
              )}
            </div>
          )}

          <div className="flex flex-col gap-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-xl font-extrabold text-slate-900 dark:text-slate-100">
                    Биржа заказов
                  </h1>
                  {activeMaster && (() => {
                    const xp = getMasterXp(activeMaster);
                    const league = getMasterLeague(xp);
                    const feeInfo = getEffectivePlatformFeePercent(activeMaster, settings, 'client');
                    return (
                      <span
                        data-testid="exchange-master-league-badge"
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-[11px] font-bold ${
                          league.id === 'legend'
                            ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700'
                            : league.id === 'profi'
                            ? 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800'
                            : league.id === 'svoy'
                            ? 'bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300'
                            : 'bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <Trophy className="w-3 h-3" aria-hidden="true" />
                        <span>
                          {league.name} · {xp} XP · площадка {feeInfo.percent}%
                          {league.earlyAccessDelayMinutes === 0
                            ? ' · мгновенный доступ'
                            : ` · доступ +${league.earlyAccessDelayMinutes} мин`}
                        </span>
                      </span>
                    );
                  })()}
                </div>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                  Квартира и телефон клиента скрыты до нажатия «Забрать заказ».
                </p>
              </div>
              <div
                role="group"
                aria-label="Фильтр по городу"
                className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 max-w-full self-start sm:self-auto overflow-x-auto"
              >
                <button
                  type="button"
                  onClick={() => setCityScope('my_city')}
                  aria-pressed={cityScope === 'my_city'}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    cityScope === 'my_city'
                      ? 'bg-white dark:bg-slate-800 text-sky-800 dark:text-sky-300 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Мой город: г. {activeMasterCity}
                </button>
                <button
                  type="button"
                  onClick={() => setCityScope('all')}
                  aria-pressed={cityScope === 'all'}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    cityScope === 'all'
                      ? 'bg-white dark:bg-slate-800 text-sky-800 dark:text-sky-300 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Все города
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto max-w-full">
                {(
                  [
                    { id: 'all', label: 'Все' },
                    { id: 'emergency', label: 'Срочные' },
                    { id: 'master', label: 'От мастеров' },
                    { id: 'client', label: 'От клиентов' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setExchangeFilter(f.id)}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      exchangeFilter === f.id
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div
                role="group"
                aria-label="Режим просмотра биржи"
                className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shrink-0"
              >
                <button
                  type="button"
                  onClick={() => setExchangeView('list')}
                  aria-pressed={exchangeView === 'list'}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    exchangeView === 'list'
                      ? 'bg-white dark:bg-slate-800 text-sky-800 dark:text-sky-300 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <List className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Список</span>
                </button>
                <button
                  type="button"
                  onClick={() => setExchangeView('map')}
                  aria-pressed={exchangeView === 'map'}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    exchangeView === 'map'
                      ? 'bg-white dark:bg-slate-800 text-sky-800 dark:text-sky-300 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <MapPinned className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Карта</span>
                </button>
              </div>
            </div>
          </div>

          {exchangeView === 'map' ? (
            <OrdersMapView
              allSearchingOrders={allSearchingOrdersByFilter}
              visibleOrders={exchangeOrders}
              activeMaster={activeMaster}
              masters={masters}
              settings={settings}
              activeMasterCity={activeMasterCity}
              cityScope={cityScope}
              onChangeCityScope={setCityScope}
              onClaimOrder={handleClaim}
              onSwitchToList={() => setExchangeView('list')}
            />
          ) : exchangeOrders.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center">
              <p className="text-sm text-slate-600 dark:text-slate-400">
                {cityScope === 'my_city'
                  ? `Свободных заказов в г. ${activeMasterCity} по выбранному фильтру сейчас нет.`
                  : 'Свободных заказов по выбранному фильтру сейчас нет.'}
              </p>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                {exchangeFilter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setExchangeFilter('all')}
                    className="min-h-[44px] px-4 rounded-xl bg-sky-700 text-white text-xs font-semibold hover:bg-sky-800 cursor-pointer"
                  >
                    Сбросить фильтр типа
                  </button>
                )}
                {cityScope === 'my_city' && (
                  <button
                    type="button"
                    onClick={() => setCityScope('all')}
                    className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Показать все города
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {exchangeOrders.map((order) => {
                const sender = order.senderMasterId
                  ? masters.find((m) => m.id === order.senderMasterId)
                  : undefined;
                const senderName = order.senderMasterName ?? sender?.fullName;
                const senderRating = order.senderMasterRating ?? sender?.rating;
                const senderRatingDisplay = formatMasterRatingDisplay(
                  senderRating,
                  sender?.reviewsCount
                );
                const senderLeague = sender ? getMasterLeague(getMasterXp(sender)) : null;
                const feeInfo = getEffectivePlatformFeePercent(activeMaster, settings, order.source);
                const econ = calculateLeadEconomics(
                  order.totalPrice,
                  order.source,
                  settings,
                  activeMaster
                );
                const earlyAccess = getOrderEarlyAccessStatus(order, activeMaster, nowTick);
                const claimCheck = canMasterClaimOrder(activeMaster, order, settings, nowTick);

                return (
                  <article
                    key={order.id}
                    data-testid={`exchange-order-card-${order.id}`}
                    className={`rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-4 border transition-colors ${
                      order.isTurbo
                        ? 'bg-gradient-to-br from-amber-50/80 via-white to-orange-50/40 dark:from-amber-950/25 dark:via-slate-900 dark:to-orange-950/15 border-amber-400 dark:border-amber-600 shadow-sm'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="space-y-3">
                      {/* Unboxed Metadata Line */}
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5 text-slate-600 dark:text-slate-400">
                          {order.isTurbo && (
                            <span
                              data-testid={`turbo-badge-${order.id}`}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500 text-white text-[11px] font-extrabold shadow-xs"
                            >
                              <Zap className="w-3 h-3 fill-current" aria-hidden="true" />
                              Турбо-заказ
                            </span>
                          )}
                          <span className="font-mono-num font-bold text-slate-800 dark:text-slate-200">
                            {order.number}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={`font-semibold ${
                              order.urgency === 'emergency'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {order.urgency === 'emergency' ? 'Срочно / Авария' : 'Планово'}
                          </span>
                          {order.isRepeatOrder && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-bold text-rose-700 dark:text-rose-400">
                                Повторная заявка
                              </span>
                            </>
                          )}
                          {order.leadChannel === 'avito' && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-1 font-bold text-indigo-700 dark:text-indigo-400">
                                <Zap className="w-3.5 h-3.5" aria-hidden="true" />
                                Авито-партнер
                              </span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex flex-wrap items-center gap-1">
                            {order.leadChannel === 'avito' && senderName
                              ? `С Авито (от мастера ${senderName} (★ ${senderRatingDisplay.valueLabel}))`
                              : order.source === 'master' && senderName
                              ? `От мастера: ${senderName} (★ ${senderRatingDisplay.valueLabel})`
                              : 'От клиента напрямую'}
                            {senderLeague?.hasFeedBadge && senderLeague.badgeLabel && (
                              <span
                                className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-extrabold ${
                                  senderLeague.id === 'legend'
                                    ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                                    : 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300'
                                }`}
                              >
                                <Award className="w-2.5 h-2.5" aria-hidden="true" />
                                {senderLeague.badgeLabel}
                              </span>
                            )}
                          </span>
                        </div>
                        {!earlyAccess.canAccess && (
                          <span
                            data-testid={`early-access-wait-${order.id}`}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-semibold tabular-nums"
                          >
                            <Clock className="w-3 h-3" aria-hidden="true" />
                            Через {Math.floor(earlyAccess.remainingSeconds / 60)}:
                            {String(earlyAccess.remainingSeconds % 60).padStart(2, '0')}
                          </span>
                        )}
                      </div>

                      {/* Title + Photo + Masked Address */}
                      {(() => {
                        const orderPhotos = getOrderPhotos(order);
                        return (
                          <div className="space-y-2.5">
                            <div className="flex gap-3.5">
                              {orderPhotos[0] && (
                                <div className="relative w-20 h-20 sm:w-28 sm:h-24 rounded-xl overflow-hidden shrink-0 border border-slate-200 dark:border-slate-800">
                                  <OrderPhoto
                                    src={orderPhotos[0]}
                                    alt={`Фото по заказу ${order.number}`}
                                    className="w-full h-full"
                                  />
                                  {orderPhotos.length > 1 && (
                                    <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded-md bg-slate-900/80 text-white text-[10px] font-bold font-mono-num">
                                      +{orderPhotos.length - 1}
                                    </span>
                                  )}
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 leading-snug">
                                  {order.items.map((i) => i.title).join(' + ')}
                                </h2>
                                <div className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                                  <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                                  <span className="truncate">
                                    г. {normalizeCity(order.city)} · {maskAddressForExchange(order.district, order.street)}
                                  </span>
                                </div>
                                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                                  {order.description}
                                </p>
                              </div>
                            </div>
                            {orderPhotos.length > 1 && (
                              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                                {orderPhotos.slice(1, 5).map((photoSrc, idx) => (
                                  <div
                                    key={`${order.id}-thumb-${idx}`}
                                    className="w-12 h-12 rounded-lg overflow-hidden shrink-0 border border-slate-200 dark:border-slate-800"
                                  >
                                    <OrderPhoto
                                      src={photoSrc}
                                      alt={`Фото ${idx + 2} по заказу ${order.number}`}
                                      className="w-full h-full"
                                    />
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {/* Economics Summary */}
                      <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-end justify-between gap-4">
                        <div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            Стоимость по прайсу
                          </div>
                          <div className="text-xl font-extrabold text-slate-900 dark:text-slate-100 font-mono-num">
                            {formatRub(order.totalPrice)}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            Комиссия к удержанию
                          </div>
                          <div className="text-sm font-bold text-slate-700 dark:text-slate-200 font-mono-num">
                            {formatRub(econ.executorTotalDebt)}
                            <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400 ml-1">
                              ({order.source === 'master' && settings.p2pRewardEnabled
                                ? `${settings.p2pRewardPercent}% + ${formatRub(settings.p2pFixedBonus)} + ${feeInfo.percent}%`
                                : `${feeInfo.percent}% площадка${feeInfo.usedDiscountBooster ? ' · скидка' : ''}`}
                              )
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div>
                      <button
                        type="button"
                        disabled={!claimCheck.allowed}
                        onClick={() => handleClaim(order)}
                        className={`w-full min-h-[48px] rounded-xl font-bold text-sm transition-colors flex items-center justify-center gap-2 ${
                          claimCheck.allowed
                            ? 'bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white cursor-pointer'
                            : 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-500 cursor-not-allowed'
                        }`}
                      >
                        <span>Забрать заказ</span>
                      </button>
                      {!claimCheck.allowed && claimCheck.reason && (
                        <p className="mt-1.5 text-[11px] font-medium text-rose-600 dark:text-rose-400 text-center">
                          {claimCheck.reason}
                        </p>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: POST P2P ORDER */}
      {tab === 'post' && (
        <form onSubmit={handlePostLead} className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 space-y-5">


            <ScreenshotOrderParserCard
              activePriceItems={activePriceItems}
              onApplyParsedOrder={handleApplyScreenshotParsed}
            />

            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h1 className="text-xl font-extrabold text-slate-900 dark:text-slate-100">
                    Скинуть заказ коллегам по прайсу
                  </h1>
                  <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
                    Выберите работы из единого прайса или загрузите скриншот выше — приложение рассчитает стоимость и ваше P2P-вознаграждение.
                  </p>
                </div>

              </div>

              {/* Unified Price Picker with Quantity */}
              <div className="space-y-2.5">
                {activePriceItems.map((item) => {
                  const chosen = postWorks.find((w) => w.priceItemId === item.id);
                  const qty = chosen?.quantity ?? 0;
                return (
                  <div
                    key={item.id}
                    className={`p-3 rounded-xl border flex items-center justify-between gap-3 ${
                      qty > 0
                        ? 'border-sky-600 bg-sky-50/60 dark:bg-sky-950/30 dark:border-sky-500'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {item.title}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-num">
                        {formatRub(item.basePrice)} / {item.unit}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {qty > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() => adjustPostWorkQty(item.id, -1)}
                            aria-label={`Уменьшить ${item.title}`}
                            className="min-h-[40px] min-w-[40px] rounded-lg border border-slate-300 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Minus className="w-4 h-4" aria-hidden="true" />
                          </button>
                          <span className="w-7 text-center text-sm font-bold font-mono-num text-slate-900 dark:text-slate-100">
                            {qty}
                          </span>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => adjustPostWorkQty(item.id, 1)}
                        aria-label={`Добавить ${item.title}`}
                        className="min-h-[40px] min-w-[40px] px-2.5 rounded-lg bg-slate-900 dark:bg-sky-600 text-white flex items-center justify-center gap-1 text-xs font-semibold hover:bg-slate-800 dark:hover:bg-sky-500 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" aria-hidden="true" />
                        {qty === 0 && <span className="hidden sm:inline">Добавить</span>}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* City + Address & Client */}
            <div className="pt-2 space-y-3">
              <CitySelect
                id="post-city"
                label="Город заказа"
                value={postCity}
                onChange={setPostCity}
                helperText="Заказ увидят мастера выбранного города (включая Telegram-уведомления)"
              />

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-start">
              <div>
                <label
                  htmlFor="post-district"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Район
                </label>
                <input
                  id="post-district"
                  type="text"
                  value={postDistrict}
                  onChange={(e) => setPostDistrict(e.target.value)}
                  placeholder="Например: Советский р-н"
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                />
              </div>
              <div>
                <label
                  htmlFor="post-street"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Улица и дом
                </label>
                <input
                  id="post-street"
                  type="text"
                  value={postStreet}
                  onChange={(e) => setPostStreet(e.target.value)}
                  placeholder="Например: Горького 12"
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                />
                {!postStreet.trim() ? (
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                    Достаточно ввести «Горького 12» — система сама определит улицу и дом.
                  </p>
                ) : parsedPostStreet.streetName && parsedPostStreet.hasHouseNumber ? (
                  <p
                    data-testid="post-street-parsed"
                    className="mt-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 leading-snug"
                  >
                    Улица: {parsedPostStreet.streetFull} · дом {parsedPostStreet.houseNumber}
                  </p>
                ) : parsedPostStreet.streetName ? (
                  <p
                    data-testid="post-street-parsed"
                    className="mt-1 text-[11px] text-amber-700 dark:text-amber-400 leading-snug"
                  >
                    Добавьте номер дома цифрой, например: {parsedPostStreet.streetName} 12
                  </p>
                ) : (
                  <p
                    data-testid="post-street-parsed"
                    className="mt-1 text-[11px] text-amber-700 dark:text-amber-400 leading-snug"
                  >
                    Укажите название улицы перед номером дома, например: Горького 12
                  </p>
                )}
              </div>
              <div>
                <label
                  htmlFor="post-apt"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Квартира
                </label>
                <input
                  id="post-apt"
                  type="text"
                  value={postApartment}
                  onChange={(e) => setPostApartment(e.target.value)}
                  placeholder="Например: 14"
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                />
              </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="post-phone"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Телефон клиента (скроется до взятия)
                </label>
                <input
                  id="post-phone"
                  type="tel"
                  value={postClientPhone}
                  onChange={(e) => setPostClientPhone(e.target.value)}
                  placeholder="+7 (920) 555-01-99"
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 tabular-nums"
                />
              </div>
              <div>
                <label
                  htmlFor="post-name"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Имя клиента
                </label>
                <input
                  id="post-name"
                  type="text"
                  value={postClientName}
                  onChange={(e) => setPostClientName(e.target.value)}
                  placeholder="Игорь"
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setPostUrgency('emergency')}
                className={`min-h-[44px] rounded-xl border text-xs font-semibold cursor-pointer ${
                  postUrgency === 'emergency'
                    ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                    : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                Срочно / Авария
              </button>
              <button
                type="button"
                onClick={() => setPostUrgency('planned')}
                className={`min-h-[44px] rounded-xl border text-xs font-semibold cursor-pointer ${
                  postUrgency === 'planned'
                    ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300'
                    : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                Планово
              </button>
            </div>

            {/* Multi-photo Breakdown & Repair Uploader */}
            <div className="space-y-2.5 pt-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Фотографии поломки и ремонтных моментов (до {MAX_ORDER_PHOTOS} шт.)
                </span>
                {postPhotos.length > 0 && (
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-bold font-mono-num text-sky-700 dark:text-sky-400">
                      Выбрано: {postPhotos.length} / {MAX_ORDER_PHOTOS}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPostPhotos([])}
                      className="min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                    >
                      Очистить все
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-2 min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer">
                  {postPhotosUploading ? (
                    <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Camera className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span>
                    {postPhotosUploading
                      ? 'Загрузка фото...'
                      : postPhotos.length > 0
                      ? 'Добавить ещё фото'
                      : 'Загрузить фото (1 или несколько)'}
                  </span>
                  <input
                    id="post-order-photos-input"
                    type="file"
                    accept="image/*"
                    multiple
                    disabled={postPhotosUploading}
                    onChange={(e) => {
                      void handlePostPhotosUpload(e.target.files);
                      e.target.value = '';
                    }}
                    className="sr-only"
                  />
                </label>

                {DEMO_ORDER_PHOTOS.map((sample) => {
                  const isSelected = postPhotos.includes(sample.url);
                  return (
                    <button
                      key={sample.label}
                      type="button"
                      onClick={() => toggleDemoPostPhoto(sample.url)}
                      className={`min-h-[44px] px-3 rounded-xl border text-xs font-medium transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                        isSelected
                          ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300'
                          : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {isSelected && <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                      <span>Пример: {sample.label}</span>
                    </button>
                  );
                })}
              </div>

              {postPhotos.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
                  {postPhotos.map((photoSrc, idx) => (
                    <div
                      key={`${photoSrc.slice(0, 48)}-${idx}`}
                      className="relative group h-24 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800"
                    >
                      <OrderPhoto
                        src={photoSrc}
                        alt={`Фото поломки ${idx + 1}`}
                        className="w-full h-full"
                      />
                      <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-slate-900/75 text-white text-[10px] font-bold font-mono-num">
                        {idx + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() => removePostPhoto(idx)}
                        aria-label={`Удалить фото ${idx + 1}`}
                        className="absolute top-1 right-1 min-h-[28px] min-w-[28px] rounded-lg bg-slate-900/75 hover:bg-rose-600 text-white flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Фотографии видны мастерам до выполнения работы и автоматически удаляются после закрытия заказа.
              </p>
            </div>

            <div>
              <label
                htmlFor="post-comment"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Комментарий коллеге
              </label>
              <textarea
                id="post-comment"
                rows={2}
                value={postComment}
                onChange={(e) => setPostComment(e.target.value)}
                placeholder="Детали по материалам, доступу или времени визита"
                className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            </div>
          </div>

          {/* Reward Calculator Column */}
          <div className="space-y-4">
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 sticky top-20">
              <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
                Расчёт P2P-вознаграждения
              </h2>

              <div className="space-y-2.5 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-slate-600 dark:text-slate-400">Сумма по прайсу</span>
                  <span className="font-bold font-mono-num text-slate-900 dark:text-slate-100">
                    {formatRub(postTotal)}
                  </span>
                </div>
                {settings.p2pRewardEnabled ? (
                  <>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-600 dark:text-slate-400">
                        Процент ({settings.p2pRewardPercent}%)
                      </span>
                      <span className="font-semibold font-mono-num text-emerald-700 dark:text-emerald-400">
                        +{formatRub(postEconomics.p2pPercentAmount)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-600 dark:text-slate-400">Бонус за лид</span>
                      <span className="font-semibold font-mono-num text-emerald-700 dark:text-emerald-400">
                        +{formatRub(postEconomics.p2pFixedAmount)}
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="text-xs text-amber-700 dark:text-amber-400">
                    Денежное P2P-вознаграждение временно отключено администратором.
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <span className="text-slate-600 dark:text-slate-400">Прирост рейтинга</span>
                  <span className="font-semibold font-mono-num text-sky-700 dark:text-sky-400">
                    +5 баллов
                  </span>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Вы получите
                </span>
                <span className="text-2xl font-extrabold text-emerald-700 dark:text-emerald-400 font-mono-num">
                  {formatRub(postEconomics.senderReward)}
                </span>
              </div>

              <label className="min-h-[44px] flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                <input
                  id="post-lead-consent"
                  type="checkbox"
                  checked={postLeadConsentAccepted}
                  onChange={(e) => {
                    setPostLeadConsentAccepted(e.target.checked);
                    if (e.target.checked) setPostError('');
                  }}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-sky-700 focus:ring-sky-600 shrink-0 cursor-pointer"
                />
                <span className="leading-relaxed">
                  Подтверждаю наличие согласия клиента на передачу его телефона, адреса и фото партнёру биржи для выполнения заказа (
                  <button
                    type="button"
                    onClick={() => openPrivacyModal('p2p')}
                    className="font-semibold text-sky-700 dark:text-sky-400 underline cursor-pointer"
                  >
                    152-ФЗ
                  </button>
                  ).
                </span>
              </label>

              {postError && (
                <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {postError}
                </p>
              )}

              <button
                type="submit"
                className="w-full min-h-[52px] rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Send className="w-4 h-4" aria-hidden="true" />
                <span>Разместить на бирже</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {/* TAB 3: ACTIVE ORDERS */}
      {tab === 'active' && (
        <div className="space-y-6">
          <div>
            <h1 className="text-xl font-extrabold text-slate-900 dark:text-slate-100">
              Заказы в работе
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              Полные адреса и телефоны открыты. Отмечайте этапы выезда и закрывайте итоговый чек.
            </p>
          </div>

          {activeMasterOrders.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center">
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Сейчас у вас нет активных заказов в работе.
              </p>
              <button
                type="button"
                onClick={() => setTab('exchange')}
                className="mt-4 min-h-[44px] px-5 rounded-xl bg-sky-700 text-white text-sm font-semibold hover:bg-sky-800 cursor-pointer"
              >
                Перейти на биржу
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {activeMasterOrders.map((order) => {
                const sender = order.senderMasterId
                  ? masters.find((m) => m.id === order.senderMasterId)
                  : undefined;
                const inputVal = finalAmounts[order.id] ?? String(order.totalPrice);
                const numericFinal = Number(inputVal) > 0 ? Number(inputVal) : order.totalPrice;
                const econ = calculateLeadEconomics(
                  numericFinal,
                  order.source,
                  settings,
                  activeMaster
                );
                const minAllowedPrice = calculateMinimumOrderPrice(order);
                const pinVal = pinInputs[order.id] ?? '';
                const orderCompletionErr = completionErrors[order.id];

                return (
                  <article
                    key={order.id}
                    className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          <span className="font-mono-num font-bold text-slate-800 dark:text-slate-200">
                            {order.number}
                          </span>
                          <span aria-hidden="true"> · </span>
                          <span className="text-sky-700 dark:text-sky-400 font-semibold">
                            {order.status === 'assigned'
                              ? 'Принят'
                              : order.status === 'en_route'
                              ? 'Выехал'
                              : 'На объекте'}
                          </span>
                          {order.leadChannel === 'avito' && (
                            <>
                              <span aria-hidden="true"> · </span>
                              <span className="inline-flex items-center gap-1 font-bold text-indigo-700 dark:text-indigo-400">
                                <Zap className="w-3 h-3" aria-hidden="true" />
                                Авито-партнер
                              </span>
                            </>
                          )}
                          {sender && (
                            <>
                              <span aria-hidden="true"> · </span>
                              <span>
                                {order.leadChannel === 'avito'
                                  ? `С Авито (от мастера ${sender.fullName})`
                                  : `От ${sender.fullName}`}
                              </span>
                            </>
                          )}
                        </div>
                        <h2 className="mt-1 text-base font-bold text-slate-900 dark:text-slate-100">
                          {order.items.map((i) => i.title).join(', ')}
                        </h2>
                      </div>
                      <span className="text-lg font-extrabold font-mono-num text-slate-900 dark:text-slate-100 shrink-0">
                        {formatRub(order.totalPrice)}
                      </span>
                    </div>

                    {/* Unlocked Address & Phone */}
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 text-sm">
                      <div className="flex items-start gap-2 text-slate-800 dark:text-slate-200 font-medium">
                        <MapPin className="w-4 h-4 text-sky-700 dark:text-sky-400 mt-0.5 shrink-0" aria-hidden="true" />
                        <span>
                          г. {normalizeCity(order.city)},{' '}
                          {formatFullAddress(order.district, order.street, order.apartment)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <a
                          href={`tel:${order.clientPhone.replace(/[^\d+]/g, '')}`}
                          className="inline-flex items-center gap-2 font-bold text-sky-700 dark:text-sky-400 hover:underline tabular-nums"
                        >
                          <Phone className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>{order.clientPhone}</span>
                        </a>
                        {order.clientName && (
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {order.clientName}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 pt-1">
                        {order.description}
                      </p>
                    </div>

                    {/* Breakdown & Repair Photos attached to the order */}
                    {(() => {
                      const beforePhotos = getOrderPhotos(order);
                      if (beforePhotos.length === 0) return null;
                      return (
                        <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                          <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                            Фотографии поломки и ремонта ({beforePhotos.length} шт.)
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            {beforePhotos.map((src, idx) => (
                              <div
                                key={`${order.id}-before-${idx}`}
                                className="h-20 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800"
                              >
                                <OrderPhoto
                                  src={src}
                                  alt={`Фото поломки ${idx + 1} по заказу ${order.number}`}
                                  className="w-full h-full"
                                />
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })()}

                    {/* Field Status Actions */}
                    {order.status === 'assigned' && (
                      <button
                        type="button"
                        onClick={() => advanceOrderStatus(order.id, 'en_route')}
                        className="w-full min-h-[52px] rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Navigation className="w-4 h-4" aria-hidden="true" />
                        <span>Выехал</span>
                      </button>
                    )}

                    {order.status === 'en_route' && (
                      <button
                        type="button"
                        onClick={() => advanceOrderStatus(order.id, 'on_site')}
                        className="w-full min-h-[52px] rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <MapPin className="w-4 h-4" aria-hidden="true" />
                        <span>На объекте</span>
                      </button>
                    )}

                    {order.status === 'on_site' && (
                      <div className="space-y-3.5 pt-1">
                        {/* Mandatory Before/After Photo Report Block */}
                        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                              Фотоотчёт выполненной работы («После»)
                            </span>
                            {order.afterPhotoUrl && (
                              <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                                Загружено
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <label className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
                              <Camera className="w-4 h-4" aria-hidden="true" />
                              <span>{order.afterPhotoUrl ? 'Заменить фото' : 'Загрузить фото «После»'}</span>
                              <input
                                type="file"
                                accept="image/*"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) handleAfterPhotoUpload(order.id, f);
                                }}
                                className="sr-only"
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() => attachOrderAfterPhoto(order.id, PHOTO_LEAKY_FAUCET)}
                              className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              Пример фото «После»
                            </button>
                          </div>
                          {order.afterPhotoUrl && (
                            <div className="space-y-1 pt-1">
                              <div className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                                После работ
                              </div>
                              <div className="h-28 w-44 rounded-lg overflow-hidden border border-emerald-200 dark:border-emerald-800">
                                <OrderPhoto src={order.afterPhotoUrl} alt="После работ" className="w-full h-full" />
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Final Check (Anti-dumping floor) & 4-digit Client PIN */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label
                              htmlFor={`final-check-${order.id}`}
                              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                            >
                              Финальный чек (мин. {formatRub(minAllowedPrice)})
                            </label>
                            <input
                              id={`final-check-${order.id}`}
                              type="number"
                              min={minAllowedPrice}
                              step={100}
                              value={inputVal}
                              onChange={(e) =>
                                setFinalAmounts((prev) => ({
                                  ...prev,
                                  [order.id]: e.target.value,
                                }))
                              }
                              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-right font-bold font-mono-num text-slate-900 dark:text-slate-100"
                            />
                          </div>

                          <div>
                            <label
                              htmlFor={`pin-code-${order.id}`}
                              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                            >
                              PIN-код клиента (4 цифры)
                            </label>
                            <div className="relative">
                              <KeyRound
                                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                                aria-hidden="true"
                              />
                              <input
                                id={`pin-code-${order.id}`}
                                type="text"
                                inputMode="numeric"
                                maxLength={4}
                                value={pinVal}
                                onChange={(e) =>
                                  setPinInputs((prev) => ({
                                    ...prev,
                                    [order.id]: e.target.value.replace(/\D/g, ''),
                                  }))
                                }
                                placeholder="Или фото «После»"
                                className="w-full min-h-[44px] pl-9 pr-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-bold font-mono-num text-slate-900 dark:text-slate-100"
                              />
                            </div>
                          </div>
                        </div>

                        <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between">
                          <span>Учтётся комиссия в долг:</span>
                          <span className="font-bold font-mono-num text-slate-800 dark:text-slate-200">
                            {formatRub(econ.executorTotalDebt)}
                          </span>
                        </div>

                        {orderCompletionErr && (
                          <div
                            role="alert"
                            className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-300"
                          >
                            {orderCompletionErr}
                          </div>
                        )}

                        <button
                          type="button"
                          onClick={() => handleCompleteOrder(order)}
                          className="w-full min-h-[52px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                        >
                          <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
                          <span>Заказ выполнен</span>
                        </button>
                      </div>
                    )}

                    {/* Anti-Collusion Cancel Button */}
                    <button
                      type="button"
                      onClick={() => {
                        setCancelError('');
                        setCancelReasonInput(CANCEL_PRESETS[0]);
                        setCancellingOrder(order);
                      }}
                      className="w-full min-h-[42px] rounded-xl border border-rose-200 dark:border-rose-900 text-xs font-semibold text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <XCircle className="w-4 h-4" aria-hidden="true" />
                      <span>Отменить / Клиент отказался</span>
                    </button>
                  </article>
                );
              })}
            </div>
          )}

          {completedMasterOrders.length > 0 && (
            <div className="pt-4 space-y-3">
              <h2 className="text-sm font-bold text-slate-700 dark:text-slate-300">
                Архив выполненных заказов ({completedMasterOrders.length})
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {completedMasterOrders.slice(0, 6).map((o) => {
                  const archivedPhotos = getOrderPhotos(o);
                  return (
                    <div
                      key={o.id}
                      className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-num">
                            {o.number} · Выполнен
                          </div>
                          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {o.items.map((i) => i.title).join(', ')}
                          </div>
                        </div>
                        <span className="text-sm font-bold font-mono-num text-emerald-700 dark:text-emerald-400 shrink-0">
                          {formatRub(o.totalPrice)}
                        </span>
                      </div>
                      {archivedPhotos.length > 0 || o.afterPhotoUrl ? (
                        <div className="grid grid-cols-2 gap-2">
                          {archivedPhotos[0] && (
                            <div className="h-16 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 relative">
                              <OrderPhoto src={archivedPhotos[0]} alt="До" className="w-full h-full" />
                            </div>
                          )}
                          {o.afterPhotoUrl && (
                            <div className="h-16 rounded-lg overflow-hidden border border-emerald-200 dark:border-emerald-800 relative">
                              <OrderPhoto src={o.afterPhotoUrl} alt="После" className="w-full h-full" />
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="text-[11px] text-slate-400 dark:text-slate-500 flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                          <span>Фотографии заказа очищены после выполнения</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: CHAT & ADMIN SUPPORT */}
      {tab === 'chat' && activeMaster && (
        <ChatWorkspace
          mode="master"
          externalGeneralDraft={pendingGeneralChatDraft}
          onExternalDraftApplied={() => setPendingGeneralChatDraft(null)}
        />
      )}

      {/* TAB 5: BALANCE & PROFILE */}
      {tab === 'profile' && activeMaster && (
        <div className="space-y-5">
          {/* Accounting Balance Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Мне должны (за переданные заказы)
                </div>
                <div className="mt-2 text-3xl font-extrabold text-emerald-700 dark:text-emerald-400 font-mono-num">
                  {formatRub(activeMaster.receivableBalance)}
                </div>
                <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  Всего заработано на передаче: {formatRub(activeMaster.earnedFromReferrals)}
                </div>
                {supplierReceivables && supplierReceivables.debtors.length > 0 && (
                  <div className="mt-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                    Должников в учёте: {supplierReceivables.debtors.length} · По заказам:{' '}
                    {formatRub(supplierReceivables.totalTrackedReceivable)}
                  </div>
                )}
                {incomingP2pReceipts.length > 0 && (
                  <div className="mt-2 text-xs font-bold text-amber-700 dark:text-amber-400">
                    Ожидают вашего подтверждения по СБП: {incomingP2pReceipts.length}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowSupplierReceivablesModal(true)}
                  className="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                >
                  <Users className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {supplierReceivables && supplierReceivables.debtors.length > 0
                      ? `Кто должен (${supplierReceivables.debtors.length}) · Написать в общий чат`
                      : 'Кто должен · Написать в общий чат'}
                  </span>
                </button>
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Мой общий долг по комиссиям (площадке и коллегам)
                </div>
                <div
                  className={`mt-2 text-3xl font-extrabold font-mono-num ${
                    activeMaster.debtBalance > 0
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-900 dark:text-slate-100'
                  }`}
                >
                  {formatRub(activeMaster.debtBalance)}
                </div>
                <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {(() => {
                    const limits = getEffectiveLeagueLimits(activeMaster, settings);
                    return debtBlockStatus.shouldBlock
                      ? 'Статус: заблокирован до погашения долга'
                      : `Активен · Лимит: ${formatRub(limits.debtLimit)} · Срок: ${limits.graceHours} ч${
                          limits.shieldActive ? ` (щит +24ч, ещё ${limits.shieldRemainingHours}ч)` : ''
                        }`;
                  })()}
                </div>
                {settlementBreakdown && activeMaster.debtBalance > 0 && (
                  <div className="mt-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                    Коллегам (P2P): {formatRub(settlementBreakdown.totalP2pDue)} · Площадке:{' '}
                    {formatRub(settlementBreakdown.totalPlatformDue)}
                  </div>
                )}
              </div>

              {(activeMaster.debtBalance > 0 || activeMaster.isBlocked) && settlementBreakdown && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {settlementBreakdown.totalPlatformDue > 0 ||
                  settlementBreakdown.p2pDebtsByCreditor.length === 0 ? (
                    <button
                      type="button"
                      onClick={() =>
                        openSbpReceiptModal({
                          targetType: 'platform',
                          amount:
                            settlementBreakdown.totalPlatformDue > 0
                              ? settlementBreakdown.totalPlatformDue
                              : activeMaster.debtBalance,
                          bankName: selectedPlatformBank,
                          recipientPhone: settings.platformSbpPhone || '+7 (999) 777-55-33',
                        })
                      }
                      className="min-h-[44px] px-4 rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                    >
                      <Receipt className="w-4 h-4" aria-hidden="true" />
                      <span>Оплатить площадке по СБП</span>
                    </button>
                  ) : (
                    <a
                      href="#sbp-settlements"
                      className="min-h-[44px] px-4 rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center gap-2"
                    >
                      <Landmark className="w-4 h-4" aria-hidden="true" />
                      <span>К расчётам по СБП</span>
                    </a>
                  )}
                  {masterReceipts.some((r) => r.status === 'pending') && (
                    <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                      Есть чек на проверке
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Separated SBP Settlements Section (Track A: P2P Suppliers, Track B: Platform Fee) */}
          {settlementBreakdown && (
            <div id="sbp-settlements" className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <Landmark className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                    <span>Расчёты по СБП после заказов</span>
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                    Раздельный перевод вознаграждения мастеру-поставщику и комиссии площадки по номеру телефона с выбором банка.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Track A: P2P Settlement with Supplier Masters */}
                <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                        Расчёт с мастерами-поставщиками (P2P)
                      </div>
                      <h3 className="text-sm font-extrabold text-slate-900 dark:text-slate-100 mt-0.5">
                        Перевод коллегам за переданные заказы
                      </h3>
                    </div>
                    <span className="text-lg font-extrabold font-mono-num text-slate-900 dark:text-slate-100 shrink-0">
                      {formatRub(settlementBreakdown.totalP2pDue)}
                    </span>
                  </div>

                  {settlementBreakdown.p2pDebtsByCreditor.length > 0 ? (
                    <div className="space-y-3">
                      {settlementBreakdown.p2pDebtsByCreditor.map((item) => {
                        const chosenBank =
                          selectedP2pBanks[item.creditorId] ||
                          item.creditorSbpBankName ||
                          RUSSIAN_SBP_BANKS[0];
                        const pendingForCreditor = masterReceipts.some(
                          (r) =>
                            r.status === 'pending' &&
                            r.targetType === 'p2p_master' &&
                            r.creditorMasterId === item.creditorId
                        );
                        const telDigits = normalizePhoneDigits(
                          item.creditorSbpPhone || item.creditorPhone
                        );
                        const cleanTg = normalizeTelegramUsername(item.creditorTelegramUsername);

                        return (
                          <div
                            key={item.creditorId}
                            className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0 space-y-1">
                                <div className="text-sm font-extrabold text-slate-900 dark:text-slate-100 truncate">
                                  {item.creditorName}
                                </div>
                                {item.orderNumbers.length > 0 && (
                                  <div className="flex flex-wrap gap-1.5">
                                    {item.orderNumbers.map((num) => (
                                      <span
                                        key={num}
                                        className="px-2 py-0.5 rounded-md bg-slate-200/80 dark:bg-slate-800 text-[11px] font-bold font-mono-num text-slate-700 dark:text-slate-300"
                                      >
                                        {num}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                              <div className="text-right shrink-0">
                                <div className="text-base font-extrabold font-mono-num text-rose-600 dark:text-rose-400">
                                  {formatRub(item.amount)}
                                </div>
                                {pendingForCreditor && (
                                  <span className="inline-block mt-1 px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/60 text-[11px] font-bold text-amber-800 dark:text-amber-300">
                                    Чек на проверке
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-slate-500 dark:text-slate-400">
                                  Банк получателя:
                                </span>
                                <span className="font-bold text-slate-900 dark:text-slate-100">
                                  {item.creditorSbpBankName || 'Банк не задан (выберите ниже)'}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-slate-500 dark:text-slate-400">
                                  Телефон СБП:
                                </span>
                                <span className="font-bold font-mono-num text-slate-900 dark:text-slate-100">
                                  {item.creditorSbpPhone || 'Не указан'}
                                </span>
                              </div>

                              <div className="flex flex-wrap gap-2 pt-1">
                                {item.creditorSbpPhone && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      copySbpValue(`p2p-${item.creditorId}`, item.creditorSbpPhone)
                                    }
                                    className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                                  >
                                    {copiedSbpKey === `p2p-${item.creditorId}` ? (
                                      <>
                                        <Check className="w-4 h-4 text-emerald-600" aria-hidden="true" />
                                        <span>Телефон скопирован</span>
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="w-4 h-4" aria-hidden="true" />
                                        <span>Копировать телефон</span>
                                      </>
                                    )}
                                  </button>
                                )}
                                {telDigits && (
                                  <a
                                    href={`tel:+${telDigits}`}
                                    className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
                                  >
                                    <Phone className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                                    <span>Позвонить</span>
                                  </a>
                                )}
                                {cleanTg && (
                                  <a
                                    href={`https://t.me/${cleanTg.replace(/^@/, '')}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
                                  >
                                    <Send className="w-4 h-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                                    <span>Telegram</span>
                                  </a>
                                )}
                              </div>
                            </div>

                            <div className="space-y-1.5">
                              <label
                                htmlFor={`p2p-bank-${item.creditorId}`}
                                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                              >
                                Выберите банк получателя для СБП
                              </label>
                              <select
                                id={`p2p-bank-${item.creditorId}`}
                                value={chosenBank}
                                onChange={(e) =>
                                  setSelectedP2pBanks((prev) => ({
                                    ...prev,
                                    [item.creditorId]: e.target.value,
                                  }))
                                }
                                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-semibold text-slate-900 dark:text-slate-100"
                              >
                                {RUSSIAN_SBP_BANKS.map((bank) => (
                                  <option key={bank} value={bank}>
                                    {bank}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <button
                              type="button"
                              onClick={() =>
                                openSbpReceiptModal({
                                  targetType: 'p2p_master',
                                  amount: item.amount,
                                  creditorMasterId: item.creditorId,
                                  creditorName: item.creditorName,
                                  orderId: item.orderIds[0],
                                  orderNumbers: item.orderNumbers,
                                  bankName: chosenBank,
                                  recipientPhone: item.creditorSbpPhone || item.creditorPhone,
                                })
                              }
                              className="w-full min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                            >
                              <Receipt className="w-4 h-4" aria-hidden="true" />
                              <span>Оплатить по СБП и прикрепить чек</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
                      Нет неоплаченных P2P-долгов перед мастерами-поставщиками.
                    </div>
                  )}

                  {/* Incoming P2P transfers waiting for supplier confirmation */}
                  {incomingP2pReceipts.length > 0 && (
                    <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
                      <div className="text-xs font-extrabold text-emerald-800 dark:text-emerald-300">
                        Входящие переводы по СБП от коллег ({incomingP2pReceipts.length})
                      </div>
                      {incomingP2pReceipts.map((rcpt) => {
                        const payer = masters.find((m) => m.id === rcpt.masterId);
                        return (
                          <div
                            key={rcpt.id}
                            className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-900/60 space-y-3"
                          >
                            <div className="flex items-start gap-3">
                              <OrderPhoto
                                src={rcpt.receiptUrl}
                                alt={`Чек перевода от ${payer?.fullName ?? rcpt.masterId}`}
                                className="w-16 h-16 rounded-xl shrink-0 border border-emerald-200 dark:border-emerald-800"
                              />
                              <div className="min-w-0 space-y-1 text-xs">
                                <div className="font-extrabold text-slate-900 dark:text-slate-100">
                                  От: {payer?.fullName ?? rcpt.masterId} ·{' '}
                                  <span className="font-mono-num text-emerald-700 dark:text-emerald-400">
                                    {formatRub(rcpt.amount)}
                                  </span>
                                </div>
                                {(rcpt.bankName || rcpt.recipientPhone) && (
                                  <div className="text-slate-600 dark:text-slate-300 font-mono-num">
                                    {[rcpt.bankName, rcpt.recipientPhone].filter(Boolean).join(' · ')}
                                  </div>
                                )}
                                {rcpt.comment && (
                                  <p className="text-slate-600 dark:text-slate-400 line-clamp-2">
                                    {rcpt.comment}
                                  </p>
                                )}
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={confirmingP2pReceiptId === rcpt.id}
                              onClick={() => handleConfirmIncomingP2p(rcpt.id)}
                              className="w-full min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                            >
                              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                              <span>
                                {confirmingP2pReceiptId === rcpt.id
                                  ? 'Подтверждаем...'
                                  : 'Подтвердить получение по СБП'}
                              </span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Track B: Platform Fee SBP Settlement */}
                {(() => {
                  const myPendingOffsets = payoutRequests.filter(
                    (r) =>
                      r.status === 'awaiting_confirmation' &&
                      r.assigned_master_id === activeMaster.id
                  );
                  const blockedOrderIds = orders
                    .filter((o) => o.assignedMasterId === activeMaster.id)
                    .map((o) => o.id);
                  const blockedClientKeys = [
                    normalizeClientPayoutKey(activeMaster.phone || ''),
                    normalizeClientPayoutKey(activeMaster.sbpPhone || ''),
                  ].filter(Boolean);
                  const matchedOffsetIdx = findBestPayoutRequestForMaster(
                    payoutRequests,
                    activeMaster.debtBalance,
                    {
                      masterId: activeMaster.id,
                      masterPhone: activeMaster.phone || activeMaster.sbpPhone,
                      blockedOrderIds,
                      blockedClientKeys,
                    }
                  );
                  const matchedOffset =
                    matchedOffsetIdx >= 0 ? payoutRequests[matchedOffsetIdx] : null;
                  const basePlatformDue =
                    settlementBreakdown.totalPlatformDue > 0
                      ? settlementBreakdown.totalPlatformDue
                      : activeMaster.debtBalance;
                  const remainingAfterOffset = matchedOffset
                    ? Math.max(0, basePlatformDue - matchedOffset.amount)
                    : basePlatformDue;

                  return (
                    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between gap-4">
                      <div className="space-y-4">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <div className="text-[11px] font-bold uppercase tracking-wider text-sky-700 dark:text-sky-400">
                              Расчёт с площадкой (ставка лиги:{' '}
                              {getEffectivePlatformFeePercent(activeMaster, settings, 'client').percent}%)
                            </div>
                            <h3 className="text-sm font-extrabold text-slate-900 dark:text-slate-100 mt-0.5">
                              {matchedOffset
                                ? 'Погасить долг перед площадкой (доступен взаимозачёт)'
                                : 'Перевод по СБП администратору биржи'}
                            </h3>
                          </div>
                          <span className="text-lg font-extrabold font-mono-num text-slate-900 dark:text-slate-100 shrink-0">
                            {formatRub(settlementBreakdown.totalPlatformDue)}
                          </span>
                        </div>

                        {myPendingOffsets.map((pendingReq) => (
                          <div
                            key={pendingReq.id}
                            className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-1"
                          >
                            <div className="font-bold">
                              Взаимозачёт на {formatRub(pendingReq.amount)} отправлен
                            </div>
                            <div>
                              Ожидает подтверждения получения от реферера / админа (получатель:{' '}
                              {maskReferrerNameForMaster(pendingReq.clientName)}, {pendingReq.payout_bank}).
                            </div>
                          </div>
                        ))}

                        {matchedOffset && (
                          <div
                            data-testid="master-p2p-offset-card"
                            className="p-4 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/25 border-2 border-emerald-400 dark:border-emerald-700 space-y-3 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-extrabold text-emerald-900 dark:text-emerald-200">
                                Взаимозачёт с площадкой: перевод рефереру
                              </span>
                              <span className="text-sm font-extrabold font-mono-num text-emerald-800 dark:text-emerald-300">
                                {formatRub(matchedOffset.amount)}
                              </span>
                            </div>
                            <p className="text-emerald-800/90 dark:text-emerald-200/90 leading-relaxed">
                              Переведите указанную сумму по СБП заказчику-рефереру. После подтверждения получения ваш долг перед площадкой уменьшится на{' '}
                              <span className="font-bold">{formatRub(matchedOffset.amount)}</span>.
                            </p>
                            <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-slate-500 dark:text-slate-400">Получатель:</span>
                                <span className="font-bold text-slate-900 dark:text-slate-100">
                                  {maskReferrerNameForMaster(matchedOffset.clientName)}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-slate-500 dark:text-slate-400">Банк:</span>
                                <span className="font-bold text-slate-900 dark:text-slate-100">
                                  {matchedOffset.payout_bank}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-slate-500 dark:text-slate-400">Телефон СБП:</span>
                                <span className="font-bold font-mono-num text-slate-900 dark:text-slate-100">
                                  {matchedOffset.payout_phone}
                                </span>
                              </div>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  copySbpValue(`offset-phone-${matchedOffset.id}`, matchedOffset.payout_phone)
                                }
                                className="min-h-[38px] px-3 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 font-semibold text-emerald-900 dark:text-emerald-200 inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                {copiedSbpKey === `offset-phone-${matchedOffset.id}` ? (
                                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                                )}
                                <span>Копировать телефон</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  copySbpValue(
                                    `offset-amt-${matchedOffset.id}`,
                                    String(matchedOffset.amount)
                                  )
                                }
                                className="min-h-[38px] px-3 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 font-semibold text-emerald-900 dark:text-emerald-200 inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                {copiedSbpKey === `offset-amt-${matchedOffset.id}` ? (
                                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                                )}
                                <span>Копировать сумму</span>
                              </button>
                            </div>

                            <div className="space-y-2 pt-1">
                              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                                Скриншот чека перевода рефереру
                              </label>
                              <input
                                type="file"
                                accept="image/*"
                                onChange={async (e) => {
                                  const file = e.target.files?.[0];
                                  if (!file) return;
                                  setOffsetFeedback(null);
                                  try {
                                    const url = await uploadJobPhoto(`offset-${activeMaster.id}`, file);
                                    setOffsetReceiptUrl(url);
                                  } catch {
                                    setOffsetFeedback({
                                      type: 'err',
                                      text: 'Не удалось загрузить файл чека. Попробуйте другое изображение.',
                                    });
                                  }
                                }}
                                className="block w-full text-[11px] text-slate-600 dark:text-slate-300 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-emerald-700 file:text-white file:text-[11px] file:font-semibold file:cursor-pointer"
                              />
                              {offsetReceiptUrl && (
                                <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                                  Чек прикреплён и готов к отправке.
                                </p>
                              )}
                              <input
                                type="text"
                                value={offsetComment}
                                onChange={(e) => setOffsetComment(e.target.value)}
                                placeholder="Комментарий к переводу (необязательно)"
                                className="w-full min-h-[38px] px-3 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                              />
                              <button
                                type="button"
                                disabled={offsetSubmitting || !offsetReceiptUrl}
                                onClick={async () => {
                                  setOffsetFeedback(null);
                                  setOffsetSubmitting(true);
                                  try {
                                    const res = await markPayoutRequestTransferred({
                                      requestId: matchedOffset.id,
                                      masterId: activeMaster.id,
                                      receiptUrl: offsetReceiptUrl,
                                      comment: offsetComment.trim() || undefined,
                                    });
                                    if (!res.ok) {
                                      setOffsetFeedback({ type: 'err', text: res.error });
                                      return;
                                    }
                                    setOffsetReceiptUrl('');
                                    setOffsetComment('');
                                    setOffsetFeedback({
                                      type: 'ok',
                                      text: 'Перевод отмечен. Ожидает подтверждения получения от реферера / админа.',
                                    });
                                  } finally {
                                    setOffsetSubmitting(false);
                                  }
                                }}
                                className="w-full min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                              >
                                {offsetSubmitting ? 'Отправляем...' : 'Я перевёл'}
                              </button>
                            </div>
                          </div>
                        )}

                        {offsetFeedback && (
                          <p
                            role={offsetFeedback.type === 'err' ? 'alert' : 'status'}
                            className={`text-xs font-semibold ${
                              offsetFeedback.type === 'err'
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {offsetFeedback.text}
                          </p>
                        )}

                        {settlementBreakdown.unallocatedDebt > 0 && (
                          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            Включая накопленный остаток прошлых периодов: {formatRub(settlementBreakdown.unallocatedDebt)}.
                          </p>
                        )}

                        {matchedOffset && remainingAfterOffset > 0 && (
                          <div className="p-2.5 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 text-xs font-semibold text-sky-900 dark:text-sky-200">
                            Остаток долга сверх взаимозачёта ({formatRub(remainingAfterOffset)}) переведите по реквизитам площадки ниже.
                          </div>
                        )}

                        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-slate-500 dark:text-slate-400">
                              Рекомендуемый банк площадки:
                            </span>
                            <span className="font-bold text-slate-900 dark:text-slate-100">
                              {settings.platformSbpBankName || RUSSIAN_SBP_BANKS[0]}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-slate-500 dark:text-slate-400">
                              Телефон СБП площадки:
                            </span>
                            <span className="font-bold font-mono-num text-slate-900 dark:text-slate-100">
                              {settings.platformSbpPhone || '+7 (999) 777-55-33'}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              copySbpValue(
                                'platform',
                                settings.platformSbpPhone || '+7 (999) 777-55-33'
                              )
                            }
                            className="min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            {copiedSbpKey === 'platform' ? (
                              <>
                                <Check className="w-4 h-4 text-emerald-600" aria-hidden="true" />
                                <span>Телефон площадки скопирован</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-4 h-4" aria-hidden="true" />
                                <span>Копировать телефон площадки</span>
                              </>
                            )}
                          </button>
                        </div>

                        <div className="space-y-1.5">
                          <label
                            htmlFor="platform-sbp-bank-select"
                            className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                          >
                            Банк перевода площадке по СБП
                          </label>
                          <select
                            id="platform-sbp-bank-select"
                            value={selectedPlatformBank}
                            onChange={(e) => setSelectedPlatformBank(e.target.value)}
                            className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-semibold text-slate-900 dark:text-slate-100"
                          >
                            {RUSSIAN_SBP_BANKS.map((bank) => (
                              <option key={bank} value={bank}>
                                {bank}
                              </option>
                            ))}
                          </select>
                        </div>

                        {masterReceipts.some(
                          (r) => r.status === 'pending' && r.targetType !== 'p2p_master'
                        ) && (
                          <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs font-semibold text-amber-800 dark:text-amber-300">
                            Чек оплаты комиссии площадки уже отправлен и находится на проверке у администратора.
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={
                          settlementBreakdown.totalPlatformDue <= 0 &&
                          activeMaster.debtBalance <= 0 &&
                          !activeMaster.isBlocked
                        }
                        onClick={() =>
                          openSbpReceiptModal({
                            targetType: 'platform',
                            amount: remainingAfterOffset,
                            bankName: selectedPlatformBank,
                            recipientPhone: settings.platformSbpPhone || '+7 (999) 777-55-33',
                          })
                        }
                        className="w-full min-h-[44px] px-4 rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <Receipt className="w-4 h-4" aria-hidden="true" />
                        <span>
                          {remainingAfterOffset > 0
                            ? matchedOffset
                              ? `Оплатить остаток площадке (${formatRub(remainingAfterOffset)})`
                              : `Оплатить площадке по СБП (${formatRub(remainingAfterOffset)})`
                            : matchedOffset
                            ? 'Весь долг закрывается взаимозачётом'
                            : 'Задолженность перед площадкой отсутствует'}
                        </span>
                      </button>
                    </div>
                  );
                })()}
              </div>
            </div>
          )}

          {/* Master's Own SBP Requisites (as Supplier Master) */}
          <form
            onSubmit={handleSaveMasterSbp}
            className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Smartphone className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  <span>Приём P2P-выплат от мастеров</span>
                </div>
                <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100 mt-0.5">
                  Мои реквизиты СБП для получения вознаграждений
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  Коллеги увидят выбранный вами банк и номер телефона СБП после завершения переданных вами заказов.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSbpPhoneInput(activeMaster.phone)}
                className="min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Подставить мой телефон
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <div>
                <label
                  htmlFor="master-sbp-phone"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Телефон для СБП
                </label>
                <input
                  id="master-sbp-phone"
                  type="tel"
                  value={sbpPhoneInput}
                  onChange={(e) => setSbpPhoneInput(e.target.value)}
                  placeholder="+7 (999) 000-00-00"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono-num text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="master-sbp-bank"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Предпочтительный банк СБП
                </label>
                <select
                  id="master-sbp-bank"
                  value={sbpBankInput}
                  onChange={(e) => setSbpBankInput(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-semibold text-slate-900 dark:text-slate-100"
                >
                  {RUSSIAN_SBP_BANKS.map((bank) => (
                    <option key={bank} value={bank}>
                      {bank}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="submit"
                disabled={sbpSaving}
                className="min-h-[44px] px-4 rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs sm:text-sm font-bold cursor-pointer disabled:opacity-60"
              >
                {sbpSaving ? 'Сохраняем...' : 'Сохранить реквизиты СБП'}
              </button>
            </div>

            {sbpFeedback && (
              <p
                role={sbpFeedback.type === 'err' ? 'alert' : 'status'}
                className={`text-xs font-semibold ${
                  sbpFeedback.type === 'err'
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {sbpFeedback.text}
              </p>
            )}
          </form>

          {/* Invite Code & Rating Stats */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Личный инвайт-код для коллег
                  </div>
                  <div className="mt-1 text-2xl font-extrabold tracking-wider font-mono-num text-sky-800 dark:text-sky-400">
                    {activeMaster.inviteCode}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={copyInviteCode}
                  className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedInvite ? (
                    <>
                      <Check className="w-4 h-4 text-emerald-600" aria-hidden="true" />
                      <span>Скопировано</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" aria-hidden="true" />
                      <span>Копировать</span>
                    </>
                  )}
                </button>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                При регистрации нового мастера по вашему коду оба участника получают +5 баллов к рейтингу (и +30 баллов после 1-го закрытого заказа).
              </p>
            </div>

            {(() => {
              const ratingDisplay = formatMasterRatingDisplay(
                activeMaster.rating,
                activeMaster.reviewsCount
              );
              const xp = getMasterXp(activeMaster);
              const league = getMasterLeague(xp);
              return (
                <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      Рейтинг, лига и статистика
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2.5">
                      <span className="inline-flex items-center gap-1 text-2xl font-extrabold text-slate-900 dark:text-slate-100 font-mono-num">
                        <Star className="w-5 h-5 text-amber-500 fill-current" aria-hidden="true" />
                        {ratingDisplay.valueLabel}
                      </span>
                      {!ratingDisplay.hasReviews && (
                        <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          Нет оценок
                        </span>
                      )}
                      <span className="text-sm font-bold text-sky-700 dark:text-sky-400 font-mono-num">
                        {xp} XP · {league.name}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Выполнено заказов: {activeMaster.completedOrders}
                      {activeMaster.invitedByName
                        ? ` · Пригласил: ${activeMaster.invitedByName}`
                        : ''}
                    </div>
                  </div>
                  {activeMaster.verifiedByInvite ? (
                    <ShieldCheck className="w-9 h-9 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                  ) : (
                    <ShieldAlert className="w-9 h-9 text-slate-400 shrink-0" aria-hidden="true" />
                  )}
                </div>
              );
            })()}
          </div>

          {/* League, XP Progress & Perks Card */}
          {(() => {
            const xp = getMasterXp(activeMaster);
            const progress = getLeagueProgress(xp);
            const limits = getEffectiveLeagueLimits(activeMaster, settings);
            const feeInfo = getEffectivePlatformFeePercent(activeMaster, settings, 'client');
            const ratingDisplay = formatMasterRatingDisplay(
              activeMaster.rating,
              activeMaster.reviewsCount
            );
            const xpHistory = Array.isArray(activeMaster.xp_history)
              ? activeMaster.xp_history
              : [];

            return (
              <div className="space-y-4">
                <div
                  data-testid="master-league-card"
                  className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="text-xs font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-400 flex items-center gap-1.5">
                        <Trophy className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Лига, рейтинг и баллы (XP)</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span
                          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-sm font-extrabold ${
                            progress.current.id === 'legend'
                              ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700'
                              : progress.current.id === 'profi'
                              ? 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800'
                              : progress.current.id === 'svoy'
                              ? 'bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 border border-sky-200 dark:border-sky-800'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          <Award className="w-4 h-4" aria-hidden="true" />
                          <span>Лига «{progress.current.name}»</span>
                        </span>
                        <span className="text-xl font-extrabold font-mono-num text-slate-900 dark:text-slate-100">
                          {progress.xp} XP
                        </span>
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-600 dark:text-amber-400 tabular-nums">
                          <Star className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                          {ratingDisplay.shortLabel}
                        </span>
                      </div>
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-400 font-medium">
                      {progress.next
                        ? `До лиги «${progress.next.name}»: ещё ${progress.xpToNext} XP`
                        : 'Достигнута максимальная лига «Легенда»'}
                    </div>
                  </div>

                  {/* Progress Bar */}
                  <div className="space-y-1.5">
                    <div
                      role="progressbar"
                      aria-valuenow={progress.progressPercent}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label="Прогресс до следующей лиги"
                      className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"
                    >
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-sky-600 to-indigo-600 transition-all duration-300"
                        style={{ width: `${progress.progressPercent}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-mono-num">
                      <span>{progress.current.minXp} XP</span>
                      <span>
                        {progress.next
                          ? `${progress.next.minXp} XP (${progress.next.name})`
                          : '350+ XP (Макс.)'}
                      </span>
                    </div>
                  </div>

                  {/* Current League Perks */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                      <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1">
                        <Percent className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                        <span>Комиссия площадки</span>
                      </div>
                      <div className="text-base font-extrabold text-slate-900 dark:text-slate-100 font-mono-num">
                        {feeInfo.percent}%
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {(activeMaster.discount_orders_left ?? 0) > 0
                          ? `Скидка 1% на ${activeMaster.discount_orders_left} прямых зак.`
                          : `Ставка лиги: ${progress.current.platformFeePercent}%`}
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                      <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1">
                        <Shield className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                        <span>Лимит и срок долга</span>
                      </div>
                      <div className="text-base font-extrabold text-slate-900 dark:text-slate-100 font-mono-num">
                        {formatRub(limits.debtLimit)} · {limits.graceHours} ч
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {limits.shieldActive
                          ? `Щит активен (ещё ${limits.shieldRemainingHours} ч)`
                          : 'Базовый лимит вашей лиги'}
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                      <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                        <span>Доступ к новым заказам</span>
                      </div>
                      <div className="text-base font-extrabold text-slate-900 dark:text-slate-100 font-mono-num">
                        {progress.current.earlyAccessDelayMinutes === 0
                          ? 'Мгновенно (0 мин)'
                          : `Через ${progress.current.earlyAccessDelayMinutes} мин`}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {progress.current.hasFeedBadge
                          ? `Бейдж «${progress.current.badgeLabel}» в ленте`
                          : 'Бейдж открывается с 200 XP'}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Boosters Card */}
                <div
                  data-testid="master-boosters-card"
                  className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                        <Zap className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Мои бустеры</span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                        Одноразовые привилегии, которые открываются при достижении 150, 200 и 300 XP.
                      </p>
                    </div>
                  </div>

                  {boosterFeedback && (
                    <div
                      role="status"
                      className={`rounded-xl px-3.5 py-2.5 text-xs font-medium border flex items-center justify-between gap-2 ${
                        boosterFeedback.type === 'ok'
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                          : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
                      }`}
                    >
                      <span>{boosterFeedback.text}</span>
                      <button
                        type="button"
                        onClick={() => setBoosterFeedback(null)}
                        aria-label="Закрыть сообщение о бустере"
                        className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {BOOSTER_MILESTONES.map((spec) => {
                      const owned = (activeMaster.boosters ?? []).find(
                        (b) => b.type === spec.type || b.milestoneXp === spec.xp
                      );
                      const isAvailable = owned?.status === 'available';
                      const isUsed = owned?.status === 'used';
                      const isBusy = Boolean(owned && activatingBoosterId === owned.id);

                      return (
                        <div
                          key={spec.type}
                          data-testid={`booster-slot-${spec.type}`}
                          className={`p-4 rounded-xl border flex flex-col justify-between gap-3 ${
                            isAvailable
                              ? 'bg-amber-50/60 dark:bg-amber-950/20 border-amber-300 dark:border-amber-700'
                              : isUsed
                              ? 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 opacity-85'
                              : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-bold font-mono-num text-slate-500 dark:text-slate-400">
                                Порог: {spec.xp} XP
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                  isAvailable
                                    ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                                    : isUsed
                                    ? 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                                    : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {isAvailable ? 'Доступен' : isUsed ? 'Использован' : `Откроется на ${spec.xp} XP`}
                              </span>
                            </div>
                            <h3 className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
                              {spec.title}
                            </h3>
                            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                              {spec.description}
                            </p>
                          </div>

                          {isAvailable && owned && (
                            <button
                              type="button"
                              disabled={isBusy}
                              data-testid={`activate-booster-${spec.type}`}
                              onClick={() => handleActivateBooster(owned.id, spec.type)}
                              className="w-full min-h-[42px] px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                            >
                              <Zap className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{isBusy ? 'Активация...' : 'Активировать'}</span>
                            </button>
                          )}

                          {isUsed && owned?.usedAt && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              Применён:{' '}
                              {new Date(owned.usedAt).toLocaleDateString('ru-RU', {
                                day: '2-digit',
                                month: '2-digit',
                                year: 'numeric',
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Inline picker for Turbo booster */}
                  {turboPickerBoosterId && (
                    <form
                      onSubmit={handleConfirmTurboBooster}
                      className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-xs font-extrabold text-amber-950 dark:text-amber-200">
                          Выберите переданный вами заказ для Турбо-режима
                        </div>
                        <button
                          type="button"
                          onClick={() => setTurboPickerBoosterId(null)}
                          aria-label="Отменить выбор заказа"
                          className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-amber-900 dark:text-amber-300 hover:bg-amber-200/50 cursor-pointer"
                        >
                          <X className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
                      <select
                        value={selectedTurboOrderId}
                        onChange={(e) => setSelectedTurboOrderId(e.target.value)}
                        aria-label="Заказ для Турбо-режима"
                        className="w-full min-h-[44px] px-3.5 rounded-xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100"
                      >
                        {openSentSearchingOrders.map((ord) => (
                          <option key={ord.id} value={ord.id}>
                            {ord.number} · {ord.district} · {formatRub(ord.totalPrice)}
                          </option>
                        ))}
                      </select>
                      <button
                        type="submit"
                        disabled={Boolean(activatingBoosterId)}
                        className="min-h-[42px] px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <Zap className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Включить Турбо-заказ</span>
                      </button>
                    </form>
                  )}
                </div>

                {/* XP History Card */}
                <div
                  data-testid="master-xp-history-card"
                  className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                        <History className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                        <span>История баллов (XP)</span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                        Начисления за заказы, оценки 5★, рефералов и быструю оплату комиссий.
                      </p>
                    </div>
                    {xpHistory.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setXpHistoryExpanded((prev) => !prev)}
                        className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
                      >
                        <span>
                          {xpHistoryExpanded
                            ? 'Скрыть историю'
                            : `Показать (${xpHistory.length})`}
                        </span>
                        {xpHistoryExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                      </button>
                    )}
                  </div>

                  {xpHistory.length === 0 ? (
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                      Пока нет операций по баллам. Завершайте заказы с PIN-кодом и фотоотчётом, приглашайте коллег и гасите комиссии вовремя.
                    </div>
                  ) : (
                    xpHistoryExpanded && (
                      <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                        {xpHistory.slice(0, 30).map((entry) => (
                          <div
                            key={entry.id}
                            className="px-3.5 py-2.5 bg-slate-50/70 dark:bg-slate-950 flex items-center justify-between gap-3 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900 dark:text-slate-100">
                                {entry.reason}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {new Date(entry.createdAt).toLocaleString('ru-RU', {
                                  day: '2-digit',
                                  month: '2-digit',
                                  year: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </div>
                            </div>
                            <div className="text-right shrink-0 font-mono-num">
                              <div
                                className={`font-extrabold ${
                                  entry.delta >= 0
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {entry.delta > 0 ? `+${entry.delta}` : entry.delta} XP
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                Баланс: {entry.balanceAfter}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )
                  )}
                </div>
              </div>
            );
          })()}

          {/* Client Portal Link Card for Sharing */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-2xl bg-gradient-to-r from-sky-50 to-emerald-50 dark:from-sky-950/30 dark:to-emerald-950/30 border border-sky-200 dark:border-sky-900/60 p-5 space-y-3 flex flex-col justify-between">
              <div className="space-y-1">
                <div className="text-xs font-bold text-sky-900 dark:text-sky-300 uppercase tracking-wide">
                  Ссылка для потенциального заказчика
                </div>
                <h2 className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
                  Персональная ссылка на клиентский портал биржи
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Скопируйте и отправьте эту ссылку заказчику, чтобы он мог зарегистрироваться и вызвать мастера.
                </p>
              </div>

              <button
                type="button"
                onClick={copyClientAppUrl}
                className="w-full min-h-[44px] px-4 rounded-xl bg-sky-700 hover:bg-sky-800 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer shadow-sm"
              >
                {copiedClientLink ? (
                  <>
                    <Check className="w-4 h-4 text-white" aria-hidden="true" />
                    <span>Ссылка скопирована!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" aria-hidden="true" />
                    <span>Копировать ссылку для клиента</span>
                  </>
                )}
              </button>
            </div>

            <div className="rounded-2xl bg-gradient-to-r from-indigo-50 to-sky-50 dark:from-indigo-950/30 dark:to-sky-950/30 border border-indigo-200 dark:border-indigo-900/60 p-5 space-y-3 flex flex-col justify-between">
              <div className="space-y-1">
                <div className="text-xs font-bold text-indigo-900 dark:text-indigo-300 uppercase tracking-wide">
                  Ссылка для нового мастера
                </div>
                <h2 className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
                  Прямая ссылка на вход и регистрацию мастера
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Отправьте коллеге-сантехнику, чтобы он сразу открыл биржу и мог зарегистрироваться по вашему инвайт-коду.
                </p>
              </div>

              <button
                type="button"
                onClick={copyMasterAppUrl}
                className="w-full min-h-[44px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer shadow-sm"
              >
                {copiedMasterLink ? (
                  <>
                    <Check className="w-4 h-4 text-white" aria-hidden="true" />
                    <span>Ссылка мастера скопирована!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" aria-hidden="true" />
                    <span>Копировать ссылку для мастера</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Referral Attribution Statistics Card */}
          <div
            data-testid="master-referral-stats-card"
            className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wide flex items-center gap-1.5">
                  <UserPlus className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                  <span>Моя статистика приглашений</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Учёт заказчиков и мастеров, зарегистрировавшихся по вашим персональным ссылкам и коду{' '}
                  <strong className="font-mono-num text-slate-800 dark:text-slate-200">
                    {activeMaster.inviteCode}
                  </strong>
                  .
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReferralsExpanded((prev) => !prev)}
                className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 self-start sm:self-auto cursor-pointer"
              >
                <span>{referralsExpanded ? 'Скрыть список' : 'Показать список'}</span>
                {referralsExpanded ? (
                  <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-sky-50/80 dark:bg-sky-950/30 border border-sky-200/80 dark:border-sky-900/60 p-3.5">
                <div className="text-[11px] font-semibold text-sky-800 dark:text-sky-300">
                  Приглашено заказчиков
                </div>
                <div
                  data-testid="invited-clients-count"
                  className="mt-1 text-2xl font-extrabold font-mono-num text-sky-900 dark:text-sky-100"
                >
                  {activeMaster.invited_clients_count ?? 0}
                </div>
              </div>
              <div className="rounded-xl bg-indigo-50/80 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-900/60 p-3.5">
                <div className="text-[11px] font-semibold text-indigo-800 dark:text-indigo-300">
                  Приглашено мастеров
                </div>
                <div
                  data-testid="invited-masters-count"
                  className="mt-1 text-2xl font-extrabold font-mono-num text-indigo-900 dark:text-indigo-100"
                >
                  {activeMaster.invited_masters_count ?? 0}
                </div>
              </div>
            </div>

            {referralsExpanded && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                {(activeMaster.invited_referrals ?? []).length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                    Пока нет регистраций по вашим реферальным ссылкам. Скопируйте нужную ссылку выше и отправьте заказчику или коллеге.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(activeMaster.invited_referrals ?? []).map((item) => (
                      <li
                        key={item.id}
                        className="py-2.5 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0 flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide shrink-0 ${
                              item.role === 'client'
                                ? 'bg-sky-100 dark:bg-sky-900/50 text-sky-800 dark:text-sky-300'
                                : 'bg-indigo-100 dark:bg-indigo-900/50 text-indigo-800 dark:text-indigo-300'
                            }`}
                          >
                            {item.role === 'client' ? 'Заказчик' : 'Мастер'}
                          </span>
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {item.fullName}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                              {item.maskedPhone}
                            </div>
                          </div>
                        </div>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                          {new Date(item.joinedAt).toLocaleDateString('ru-RU')}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* Master Working City Card */}
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="space-y-1 max-w-xl">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                География работы
              </div>
              <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
                Рабочий город: г. {activeMasterCity}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                По умолчанию на бирже и в Telegram-уведомлениях отображаются заказы вашего города.
              </p>
              {profileCitySaving && (
                <p className="text-[11px] font-semibold text-sky-700 dark:text-sky-400">
                  Сохраняем город профиля...
                </p>
              )}
            </div>
            <CitySelect
              id="profile-master-city"
              label="Сменить город работы"
              value={activeMasterCity}
              onChange={async (nextCity) => {
                if (!activeMaster) return;
                setProfileCitySaving(true);
                try {
                  await updateMasterCity(activeMaster.id, nextCity);
                  setFeedback({
                    type: 'ok',
                    text: `Рабочий город обновлён: г. ${normalizeCity(nextCity)}.`,
                  });
                } finally {
                  setProfileCitySaving(false);
                }
              }}
              className="w-full sm:w-72 shrink-0"
            />
          </div>



          {/* Web Push & Sound Alerts Card */}
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
                  Push-уведомления и звук на телефон
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Высокоприоритетная доставка новых заказов, сообщений и уведомлений администратора даже при заблокированном экране.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {pushSupported ? (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        void togglePushNotifications().then((res) => {
                          if (res.message) {
                            setFeedback({ type: res.ok ? 'ok' : 'err', text: res.message });
                          }
                        })
                      }
                      aria-pressed={pushEnabled}
                      className={`min-h-[42px] px-3.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                        pushEnabled
                          ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                      }`}
                    >
                      <Bell className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>
                        {pushEnabled
                          ? 'Push включён'
                          : pushPermission === 'denied'
                          ? 'Push заблокирован'
                          : 'Включить Push'}
                      </span>
                    </button>
                    {pushEnabled && (
                      <button
                        type="button"
                        onClick={() =>
                          void sendTestPush(5).then((res) => {
                            setFeedback(
                              res.ok
                                ? {
                                    type: 'ok',
                                    text: `Тестовый push запланирован на сервере (${res.scheduledInSeconds ?? 5} сек). Заблокируйте экран телефона для проверки.`,
                                  }
                                : {
                                    type: 'err',
                                    text: res.error || 'Не удалось запланировать тест',
                                  }
                            );
                          })
                        }
                        className="min-h-[42px] px-3.5 rounded-xl border border-sky-300 dark:border-sky-700 bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300 hover:bg-sky-100 text-xs font-bold whitespace-nowrap cursor-pointer"
                      >
                        Тест пуш (5 сек)
                      </button>
                    )}
                  </>
                ) : (
                  <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    {isIosNonStandalone ? 'Требуется установка PWA на экран «Домой»' : 'Не поддерживается браузером'}
                  </span>
                )}
              </div>
            </div>

            {isIosNonStandalone && (
              <div
                role="note"
                className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 leading-relaxed"
              >
                <strong>iPhone / iPad (iOS 16.4+):</strong> чтобы push-уведомления со звуком приходили на заблокированный экран, нажмите в Safari <strong>«Поделиться»</strong> → <strong>«На экран „Домой“»</strong> и запускайте приложение через созданный ярлык.
              </div>
            )}
          </div>



          {/* PWA Install Banner for Master */}
          <PWAInstallButton variant="banner" />

          {/* Ledger History */}
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 mb-3">
              Учётный журнал операций
            </h2>
            {masterTransactions.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Операций по данному профилю пока нет.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {masterTransactions.map((tx) => {
                  const isPositive = tx.type === 'p2p_reward' || tx.type === 'invite_bonus';
                  const isPayment = tx.type === 'debt_payment';
                  return (
                    <div
                      key={tx.id}
                      className="py-3 flex items-center justify-between gap-4 text-sm"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {tx.description}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                          {new Date(tx.createdAt).toLocaleString('ru-RU', {
                            day: '2-digit',
                            month: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                      </div>
                      <span
                        className={`font-bold font-mono-num whitespace-nowrap shrink-0 ${
                          isPositive || isPayment
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {tx.type === 'invite_bonus'
                          ? `+${tx.amount} б.`
                          : isPositive
                          ? `+${formatRub(tx.amount)}`
                          : isPayment
                          ? formatRub(tx.amount)
                          : `+${formatRub(tx.amount)} долг`}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Mobile Bottom Tab Bar */}
      <nav
        aria-label="Навигация мастера"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-5 h-16 pb-safe"
      >
        {TABS.map((t) => {
          const isActive = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              aria-label={t.label}
              className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] px-1 cursor-pointer ${
                isActive
                  ? 'text-sky-700 dark:text-sky-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <span className="inline-flex items-center gap-0.5">
                {t.icon}
                {t.id === 'chat' && t.count !== undefined && t.count > 0 && (
                  <span className="text-[10px] font-extrabold font-mono-num text-sky-700 dark:text-sky-400">
                    {t.count}
                  </span>
                )}
              </span>
              <span className="text-[10px] font-semibold tracking-tight whitespace-nowrap">
                {t.shortLabel}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Cancel Order Modal (Anti-Collusion) */}
      {cancellingOrder && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-order-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-xl">
            <div className="flex items-center justify-between gap-4">
              <h2
                id="cancel-order-title"
                className="text-lg font-extrabold text-slate-900 dark:text-slate-100"
              >
                Отмена заказа {cancellingOrder.number}
              </h2>
              <button
                type="button"
                onClick={() => setCancellingOrder(null)}
                aria-label="Закрыть окно отмены"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">
              Заказ не удаляется — он вернётся на биржу как «Повторная заявка», а клиент получит кнопку подтверждения отмены.
            </p>

            <form onSubmit={handleCancelOrderSubmit} className="mt-4 space-y-3.5">
              <div className="space-y-1.5">
                {CANCEL_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setCancelReasonInput(preset)}
                    className={`w-full text-left px-3 py-2.5 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                      cancelReasonInput === preset
                        ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/30 text-sky-900 dark:text-sky-200'
                        : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <div>
                <label
                  htmlFor="cancel-reason-text"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Причина отмены
                </label>
                <input
                  id="cancel-reason-text"
                  type="text"
                  value={cancelReasonInput}
                  onChange={(e) => setCancelReasonInput(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              {cancelError && (
                <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {cancelError}
                </p>
              )}
              <button
                type="submit"
                className="w-full min-h-[48px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold cursor-pointer"
              >
                Подтвердить отмену и вернуть на биржу
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Payment Receipt Upload Modal (Targeted P2P Master or Platform SBP Settlement) */}
      {showReceiptModal && activeMaster && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="receipt-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-xl">
            <div className="flex items-center justify-between gap-4">
              <h2
                id="receipt-modal-title"
                className="text-lg font-extrabold text-slate-900 dark:text-slate-100"
              >
                {receiptTargetType === 'p2p_master'
                  ? 'Оплата по СБП мастеру-поставщику'
                  : 'Оплата комиссии площадке по СБП'}
              </h2>
              <button
                type="button"
                onClick={() => setShowReceiptModal(false)}
                aria-label="Закрыть окно оплаты"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Получатель:</span>
                <span className="font-bold text-slate-900 dark:text-slate-100">
                  {receiptTargetType === 'p2p_master'
                    ? receiptCreditorName || 'Мастер-поставщик'
                    : 'Площадка «СантехБиржа»'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Телефон СБП:</span>
                <div className="flex items-center gap-2">
                  <span className="font-bold font-mono-num text-slate-900 dark:text-slate-100">
                    {receiptRecipientPhone || 'Не указан'}
                  </span>
                  {receiptRecipientPhone && (
                    <button
                      type="button"
                      onClick={() => copySbpValue('modal-phone', receiptRecipientPhone)}
                      aria-label="Копировать телефон СБП"
                      className="min-h-[34px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedSbpKey === 'modal-phone' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>{copiedSbpKey === 'modal-phone' ? 'Скопировано' : 'Копировать'}</span>
                    </button>
                  )}
                </div>
              </div>
              {receiptOrderNumbers.length > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Заказы:</span>
                  <span className="font-bold font-mono-num text-slate-900 dark:text-slate-100">
                    {receiptOrderNumbers.join(', ')}
                  </span>
                </div>
              )}
            </div>

            <form onSubmit={handleReceiptSubmit} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="receipt-amount"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Сумма перевода (₽)
                  </label>
                  <input
                    id="receipt-amount"
                    type="number"
                    min={1}
                    value={receiptAmountInput}
                    onChange={(e) => setReceiptAmountInput(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label
                    htmlFor="receipt-bank"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Банк получателя СБП
                  </label>
                  <select
                    id="receipt-bank"
                    value={receiptBankName}
                    onChange={(e) => setReceiptBankName(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-semibold text-slate-900 dark:text-slate-100"
                  >
                    {RUSSIAN_SBP_BANKS.map((bank) => (
                      <option key={bank} value={bank}>
                        {bank}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <label className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer">
                  <Camera className="w-4 h-4" aria-hidden="true" />
                  <span>Загрузить скриншот чека СБП</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleReceiptFileUpload}
                    className="sr-only"
                  />
                </label>
                {receiptPhotoUrl && (
                  <div className="w-full h-36 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800">
                    <OrderPhoto src={receiptPhotoUrl} alt="Скриншот чека оплаты" className="w-full h-full" />
                  </div>
                )}
              </div>

              <div>
                <label
                  htmlFor="receipt-comment"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Комментарий (время перевода / детали)
                </label>
                <input
                  id="receipt-comment"
                  type="text"
                  value={receiptComment}
                  onChange={(e) => setReceiptComment(e.target.value)}
                  placeholder="Например: Перевёл по СБП в 14:20"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                {receiptTargetType === 'p2p_master'
                  ? 'После отправки чек увидит мастер-поставщик и администратор — долг именно перед этим коллегой будет списан после подтверждения (152-ФЗ).'
                  : 'Чек проверяется администратором только для учёта погашения комиссии площадки (152-ФЗ). Не прикрепляйте фото банковских карт, CVV или паспорта.'}
              </p>

              {receiptError && (
                <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {receiptError}
                </p>
              )}

              <button
                type="submit"
                disabled={receiptSubmitting}
                className="w-full min-h-[48px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold cursor-pointer disabled:opacity-60"
              >
                {receiptSubmitting ? 'Отправляем чек...' : 'Отправить чек на подтверждение'}
              </button>
            </form>
          </div>
        </div>
      )}

      {supplierReceivables && (
        <SupplierReceivablesModal
          isOpen={showSupplierReceivablesModal}
          onClose={() => setShowSupplierReceivablesModal(false)}
          breakdown={supplierReceivables}
          generalThreadId={generalChatThread?.id ?? null}
          activeBanReason={activeMasterBan?.reason ?? null}
          onSendGeneralMessage={async (body) => {
            if (!generalChatThread) {
              return { ok: false, error: 'Общий чат мастеров пока недоступен' };
            }
            return sendChatMessage({ threadId: generalChatThread.id, body });
          }}
          onOpenGeneralChatWithDraft={(draftText) => {
            setShowSupplierReceivablesModal(false);
            if (generalChatThread) {
              setActiveThreadId(generalChatThread.id);
              requestOpenThread(generalChatThread.id);
            }
            setPendingGeneralChatDraft({ text: draftText, key: Date.now() });
            setTab('chat');
          }}
          onOpenGeneralChat={() => {
            setShowSupplierReceivablesModal(false);
            if (generalChatThread) {
              setActiveThreadId(generalChatThread.id);
              requestOpenThread(generalChatThread.id);
            }
            setTab('chat');
          }}
        />
      )}
    </section>
  );
};
