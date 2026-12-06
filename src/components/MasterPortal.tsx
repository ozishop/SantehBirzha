import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  Bell,
  Bot,
  Briefcase,
  Camera,
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  ExternalLink,
  KeyRound,
  Link2,
  MapPin,
  MessageSquareText,
  Minus,
  Navigation,
  Phone,
  Plus,
  PlusCircle,
  Receipt,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  UserPlus,
  Wallet,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { PHOTO_LEAKY_FAUCET, PHOTO_WATER_METERS } from '../data/seedData';
import type {
  AvitoIntegrationMode,
  AvitoParsedOrderResult,
  LeadChannel,
  MasterIntegration,
  Order,
  OrderUrgency,
  OrderWorkItem,
  ScreenshotParsedOrderResult,
} from '../types/domain';
import {
  calculateLeadEconomics,
  calculateMinimumOrderPrice,
  calculateOrderTotal,
  canMasterClaimOrder,
  evaluateMasterDebtBlocking,
  formatFullAddress,
  formatRub,
  isValidTelegramChatId,
  maskAddressForExchange,
  matchesAvitoTriggerPhrase,
  normalizeAvitoParsedOrder,
  normalizeScreenshotParsedOrder,
  normalizeTelegramUsername,
} from '../utils/exchangeLogic';
import { OrderPhoto } from './OrderPhoto';
import { PWAInstallButton } from './PWAInstallButton';
import { ScreenshotOrderParserCard } from './ScreenshotOrderParserCard';

type MasterTab = 'exchange' | 'post' | 'active' | 'profile';
type ExchangeFilter = 'all' | 'emergency' | 'master' | 'client' | 'avito';

const CANCEL_PRESETS = [
  'Клиент не открыл дверь / не отвечает',
  'Клиент отказался от стоимости работ',
  'Клиент перенёс выезд до моего прибытия',
];

export const MasterPortal: React.FC = () => {
  const {
    activeMaster,
    activeMasterId,
    setActiveMasterId,
    masters,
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
    registerMaster,
    submitPaymentReceipt,
    bindMasterTelegram,
    integrations,
    saveMasterAvitoIntegration,
    disconnectMasterAvito,
  } = useApp();

  const [tab, setTab] = useState<MasterTab>('exchange');
  const [exchangeFilter, setExchangeFilter] = useState<ExchangeFilter>('all');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Registration modal state
  const [showRegisterModal, setShowRegisterModal] = useState(false);
  const [regName, setRegName] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regInvite, setRegInvite] = useState('');
  const [regError, setRegError] = useState('');

  // P2P post order state
  const [postWorks, setPostWorks] = useState<OrderWorkItem[]>([]);
  const [postDistrict, setPostDistrict] = useState('Советский р-н');
  const [postStreet, setPostStreet] = useState('');
  const [postApartment, setPostApartment] = useState('');
  const [postClientPhone, setPostClientPhone] = useState('');
  const [postClientName, setPostClientName] = useState('');
  const [postUrgency, setPostUrgency] = useState<OrderUrgency>('planned');
  const [postLeadChannel, setPostLeadChannel] = useState<LeadChannel>('direct');
  const [postComment, setPostComment] = useState('');
  const [postError, setPostError] = useState('');

  // Editable final check amounts, PIN codes, and errors for orders in work
  const [finalAmounts, setFinalAmounts] = useState<Record<string, string>>({});
  const [pinInputs, setPinInputs] = useState<Record<string, string>>({});
  const [completionErrors, setCompletionErrors] = useState<Record<string, string>>({});
  const [copiedInvite, setCopiedInvite] = useState(false);

  // Cancel order modal state (anti-collusion)
  const [cancellingOrder, setCancellingOrder] = useState<Order | null>(null);
  const [cancelReasonInput, setCancelReasonInput] = useState(CANCEL_PRESETS[0]);
  const [cancelError, setCancelError] = useState('');

  // Payment receipt modal state ("Я оплатил комиссию")
  const [showReceiptModal, setShowReceiptModal] = useState(false);
  const [receiptPhotoUrl, setReceiptPhotoUrl] = useState<string>(PHOTO_WATER_METERS);
  const [receiptComment, setReceiptComment] = useState('');
  const [receiptError, setReceiptError] = useState('');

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
  const [avitoPhrasePreviewInput, setAvitoPhrasePreviewInput] = useState('Передам напарнику, он рядом');
  const [avitoConnecting, setAvitoConnecting] = useState(false);
  const [avitoOAuthGuide, setAvitoOAuthGuide] = useState<{ redirectUri: string; message: string } | null>(null);

  const [avitoTranscript, setAvitoTranscript] = useState('');
  const [avitoParsing, setAvitoParsing] = useState(false);
  const [avitoParseError, setAvitoParseError] = useState('');
  const [avitoParsedResult, setAvitoParsedResult] = useState<AvitoParsedOrderResult | null>(null);

  useEffect(() => {
    setAvitoMode(activeIntegration.mode);
    setAvitoTriggerPhrase(activeIntegration.triggerPhrase);
    setAvitoAutoReply(activeIntegration.autoReplyText);
    setAvitoOAuthGuide(null);
  }, [
    activeIntegration.masterId,
    activeIntegration.mode,
    activeIntegration.triggerPhrase,
    activeIntegration.autoReplyText,
  ]);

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
        setFeedback({
          type: 'ok',
          text: `Профиль Авито (ID: ${avitoUserId}) подключён по OAuth 2.0.`,
        });
      });
    };
    window.addEventListener('message', handleOAuthMessage);
    return () => window.removeEventListener('message', handleOAuthMessage);
  }, [activeMaster?.id, avitoMode, avitoTriggerPhrase, avitoAutoReply, saveMasterAvitoIntegration]);

  const activePriceItems = useMemo(() => priceList.filter((p) => p.active), [priceList]);

  const exchangeOrders = useMemo(() => {
    return orders.filter((o) => {
      if (o.status !== 'searching') return false;
      if (exchangeFilter === 'emergency') return o.urgency === 'emergency';
      if (exchangeFilter === 'master') return o.source === 'master';
      if (exchangeFilter === 'client') return o.source === 'client';
      if (exchangeFilter === 'avito') return o.leadChannel === 'avito';
      return true;
    });
  }, [orders, exchangeFilter]);

  const activeMasterOrders = useMemo(
    () =>
      orders.filter(
        (o) => o.assignedMasterId === activeMaster?.id && o.status !== 'completed'
      ),
    [orders, activeMaster?.id]
  );

  const completedMasterOrders = useMemo(
    () =>
      orders.filter(
        (o) => o.assignedMasterId === activeMaster?.id && o.status === 'completed'
      ),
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

  const handlePostLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMaster) return;
    if (postWorks.length === 0) {
      setPostError('Выберите хотя бы одну работу из прайс-листа');
      return;
    }
    if (!postStreet.trim()) {
      setPostError('Укажите улицу и номер дома');
      return;
    }
    if (postClientPhone.replace(/\D/g, '').length < 10) {
      setPostError('Введите корректный телефон клиента');
      return;
    }
    const created = await createOrder({
      source: 'master',
      leadChannel: postLeadChannel,
      senderMasterId: activeMaster.id,
      clientPhone: postClientPhone,
      clientName: postClientName,
      district: postDistrict,
      street: postStreet,
      apartment: postApartment,
      urgency: postUrgency,
      items: postWorks,
      description: postComment || 'Переданный заказ от мастера по единому прайсу.',
    });
    setPostError('');
    setPostWorks([]);
    setPostStreet('');
    setPostApartment('');
    setPostClientPhone('');
    setPostClientName('');
    setPostComment('');
    setPostLeadChannel('direct');
    setFeedback({
      type: 'ok',
      text: `Заказ ${created.number} размещён на бирже. После выполнения вам начислится ${formatRub(postEconomics.senderReward)}.`,
    });
    setTab('exchange');
  };

  const handleApplyScreenshotParsed = (result: ScreenshotParsedOrderResult) => {
    const normalized = normalizeScreenshotParsedOrder(result, activePriceItems);
    setPostWorks(normalized.items);
    if (normalized.district) {
      setPostDistrict(normalized.district);
    }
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

  const debtBlockStatus = activeMaster
    ? evaluateMasterDebtBlocking(activeMaster, settings)
    : { shouldBlock: false };

  const envBotUsername = normalizeTelegramUsername(import.meta.env.VITE_TELEGRAM_BOT_USERNAME as string | undefined);
  const effectiveBotUsername = tgStatus.botUsername || envBotUsername || null;

  const refreshTelegramBotStatus = async (masterIdForSession?: string) => {
    setTgStatus((prev) => ({ ...prev, loading: true }));
    try {
      const resp = await fetch('/api/telegram/status');
      const contentType = resp.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        setTgStatus({
          loading: false,
          configured: false,
          botUsername: envBotUsername || null,
          message:
            'На статическом хостинге сервер Telegram-бота не запущен. Введите числовой Telegram Chat ID вручную (узнать ID можно у @userinfobot).',
        });
        return;
      }
      const data = (await resp.json()) as {
        configured?: boolean;
        botUsername?: string | null;
        invalidToken?: boolean;
        hasWebhook?: boolean;
        hasExternalWebhook?: boolean;
        webhookUrl?: string;
        webhookLastError?: string;
        message?: string;
      };
      setTgStatus({
        loading: false,
        configured: Boolean(data.configured),
        botUsername: data.botUsername || envBotUsername || null,
        invalidToken: Boolean(data.invalidToken),
        hasWebhook: Boolean(data.hasWebhook),
        hasExternalWebhook: Boolean(data.hasExternalWebhook),
        webhookUrl: data.webhookUrl,
        webhookLastError: data.webhookLastError,
        message: data.message,
      });

      const targetId = masterIdForSession || activeMaster?.id;
      if (targetId && data.configured) {
        const sessResp = await fetch('/api/telegram/link-session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            masterId: targetId,
            masterName: activeMaster?.fullName,
          }),
        });
        if (sessResp.ok) {
          const sessJson = (await sessResp.json()) as { token?: string; deepLink?: string | null };
          if (sessJson.token) {
            setTgLinkSession({
              token: sessJson.token,
              deepLink: sessJson.deepLink ?? null,
            });
          }
        }
      }
    } catch {
      setTgStatus({
        loading: false,
        configured: false,
        botUsername: envBotUsername || null,
        message: 'Не удалось проверить статус Telegram-бота на сервере.',
      });
    }
  };

  useEffect(() => {
    setTgWaitingConfirm(false);
    setTgFormError('');
    setTgLinkSession(null);
    if (tab === 'profile' && activeMaster?.id) {
      void refreshTelegramBotStatus(activeMaster.id);
    }
  }, [tab, activeMaster?.id]);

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
        const resp = await fetch('/api/telegram/check-binding', {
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
    const econ = calculateLeadEconomics(validTotal, order.source, settings);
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

  const handleReceiptSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMaster) return;
    if (!receiptPhotoUrl) {
      setReceiptError('Прикрепите скриншот чека перевода');
      return;
    }
    await submitPaymentReceipt(activeMaster.id, activeMaster.debtBalance, receiptPhotoUrl, receiptComment);
    setReceiptError('');
    setReceiptComment('');
    setShowReceiptModal(false);
    setFeedback({
      type: 'ok',
      text: 'Чек оплаты отправлен администратору. После проверки в 1 клик долг будет обнулён, а доступ восстановлен.',
    });
  };

  const handleTelegramBind = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMaster) return;
    setTgFormError('');

    const rawChatId = tgChatIdInput.trim() || activeMaster.telegramChatId || '';
    if (!isValidTelegramChatId(rawChatId)) {
      setTgFormError(
        'Укажите числовой Telegram Chat ID (например, 492817401) — не @username. Узнать свой ID можно через бота или @userinfobot.'
      );
      return;
    }

    const cleanUsername = normalizeTelegramUsername(tgUserInput.trim() || activeMaster.telegramUsername);
    try {
      await bindMasterTelegram(activeMaster.id, rawChatId, cleanUsername, true);
      setTgChatIdInput('');
      setTgUserInput('');
      setTgWaitingConfirm(false);
      setFeedback({
        type: 'ok',
        text: `Telegram-уведомления подключены (Chat ID: ${rawChatId}).`,
      });
    } catch (err) {
      setTgFormError(err instanceof Error ? err.message : 'Не удалось сохранить привязку Telegram.');
    }
  };

  const handleTelegramCheckBinding = async () => {
    if (!activeMaster) return;
    setTgChecking(true);
    setTgFormError('');
    try {
      const resp = await fetch('/api/telegram/check-binding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ masterId: activeMaster.id }),
      });
      const contentType = resp.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        setTgFormError('Серверная проверка недоступна на статическом хостинге. Введите Chat ID вручную.');
        return;
      }
      const data = (await resp.json()) as {
        bound?: boolean;
        chatId?: string;
        username?: string;
        webhookConflict?: boolean;
        error?: string;
      };
      if (data.bound && data.chatId) {
        setTgWaitingConfirm(false);
        await bindMasterTelegram(activeMaster.id, data.chatId, data.username, true);
        const display = data.username ? `@${data.username.replace(/^@+/, '')}` : `ID ${data.chatId}`;
        setFeedback({
          type: 'ok',
          text: `Telegram-бот успешно привязан (${display}). Уведомления о заказах включены.`,
        });
      } else if (data.webhookConflict) {
        setTgWaitingConfirm(false);
        setTgStatus((prev) => ({ ...prev, hasWebhook: true, hasExternalWebhook: true }));
        setTgFormError(
          data.error ||
            'У бота активен внешний webhook. Нажмите «Переключить бота для привязки», чтобы принимать /start в приложении.'
        );
      } else if (data.error) {
        setTgFormError(data.error);
      } else {
        setTgFormError(
          'Бот пока не получил команду /start от вашего аккаунта. Откройте бота в Telegram, нажмите «Запустить» (Start) и повторите проверку.'
        );
      }
    } catch {
      setTgFormError('Ошибка соединения при проверке привязки Telegram.');
    } finally {
      setTgChecking(false);
    }
  };

  const handleSwitchTelegramPolling = async () => {
    if (!activeMaster) return;
    setTgSwitchingMode(true);
    setTgFormError('');
    try {
      const resp = await fetch('/api/telegram/enable-polling', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ masterId: activeMaster.id }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        bound?: boolean;
        chatId?: string;
        username?: string;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        setTgFormError(data.error || 'Не удалось переключить бота в режим привязки.');
        return;
      }
      await refreshTelegramBotStatus(activeMaster.id);
      if (data.bound && data.chatId) {
        await bindMasterTelegram(activeMaster.id, data.chatId, data.username, true);
        const display = data.username ? `@${data.username.replace(/^@+/, '')}` : `ID ${data.chatId}`;
        setFeedback({
          type: 'ok',
          text: `Внешний webhook снят, Telegram-бот успешно привязан (${display})!`,
        });
      } else {
        setFeedback({
          type: 'ok',
          text: 'Бот переключён на приём команд /start в приложении. Нажмите «Привязать» и затем «Запустить» в Telegram.',
        });
      }
    } catch {
      setTgFormError('Ошибка при переключении режима работы Telegram-бота.');
    } finally {
      setTgSwitchingMode(false);
    }
  };

  const handleTelegramTest = async () => {
    if (!activeMaster?.telegramChatId) return;
    setTgTesting(true);
    setTgFormError('');
    try {
      const resp = await fetch('/api/telegram/test-message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chatId: activeMaster.telegramChatId,
          masterName: activeMaster.fullName,
        }),
      });
      const contentType = resp.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        setTgFormError('Тестовая отправка недоступна на статическом хостинге без серверного API.');
        return;
      }
      const data = (await resp.json()) as { ok?: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        setTgFormError(data.error || 'Не удалось отправить тестовое сообщение в Telegram.');
        return;
      }
      setFeedback({
        type: 'ok',
        text: `Тестовое сообщение отправлено в Telegram (Chat ID: ${activeMaster.telegramChatId}).`,
      });
    } catch {
      setTgFormError('Ошибка сети при отправке тестового уведомления в Telegram.');
    } finally {
      setTgTesting(false);
    }
  };

  const handleTelegramUnbind = async () => {
    if (!activeMaster) return;
    setTgFormError('');
    setTgWaitingConfirm(false);
    try {
      await bindMasterTelegram(activeMaster.id, '', undefined, false);
      setTgChatIdInput('');
      setTgUserInput('');
      setFeedback({
        type: 'ok',
        text: 'Telegram-уведомления отключены для этого профиля.',
      });
    } catch (err) {
      setTgFormError(err instanceof Error ? err.message : 'Не удалось отключить Telegram.');
    }
  };

  const handleConnectAvitoOAuth = async () => {
    if (!activeMaster) return;
    setAvitoConnecting(true);
    setAvitoOAuthGuide(null);
    try {
      const res = await fetch(`/api/avito/auth/url?masterId=${encodeURIComponent(activeMaster.id)}`);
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

  const handleSaveAvitoSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMaster) return;
    await saveMasterAvitoIntegration({
      masterId: activeMaster.id,
      avitoUserId: activeIntegration.avitoUserId,
      mode: avitoMode,
      triggerPhrase: avitoTriggerPhrase.trim() || 'передам напарнику, #биржа',
      autoReplyText:
        avitoAutoReply.trim() ||
        'Здравствуйте! Сейчас я на объекте, передал ваш запрос проверенному коллеге — он свяжется с вами в течение 10 минут.',
      isActive: avitoMode !== 'off' ? activeIntegration.isActive || true : false,
    });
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

  const handleParseAvitoTranscript = async () => {
    setAvitoParseError('');
    setAvitoParsedResult(null);
    if (avitoTranscript.trim().length < 10) {
      setAvitoParseError('Вставьте переписку с клиентом с Авито (минимум 10 символов).');
      return;
    }
    setAvitoParsing(true);
    try {
      const res = await fetch('/api/avito/parse-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript: avitoTranscript,
          priceList: activePriceItems.map((p) => ({
            id: p.id,
            title: p.title,
            category: p.category,
            basePrice: p.basePrice,
            active: p.active,
          })),
        }),
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        setAvitoParseError(
          'Сервер ИИ-парсера (/api/avito/parse-order) работает при запуске с Node.js-сервером или через Supabase Edge Function.'
        );
        return;
      }
      const data = (await res.json()) as AvitoParsedOrderResult & { error?: string };
      if (!res.ok) {
        setAvitoParseError(data.error || 'Не удалось распознать переписку через ИИ-парсер.');
        return;
      }
      setAvitoParsedResult(data);
    } catch {
      setAvitoParseError('Ошибка соединения с сервером ИИ-парсера (/api/avito/parse-order).');
    } finally {
      setAvitoParsing(false);
    }
  };

  const handlePublishParsedAvitoOrder = async () => {
    if (!activeMaster || !avitoParsedResult) return;
    const normalized = normalizeAvitoParsedOrder(avitoParsedResult, activePriceItems);
    const created = await createOrder({
      source: 'master',
      leadChannel: 'avito',
      avitoChatId: `avito-chat-${Date.now().toString().slice(-5)}`,
      senderMasterId: activeMaster.id,
      clientPhone: normalized.clientPhone,
      district: normalized.district,
      street: normalized.street,
      apartment: normalized.apartment,
      urgency: normalized.isUrgent ? 'emergency' : 'planned',
      items: normalized.items,
      description: normalized.description,
    });
    setAvitoParsedResult(null);
    setAvitoTranscript('');
    setFeedback({
      type: 'ok',
      text: `Лид с Авито (${created.number}) опубликован на биржу с пометкой «Авито-партнер».`,
    });
    setTab('exchange');
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await registerMaster({
      fullName: regName,
      phone: regPhone,
      inviteCode: regInvite,
    });
    if (!res.ok) {
      setRegError(res.error);
      return;
    }
    setRegError('');
    setRegName('');
    setRegPhone('');
    setRegInvite('');
    setShowRegisterModal(false);
    setFeedback({
      type: 'ok',
      text: res.master.verifiedByInvite
        ? `Мастер ${res.master.fullName} зарегистрирован по приглашению! Обоим мастерам начислено +10 к рейтингу.`
        : `Мастер ${res.master.fullName} успешно зарегистрирован.`,
    });
  };

  const copyInviteCode = () => {
    if (!activeMaster) return;
    navigator.clipboard?.writeText(activeMaster.inviteCode).catch(() => {});
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 2000);
  };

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
      shortLabel: '+ Скинуть',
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
      id: 'profile',
      label: 'Баланс и Профиль',
      shortLabel: 'Баланс',
      icon: <Wallet className="w-5 h-5" aria-hidden="true" />,
    },
  ];

  return (
    <section className="max-w-6xl mx-auto px-3 sm:px-6 pt-4 pb-24 md:pb-12 space-y-4">
      {/* Master Account Switcher & Registration trigger */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <label
            htmlFor="active-master-select"
            className="text-xs font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap"
          >
            Профиль мастера:
          </label>
          <select
            id="active-master-select"
            value={activeMasterId}
            onChange={(e) => {
              setActiveMasterId(e.target.value);
              setFeedback(null);
            }}
            className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600"
          >
            {masters.map((m) => (
              <option key={m.id} value={m.id}>
                {m.fullName} · ★ {m.rating.toFixed(1)} {m.isBlocked ? '(Заблокирован)' : ''}
              </option>
            ))}
          </select>
          {activeMaster?.verifiedByInvite && (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              Проверенный по приглашению
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            setRegError('');
            setShowRegisterModal(true);
          }}
          className="min-h-[40px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
        >
          <UserPlus className="w-4 h-4" aria-hidden="true" />
          <span>Регистрация / Инвайт</span>
        </button>
      </div>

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

      {/* Desktop Sub-Nav Tabs */}
      <div
        role="tablist"
        aria-label="Разделы кабинета мастера"
        className="hidden md:grid grid-cols-4 gap-2 p-1.5 rounded-2xl bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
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
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-extrabold text-slate-900 dark:text-slate-100">
                Биржа заказов
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                Квартира и телефон клиента скрыты до нажатия «Забрать заказ».
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto">
              {(
                [
                  { id: 'all', label: 'Все' },
                  { id: 'emergency', label: 'Срочные' },
                  { id: 'avito', label: 'С Авито' },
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
          </div>

          {exchangeOrders.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center">
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Свободных заказов по выбранному фильтру сейчас нет.
              </p>
              <button
                type="button"
                onClick={() => setExchangeFilter('all')}
                className="mt-3 min-h-[44px] px-4 rounded-xl bg-sky-700 text-white text-xs font-semibold hover:bg-sky-800 cursor-pointer"
              >
                Показать все заказы
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {exchangeOrders.map((order) => {
                const sender = order.senderMasterId
                  ? masters.find((m) => m.id === order.senderMasterId)
                  : undefined;
                const senderName = order.senderMasterName ?? sender?.fullName;
                const senderRating = order.senderMasterRating ?? sender?.rating;
                const econ = calculateLeadEconomics(order.totalPrice, order.source, settings);
                const claimCheck = canMasterClaimOrder(activeMaster, order, settings);

                return (
                  <article
                    key={order.id}
                    className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-3">
                      {/* Unboxed Metadata Line */}
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5 text-slate-600 dark:text-slate-400">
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
                          <span>
                            {order.leadChannel === 'avito' && senderName
                              ? `С Авито (от мастера ${senderName} (★ ${(senderRating ?? 4.8).toFixed(1)}))`
                              : order.source === 'master' && senderName
                              ? `От мастера: ${senderName} (★ ${(senderRating ?? 4.8).toFixed(1)})`
                              : 'От клиента напрямую'}
                          </span>
                        </div>
                      </div>

                      {/* Title + Photo + Masked Address */}
                      <div className="flex gap-3.5">
                        {order.photoUrl && (
                          <div className="w-20 h-20 sm:w-28 sm:h-24 rounded-xl overflow-hidden shrink-0 border border-slate-200 dark:border-slate-800">
                            <OrderPhoto
                              src={order.photoUrl}
                              alt={`Фото по заказу ${order.number}`}
                              className="w-full h-full"
                            />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 leading-snug">
                            {order.items.map((i) => i.title).join(' + ')}
                          </h2>
                          <div className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                            <span className="truncate">
                              {maskAddressForExchange(order.district, order.street)}
                            </span>
                          </div>
                          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                            {order.description}
                          </p>
                        </div>
                      </div>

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
                                ? `${settings.p2pRewardPercent}% + ${formatRub(settings.p2pFixedBonus)} + ${settings.platformFeePercent}%`
                                : `${settings.platformFeePercent}% площадка`}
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
                <div className="shrink-0">
                  <label htmlFor="post-lead-channel" className="sr-only">
                    Источник заказа
                  </label>
                  <select
                    id="post-lead-channel"
                    value={postLeadChannel}
                    onChange={(e) => setPostLeadChannel(e.target.value as LeadChannel)}
                    className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-semibold text-slate-800 dark:text-slate-200"
                  >
                    <option value="direct">Источник: Прямая заявка / Профи / CRM</option>
                    <option value="avito">Источник: Авито-партнёр</option>
                    <option value="telegram_forward">Источник: Мессенджер (TG / WA)</option>
                  </select>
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

            {/* Address & Client */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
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
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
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
                  placeholder="ул. Горького, д. 12"
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                />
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
                  placeholder="14"
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                />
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
                const econ = calculateLeadEconomics(numericFinal, order.source, settings);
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
                          {(order.photoUrl || order.afterPhotoUrl) && (
                            <div className="grid grid-cols-2 gap-2.5 pt-1">
                              {order.photoUrl && (
                                <div className="space-y-1">
                                  <div className="text-[10px] font-semibold text-slate-500">До работ</div>
                                  <div className="h-24 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800">
                                    <OrderPhoto src={order.photoUrl} alt="До работ" className="w-full h-full" />
                                  </div>
                                </div>
                              )}
                              {order.afterPhotoUrl && (
                                <div className="space-y-1">
                                  <div className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                                    После работ
                                  </div>
                                  <div className="h-24 rounded-lg overflow-hidden border border-emerald-200 dark:border-emerald-800">
                                    <OrderPhoto src={order.afterPhotoUrl} alt="После работ" className="w-full h-full" />
                                  </div>
                                </div>
                              )}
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
                {completedMasterOrders.slice(0, 6).map((o) => (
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
                    {(o.photoUrl || o.afterPhotoUrl) && (
                      <div className="grid grid-cols-2 gap-2">
                        {o.photoUrl && (
                          <div className="h-16 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 relative">
                            <OrderPhoto src={o.photoUrl} alt="До" className="w-full h-full" />
                          </div>
                        )}
                        {o.afterPhotoUrl && (
                          <div className="h-16 rounded-lg overflow-hidden border border-emerald-200 dark:border-emerald-800 relative">
                            <OrderPhoto src={o.afterPhotoUrl} alt="После" className="w-full h-full" />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: BALANCE & PROFILE */}
      {tab === 'profile' && activeMaster && (
        <div className="space-y-5">
          {/* Accounting Balance Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Мне должны (за переданные заказы)
              </div>
              <div className="mt-2 text-3xl font-extrabold text-emerald-700 dark:text-emerald-400 font-mono-num">
                {formatRub(activeMaster.receivableBalance)}
              </div>
              <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                Всего заработано на передаче: {formatRub(activeMaster.earnedFromReferrals)}
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Мой долг по комиссиям (площадке и коллегам)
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
                  {debtBlockStatus.shouldBlock
                    ? 'Статус: заблокирован до погашения долга'
                    : `Активен · Лимит: ${formatRub(settings.maxDebtLimit)} · Срок: ${settings.debtGraceHours} ч`}
                </div>
              </div>

              {(activeMaster.debtBalance > 0 || activeMaster.isBlocked) && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setReceiptError('');
                      setShowReceiptModal(true);
                    }}
                    className="min-h-[44px] px-4 rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Receipt className="w-4 h-4" aria-hidden="true" />
                    <span>Я оплатил комиссию</span>
                  </button>
                  {masterReceipts.some((r) => r.status === 'pending') && (
                    <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                      Чек на проверке у админа
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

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
                При регистрации нового мастера по вашему коду оба участника получают +10 к рейтингу и статус «Проверенный по приглашению».
              </p>
            </div>

            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex items-center justify-between gap-4">
              <div>
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Рейтинг и статистика
                </div>
                <div className="mt-1 flex items-center gap-3">
                  <span className="inline-flex items-center gap-1 text-2xl font-extrabold text-slate-900 dark:text-slate-100 font-mono-num">
                    <Star className="w-5 h-5 text-amber-500 fill-current" aria-hidden="true" />
                    {activeMaster.rating.toFixed(1)}
                  </span>
                  <span className="text-sm font-bold text-sky-700 dark:text-sky-400 font-mono-num">
                    {activeMaster.ratingScore} баллов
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
          </div>

          {/* Integrations Section (Avito Messenger + Telegram) */}
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-400">
                  Интеграции (Авито и Telegram)
                </div>
                <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100 mt-0.5">
                  Авто-сброс заказов с Авито
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Перехват отказных заявок из Авито Мессенджера с расчётом цены по единому прайсу и публикацией на биржу.
                </p>
              </div>
              <span
                className={`text-xs font-bold shrink-0 inline-flex items-center gap-1.5 ${
                  activeIntegration.isActive
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Zap className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {activeIntegration.isActive
                    ? `Активно${activeIntegration.avitoUserId ? ` (ID: ${activeIntegration.avitoUserId})` : ''}`
                    : 'Отключено'}
                </span>
              </span>
            </div>

            {/* OAuth 2.0 Connection Bar */}
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Подключение профиля Авито по OAuth 2.0
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Авторизация без передачи пароля через официальный диалог Авито Мессенджера.
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={avitoConnecting}
                    onClick={handleConnectAvitoOAuth}
                    className="min-h-[44px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 text-white text-xs font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-60"
                  >
                    <Link2 className="w-4 h-4" aria-hidden="true" />
                    <span>
                      {avitoConnecting
                        ? 'Подключение...'
                        : activeIntegration.isActive
                        ? 'Переподключить Авито'
                        : 'Подключить профиль Авито'}
                    </span>
                  </button>
                  {activeIntegration.isActive && (
                    <button
                      type="button"
                      onClick={handleDisconnectAvito}
                      className="min-h-[44px] px-3.5 rounded-xl border border-rose-300 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 whitespace-nowrap cursor-pointer"
                    >
                      Отключить
                    </button>
                  )}
                </div>
              </div>

              {avitoOAuthGuide && (
                <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-2.5 text-xs">
                  <p className="font-semibold text-amber-900 dark:text-amber-200">
                    {avitoOAuthGuide.message}
                  </p>
                  <div className="text-amber-800 dark:text-amber-300 font-mono-num break-all">
                    Callback URL для регистрации приложения Авито: {avitoOAuthGuide.redirectUri}
                  </div>
                  <button
                    type="button"
                    onClick={handleSandboxConnectAvito}
                    className="min-h-[40px] px-3.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Zap className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Демо-подключение Авито (песочница)</span>
                  </button>
                </div>
              )}
            </div>

            {/* 3 Interceptor Modes */}
            <form onSubmit={handleSaveAvitoSettings} className="space-y-4">
              <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
                Режим работы перехватчика отказных заявок
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <button
                  type="button"
                  role="radio"
                  aria-checked={avitoMode === 'manual_phrase'}
                  onClick={() => setAvitoMode('manual_phrase')}
                  className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer space-y-1.5 ${
                    avitoMode === 'manual_phrase'
                      ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/30 dark:border-indigo-400'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-slate-900 dark:text-slate-100">
                      По кодовой фразе
                    </span>
                    {avitoMode === 'manual_phrase' && (
                      <CheckCircle2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
                    )}
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                    Бот следит за вашими ответами в чатах Авито. При стоп-фразе контекст автоматически уходит на биржу.
                  </p>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={avitoMode === 'auto_busy'}
                  onClick={() => setAvitoMode('auto_busy')}
                  className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer space-y-1.5 ${
                    avitoMode === 'auto_busy'
                      ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/30 dark:border-indigo-400'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-slate-900 dark:text-slate-100">
                      Я на объекте (Авто-сброс)
                    </span>
                    {avitoMode === 'auto_busy' && (
                      <CheckCircle2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
                    )}
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                    Все новые обращения клиентов с Авито сразу парсятся на биржу, а клиенту уходит вежливый автоответ.
                  </p>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={avitoMode === 'off'}
                  onClick={() => setAvitoMode('off')}
                  className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer space-y-1.5 ${
                    avitoMode === 'off'
                      ? 'border-sky-600 bg-sky-50/70 dark:bg-sky-950/30 dark:border-sky-400'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-slate-900 dark:text-slate-100">
                      Резервный (Telegram-бот)
                    </span>
                    {avitoMode === 'off' && (
                      <CheckCircle2 className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
                    )}
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                    Если нет API Авито (физлицо): пересылайте текст или скриншот диалога нашему боту в Telegram.
                  </p>
                </button>
              </div>

              {avitoMode === 'manual_phrase' && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div>
                    <label
                      htmlFor="avito-trigger-phrase"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Кодовые стоп-фразы (через запятую)
                    </label>
                    <input
                      id="avito-trigger-phrase"
                      type="text"
                      value={avitoTriggerPhrase}
                      onChange={(e) => setAvitoTriggerPhrase(e.target.value)}
                      placeholder="передам напарнику, #биржа"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                    <input
                      type="text"
                      value={avitoPhrasePreviewInput}
                      onChange={(e) => setAvitoPhrasePreviewInput(e.target.value)}
                      aria-label="Тестовое исходящее сообщение на Авито"
                      placeholder="Проверьте исходящую фразу..."
                      className="flex-1 min-h-[38px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                    />
                    <span
                      className={`font-semibold whitespace-nowrap ${
                        matchesAvitoTriggerPhrase(avitoPhrasePreviewInput, avitoTriggerPhrase)
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {matchesAvitoTriggerPhrase(avitoPhrasePreviewInput, avitoTriggerPhrase)
                        ? 'Триггер сработает → сброс на биржу'
                        : 'Триггер не сработал'}
                    </span>
                  </div>
                </div>
              )}

              {avitoMode === 'auto_busy' && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                  <label
                    htmlFor="avito-auto-reply"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Текст автоответа клиенту в чат Авито
                  </label>
                  <textarea
                    id="avito-auto-reply"
                    rows={2}
                    value={avitoAutoReply}
                    onChange={(e) => setAvitoAutoReply(e.target.value)}
                    className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
              )}

              {avitoMode === 'off' && (
                <div className="p-4 rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-xs text-sky-900 dark:text-sky-200 space-y-1">
                    <div className="font-bold inline-flex items-center gap-1.5">
                      <Bot className="w-4 h-4" aria-hidden="true" />
                      <span>Резервный канал без API-доступа</span>
                    </div>
                    <p>
                      {effectiveBotUsername
                        ? `Скопируйте сообщения из Авито или перешлите их Telegram-боту @${effectiveBotUsername} — ИИ автоматически сформирует карточку заказа от вашего имени.`
                        : 'Для пересылки заявок через бота задайте TELEGRAM_BOT_TOKEN в Secrets, либо вставьте переписку в ИИ-парсер ниже.'}
                    </p>
                  </div>
                  {effectiveBotUsername && (
                    <a
                      href={`https://t.me/${effectiveBotUsername}?start=${encodeURIComponent(`avito_${activeMaster.id}`)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[42px] px-4 rounded-xl bg-sky-700 hover:bg-sky-800 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <ExternalLink className="w-4 h-4" aria-hidden="true" />
                      <span>Открыть бота</span>
                    </a>
                  )}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  className="min-h-[44px] px-5 rounded-xl bg-slate-900 dark:bg-sky-600 hover:bg-slate-800 dark:hover:bg-sky-500 text-white text-xs font-bold whitespace-nowrap cursor-pointer"
                >
                  Сохранить настройки Авито
                </button>
              </div>
            </form>

            {/* Interactive Gemini AI Parser Tester */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
                    ИИ-парсер переписки с Авито (Gemini)
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAvitoParseError('');
                    setAvitoParsedResult(null);
                    setAvitoTranscript(
                      'Клиент: Здравствуйте! Срочно, сорвало гибкую подводку и течёт смеситель на кухне. Советский р-н, ул. Бекетова, д. 24, кв. 88. Телефон +7 (920) 555-12-34.\nМастер: Сейчас на другом объекте, передам напарнику.'
                    );
                  }}
                  className="min-h-[36px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 self-start sm:self-auto whitespace-nowrap cursor-pointer"
                >
                  <MessageSquareText className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Вставить пример диалога</span>
                </button>
              </div>

              <textarea
                id="avito-ai-transcript"
                rows={3}
                value={avitoTranscript}
                onChange={(e) => setAvitoTranscript(e.target.value)}
                placeholder="Вставьте диалог с клиентом с Авито для автоматического сопоставления с единым прайсом..."
                className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={avitoParsing}
                  onClick={handleParseAvitoTranscript}
                  className="min-h-[44px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 text-white text-xs font-bold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-60"
                >
                  {avitoParsing ? (
                    <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span>{avitoParsing ? 'Разбираем диалог...' : 'Распознать через ИИ (Gemini)'}</span>
                </button>
              </div>

              {avitoParseError && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-medium text-rose-700 dark:text-rose-300"
                >
                  {avitoParseError}
                </div>
              )}

              {avitoParsedResult && (
                <div className="p-4 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-800 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-emerald-900 dark:text-emerald-200">
                      Распознанный заказ готов к публикации на биржу
                    </span>
                    <span className="text-sm font-extrabold font-mono-num text-emerald-800 dark:text-emerald-300">
                      {formatRub(avitoParsedResult.calculated_price)}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-700 dark:text-slate-200">
                    <div>
                      <span className="text-slate-500 dark:text-slate-400">Открыто на бирже: </span>
                      <strong>{avitoParsedResult.district_street}</strong>
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400">Скрыто (адрес + тел.): </span>
                      <strong className="tabular-nums">{avitoParsedResult.full_address_phone}</strong>
                    </div>
                    <div className="sm:col-span-2">
                      <span className="text-slate-500 dark:text-slate-400">Суть работ: </span>
                      <span>{avitoParsedResult.problem_summary}</span>
                    </div>
                    <div className="sm:col-span-2">
                      <span className="text-slate-500 dark:text-slate-400">Позиции прайса: </span>
                      <span className="font-mono-num">
                        {avitoParsedResult.matched_price_items
                          .map((id) => activePriceItems.find((p) => p.id === id)?.title ?? id)
                          .join(' + ')}
                      </span>
                      {avitoParsedResult.is_urgent && (
                        <span className="ml-2 font-bold text-amber-700 dark:text-amber-400">
                          · Срочно / Авария
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handlePublishParsedAvitoOrder}
                    className="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Send className="w-4 h-4" aria-hidden="true" />
                    <span>Опубликовать на биржу как Авито-лид</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Telegram Notifications Binding Card */}
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
                  Уведомления о новых заказах в Telegram
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Мгновенная рассылка карточек новых и срочных заказов (с кнопкой «Открыть на бирже») всем активным мастерам без блокировки.
                </p>
              </div>
              <span
                className={`text-xs font-bold shrink-0 ${
                  activeMaster.telegramNotificationsEnabled && activeMaster.telegramChatId
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {activeMaster.telegramNotificationsEnabled && activeMaster.telegramChatId
                  ? activeMaster.telegramUsername
                    ? `Подключено (@${activeMaster.telegramUsername.replace(/^@+/, '')})`
                    : `Подключено (ID ${activeMaster.telegramChatId})`
                  : 'Не привязан'}
              </span>
            </div>

            {!tgStatus.configured && (
              <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
                <div className="space-y-1">
                  <div className="font-bold">
                    {tgStatus.invalidToken ? 'Ошибка токена Telegram-бота' : 'Автопривязка через бота требует токен'}
                  </div>
                  <p>
                    {tgStatus.message ||
                      'Добавьте секрет TELEGRAM_BOT_TOKEN (от @BotFather) в Settings -> Secrets, либо укажите ваш числовой Telegram Chat ID вручную ниже (его можно узнать в @userinfobot).'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={tgStatus.loading}
                  onClick={() => void refreshTelegramBotStatus(activeMaster.id)}
                  className="min-h-[38px] px-3 rounded-lg border border-amber-300 dark:border-amber-700 font-semibold hover:bg-amber-100 dark:hover:bg-amber-900/40 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${tgStatus.loading ? 'animate-spin' : ''}`} aria-hidden="true" />
                  <span>Обновить статус</span>
                </button>
              </div>
            )}

            {tgStatus.configured && tgStatus.hasExternalWebhook && (
              <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
                <div className="space-y-1 min-w-0">
                  <div className="font-bold">
                    Обнаружен внешний webhook у @{effectiveBotUsername}
                  </div>
                  <p className="break-all">
                    Команды <code className="font-mono-num">/start</code> сейчас перехватывает{' '}
                    <span className="font-mono-num">{tgStatus.webhookUrl}</span>
                    {tgStatus.webhookLastError ? ` (${tgStatus.webhookLastError})` : ''}. Переключите бота на это приложение, чтобы привязка сработала автоматически.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={tgSwitchingMode}
                  onClick={() => void handleSwitchTelegramPolling()}
                  className="min-h-[40px] px-3.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${tgSwitchingMode ? 'animate-spin' : ''}`} aria-hidden="true" />
                  <span>{tgSwitchingMode ? 'Переключаем...' : 'Переключить бота сюда'}</span>
                </button>
              </div>
            )}

            <div className="flex flex-col gap-3">
              {effectiveBotUsername && (tgStatus.configured || Boolean(envBotUsername)) && (
                <div className="flex flex-wrap items-center gap-2.5">
                  <a
                    href={
                      tgLinkSession?.deepLink ||
                      `https://t.me/${effectiveBotUsername}?start=${encodeURIComponent(activeMaster.id)}`
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => {
                      setTgFormError('');
                      if (tgStatus.configured) {
                        setTgWaitingConfirm(true);
                      }
                    }}
                    className="min-h-[44px] px-4 rounded-xl border border-sky-300 dark:border-sky-700 bg-sky-50/70 dark:bg-sky-950/30 text-sky-800 dark:text-sky-300 text-xs font-bold inline-flex items-center justify-center gap-2 hover:bg-sky-100 dark:hover:bg-sky-950/50 whitespace-nowrap"
                  >
                    <ExternalLink className="w-4 h-4" aria-hidden="true" />
                    <span>Привязать через @{effectiveBotUsername}</span>
                  </a>

                  {tgStatus.configured && (
                    <button
                      type="button"
                      disabled={tgChecking}
                      onClick={() => void handleTelegramCheckBinding()}
                      className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-60"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${tgChecking || tgWaitingConfirm ? 'animate-spin text-sky-600' : ''}`}
                        aria-hidden="true"
                      />
                      <span>{tgWaitingConfirm ? 'Ожидаем /start... Проверить' : 'Проверить привязку'}</span>
                    </button>
                  )}
                </div>
              )}

              {tgWaitingConfirm && (
                <p className="text-xs text-sky-700 dark:text-sky-300 font-medium">
                  Откройте Telegram и нажмите кнопку «Запустить» (Start) в чате с @{effectiveBotUsername} — профиль привяжется автоматически.
                </p>
              )}

              <form onSubmit={handleTelegramBind} className="flex flex-col sm:flex-row flex-wrap gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  value={tgChatIdInput}
                  onChange={(e) => {
                    setTgFormError('');
                    setTgChatIdInput(e.target.value);
                  }}
                  placeholder={activeMaster.telegramChatId ? `Chat ID: ${activeMaster.telegramChatId}` : 'Telegram Chat ID (напр. 492817401)'}
                  aria-label="Telegram Chat ID"
                  className="flex-1 min-w-[200px] min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono-num text-slate-900 dark:text-slate-100"
                />
                <input
                  type="text"
                  value={tgUserInput}
                  onChange={(e) => setTgUserInput(e.target.value)}
                  placeholder={
                    activeMaster.telegramUsername
                      ? `@${activeMaster.telegramUsername.replace(/^@+/, '')}`
                      : '@username (необязательно)'
                  }
                  aria-label="Telegram username"
                  className="flex-1 min-w-[160px] min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                />
                <button
                  type="submit"
                  className="min-h-[44px] px-4 rounded-xl bg-slate-900 dark:bg-sky-600 text-white text-xs font-bold hover:bg-slate-800 dark:hover:bg-sky-500 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Сохранить Telegram
                </button>
                {activeMaster.telegramNotificationsEnabled && activeMaster.telegramChatId && (
                  <>
                    <button
                      type="button"
                      disabled={tgTesting}
                      onClick={() => void handleTelegramTest()}
                      className="min-h-[44px] px-3.5 rounded-xl border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                    >
                      {tgTesting ? 'Отправка...' : 'Тест'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleTelegramUnbind()}
                      className="min-h-[44px] px-3.5 rounded-xl border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Отключить
                    </button>
                  </>
                )}
              </form>

              {tgFormError && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-medium text-rose-700 dark:text-rose-300"
                >
                  {tgFormError}
                </div>
              )}
            </div>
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
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-4 h-16 pb-safe"
      >
        {TABS.map((t) => {
          const isActive = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              aria-label={t.label}
              className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] cursor-pointer ${
                isActive
                  ? 'text-sky-700 dark:text-sky-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {t.icon}
              <span className="text-[10px] font-semibold tracking-tight whitespace-nowrap">
                {t.shortLabel}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Master Registration / Invite Modal */}
      {showRegisterModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="register-master-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-xl">
            <div className="flex items-center justify-between gap-4">
              <h2
                id="register-master-title"
                className="text-lg font-extrabold text-slate-900 dark:text-slate-100"
              >
                Регистрация мастера
              </h2>
              <button
                type="button"
                onClick={() => setShowRegisterModal(false)}
                aria-label="Закрыть окно регистрации"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">
              Доступна свободная регистрация или вход по инвайт-коду действующего мастера (+10 к рейтингу обоим и пометка «Проверенный по приглашению»).
            </p>

            <form onSubmit={handleRegisterSubmit} className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="reg-master-name"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  ФИО мастера
                </label>
                <input
                  id="reg-master-name"
                  type="text"
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  placeholder="Павел Кузнецов"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="reg-master-phone"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Телефон
                </label>
                <input
                  id="reg-master-phone"
                  type="tel"
                  value={regPhone}
                  onChange={(e) => setRegPhone(e.target.value)}
                  placeholder="+7 (999) 123-45-67"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 tabular-nums"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor="reg-master-invite"
                    className="text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Инвайт-код (необязательно)
                  </label>
                  <button
                    type="button"
                    onClick={() => setRegInvite('SOKOL-77')}
                    className="text-[11px] font-semibold text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
                  >
                    Подставить SOKOL-77
                  </button>
                </div>
                <input
                  id="reg-master-invite"
                  type="text"
                  value={regInvite}
                  onChange={(e) => setRegInvite(e.target.value)}
                  placeholder="Например, SOKOL-77"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono-num uppercase text-slate-900 dark:text-slate-100"
                />
              </div>

              {regError && (
                <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {regError}
                </p>
              )}

              <button
                type="submit"
                className="w-full min-h-[48px] rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white font-bold text-sm cursor-pointer"
              >
                Зарегистрироваться
              </button>
            </form>
          </div>
        </div>
      )}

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

      {/* Payment Receipt Upload Modal ("Я оплатил комиссию") */}
      {showReceiptModal && activeMaster && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="receipt-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-xl">
            <div className="flex items-center justify-between gap-4">
              <h2
                id="receipt-modal-title"
                className="text-lg font-extrabold text-slate-900 dark:text-slate-100"
              >
                Подтверждение оплаты комиссии
              </h2>
              <button
                type="button"
                onClick={() => setShowReceiptModal(false)}
                aria-label="Закрыть окно оплаты"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">
              Сумма к оплате: <strong className="font-mono-num">{formatRub(activeMaster.debtBalance)}</strong>. Прикрепите скриншот чека перевода по СБП администратору или коллеге.
            </p>

            <form onSubmit={handleReceiptSubmit} className="mt-4 space-y-4">
              <div className="space-y-2">
                <label className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer">
                  <Camera className="w-4 h-4" aria-hidden="true" />
                  <span>Загрузить скриншот чека</span>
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
                  Комментарий (банк / время перевода)
                </label>
                <input
                  id="receipt-comment"
                  type="text"
                  value={receiptComment}
                  onChange={(e) => setReceiptComment(e.target.value)}
                  placeholder="Например: СБП Т-Банк, перевод от Алексея"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              {receiptError && (
                <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {receiptError}
                </p>
              )}
              <button
                type="submit"
                className="w-full min-h-[48px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold cursor-pointer"
              >
                Отправить чек на проверку
              </button>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
