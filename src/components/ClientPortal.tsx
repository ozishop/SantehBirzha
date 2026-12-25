import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  Camera,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  Info,
  KeyRound,
  Landmark,
  Mail,
  MapPin,
  Phone,
  Plus,
  RefreshCw,
  ShieldCheck,
  Star,
  User,
  UserPlus,
  Volume2,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  PHOTO_LEAKY_FAUCET,
  PHOTO_PIPE_LEAK,
  PHOTO_TOWEL_RAIL,
  PHOTO_WATER_METERS,
} from '../data/seedData';
import type { Order, OrderUrgency, OrderWorkItem, ServiceCategory } from '../types/domain';
import {
  buildClientReferralUrl,
  buildMasterReferralUrl,
  calculateOrderTotal,
  computeDeterministicClientInviteCode,
  DEFAULT_CITY,
  DEFAULT_MIN_PAYOUT_AMOUNT,
  DEFAULT_REFERRER_ORDER_PERCENT,
  formatFullAddress,
  formatMasterRatingDisplay,
  formatRub,
  getClientOrders,
  getMasterLeague,
  getMasterXp,
  getOrderPhotos,
  getPayoutRequestStatusLabel,
  type GoogleUserClaimsInput,
  isReferrerBonusEnabled,
  isValidEmailAddress,
  normalizeCity,
  normalizeClientPayoutKey,
  normalizeMinPayoutAmount,
  normalizeOptionalCity,
  normalizePhoneDigits,
  normalizeReferrerOrderPercent,
  normalizeSbpPhone,
  resolveReferralInviter,
  RUSSIAN_SBP_BANKS,
  validatePayoutRequisites,
  validatePersonalDataConsent,
} from '../utils/exchangeLogic';
import { CitySelect } from './CitySelect';
import { GoogleAuthButton } from './GoogleAuthButton';
import { OrderPhoto } from './OrderPhoto';
import { PWAInstallButton } from './PWAInstallButton';

type ClientScreen = 'home' | 'create' | 'order_detail';

const SAMPLE_PHOTOS = [
  { label: 'Течёт смеситель', url: PHOTO_LEAKY_FAUCET },
  { label: 'Протечка трубы', url: PHOTO_PIPE_LEAK },
  { label: 'Счётчики воды', url: PHOTO_WATER_METERS },
  { label: 'Полотенцесушитель', url: PHOTO_TOWEL_RAIL },
];

const TRACKER_STEPS = [
  { key: 'searching', label: 'Поиск мастера' },
  { key: 'assigned', label: 'Мастер назначен' },
  { key: 'on_site', label: 'В работе' },
  { key: 'completed', label: 'Выполнено' },
] as const;

function getStepIndex(status: Order['status']): number {
  if (status === 'searching') return 0;
  if (status === 'assigned' || status === 'en_route') return 1;
  if (status === 'on_site') return 2;
  return 3;
}

export const ClientPortal: React.FC = () => {
  const {
    isClientAuthenticated,
    setClientAuthenticated,
    logoutAppUser,
    clientPhone,
    clientCity,
    setClientCity,
    clientName: savedClientName,
    setClientName: setSavedClientName,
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
    priceList,
    orders,
    masters,
    createOrder,
    confirmClientCancellation,
    rateOrder,
    openPrivacyModal,
    recordLocalPdnConsent,
    requestedOrderId,
    requestOpenOrder,
    clientPushSupported,
    clientPushEnabled,
    clientPushPermission,
    isIosNonStandalone,
    toggleClientPushNotifications,
    sendClientTestPush,
    pendingRefCode,
    refEntryIntent,
    consumeRefEntryIntent,
    settings,
    payoutRequests,
    clientPayoutProfiles,
    ensureClientReferralProfile,
    saveClientPayoutRequisites,
    createPayoutRequest,
    confirmPayoutRequestAsClient,
  } = useApp();

  const [clientPushBusy, setClientPushBusy] = useState(false);
  const [clientPushFeedback, setClientPushFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const [clientAuthTab, setClientAuthTab] = useState<'login' | 'register'>(() =>
    refEntryIntent === 'client' ? 'register' : 'login'
  );

  useEffect(() => {
    if (refEntryIntent === 'client') {
      setClientAuthTab('register');
      consumeRefEntryIntent();
    }
  }, [refEntryIntent, consumeRefEntryIntent]);

  const clientInviter = useMemo(
    () => resolveReferralInviter(masters, pendingRefCode),
    [masters, pendingRefCode]
  );

  // Client-referrer P2P bonus & payout offset state
  const clientPayoutKey = useMemo(
    () => normalizeClientPayoutKey(clientPhone),
    [clientPhone]
  );
  const myPayoutProfile = useMemo(
    () => clientPayoutProfiles.find((p) => p.clientKey === clientPayoutKey),
    [clientPayoutProfiles, clientPayoutKey]
  );
  const myPayoutRequests = useMemo(
    () =>
      payoutRequests
        .filter((r) => r.clientId === clientPayoutKey || (clientPayoutKey && normalizeClientPayoutKey(r.clientPhone) === clientPayoutKey))
        .slice()
        .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0)),
    [payoutRequests, clientPayoutKey]
  );
  const minPayoutAmount = normalizeMinPayoutAmount(
    settings.min_payout_amount,
    DEFAULT_MIN_PAYOUT_AMOUNT
  );
  const referrerOrderPercent = normalizeReferrerOrderPercent(
    settings.referrer_order_percent,
    DEFAULT_REFERRER_ORDER_PERCENT
  );
  const referrerBonusEnabled = isReferrerBonusEnabled(settings);
  const clientBonusBalance = myPayoutProfile?.client_bonus_balance ?? 0;
  const pendingBonusBalance = Math.max(
    0,
    Math.round(Number(myPayoutProfile?.pending_bonus_balance) || 0)
  );
  const reservedBonusAmount = useMemo(
    () =>
      myPayoutRequests
        .filter((r) => r.status === 'waiting_master' || r.status === 'awaiting_confirmation')
        .reduce((sum, r) => sum + r.amount, 0),
    [myPayoutRequests]
  );
  const availableBonusBalance = Math.max(0, clientBonusBalance - reservedBonusAmount);
  const hasSavedPayoutRequisites = Boolean(
    myPayoutProfile?.payout_phone && myPayoutProfile?.payout_bank
  );

  const [payoutPhoneInput, setPayoutPhoneInput] = useState(
    () => myPayoutProfile?.payout_phone || clientPhone || ''
  );
  const [payoutBankInput, setPayoutBankInput] = useState(
    () => myPayoutProfile?.payout_bank || RUSSIAN_SBP_BANKS[0]
  );
  const [payoutReqSaving, setPayoutReqSaving] = useState(false);
  const [payoutReqFeedback, setPayoutReqFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [withdrawFormOpen, setWithdrawFormOpen] = useState(false);
  const [withdrawAmountInput, setWithdrawAmountInput] = useState('');
  const [withdrawBusy, setWithdrawBusy] = useState(false);
  const [withdrawFeedback, setWithdrawFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [confirmingPayoutId, setConfirmingPayoutId] = useState<string | null>(null);
  const [bonusRulesModalOpen, setBonusRulesModalOpen] = useState(false);
  const [copiedClientRefType, setCopiedClientRefType] = useState<'client' | 'master' | null>(null);
  const ensuredClientPhoneRef = React.useRef<string>('');

  const clientInviteCode = useMemo(
    () =>
      myPayoutProfile?.invite_code ||
      computeDeterministicClientInviteCode(clientPhone) ||
      '',
    [myPayoutProfile?.invite_code, clientPhone]
  );
  const invitedClientsCount = myPayoutProfile?.invited_clients_count ?? 0;
  const invitedMastersCount = myPayoutProfile?.invited_masters_count ?? 0;

  useEffect(() => {
    const digits = normalizePhoneDigits(clientPhone);
    if (!isClientAuthenticated || digits.length < 10) return;
    if (ensuredClientPhoneRef.current === digits && myPayoutProfile?.invite_code) return;
    ensuredClientPhoneRef.current = digits;
    void ensureClientReferralProfile({
      clientPhone,
      clientName: savedClientName || undefined,
      city: clientCity || undefined,
      refCode: pendingRefCode || undefined,
    });
  }, [
    isClientAuthenticated,
    clientPhone,
    savedClientName,
    clientCity,
    pendingRefCode,
    myPayoutProfile?.invite_code,
    ensureClientReferralProfile,
  ]);

  const handleCopyClientRefUrl = async (type: 'client' | 'master', url: string) => {
    if (!url) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedClientRefType(type);
      window.setTimeout(() => {
        setCopiedClientRefType((prev) => (prev === type ? null : prev));
      }, 2200);
    } catch {
      // Fallback: ignore silent clipboard errors
    }
  };

  useEffect(() => {
    if (!bonusRulesModalOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setBonusRulesModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [bonusRulesModalOpen]);

  useEffect(() => {
    if (myPayoutProfile?.payout_phone) {
      setPayoutPhoneInput(myPayoutProfile.payout_phone);
    } else if (clientPhone && !payoutPhoneInput) {
      setPayoutPhoneInput(clientPhone);
    }
    if (myPayoutProfile?.payout_bank) {
      setPayoutBankInput(myPayoutProfile.payout_bank);
    }
  }, [myPayoutProfile?.payout_phone, myPayoutProfile?.payout_bank, clientPhone]);

  const handleSaveClientPayoutRequisites = async (e: React.FormEvent) => {
    e.preventDefault();
    setPayoutReqFeedback(null);
    const normalizedPayoutPhone = normalizeSbpPhone(payoutPhoneInput);
    const check = validatePayoutRequisites({
      payout_phone: normalizedPayoutPhone,
      payout_bank: payoutBankInput,
    });
    if (!check.ok) {
      setPayoutReqFeedback({
        type: 'err',
        text: `Ошибка сохранения реквизитов СБП. ${check.error}`,
      });
      return;
    }

    setPayoutPhoneInput(check.payout_phone);
    setPayoutReqSaving(true);
    try {
      const effectiveClientPhone =
        normalizePhoneDigits(clientPhone).length >= 10
          ? clientPhone
          : myPayoutProfile?.clientPhone || check.payout_phone;
      const res = await saveClientPayoutRequisites({
        clientId: myPayoutProfile?.id,
        clientPhone: effectiveClientPhone,
        clientName: savedClientName || undefined,
        payout_phone: check.payout_phone,
        payout_bank: check.payout_bank,
      });
      if (!res.ok) {
        const msg = res.error?.trim() || 'Неизвестная ошибка сервера.';
        setPayoutReqFeedback({
          type: 'err',
          text: msg.startsWith('Ошибка сохранения реквизитов СБП')
            ? msg
            : `Ошибка сохранения реквизитов СБП. ${msg}`,
        });
        return;
      }
      if (res.profile.payout_phone) {
        setPayoutPhoneInput(res.profile.payout_phone);
      }
      if (res.profile.payout_bank) {
        setPayoutBankInput(res.profile.payout_bank);
      }
      setPayoutReqFeedback({
        type: 'ok',
        text: `Реквизиты СБП сохранены: ${res.profile.payout_bank || check.payout_bank}, ${res.profile.payout_phone || check.payout_phone}.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[ClientPortal] handleSaveClientPayoutRequisites unexpected error:', {
        message: msg,
      });
      setPayoutReqFeedback({
        type: 'err',
        text:
          msg && msg.trim()
            ? msg.startsWith('Ошибка сохранения реквизитов СБП')
              ? msg
              : `Ошибка сохранения реквизитов СБП. ${msg}`
            : 'Ошибка сохранения реквизитов СБП. Проверьте подключение к сети.',
      });
    } finally {
      setPayoutReqSaving(false);
    }
  };

  const handleCreatePayoutRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setWithdrawFeedback(null);
    const amount = Math.round(Number(withdrawAmountInput.replace(',', '.')) || 0);
    setWithdrawBusy(true);
    try {
      const res = await createPayoutRequest({
        clientPhone,
        clientName: savedClientName || undefined,
        amount,
      });
      if (!res.ok) {
        setWithdrawFeedback({ type: 'err', text: res.error });
        return;
      }
      setWithdrawFormOpen(false);
      setWithdrawAmountInput('');
      setWithdrawFeedback({
        type: 'ok',
        text: `Заявка на вывод ${formatRub(res.request.amount)} поставлена в очередь взаимозачёта.`,
      });
    } finally {
      setWithdrawBusy(false);
    }
  };

  const handleConfirmPayoutReceived = async (requestId: string) => {
    setWithdrawFeedback(null);
    setConfirmingPayoutId(requestId);
    try {
      const res = await confirmPayoutRequestAsClient({
        requestId,
        clientPhone,
      });
      if (!res.ok) {
        setWithdrawFeedback({ type: 'err', text: res.error });
        return;
      }
      setWithdrawFeedback({
        type: 'ok',
        text: `Получение ${formatRub(res.request.amount)} подтверждено. Взаимозачёт завершён!`,
      });
    } finally {
      setConfirmingPayoutId(null);
    }
  };
  const [clientAuthChannel, setClientAuthChannel] = useState<'email_link' | 'phone'>('email_link');
  const [clientEmailInput, setClientEmailInput] = useState('');
  const [phoneInput, setPhoneInput] = useState(() => (isClientAuthenticated ? clientPhone : ''));
  const [loginCity, setLoginCity] = useState(() => (isClientAuthenticated ? clientCity : ''));
  const [phoneError, setPhoneError] = useState('');
  const [clientAuthConsent, setClientAuthConsent] = useState(true);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [pendingEmailCodeInput, setPendingEmailCodeInput] = useState('');
  const [pendingConfirmEmail, setPendingConfirmEmail] = useState('');
  const [pendingEmailBusy, setPendingEmailBusy] = useState(false);
  const [pendingEmailError, setPendingEmailError] = useState('');
  const [pendingEmailNotice, setPendingEmailNotice] = useState('');
  const [incomingEmailValue, setIncomingEmailValue] = useState('');
  const [incomingEmailError, setIncomingEmailError] = useState('');
  const [clientGooglePending, setClientGooglePending] = useState<{
    email: string;
    fullName: string;
    phone: string;
    city: string;
    consentAccepted: boolean;
    error: string;
    idToken: string;
    claims: GoogleUserClaimsInput;
    source?: 'google' | 'email';
  } | null>(null);

  const [screen, setScreen] = useState<ClientScreen>('home');
  const [selectedCategory, setSelectedCategory] = useState<ServiceCategory | 'all'>('all');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);

  // Create order form state
  const [selectedWorks, setSelectedWorks] = useState<OrderWorkItem[]>([]);
  const [description, setDescription] = useState('');
  const [photoUrl, setPhotoUrl] = useState<string | undefined>(undefined);
  const [orderCity, setOrderCity] = useState(clientCity);
  const [district, setDistrict] = useState('Советский р-н');
  const [street, setStreet] = useState('');
  const [apartment, setApartment] = useState('');
  const [urgency, setUrgency] = useState<OrderUrgency>('emergency');
  const [contactPhone, setContactPhone] = useState(clientPhone);
  const [clientName, setClientName] = useState(savedClientName);
  const [orderConsentAccepted, setOrderConsentAccepted] = useState(true);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (isClientAuthenticated) {
      setLoginCity(clientCity);
    } else {
      setLoginCity('');
    }
    setOrderCity(clientCity || DEFAULT_CITY);
  }, [clientCity, isClientAuthenticated]);

  useEffect(() => {
    if (savedClientName) {
      setClientName(savedClientName);
    }
  }, [savedClientName]);

  useEffect(() => {
    if (pendingAutoEmailCompletion?.role === 'client') {
      setClientGooglePending({
        email: pendingAutoEmailCompletion.prefill.email,
        fullName: pendingAutoEmailCompletion.prefill.fullName || clientName,
        phone: pendingAutoEmailCompletion.prefill.phone || phoneInput,
        city: pendingAutoEmailCompletion.prefill.city || loginCity || '',
        consentAccepted: true,
        error: '',
        idToken: pendingAutoEmailCompletion.idToken,
        claims: pendingAutoEmailCompletion.claims,
        source: 'email',
      });
      consumeAutoEmailCompletion();
    }
  }, [pendingAutoEmailCompletion, consumeAutoEmailCompletion, clientName, phoneInput, loginCity]);

  // Rating state
  const [ratingValue, setRatingValue] = useState(5);
  const [reviewText, setReviewText] = useState('');

  useEffect(() => {
    if (!requestedOrderId || !isClientAuthenticated) return;
    const matched =
      orders.find((o) => o.id === requestedOrderId && !o.deletedAt) ?? null;
    if (matched) {
      setSelectedOrderId(matched.id);
      setScreen('order_detail');
    }
    requestOpenOrder(null);
  }, [requestedOrderId, isClientAuthenticated, orders, requestOpenOrder]);

  const handleToggleClientPush = async () => {
    setClientPushBusy(true);
    setClientPushFeedback(null);
    try {
      const res = await toggleClientPushNotifications();
      setClientPushFeedback({
        type: res.ok ? 'ok' : 'err',
        text:
          res.message ||
          (res.ok ? 'Push-уведомления обновлены.' : 'Не удалось настроить push-уведомления.'),
      });
    } finally {
      setClientPushBusy(false);
    }
  };

  const handleTestClientPush = async () => {
    setClientPushBusy(true);
    setClientPushFeedback(null);
    try {
      const res = await sendClientTestPush(5);
      if (res.ok) {
        setClientPushFeedback({
          type: 'ok',
          text: `Тестовое уведомление придёт через ${res.scheduledInSeconds ?? 5} сек. Можете свернуть браузер или заблокировать экран.`,
        });
      } else {
        setClientPushFeedback({
          type: 'err',
          text: res.error || 'Сначала включите push-уведомления.',
        });
      }
    } finally {
      setClientPushBusy(false);
    }
  };

  const activePriceItems = useMemo(
    () => priceList.filter((item) => item.active),
    [priceList]
  );

  const categories = useMemo(() => {
    const map = new Map<ServiceCategory, { count: number; minPrice: number }>();
    for (const item of activePriceItems) {
      const existing = map.get(item.category);
      if (!existing) {
        map.set(item.category, { count: 1, minPrice: item.basePrice });
      } else {
        map.set(item.category, {
          count: existing.count + 1,
          minPrice: Math.min(existing.minPrice, item.basePrice),
        });
      }
    }
    return Array.from(map.entries()).map(([name, meta]) => ({ name, ...meta }));
  }, [activePriceItems]);

  const myOrders = useMemo(() => {
    return getClientOrders(orders, clientPhone);
  }, [orders, clientPhone]);

  const selectedOrder =
    myOrders.find((o) => o.id === selectedOrderId) ??
    (selectedOrderId ? orders.find((o) => o.id === selectedOrderId && !o.deletedAt) : undefined) ??
    myOrders[0] ??
    null;

  const estimatedTotal = calculateOrderTotal(selectedWorks);

  const handlePhoneLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPhoneError('');
    if (clientAuthTab === 'register') {
      const cleanName = clientName.trim();
      if (cleanName.length < 2) {
        setPhoneError('Укажите ваше имя (минимум 2 символа).');
        return;
      }
      if (normalizePhoneDigits(phoneInput).length < 10) {
        setPhoneError('Укажите корректный номер телефона (минимум 10 цифр).');
        return;
      }
      const cleanEmail = clientEmailInput.trim().toLowerCase();
      if (!isValidEmailAddress(cleanEmail)) {
        setPhoneError('Укажите корректный адрес электронной почты (Email) для получения пароля входа.');
        return;
      }
      const cleanCity = normalizeOptionalCity(loginCity);
      if (!cleanCity) {
        setPhoneError('Выберите или введите ваш город.');
        return;
      }
      const consentCheck = validatePersonalDataConsent(clientAuthConsent, 'client_auth');
      if (!consentCheck.ok) {
        setPhoneError(consentCheck.error);
        return;
      }

      setPendingEmailBusy(true);
      setPendingEmailError('');
      setPendingEmailNotice('');
      try {
        const sent = await sendFirebaseEmailAuthLink({
          email: cleanEmail,
          role: 'client',
          mode: 'register',
          completion: {
            fullName: cleanName,
            phone: phoneInput.trim(),
            city: cleanCity,
          },
        });
        if (!sent.ok) {
          setPhoneError(sent.error);
          return;
        }
        setPendingEmailCodeInput('');
        setPendingConfirmEmail('');
        setPendingEmailNotice(
          'Письмо с паролем-ссылкой отправлено на вашу почту. Если письма нет во «Входящих», проверьте папку «Спам».'
        );
      } finally {
        setPendingEmailBusy(false);
      }
      return;
    }

    setPendingEmailBusy(true);
    setPendingEmailError('');
    setPendingEmailNotice('');
    try {
      const res = await requestPhoneEmailAuth({
        role: 'client',
        identifier: phoneInput,
      });
      if (!res.ok) {
        setPhoneError(res.error);
        return;
      }
      setPendingEmailCodeInput('');
      setPendingConfirmEmail('');
      setPendingEmailNotice(
        `Пароль-ссылка для входа отправлена на зарегистрированную почту ${res.maskedEmail}.`
      );
    } finally {
      setPendingEmailBusy(false);
    }
  };

  const handleStartClientGoogleAuth = async () => {
    setPhoneError('');
    setGoogleBusy(true);
    try {
      const res = await startGoogleAuth('client');
      if (!res.ok) {
        setPhoneError(res.error);
        return;
      }
      if (res.status === 'needs_completion') {
        setClientGooglePending({
          email: res.prefill.email,
          fullName: res.prefill.fullName || clientName,
          phone: res.prefill.phone || phoneInput,
          city: res.prefill.city || loginCity || '',
          consentAccepted: true,
          error: '',
          idToken: res.idToken,
          claims: res.claims,
        });
        return;
      }
      setClientGooglePending(null);
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleSubmitClientGoogleCompletion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientGooglePending) return;
    const cleanCity = normalizeOptionalCity(clientGooglePending.city);
    if (!cleanCity) {
      setClientGooglePending((prev) =>
        prev ? { ...prev, error: 'Выберите или введите ваш город' } : null
      );
      return;
    }
    const consentCheck = validatePersonalDataConsent(clientGooglePending.consentAccepted, 'client_auth');
    if (!consentCheck.ok) {
      setClientGooglePending((prev) => (prev ? { ...prev, error: consentCheck.error } : null));
      return;
    }

    setGoogleBusy(true);
    try {
      const res = await completeGoogleAuth({
        role: 'client',
        completion: {
          fullName: clientGooglePending.fullName,
          phone: clientGooglePending.phone,
          city: cleanCity,
        },
        fallbackIdToken: clientGooglePending.idToken,
        fallbackClaims: clientGooglePending.claims,
      });
      if (!res.ok) {
        setClientGooglePending((prev) => (prev ? { ...prev, error: res.error } : null));
        return;
      }
      recordLocalPdnConsent('client_auth');
      setSavedClientName(clientGooglePending.fullName.trim());
      setContactPhone(clientGooglePending.phone.trim());
      setOrderCity(normalizeCity(cleanCity));
      setClientGooglePending(null);
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleClientEmailAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPhoneError('');
    const cleanEmail = clientEmailInput.trim().toLowerCase();
    if (!isValidEmailAddress(cleanEmail)) {
      setPhoneError('Укажите корректный адрес электронной почты (Email).');
      return;
    }

    let completionPayload: { fullName: string; phone: string; city: string } | undefined;
    if (clientAuthTab === 'register') {
      const cleanName = clientName.trim();
      if (cleanName.length < 2) {
        setPhoneError('Укажите ваше имя (минимум 2 символа).');
        return;
      }
      if (normalizePhoneDigits(phoneInput).length < 10) {
        setPhoneError('Укажите корректный номер телефона (минимум 10 цифр).');
        return;
      }
      const cleanCity = normalizeOptionalCity(loginCity);
      if (!cleanCity) {
        setPhoneError('Выберите или введите ваш город.');
        return;
      }
      const consentCheck = validatePersonalDataConsent(clientAuthConsent, 'client_auth');
      if (!consentCheck.ok) {
        setPhoneError(consentCheck.error);
        return;
      }
      completionPayload = {
        fullName: cleanName,
        phone: phoneInput.trim(),
        city: cleanCity,
      };
    }

    setPendingEmailBusy(true);
    setPendingEmailError('');
    setPendingEmailNotice('');
    try {
      const sent = await sendFirebaseEmailAuthLink({
        email: cleanEmail,
        role: 'client',
        mode: clientAuthTab,
        completion: completionPayload,
      });
      if (!sent.ok) {
        setPhoneError(sent.error);
        return;
      }
      setPendingEmailCodeInput('');
      setPendingEmailNotice(
        'Письмо со ссылкой-кодом отправлено на вашу почту. Если письма нет во «Входящих», проверьте папку «Спам».'
      );
    } finally {
      setPendingEmailBusy(false);
    }
  };

  const handleVerifyPendingClientEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingFirebaseEmail || pendingFirebaseEmail.role !== 'client') return;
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
        role: 'client',
        email: emailToVerify,
        linkOrCode: pendingEmailCodeInput,
        completion: pendingFirebaseEmail.completion,
      });
      if (!res.ok) {
        setPendingEmailError(res.error);
        return;
      }
      if (res.status === 'needs_completion') {
        setClientGooglePending({
          email: res.prefill.email,
          fullName: res.prefill.fullName || clientName,
          phone: res.prefill.phone || phoneInput,
          city: res.prefill.city || loginCity || '',
          consentAccepted: true,
          error: '',
          idToken: res.idToken,
          claims: res.claims,
          source: 'email',
        });
        return;
      }
      if (pendingFirebaseEmail.mode === 'register') {
        recordLocalPdnConsent('client_auth');
      }
      setPendingEmailCodeInput('');
      setPendingConfirmEmail('');
      setClientEmailInput('');
      setClientGooglePending(null);
    } finally {
      setPendingEmailBusy(false);
    }
  };

  const handleResendPendingClientEmail = async () => {
    if (!pendingFirebaseEmail || pendingFirebaseEmail.role !== 'client') return;
    setPendingEmailError('');
    setPendingEmailNotice('');
    setPendingEmailBusy(true);
    try {
      if (pendingFirebaseEmail.email) {
        const sent = await sendFirebaseEmailAuthLink({
          email: pendingFirebaseEmail.email,
          role: 'client',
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
          role: 'client',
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

  const handleIncomingClientEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!incomingEmailLinkPrompt) return;
    setIncomingEmailError('');
    setPendingEmailBusy(true);
    try {
      const res = await verifyFirebaseEmailLink({
        role: 'client',
        email: incomingEmailValue,
        linkOrCode: incomingEmailLinkPrompt.linkUrl,
      });
      if (!res.ok) {
        setIncomingEmailError(res.error);
        return;
      }
      if (res.status === 'needs_completion') {
        setClientGooglePending({
          email: res.prefill.email,
          fullName: res.prefill.fullName || clientName,
          phone: res.prefill.phone || phoneInput,
          city: res.prefill.city || loginCity || '',
          consentAccepted: true,
          error: '',
          idToken: res.idToken,
          claims: res.claims,
          source: 'email',
        });
        return;
      }
      setIncomingEmailValue('');
      setClientGooglePending(null);
    } finally {
      setPendingEmailBusy(false);
    }
  };

  const startCreateOrder = (category: ServiceCategory | 'all' = 'all') => {
    setSelectedCategory(category);
    setFormError('');
    setContactPhone(clientPhone);
    setOrderCity(clientCity);
    if (category !== 'all') {
      const firstInCat = activePriceItems.find((i) => i.category === category);
      if (firstInCat) {
        setSelectedWorks([
          {
            priceItemId: firstInCat.id,
            title: firstInCat.title,
            price: firstInCat.basePrice,
            quantity: 1,
          },
        ]);
      }
    }
    setScreen('create');
  };

  const toggleWorkItem = (priceItemId: string) => {
    const priceItem = activePriceItems.find((p) => p.id === priceItemId);
    if (!priceItem) return;
    setSelectedWorks((prev) => {
      const exists = prev.some((w) => w.priceItemId === priceItemId);
      if (exists) {
        return prev.filter((w) => w.priceItemId !== priceItemId);
      }
      return [
        ...prev,
        {
          priceItemId: priceItem.id,
          title: priceItem.title,
          price: priceItem.basePrice,
          quantity: 1,
        },
      ];
    });
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPhotoUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedWorks.length === 0) {
      setFormError('Выберите хотя бы одну услугу из прайс-листа');
      return;
    }
    if (!street.trim()) {
      setFormError('Укажите улицу и номер дома');
      return;
    }
    if (contactPhone.replace(/\D/g, '').length < 10) {
      setFormError('Укажите корректный контактный телефон');
      return;
    }
    if (!description.trim()) {
      setFormError('Кратко опишите проблему для мастера');
      return;
    }
    const consentCheck = validatePersonalDataConsent(orderConsentAccepted, 'client_order');
    if (!consentCheck.ok) {
      setFormError(consentCheck.error);
      return;
    }

    const created = await createOrder({
      source: 'client',
      clientPhone: contactPhone,
      clientName: clientName || 'Клиент',
      city: orderCity,
      district: district || 'Город',
      street,
      apartment,
      urgency,
      items: selectedWorks,
      description,
      photoUrl,
    });

    recordLocalPdnConsent('client_order');
    setFormError('');
    setSelectedWorks([]);
    setDescription('');
    setStreet('');
    setApartment('');
    setPhotoUrl(undefined);
    setOrderConsentAccepted(true);
    setSelectedOrderId(created.id);
    setScreen('order_detail');
  };

  if (!isClientAuthenticated) {
    const clientPendingEmail =
      pendingFirebaseEmail?.role === 'client' ? pendingFirebaseEmail : null;
    const clientHasPendingEmail = Boolean(
      clientPendingEmail && (clientPendingEmail.email || clientPendingEmail.maskedEmail)
    );
    const clientPendingDisplayEmail =
      clientPendingEmail?.email || clientPendingEmail?.maskedEmail || '';
    const clientIncomingLink =
      incomingEmailLinkPrompt?.role === 'client' ? incomingEmailLinkPrompt : null;

    const clientAuthTitle = emailLinkAutoBusy
      ? 'Проверка ссылки из письма...'
      : clientIncomingLink
      ? 'Вход по ссылке из письма'
      : clientHasPendingEmail
      ? 'Подтвердите Email'
      : clientGooglePending
      ? clientGooglePending.source === 'email'
        ? 'Завершение регистрации'
        : 'Завершение входа через Google'
      : clientAuthTab === 'login'
      ? 'Вход для заказчика'
      : 'Регистрация заказчика';

    return (
      <section className="max-w-md mx-auto px-4 py-8 sm:py-10">
        <div
          role="dialog"
          aria-modal="false"
          aria-labelledby="client-auth-title"
          className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-xl"
        >
          <div className="flex items-center gap-3 mb-4">
            <div className="w-11 h-11 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-400 flex items-center justify-center shrink-0">
              {clientHasPendingEmail || clientIncomingLink || clientAuthChannel === 'email_link' ? (
                <Mail className="w-5 h-5" aria-hidden="true" />
              ) : (
                <Phone className="w-5 h-5" aria-hidden="true" />
              )}
            </div>
            <h1
              id="client-auth-title"
              className="text-xl font-extrabold text-slate-900 dark:text-slate-100"
            >
              {clientAuthTitle}
            </h1>
          </div>

          {emailLinkAutoBusy ? (
            <div className="py-6 text-center space-y-2">
              <div className="w-8 h-8 mx-auto rounded-full border-2 border-sky-600 border-t-transparent animate-spin" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                Проверяем код подтверждения Firebase...
              </p>
            </div>
          ) : clientIncomingLink ? (
            <div className="space-y-4">
              {clientIncomingLink.error && !incomingEmailError ? (
                <>
                  <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200">
                    {clientIncomingLink.error}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      clearPendingFirebaseEmail();
                      setIncomingEmailValue('');
                      setIncomingEmailError('');
                    }}
                    className="w-full min-h-[48px] rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white font-semibold text-sm cursor-pointer"
                  >
                    Запросить новое письмо
                  </button>
                </>
              ) : (
                <form onSubmit={handleIncomingClientEmailSubmit} className="space-y-4">
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                    Вы открыли ссылку подтверждения из письма Firebase. Введите email
                    {clientIncomingLink.maskedEmail ? ` (${clientIncomingLink.maskedEmail})` : ''}, на который было отправлено письмо, чтобы завершить вход.
                  </p>
                  <div>
                    <label
                      htmlFor="client-incoming-email"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Ваш Email
                    </label>
                    <input
                      id="client-incoming-email"
                      type="email"
                      autoFocus
                      value={incomingEmailValue}
                      onChange={(e) => {
                        setIncomingEmailValue(e.target.value);
                        setIncomingEmailError('');
                      }}
                      placeholder={clientIncomingLink.maskedEmail || 'client@example.com'}
                      className="w-full min-h-[46px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
                    />
                  </div>
                  {(incomingEmailError || clientIncomingLink.error) && (
                    <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                      {incomingEmailError || clientIncomingLink.error}
                    </p>
                  )}
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={pendingEmailBusy}
                      className="flex-1 min-h-[48px] rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white font-semibold text-sm cursor-pointer disabled:opacity-60"
                    >
                      {pendingEmailBusy ? 'Проверка...' : 'Завершить вход'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        clearPendingFirebaseEmail();
                        setIncomingEmailValue('');
                        setIncomingEmailError('');
                      }}
                      className="min-h-[48px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Отмена
                    </button>
                  </div>
                </form>
              )}
            </div>
          ) : clientHasPendingEmail && clientPendingEmail ? (
            <div className="space-y-4">
              <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 flex items-center justify-between gap-2">
                <div className="min-w-0 flex items-center gap-2 text-xs text-sky-900 dark:text-sky-200">
                  <Mail className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" aria-hidden="true" />
                  <div className="truncate">
                    <div className="font-bold">Пароль-ссылка отправлена (Firebase)</div>
                    <div className="truncate text-[11px] text-sky-800/85 dark:text-sky-300/85">
                      {clientPendingDisplayEmail}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    clearPendingFirebaseEmail();
                    setPendingEmailCodeInput('');
                    setPendingConfirmEmail('');
                    setPendingEmailError('');
                    setPendingEmailNotice('');
                  }}
                  className="min-h-[34px] px-2.5 rounded-lg text-xs font-semibold text-sky-800 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/40 shrink-0 cursor-pointer"
                >
                  Изменить
                </button>
              </div>

              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Откройте письмо на <span className="font-semibold text-slate-800 dark:text-slate-200">{clientPendingDisplayEmail}</span> и перейдите по ссылке входа — либо вставьте ссылку / код (<span className="font-mono-num">oobCode</span>) из письма ниже:
              </p>

              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/80 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  Письма с подтверждением иногда попадают в папку <strong>«Спам»</strong> или «Промоакции» — обязательно проверьте её, если письма нет во «Входящих».
                </span>
              </div>

              <form onSubmit={handleVerifyPendingClientEmail} className="space-y-4">
                {!clientPendingEmail.email && (
                  <div>
                    <label
                      htmlFor="client-pending-confirm-email"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Подтвердите ваш Email{' '}
                      {clientPendingEmail.maskedEmail ? `(${clientPendingEmail.maskedEmail})` : ''}
                    </label>
                    <input
                      id="client-pending-confirm-email"
                      type="email"
                      autoFocus
                      value={pendingConfirmEmail}
                      onChange={(e) => {
                        setPendingConfirmEmail(e.target.value);
                        setPendingEmailError('');
                      }}
                      placeholder={clientPendingEmail.maskedEmail || 'client@example.com'}
                      className="w-full min-h-[46px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
                    />
                  </div>
                )}

                <div>
                  <label
                    htmlFor="client-email-code-input"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Ссылка или код подтверждения (oobCode)
                  </label>
                  <input
                    id="client-email-code-input"
                    type="text"
                    autoFocus={Boolean(clientPendingEmail.email)}
                    value={pendingEmailCodeInput}
                    onChange={(e) => {
                      setPendingEmailCodeInput(e.target.value);
                      setPendingEmailError('');
                    }}
                    placeholder="Вставьте ссылку из письма или код..."
                    className="w-full min-h-[46px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
                  />
                </div>

                {pendingEmailNotice && (
                  <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    {pendingEmailNotice}
                  </p>
                )}

                {pendingEmailError && (
                  <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                    {pendingEmailError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={pendingEmailBusy}
                  className="w-full min-h-[48px] rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <KeyRound className="w-4 h-4" aria-hidden="true" />
                  <span>{pendingEmailBusy ? 'Проверка...' : 'Подтвердить и войти'}</span>
                </button>

                <button
                  type="button"
                  disabled={pendingEmailBusy}
                  onClick={handleResendPendingClientEmail}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Отправить письмо повторно</span>
                </button>
              </form>
            </div>
          ) : clientGooglePending ? (
            <div className="space-y-4">
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 flex items-center justify-between gap-2">
                <div className="min-w-0 flex items-center gap-2 text-xs text-emerald-900 dark:text-emerald-200">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                  <div className="truncate">
                    <div className="font-bold">
                      {clientGooglePending.source === 'email'
                        ? 'Email подтверждён'
                        : 'Google-аккаунт подтверждён'}
                    </div>
                    <div className="truncate text-[11px] text-emerald-800/80 dark:text-emerald-300/80">
                      {clientGooglePending.email}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setClientGooglePending(null)}
                  className="min-h-[34px] px-2.5 rounded-lg text-xs font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 shrink-0 cursor-pointer"
                >
                  Сменить
                </button>
              </div>

              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                Укажите контактный телефон и город — это нужно один раз для привязки заявок и связи с мастером.
              </p>

              <form onSubmit={handleSubmitClientGoogleCompletion} className="space-y-4">
                <div>
                  <label
                    htmlFor="client-google-name"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Ваше имя
                  </label>
                  <input
                    id="client-google-name"
                    type="text"
                    value={clientGooglePending.fullName}
                    onChange={(e) =>
                      setClientGooglePending((prev) =>
                        prev ? { ...prev, fullName: e.target.value, error: '' } : null
                      )
                    }
                    placeholder="Например, Дмитрий"
                    className="w-full min-h-[46px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
                  />
                </div>

                <div>
                  <label
                    htmlFor="client-google-phone"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Номер телефона
                  </label>
                  <input
                    id="client-google-phone"
                    type="tel"
                    autoFocus
                    value={clientGooglePending.phone}
                    onChange={(e) =>
                      setClientGooglePending((prev) =>
                        prev ? { ...prev, phone: e.target.value, error: '' } : null
                      )
                    }
                    placeholder="+7 (910) 451-22-18"
                    className="w-full min-h-[48px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-600"
                  />
                </div>

                <CitySelect
                  id="client-google-city"
                  label="Ваш город"
                  size="lg"
                  value={clientGooglePending.city}
                  onChange={(city) =>
                    setClientGooglePending((prev) => (prev ? { ...prev, city, error: '' } : null))
                  }
                  placeholder="Например: Нижний Новгород"
                  helperText="Заявку увидят проверенные мастера вашего города"
                />

                <label className="min-h-[44px] flex items-start gap-2.5 py-1 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                  <input
                    id="client-google-consent"
                    type="checkbox"
                    checked={clientGooglePending.consentAccepted}
                    onChange={(e) =>
                      setClientGooglePending((prev) =>
                        prev
                          ? {
                              ...prev,
                              consentAccepted: e.target.checked,
                              error: e.target.checked ? '' : prev.error,
                            }
                          : null
                      )
                    }
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-sky-700 focus:ring-sky-600 shrink-0 cursor-pointer"
                  />
                  <span className="leading-relaxed">
                    Даю{' '}
                    <button
                      type="button"
                      onClick={() => openPrivacyModal('consent')}
                      className="font-semibold text-sky-700 dark:text-sky-400 underline cursor-pointer"
                    >
                      согласие на обработку персональных данных
                    </button>{' '}
                    и принимаю{' '}
                    <button
                      type="button"
                      onClick={() => openPrivacyModal('policy')}
                      className="font-semibold text-sky-700 dark:text-sky-400 underline cursor-pointer"
                    >
                      Политику 152-ФЗ
                    </button>
                    .
                  </span>
                </label>

                {clientGooglePending.error && (
                  <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                    {clientGooglePending.error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={googleBusy}
                  className="w-full min-h-[48px] rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white font-semibold text-sm transition-colors cursor-pointer disabled:opacity-60"
                >
                  {googleBusy ? 'Сохранение...' : 'Сохранить и перейти к вызову мастера'}
                </button>
              </form>
            </div>
          ) : (
            <>
              {(clientInviter || pendingRefCode) && (
                <div
                  data-testid="client-inviter-banner"
                  className="mb-3.5 px-3 py-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-emerald-900 dark:text-emerald-200 flex items-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                  <span>
                    {clientInviter
                      ? `Вас пригласил мастер: ${clientInviter.fullName} (код ${clientInviter.inviteCode})`
                      : `Регистрация по приглашению (код ${pendingRefCode})`}
                  </span>
                </div>
              )}
              <div
                role="tablist"
                aria-label="Режим входа заказчика"
                className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={clientAuthTab === 'login'}
                  onClick={() => {
                    setClientAuthTab('login');
                    setPhoneError('');
                  }}
                  className={`min-h-[40px] px-3 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    clientAuthTab === 'login'
                      ? 'bg-white dark:bg-slate-900 text-sky-800 dark:text-sky-300 shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Phone className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Вход</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={clientAuthTab === 'register'}
                  onClick={() => {
                    setClientAuthTab('register');
                    setPhoneError('');
                  }}
                  className={`min-h-[40px] px-3 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    clientAuthTab === 'register'
                      ? 'bg-white dark:bg-slate-900 text-sky-800 dark:text-sky-300 shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Регистрация</span>
                </button>
              </div>

              <div className="mt-4 space-y-3">
                <GoogleAuthButton
                  label={clientAuthTab === 'login' ? 'Войти через Google' : 'Регистрация через Google'}
                  busy={googleBusy}
                  onClick={handleStartClientGoogleAuth}
                />
                <div className="relative flex items-center justify-center">
                  <span className="h-px w-full bg-slate-200 dark:bg-slate-800" aria-hidden="true" />
                  <span className="px-2.5 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-400 dark:text-slate-500 whitespace-nowrap">
                    или по email / телефону
                  </span>
                  <span className="h-px w-full bg-slate-200 dark:bg-slate-800" aria-hidden="true" />
                </div>

                <div
                  role="tablist"
                  aria-label="Способ входа заказчика"
                  className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100/80 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={clientAuthChannel === 'email_link'}
                    onClick={() => {
                      setClientAuthChannel('email_link');
                      setPhoneError('');
                    }}
                    className={`min-h-[38px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      clientAuthChannel === 'email_link'
                        ? 'bg-white dark:bg-slate-900 text-sky-800 dark:text-sky-300 shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Mail className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>По email</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={clientAuthChannel === 'phone'}
                    onClick={() => {
                      setClientAuthChannel('phone');
                      setPhoneError('');
                    }}
                    className={`min-h-[38px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      clientAuthChannel === 'phone'
                        ? 'bg-white dark:bg-slate-900 text-sky-800 dark:text-sky-300 shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Phone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>По телефону</span>
                  </button>
                </div>
              </div>

              {clientAuthChannel === 'email_link' ? (
                <form onSubmit={handleClientEmailAuthSubmit} className="mt-3.5 space-y-4">
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                    {clientAuthTab === 'login'
                      ? 'Укажите email — встроенная почта Firebase отправит одноразовую ссылку-код для входа без пароля.'
                      : 'Заполните данные и подтвердите email письмом через встроенную почту Firebase.'}
                  </p>
                  <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/80 flex items-start gap-2 text-[11px] sm:text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      После отправки письма обязательно проверьте папку <strong>«Спам»</strong> в почте — письма с подтверждением иногда попадают туда.
                    </span>
                  </div>

                  {clientAuthTab === 'register' && (
                    <div>
                      <label
                        htmlFor="client-email-register-name"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Ваше имя
                      </label>
                      <input
                        id="client-email-register-name"
                        type="text"
                        value={clientName}
                        onChange={(e) => setClientName(e.target.value)}
                        placeholder="Например, Дмитрий"
                        className="w-full min-h-[46px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
                      />
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="client-email-input"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Электронная почта (Email)
                    </label>
                    <input
                      id="client-email-input"
                      type="email"
                      autoFocus
                      value={clientEmailInput}
                      onChange={(e) => setClientEmailInput(e.target.value)}
                      placeholder="client@example.com"
                      className="w-full min-h-[48px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
                    />
                  </div>

                  {clientAuthTab === 'register' && (
                    <>
                      <div>
                        <label
                          htmlFor="client-email-register-phone"
                          className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                        >
                          Номер телефона
                        </label>
                        <input
                          id="client-email-register-phone"
                          type="tel"
                          value={phoneInput}
                          onChange={(e) => setPhoneInput(e.target.value)}
                          placeholder="+7 (910) 451-22-18"
                          className="w-full min-h-[48px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-600"
                        />
                      </div>

                      <CitySelect
                        id="client-email-register-city"
                        label="Ваш город"
                        size="lg"
                        value={loginCity}
                        onChange={(nextCity) => {
                          setLoginCity(nextCity);
                          setPhoneError('');
                        }}
                        placeholder="Например: Нижний Новгород"
                        helperText="Заявку увидят проверенные мастера вашего города"
                      />

                      <label className="min-h-[44px] flex items-start gap-2.5 py-1 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                        <input
                          id="client-email-register-consent"
                          type="checkbox"
                          checked={clientAuthConsent}
                          onChange={(e) => {
                            setClientAuthConsent(e.target.checked);
                            if (e.target.checked) setPhoneError('');
                          }}
                          className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-sky-700 focus:ring-sky-600 shrink-0 cursor-pointer"
                        />
                        <span className="leading-relaxed">
                          Даю{' '}
                          <button
                            type="button"
                            onClick={() => openPrivacyModal('consent')}
                            className="font-semibold text-sky-700 dark:text-sky-400 underline cursor-pointer"
                          >
                            согласие на обработку персональных данных
                          </button>{' '}
                          и принимаю{' '}
                          <button
                            type="button"
                            onClick={() => openPrivacyModal('policy')}
                            className="font-semibold text-sky-700 dark:text-sky-400 underline cursor-pointer"
                          >
                            Политику 152-ФЗ
                          </button>
                          .
                        </span>
                      </label>
                    </>
                  )}

                  {phoneError && (
                    <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                      {phoneError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={googleBusy || pendingEmailBusy}
                    className="w-full min-h-[48px] rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <Mail className="w-4 h-4" aria-hidden="true" />
                    <span>
                      {pendingEmailBusy
                        ? 'Отправка письма...'
                        : clientAuthTab === 'register'
                        ? 'Отправить код на email и зарегистрироваться'
                        : 'Отправить код на email'}
                    </span>
                  </button>

                  {clientAuthTab === 'login' && (
                    <p className="text-[11px] text-center text-slate-500 dark:text-slate-400 leading-relaxed">
                      Входя в сервис, вы подтверждаете ознакомление с{' '}
                      <button
                        type="button"
                        onClick={() => openPrivacyModal('policy')}
                        className="font-semibold text-sky-700 dark:text-sky-400 underline cursor-pointer"
                      >
                        Политикой обработки ПДн (152-ФЗ)
                      </button>
                      .
                    </p>
                  )}
                </form>
              ) : (
                <>
                  <p className="mt-3 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                    {clientAuthTab === 'login'
                      ? 'Введите номер телефона, указанный при регистрации — одноразовый пароль-ссылка для входа отправится на электронную почту, зарегистрированную в приложении.'
                      : 'Укажите ваши данные — письмо со ссылкой-паролем для подтверждения придёт на указанный email.'}
                  </p>
                  <div className="mt-2.5 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/80 flex items-start gap-2 text-[11px] sm:text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      После отправки письма проверьте папку <strong>«Спам»</strong> в вашей электронной почте — письма с подтверждением иногда улетают туда.
                    </span>
                  </div>

                  <form onSubmit={handlePhoneLogin} className="mt-4 space-y-4">
                    {clientAuthTab === 'register' && (
                      <div>
                        <label
                          htmlFor="client-register-name"
                          className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                        >
                          Ваше имя
                        </label>
                        <input
                          id="client-register-name"
                          type="text"
                          value={clientName}
                          onChange={(e) => setClientName(e.target.value)}
                          placeholder="Например, Дмитрий"
                          className="w-full min-h-[46px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
                        />
                      </div>
                    )}

                    <div>
                      <label
                        htmlFor="client-login-phone"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Номер телефона
                      </label>
                      <input
                        id="client-login-phone"
                        type="tel"
                        value={phoneInput}
                        onChange={(e) => setPhoneInput(e.target.value)}
                        placeholder="+7 (910) 451-22-18"
                        autoFocus
                        className="w-full min-h-[48px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-600"
                      />
                    </div>

                    {clientAuthTab === 'register' && (
                      <>
                        <div>
                          <label
                            htmlFor="client-phone-register-email"
                            className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                          >
                            Электронная почта (Email)
                          </label>
                          <input
                            id="client-phone-register-email"
                            type="email"
                            value={clientEmailInput}
                            onChange={(e) => setClientEmailInput(e.target.value)}
                            placeholder="client@example.com"
                            className="w-full min-h-[48px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
                          />
                        </div>

                        <CitySelect
                          id="client-login-city"
                          label="Ваш город"
                          size="lg"
                          value={loginCity}
                          onChange={(nextCity) => {
                            setLoginCity(nextCity);
                            setPhoneError('');
                          }}
                          placeholder="Например: Нижний Новгород"
                          helperText="Заявку увидят проверенные мастера вашего города"
                        />

                        <label className="min-h-[44px] flex items-start gap-2.5 py-1 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                          <input
                            id="client-register-consent"
                            type="checkbox"
                            checked={clientAuthConsent}
                            onChange={(e) => {
                              setClientAuthConsent(e.target.checked);
                              if (e.target.checked) setPhoneError('');
                            }}
                            className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-sky-700 focus:ring-sky-600 shrink-0 cursor-pointer"
                          />
                          <span className="leading-relaxed">
                            Даю{' '}
                            <button
                              type="button"
                              onClick={() => openPrivacyModal('consent')}
                              className="font-semibold text-sky-700 dark:text-sky-400 underline cursor-pointer"
                            >
                              согласие на обработку персональных данных
                            </button>{' '}
                            и принимаю{' '}
                            <button
                              type="button"
                              onClick={() => openPrivacyModal('policy')}
                              className="font-semibold text-sky-700 dark:text-sky-400 underline cursor-pointer"
                            >
                              Политику 152-ФЗ
                            </button>
                            .
                          </span>
                        </label>
                      </>
                    )}

                    {phoneError && (
                      <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                        {phoneError}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={googleBusy || pendingEmailBusy}
                      className="w-full min-h-[48px] rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
                    >
                      <Mail className="w-4 h-4" aria-hidden="true" />
                      <span>
                        {pendingEmailBusy
                          ? 'Отправка на email...'
                          : clientAuthTab === 'register'
                          ? 'Отправить пароль на email и зарегистрироваться'
                          : 'Отправить пароль на email'}
                      </span>
                    </button>

                    {clientAuthTab === 'login' && (
                      <p className="text-[11px] text-center text-slate-500 dark:text-slate-400 leading-relaxed">
                        Входя в сервис, вы подтверждаете ознакомление с{' '}
                        <button
                          type="button"
                          onClick={() => openPrivacyModal('policy')}
                          className="font-semibold text-sky-700 dark:text-sky-400 underline cursor-pointer"
                        >
                          Политикой обработки ПДн (152-ФЗ)
                        </button>
                        .
                      </p>
                    )}
                  </form>
                </>
              )}
            </>
          )}

          <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                setClientGooglePending(null);
                logoutAppUser();
              }}
              className="w-full min-h-[40px] rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Назад к выбору роли</span>
            </button>
          </div>
        </div>
      </section>
    );
  }

  if (screen === 'create') {
    const visibleItems =
      selectedCategory === 'all'
        ? activePriceItems
        : activePriceItems.filter((i) => i.category === selectedCategory);

    return (
      <section className="max-w-4xl mx-auto px-4 py-6 pb-24">
        <div className="flex items-center justify-between gap-4 mb-6">
          <button
            type="button"
            onClick={() => setScreen('home')}
            className="inline-flex items-center gap-2 min-h-[44px] px-3 rounded-xl text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Назад</span>
          </button>
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
            {clientPhone}
          </span>
        </div>

        <form onSubmit={handleSubmitOrder} className="space-y-6">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6">
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-slate-100">
              Новая заявка на сантехнические работы
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Выберите нужные позиции из единого прайса — ориентировочная стоимость рассчитается сразу.
            </p>

            {/* Category filter bar */}
            <div className="mt-5 flex items-center gap-1.5 overflow-x-auto pb-2">
              <button
                type="button"
                onClick={() => setSelectedCategory('all')}
                className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  selectedCategory === 'all'
                    ? 'bg-sky-700 text-white dark:bg-sky-600'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                Все работы
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.name}
                  type="button"
                  onClick={() => setSelectedCategory(cat.name)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    selectedCategory === cat.name
                      ? 'bg-sky-700 text-white dark:bg-sky-600'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {cat.name}
                </button>
              ))}
            </div>

            {/* Price list items */}
            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
              {visibleItems.map((item) => {
                const isSelected = selectedWorks.some((w) => w.priceItemId === item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => toggleWorkItem(item.id)}
                    aria-pressed={isSelected}
                    className={`min-h-[64px] text-left p-3.5 rounded-xl border transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                      isSelected
                        ? 'border-sky-600 bg-sky-50/70 dark:bg-sky-950/40 dark:border-sky-500'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {item.title}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {item.category} · ~{item.estimatedMinutes} мин
                      </div>
                    </div>
                    <div className="text-sm font-bold text-slate-900 dark:text-slate-100 font-mono-num whitespace-nowrap shrink-0">
                      {formatRub(item.basePrice)}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="text-sm font-medium text-slate-600 dark:text-slate-300">
                Выбрано позиций: <strong className="tabular-nums">{selectedWorks.length}</strong>
              </span>
              <div className="text-right">
                <div className="text-xs text-slate-500 dark:text-slate-400">Ориентировочная стоимость</div>
                <div className="text-xl font-extrabold text-sky-800 dark:text-sky-400 font-mono-num">
                  {formatRub(estimatedTotal)}
                </div>
              </div>
            </div>
          </div>

          {/* Details & Urgency */}
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-5">
            <div>
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                Срочность выезда
              </span>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setUrgency('emergency')}
                  aria-pressed={urgency === 'emergency'}
                  className={`min-h-[48px] px-4 rounded-xl border text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                    urgency === 'emergency'
                      ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                      : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Срочно / Авария</span>
                </button>
                <button
                  type="button"
                  onClick={() => setUrgency('planned')}
                  aria-pressed={urgency === 'planned'}
                  className={`min-h-[48px] px-4 rounded-xl border text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                    urgency === 'planned'
                      ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300'
                      : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Планово</span>
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="client-problem-desc"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Описание проблемы
              </label>
              <textarea
                id="client-problem-desc"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Например: течёт гибкая подводка под раковиной на кухне, перекрыть кран не удаётся"
                className="w-full p-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>

            <div>
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                Фото поломки (необязательно, помогает мастеру взять нужные детали)
              </span>
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer">
                  <Camera className="w-4 h-4" aria-hidden="true" />
                  <span>Загрузить фото</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleFileUpload}
                    className="sr-only"
                  />
                </label>
                {SAMPLE_PHOTOS.slice(0, 2).map((sample) => (
                  <button
                    key={sample.label}
                    type="button"
                    onClick={() => setPhotoUrl(sample.url)}
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                      photoUrl === sample.url
                        ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    Пример: {sample.label}
                  </button>
                ))}
                {photoUrl && (
                  <button
                    type="button"
                    onClick={() => setPhotoUrl(undefined)}
                    className="min-h-[44px] px-3 rounded-xl text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                  >
                    Удалить фото
                  </button>
                )}
              </div>
              {photoUrl && (
                <div className="mt-3 w-48 h-32 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700">
                  <OrderPhoto src={photoUrl} alt="Предпросмотр поломки" className="w-full h-full" />
                </div>
              )}
            </div>

            <CitySelect
              id="client-order-city"
              label="Город заявки"
              value={orderCity}
              onChange={setOrderCity}
              helperText="Заявка распределяется мастерам выбранного города"
            />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="client-district"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Район
                </label>
                <input
                  id="client-district"
                  type="text"
                  value={district}
                  onChange={(e) => setDistrict(e.target.value)}
                  placeholder="Советский р-н"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
                />
              </div>
              <div className="sm:col-span-1">
                <label
                  htmlFor="client-street"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Улица и дом
                </label>
                <input
                  id="client-street"
                  type="text"
                  value={street}
                  onChange={(e) => setStreet(e.target.value)}
                  placeholder="ул. Ванеева, д. 22"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
                />
              </div>
              <div>
                <label
                  htmlFor="client-apt"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Квартира / офис
                </label>
                <input
                  id="client-apt"
                  type="text"
                  value={apartment}
                  onChange={(e) => setApartment(e.target.value)}
                  placeholder="45"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="client-contact-phone"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Контактный телефон
                </label>
                <input
                  id="client-contact-phone"
                  type="tel"
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-600"
                />
              </div>
              <div>
                <label
                  htmlFor="client-contact-name"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Ваше имя
                </label>
                <input
                  id="client-contact-name"
                  type="text"
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="Например, Дмитрий"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
                />
              </div>
            </div>

            <label className="min-h-[44px] flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none">
              <input
                id="client-order-consent"
                type="checkbox"
                checked={orderConsentAccepted}
                onChange={(e) => {
                  setOrderConsentAccepted(e.target.checked);
                  if (e.target.checked) setFormError('');
                }}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-sky-700 focus:ring-sky-600 shrink-0 cursor-pointer"
              />
              <span className="leading-relaxed">
                Даю{' '}
                <button
                  type="button"
                  onClick={() => openPrivacyModal('consent')}
                  className="font-semibold text-sky-700 dark:text-sky-400 underline cursor-pointer"
                >
                  согласие на обработку ПДн (152-ФЗ)
                </button>{' '}
                и передачу телефона, адреса и фото назначенному мастеру для выполнения заявки (до взятия заказа в работу телефон и квартира скрыты).
              </span>
            </label>

            {formError && (
              <div
                role="alert"
                className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-sm font-medium text-rose-700 dark:text-rose-300"
              >
                {formError}
              </div>
            )}

            <button
              type="submit"
              className="w-full min-h-[52px] rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white font-bold text-base transition-colors cursor-pointer"
            >
              Отправить заявку мастерам ({formatRub(estimatedTotal)})
            </button>
          </div>
        </form>
      </section>
    );
  }

  if (screen === 'order_detail' && selectedOrder) {
    const stepIndex = getStepIndex(selectedOrder.status);
    const assignedMaster = masters.find((m) => m.id === selectedOrder.assignedMasterId);

    return (
      <section className="max-w-3xl mx-auto px-4 py-6 pb-20 space-y-5">
        <div className="flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setScreen('home')}
            className="inline-flex items-center gap-2 min-h-[44px] px-3 rounded-xl text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Мои заявки</span>
          </button>
          <span className="text-sm font-bold text-slate-900 dark:text-slate-100 font-mono-num">
            Заказ {selectedOrder.number}
          </span>
        </div>

        {/* Status tracker */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6">
          <div className="flex items-center justify-between gap-4 mb-5">
            <div>
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Текущий статус заявки
              </div>
              <h1 className="text-xl font-extrabold text-slate-900 dark:text-slate-100 mt-0.5">
                {TRACKER_STEPS[stepIndex].label}
                {selectedOrder.status === 'en_route' ? ' · Мастер выехал' : ''}
              </h1>
            </div>
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              {selectedOrder.urgency === 'emergency' ? 'Срочный выезд' : 'Плановый визит'}
            </span>
          </div>

          <div className="grid grid-cols-4 gap-2">
            {TRACKER_STEPS.map((step, idx) => {
              const reached = idx <= stepIndex;
              return (
                <div key={step.key} className="space-y-2">
                  <div
                    className={`h-2 rounded-full transition-colors ${
                      reached
                        ? 'bg-sky-700 dark:bg-sky-500'
                        : 'bg-slate-200 dark:bg-slate-800'
                    }`}
                  />
                  <div
                    className={`text-[11px] sm:text-xs font-semibold leading-tight ${
                      reached
                        ? 'text-slate-900 dark:text-slate-100'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {step.label}
                  </div>
                </div>
              );
            })}
          </div>

          {/* 4-digit PIN confirmation code for client */}
          {selectedOrder.status !== 'completed' && selectedOrder.completionPin && (
            <div className="mt-5 p-4 rounded-xl bg-sky-50/80 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-xs font-bold text-sky-900 dark:text-sky-200">
                  PIN-код подтверждения закрытия заказа
                </div>
                <p className="text-xs text-sky-800/80 dark:text-sky-300/80 mt-0.5">
                  Назовите этот 4-значный код мастеру только после приёмки выполненных работ.
                </p>
              </div>
              <div className="text-2xl font-extrabold tracking-widest font-mono-num text-sky-800 dark:text-sky-300 bg-white dark:bg-slate-900 px-4 py-2 rounded-xl border border-sky-200 dark:border-sky-800 self-start sm:self-auto shrink-0">
                {selectedOrder.completionPin}
              </div>
            </div>
          )}

          {selectedOrder.status !== 'completed' && (clientPushSupported || isIosNonStandalone) && !clientPushEnabled && (
            <div className="mt-4 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="text-xs text-slate-700 dark:text-slate-300">
                <strong className="font-bold text-slate-900 dark:text-slate-100">
                  Уведомления о выезде мастера:
                </strong>{' '}
                {isIosNonStandalone
                  ? 'добавьте сайт на экран «Домой» (Поделиться → На экран Домой).'
                  : 'включите push, чтобы узнать о назначении и приезде мастера на заблокированном экране.'}
              </div>
              {!isIosNonStandalone && (
                <button
                  type="button"
                  disabled={clientPushBusy}
                  onClick={() => void handleToggleClientPush()}
                  className="min-h-[38px] px-3.5 rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                >
                  <Bell className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Включить push</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Anti-Collusion Client Cancellation Confirmation */}
        {selectedOrder.clientCancelConfirmation === 'pending' && (
          <div
            role="region"
            aria-label="Подтверждение отмены заказа"
            className="rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 p-5 space-y-3"
          >
            <div className="text-sm font-extrabold text-amber-950 dark:text-amber-200">
              Мастер отметил отмену вызова
            </div>
            <p className="text-xs sm:text-sm text-amber-900 dark:text-amber-300">
              Указанная причина: «{selectedOrder.cancelReason || 'Без комментария'}». Вы действительно отменили вызов? Заявка возвращена в поиск другого мастера.
            </p>
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => confirmClientCancellation(selectedOrder.id, true)}
                className="min-h-[44px] px-4 rounded-xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 hover:bg-amber-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Да, я отменил
              </button>
              <button
                type="button"
                onClick={() => confirmClientCancellation(selectedOrder.id, false)}
                className="min-h-[44px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs sm:text-sm font-bold cursor-pointer"
              >
                Нет, мастер приезжал
              </button>
            </div>
          </div>
        )}

        {selectedOrder.clientCancelConfirmation === 'confirmed' && (
          <div className="rounded-2xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-600 dark:text-slate-300">
            Вы подтвердили отмену предыдущего выезда. Идёт подбор нового мастера на бирже.
          </div>
        )}

        {selectedOrder.clientCancelConfirmation === 'disputed' && (
          <div className="rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 p-4 text-xs font-semibold text-rose-800 dark:text-rose-200">
            Отметка сохранена: вы указали, что мастер приезжал. Информация передана администратору для проверки.
          </div>
        )}

        {/* Assigned Master Card */}
        {assignedMaster ? (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-3">
              Назначенный мастер
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-2xl bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 flex items-center justify-center font-bold text-base shrink-0">
                  {assignedMaster.fullName
                    .split(' ')
                    .map((n) => n[0])
                    .join('')
                    .slice(0, 2)}
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-bold text-slate-900 dark:text-slate-100">
                      {assignedMaster.fullName}
                    </span>
                    {(() => {
                      const league = getMasterLeague(getMasterXp(assignedMaster));
                      if (league.id !== 'profi' && league.id !== 'legend') return null;
                      return (
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                            league.id === 'legend'
                              ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                              : 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300'
                          }`}
                        >
                          {league.badgeLabel || league.name}
                        </span>
                      );
                    })()}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                    <span className="inline-flex items-center gap-1 font-semibold text-amber-600 dark:text-amber-400 tabular-nums">
                      <Star className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                      {formatMasterRatingDisplay(
                        assignedMaster.rating,
                        assignedMaster.reviewsCount
                      ).shortLabel}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{assignedMaster.completedOrders} заказов</span>
                    {assignedMaster.verifiedByInvite && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                          Проверенный по приглашению
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>
              <a
                href={`tel:${assignedMaster.phone.replace(/[^\d+]/g, '')}`}
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold text-slate-900 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Phone className="w-4 h-4" aria-hidden="true" />
                <span className="tabular-nums">{assignedMaster.phone}</span>
              </a>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 text-sm text-slate-600 dark:text-slate-400">
            Заявка опубликована на закрытой бирже «СантехБиржа». Как только свободный мастер примет заказ, здесь появятся его имя, рейтинг и прямой телефон.
          </div>
        )}

        {/* Receipt & Details */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              {selectedOrder.status === 'completed' ? 'Итоговый чек' : 'Состав и адрес заявки'}
            </h2>
            <span className="text-lg font-extrabold text-slate-900 dark:text-slate-100 font-mono-num">
              {formatRub(selectedOrder.totalPrice)}
            </span>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 border-y border-slate-100 dark:border-slate-800">
            {selectedOrder.items.map((item) => (
              <div key={item.priceItemId} className="py-2.5 flex items-center justify-between gap-4 text-sm">
                <span className="text-slate-800 dark:text-slate-200">
                  {item.title} {item.quantity > 1 ? `× ${item.quantity}` : ''}
                </span>
                <span className="font-semibold text-slate-900 dark:text-slate-100 font-mono-num">
                  {formatRub(item.price * item.quantity)}
                </span>
              </div>
            ))}
          </div>

          <div className="text-sm text-slate-600 dark:text-slate-300 space-y-1.5">
            <div className="flex items-center gap-2">
              <MapPin className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
              <span>
                г. {normalizeCity(selectedOrder.city)},{' '}
                {formatFullAddress(selectedOrder.district, selectedOrder.street, selectedOrder.apartment)}
              </span>
            </div>
            <p className="text-slate-600 dark:text-slate-400">{selectedOrder.description}</p>
          </div>

          {(() => {
            const beforePhotos = getOrderPhotos(selectedOrder);
            if (beforePhotos.length > 0 || selectedOrder.afterPhotoUrl) {
              return (
                <div className="pt-2 space-y-2.5">
                  <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    Фотоотчёт «До / После»
                  </div>
                  {beforePhotos.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        До выполнения работ ({beforePhotos.length})
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {beforePhotos.map((src, idx) => (
                          <div
                            key={`${selectedOrder.id}-client-before-${idx}`}
                            className="w-full h-44 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800"
                          >
                            <OrderPhoto
                              src={src}
                              alt={`Фото до работ ${idx + 1} по заказу ${selectedOrder.number}`}
                              className="w-full h-full"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {selectedOrder.afterPhotoUrl && (
                    <div className="space-y-1">
                      <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                        После выполнения работ
                      </div>
                      <div className="w-full sm:w-1/2 h-44 rounded-xl overflow-hidden border border-emerald-200 dark:border-emerald-800">
                        <OrderPhoto
                          src={selectedOrder.afterPhotoUrl}
                          alt={`Фотоотчёт после работ по заказу ${selectedOrder.number}`}
                          className="w-full h-full"
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            }
            if (selectedOrder.status === 'completed') {
              return (
                <div className="pt-2 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                  <span>Фотографии поломки и ремонта очищены после завершения заказа.</span>
                </div>
              );
            }
            return null;
          })()}
        </div>

        {/* Review after completion */}
        {selectedOrder.status === 'completed' && (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6">
            {selectedOrder.clientRating !== undefined ? (
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-sm font-bold text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>Спасибо за оценку: {selectedOrder.clientRating} из 5</span>
                </div>
                {selectedOrder.clientReview && (
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    «{selectedOrder.clientReview}»
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  Оцените работу мастера
                </h2>
                <div className="flex items-center gap-2">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      onClick={() => setRatingValue(star)}
                      aria-label={`Оценка ${star}`}
                      className={`min-h-[44px] min-w-[44px] rounded-xl border flex items-center justify-center transition-colors cursor-pointer ${
                        star <= ratingValue
                          ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/40 text-amber-500'
                          : 'border-slate-200 dark:border-slate-700 text-slate-400'
                      }`}
                    >
                      <Star
                        className={`w-5 h-5 ${star <= ratingValue ? 'fill-current' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                  ))}
                </div>
                <textarea
                  rows={2}
                  value={reviewText}
                  onChange={(e) => setReviewText(e.target.value)}
                  placeholder="Короткий отзыв о качестве и пунктуальности (необязательно)"
                  className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
                />
                <button
                  type="button"
                  onClick={() => rateOrder(selectedOrder.id, ratingValue, reviewText)}
                  className="min-h-[48px] px-6 rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-sm font-bold transition-colors cursor-pointer"
                >
                  Отправить оценку
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    );
  }

  // Client Home Screen (Maximum minimalism)
  return (
    <section className="max-w-5xl mx-auto px-4 py-6 pb-20 space-y-8">
      {/* Hero Callout */}
      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="max-w-xl">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <User className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="tabular-nums">{clientPhone}</span>
            <span aria-hidden="true">·</span>
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              г. {clientCity}
            </span>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => {
                setPhoneInput(clientPhone);
                setLoginCity(clientCity);
                setSelectedOrderId(null);
                setScreen('home');
                setClientAuthenticated(false);
              }}
              className="text-sky-700 dark:text-sky-400 hover:underline font-semibold cursor-pointer"
            >
              Сменить номер и город
            </button>
          </div>
          <h1 className="mt-3 text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
            Вызов проверенного сантехника по единому прайсу
          </h1>
          <p className="mt-2 text-sm sm:text-base text-slate-600 dark:text-slate-400">
            Фиксированные базовые цены, быстрый выезд по району и прямой контакт мастера после принятия заявки.
          </p>
        </div>

        <button
          type="button"
          onClick={() => startCreateOrder('all')}
          className="min-h-[56px] px-7 py-3.5 rounded-2xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white font-bold text-base inline-flex items-center justify-center gap-2.5 shadow-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-5 h-5" aria-hidden="true" />
          <span>Вызвать мастера</span>
        </button>
      </div>

      {/* Client Push & Sound Controls */}
      {(clientPushSupported || isIosNonStandalone) && (
        <div
          data-testid="client-push-banner"
          className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:px-5 space-y-2.5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start sm:items-center gap-3 min-w-0">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  clientPushEnabled
                    ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                    : 'bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300'
                }`}
              >
                <Volume2 className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100">
                  {clientPushEnabled
                    ? 'Уведомления о статусе заказа и звук включены'
                    : 'Уведомления о выезде мастера на телефон'}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {isIosNonStandalone
                    ? 'На iPhone нажмите «Поделиться» → «На экран Домой», затем включите уведомления.'
                    : clientPushPermission === 'denied'
                    ? 'Уведомления заблокированы в настройках браузера для этого сайта.'
                    : clientPushEnabled
                    ? 'Вы получите оповещение со звуком, когда мастер примет заказ, выедет или завершит работу.'
                    : 'Узнавайте мгновенно, когда мастер принял заявку и выехал — даже при заблокированном экране.'}
                </p>
              </div>
            </div>

            {!isIosNonStandalone && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={clientPushBusy}
                  onClick={() => void handleToggleClientPush()}
                  data-testid="client-push-toggle"
                  className={`min-h-[42px] px-4 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60 ${
                    clientPushEnabled
                      ? 'border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/40'
                      : 'bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white'
                  }`}
                >
                  <Bell className="w-4 h-4" aria-hidden="true" />
                  <span>{clientPushEnabled ? 'Отключить push' : 'Включить push и звук'}</span>
                </button>

                {clientPushEnabled && (
                  <button
                    type="button"
                    disabled={clientPushBusy}
                    onClick={() => void handleTestClientPush()}
                    className="min-h-[42px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer disabled:opacity-60"
                  >
                    Тест (5 сек)
                  </button>
                )}
              </div>
            )}
          </div>

          {clientPushFeedback && (
            <p
              role={clientPushFeedback.type === 'err' ? 'alert' : 'status'}
              className={`text-xs font-semibold ${
                clientPushFeedback.type === 'ok'
                  ? 'text-emerald-700 dark:text-emerald-300'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {clientPushFeedback.text}
            </p>
          )}
        </div>
      )}

      {/* Client-Referrer Bonuses & P2P Offset Payout Block */}
      <div
        data-testid="client-bonuses-card"
        className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
              <Wallet className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
                  Бонусы и приглашения
                </h2>
                <button
                  type="button"
                  onClick={() => setBonusRulesModalOpen(true)}
                  className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-xl bg-sky-50 hover:bg-sky-100 dark:bg-sky-950/60 dark:hover:bg-sky-900/70 border border-sky-200 dark:border-sky-800 text-sky-800 dark:text-sky-200 text-xs font-bold transition-colors cursor-pointer"
                >
                  <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Правила бонусной системы</span>
                </button>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Вывод бонусов по СБП через взаимозачёт с мастерами площадки.
              </p>
            </div>
          </div>
          <div className="text-left sm:text-right shrink-0 space-y-1">
            <div>
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Доступно к выводу:
              </div>
              <div
                data-testid="client-bonus-available"
                className="text-xl font-extrabold font-mono-num text-emerald-700 dark:text-emerald-400"
              >
                {formatRub(availableBonusBalance)}
              </div>
            </div>
            <div
              data-testid="client-bonus-pending"
              className="text-xs font-semibold text-amber-700 dark:text-amber-300 tabular-nums"
            >
              В ожидании (после оплаты комиссии мастером): {formatRub(pendingBonusBalance)}
            </div>
            {reservedBonusAmount > 0 && (
              <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                В активных заявках: {formatRub(reservedBonusAmount)}
              </div>
            )}
          </div>
        </div>

        {/* Two Personal Client Referral Link Cards + Mini-Stats */}
        {clientInviteCode && (
          <div className="space-y-3 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                <UserPlus className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                <span>Ваши реферальные ссылки</span>
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-mono-num text-[11px] font-extrabold text-slate-800 dark:text-slate-200">
                Код: {clientInviteCode}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Client Referral Card */}
              <div className="p-3.5 rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900/60 flex flex-col justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="text-xs font-extrabold text-sky-950 dark:text-sky-100">
                    Ссылка для приглашения заказчика
                  </div>
                  <p className="text-[11px] text-sky-900/80 dark:text-sky-200/80 leading-relaxed">
                    Отправьте другу — вы получите бонус с каждого его выполненного заказа
                  </p>
                  <div className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-sky-200/80 dark:border-sky-800 text-[11px] font-mono-num text-slate-700 dark:text-slate-300 truncate select-all">
                    {buildClientReferralUrl(
                      typeof window !== 'undefined' ? window.location.origin : '',
                      clientInviteCode
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyClientRefUrl(
                      'client',
                      buildClientReferralUrl(window.location.origin, clientInviteCode)
                    )
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  {copiedClientRefType === 'client' ? (
                    <>
                      <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>Скопировано!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Копировать ссылку для клиента</span>
                    </>
                  )}
                </button>
              </div>

              {/* Master Referral Card */}
              <div className="p-3.5 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-900/60 flex flex-col justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="text-xs font-extrabold text-indigo-950 dark:text-indigo-100">
                    Ссылка для приглашения мастера
                  </div>
                  <p className="text-[11px] text-indigo-900/80 dark:text-indigo-200/80 leading-relaxed">
                    Пригласите знакомого сантехника — вы получите бонус с каждого выполненного им заказа
                  </p>
                  <div className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-indigo-200/80 dark:border-indigo-800 text-[11px] font-mono-num text-slate-700 dark:text-slate-300 truncate select-all">
                    {buildMasterReferralUrl(
                      typeof window !== 'undefined' ? window.location.origin : '',
                      clientInviteCode
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyClientRefUrl(
                      'master',
                      buildMasterReferralUrl(window.location.origin, clientInviteCode)
                    )
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  {copiedClientRefType === 'master' ? (
                    <>
                      <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>Скопировано!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Копировать ссылку для мастера</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Mini-Stats Under Links */}
            <div className="grid grid-cols-2 gap-3">
              <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                  Приглашено заказчиков
                </span>
                <span
                  data-testid="client-invited-clients-count"
                  className="text-base font-extrabold font-mono-num text-slate-900 dark:text-slate-100"
                >
                  {invitedClientsCount}
                </span>
              </div>
              <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                  Приглашено мастеров
                </span>
                <span
                  data-testid="client-invited-masters-count"
                  className="text-base font-extrabold font-mono-num text-slate-900 dark:text-slate-100"
                >
                  {invitedMastersCount}
                </span>
              </div>
            </div>
          </div>
        )}

        <form
          onSubmit={handleSaveClientPayoutRequisites}
          className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3"
        >
          <div className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
            <Landmark className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
            <span>Реквизиты СБП для получения выплат</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="client-payout-phone"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Телефон СБП
              </label>
              <input
                id="client-payout-phone"
                type="tel"
                value={payoutPhoneInput}
                onChange={(e) => {
                  setPayoutPhoneInput(e.target.value);
                  setPayoutReqFeedback(null);
                }}
                placeholder="+7 (999) 000-00-00"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label
                htmlFor="client-payout-bank"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Банк
              </label>
              <select
                id="client-payout-bank"
                value={payoutBankInput}
                onChange={(e) => {
                  setPayoutBankInput(e.target.value);
                  setPayoutReqFeedback(null);
                }}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-semibold text-slate-900 dark:text-slate-100"
              >
                {RUSSIAN_SBP_BANKS.map((bank) => (
                  <option key={bank} value={bank}>
                    {bank}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="submit"
              disabled={payoutReqSaving}
              className="min-h-[42px] px-4 rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
            >
              {payoutReqSaving ? 'Сохраняем...' : 'Сохранить реквизиты'}
            </button>
            {hasSavedPayoutRequisites && (
              <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                Сохранено: {myPayoutProfile?.payout_bank}, {myPayoutProfile?.payout_phone}
              </span>
            )}
          </div>
          {payoutReqFeedback && (
            <p
              role={payoutReqFeedback.type === 'err' ? 'alert' : 'status'}
              className={`text-xs font-semibold ${
                payoutReqFeedback.type === 'err'
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {payoutReqFeedback.text}
            </p>
          )}
        </form>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <button
            type="button"
            disabled={!hasSavedPayoutRequisites || availableBonusBalance < minPayoutAmount}
            onClick={() => {
              setWithdrawFeedback(null);
              setWithdrawAmountInput(String(availableBonusBalance));
              setWithdrawFormOpen((prev) => !prev);
            }}
            className="min-h-[44px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <span>Вывести бонусы (взаимозачёт)</span>
          </button>
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
            {!hasSavedPayoutRequisites
              ? 'Укажите и сохраните реквизиты СБП для вывода'
              : `Минимальная сумма вывода: ${formatRub(minPayoutAmount)}`}
          </span>
        </div>

        {withdrawFormOpen && (
          <form
            onSubmit={handleCreatePayoutRequest}
            className="p-4 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-800 space-y-3"
          >
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="flex-1">
                <label
                  htmlFor="client-withdraw-amount"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Сумма вывода (от {formatRub(minPayoutAmount)} до {formatRub(availableBonusBalance)})
                </label>
                <input
                  id="client-withdraw-amount"
                  type="number"
                  min={minPayoutAmount}
                  max={availableBonusBalance}
                  step={1}
                  value={withdrawAmountInput}
                  onChange={(e) => setWithdrawAmountInput(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex items-end gap-2">
                <button
                  type="submit"
                  disabled={withdrawBusy}
                  className="min-h-[44px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  {withdrawBusy ? 'Создаём...' : 'Отправить заявку'}
                </button>
                <button
                  type="button"
                  onClick={() => setWithdrawFormOpen(false)}
                  className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  Отмена
                </button>
              </div>
            </div>
          </form>
        )}

        {withdrawFeedback && (
          <p
            role={withdrawFeedback.type === 'err' ? 'alert' : 'status'}
            className={`text-xs font-semibold ${
              withdrawFeedback.type === 'err'
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            {withdrawFeedback.text}
          </p>
        )}

        {myPayoutRequests.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
              Мои заявки на вывод ({myPayoutRequests.length})
            </div>
            <div className="space-y-2">
              {myPayoutRequests.map((req) => (
                <div
                  key={req.id}
                  className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-extrabold font-mono-num text-slate-900 dark:text-slate-100">
                        {formatRub(req.amount)}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                          req.status === 'completed'
                            ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                            : req.status === 'awaiting_confirmation'
                            ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                            : 'bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300'
                        }`}
                      >
                        {getPayoutRequestStatusLabel(req.status)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {req.payout_bank} · {req.payout_phone}
                      {req.receipt_url && ' · Чек прикреплён'}
                    </div>
                  </div>
                  {req.status === 'awaiting_confirmation' && (
                    <button
                      type="button"
                      disabled={confirmingPayoutId === req.id}
                      onClick={() => void handleConfirmPayoutReceived(req.id)}
                      className="min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shrink-0 cursor-pointer disabled:opacity-60"
                    >
                      {confirmingPayoutId === req.id
                        ? 'Подтверждаем...'
                        : 'Подтвердить получение'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Quick Category Tiles */}
      <div>
        <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 mb-3.5">
          Быстрый выбор работ из прайс-листа
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {categories.map((cat) => (
            <button
              key={cat.name}
              type="button"
              onClick={() => startCreateOrder(cat.name)}
              className="min-h-[84px] p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-sky-500 dark:hover:border-sky-500 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer"
            >
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {cat.name}
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {cat.count} поз. · от {formatRub(cat.minPrice)}
                </div>
              </div>
              <span className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                <Wrench className="w-4 h-4" aria-hidden="true" />
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Client Orders List */}
      <div>
        <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 mb-3.5">
          Ваши заявки
        </h2>
        {myOrders.length === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center">
            <p className="text-sm text-slate-600 dark:text-slate-400">
              По номеру {clientPhone} пока нет активных заявок.
            </p>
            <button
              type="button"
              onClick={() => startCreateOrder('all')}
              className="mt-4 min-h-[44px] px-5 rounded-xl bg-sky-700 text-white text-sm font-semibold hover:bg-sky-800 transition-colors cursor-pointer"
            >
              Создать первую заявку
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {myOrders.map((order) => {
              const stepIdx = getStepIndex(order.status);
              const master = masters.find((m) => m.id === order.assignedMasterId);
              return (
                <button
                  key={order.id}
                  type="button"
                  onClick={() => {
                    setSelectedOrderId(order.id);
                    setScreen('order_detail');
                  }}
                  className="text-left p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-sky-500 dark:hover:border-sky-500 transition-colors flex flex-col justify-between gap-3 cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-medium text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                        <span className="font-mono-num">{order.number}</span>
                        <span aria-hidden="true">·</span>
                        <span>г. {normalizeCity(order.city)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{TRACKER_STEPS[stepIdx].label}</span>
                        {order.source === 'master' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-slate-600 dark:text-slate-300 font-semibold">
                              {order.leadChannel === 'avito' ? 'Авито-партнёр' : 'От мастера'}
                            </span>
                          </>
                        )}
                        {order.completionPin && order.status !== 'completed' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-num font-bold text-sky-700 dark:text-sky-400">
                              PIN: {order.completionPin}
                            </span>
                          </>
                        )}
                        {order.clientCancelConfirmation === 'pending' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-bold text-amber-700 dark:text-amber-400">
                              Подтвердите отмену
                            </span>
                          </>
                        )}
                      </div>
                      <div className="mt-1 text-base font-bold text-slate-900 dark:text-slate-100">
                        {order.items.map((i) => i.title).join(', ')}
                      </div>
                    </div>
                    <span className="text-base font-extrabold text-slate-900 dark:text-slate-100 font-mono-num whitespace-nowrap shrink-0">
                      {formatRub(order.totalPrice)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <span>
                      {master
                        ? `Мастер: ${master.fullName} (★ ${formatMasterRatingDisplay(master.rating, master.reviewsCount).valueLabel})`
                        : 'Ищем ближайшего мастера'}
                    </span>
                    <ChevronRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
      <PWAInstallButton variant="banner" />

      {bonusRulesModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="bonus-rules-modal-title"
          onClick={() => setBonusRulesModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0">
                  <Info className="w-5 h-5" aria-hidden="true" />
                </div>
                <h3
                  id="bonus-rules-modal-title"
                  className="text-base font-extrabold text-slate-900 dark:text-slate-100"
                >
                  Правила бонусной системы
                </h3>
              </div>
              <button
                type="button"
                aria-label="Закрыть правила"
                onClick={() => setBonusRulesModalOpen(false)}
                className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            {!referrerBonusEnabled && (
              <div
                role="status"
                className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs font-semibold text-amber-900 dark:text-amber-200 flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                <span>Бонусная программа временно приостановлена администратором</span>
              </div>
            )}

            <div className="space-y-3.5 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                <div className="text-xs font-extrabold uppercase tracking-wide text-slate-900 dark:text-slate-100">
                  Что такое бонусы
                </div>
                <p>
                  <strong className="text-emerald-700 dark:text-emerald-400">1 бонус = 1 ₽.</strong>{' '}
                  Бонусы начисляются за реальные выполненные заказы приглашённых вами людей.
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5">
                <div className="text-xs font-extrabold uppercase tracking-wide text-slate-900 dark:text-slate-100">
                  Сколько вы получаете
                </div>
                <p>
                  За каждый выполненный заказ приглашённого <strong>заказчика</strong> или выполненную работу приглашённого <strong>мастера</strong>:{' '}
                  <strong className="font-mono-num text-sky-700 dark:text-sky-300">
                    {referrerOrderPercent}%
                  </strong>{' '}
                  от суммы заказа
                  {settings.p2pRewardEnabled && settings.p2pFixedBonus > 0 && (
                    <span>
                      {' '}
                      (а для переданных мастерами лидов в настройках площадки дополнительно действует фиксированный бонус{' '}
                      <strong className="font-mono-num">{formatRub(settings.p2pFixedBonus)}</strong>)
                    </span>
                  )}
                  .
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  <em>Важно:</em> бонусы начисляются автоматически только{' '}
                  <strong>после завершения заказа</strong> (статус «Выполнено»). За пустые регистрации начислений нет.
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5">
                <div className="text-xs font-extrabold uppercase tracking-wide text-slate-900 dark:text-slate-100">
                  Как вывести деньги (P2P-взаимозачёт)
                </div>
                <ul className="list-disc pl-5 space-y-1">
                  <li>
                    Минимальная сумма для создания заявки на выплату:{' '}
                    <strong className="font-mono-num">{formatRub(minPayoutAmount)}</strong>.
                  </li>
                  <li>
                    Укажите в кабинете свой номер телефона и банк для СБП и нажмите «Вывести бонусы».
                  </li>
                  <li>
                    Ваша заявка попадает в очередь. Мастер, который рассчитывается с площадкой, переводит эту сумму{' '}
                    <strong>напрямую вам по СБП</strong> и прикрепляет чек.
                  </li>
                  <li>
                    После поступления денег нажмите <strong>«Подтвердить получение»</strong> — сумма списывается с бонусного баланса, а взаимозачёт закрывается.
                  </li>
                </ul>
              </div>

              <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 space-y-1">
                <div className="text-xs font-extrabold uppercase tracking-wide text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Защита и честность</span>
                </div>
                <p className="text-xs text-emerald-900/90 dark:text-emerald-200/90">
                  Приглашение закрепляется один раз при первой регистрации нового пользователя по вашей ссылке. Самоприглашение запрещено.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setBonusRulesModalOpen(false)}
              className="w-full min-h-[44px] px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-bold transition-colors cursor-pointer"
            >
              Понятно
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
