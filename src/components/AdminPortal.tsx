import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Ban,
  Bell,
  Check,
  CheckCheck,
  CheckCircle2,
  ClipboardList,
  Clock,
  Crown,
  Edit3,
  ExternalLink,
  Landmark,
  LogOut,
  MapPin,
  MessageCircle,
  MessageSquare,
  MoreVertical,
  Plus,
  Receipt,
  RotateCcw,
  Settings,
  ShieldCheck,
  Sliders,
  Trash2,
  UserCog,
  UserMinus,
  UserPlus,
  Users,
  X,
  Zap,
  ZoomIn,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useChat } from '../context/ChatContext';
import type {
  AdminAccessLevel,
  Master,
  PaymentReceiptSubmission,
  PayoutRequest,
  ServiceCategory,
} from '../types/domain';
import {
  canRevokeOrDowngradeAdmin,
  citiesMatch,
  clampAutoDeleteDays,
  DEFAULT_CITY,
  DEFAULT_MIN_PAYOUT_AMOUNT,
  DEFAULT_REFERRER_ORDER_PERCENT,
  evaluateMasterDebtBlocking,
  formatMasterRatingDisplay,
  formatRub,
  getEffectiveLeagueLimits,
  getMasterLeague,
  getMasterXp,
  getOrderAutoDeleteCountdownLabel,
  getPayoutRequestStatusLabel,
  getPendingReferrerBonusForMaster,
  getTrashedOrderCountdownLabel,
  isReferrerBonusEnabled,
  normalizeCity,
  normalizeMinPayoutAmount,
  normalizePhoneDigits,
  normalizeReferrerOrderPercent,
  ORDER_AUTO_DELETE_MAX_DAYS,
  ORDER_AUTO_DELETE_MIN_DAYS,
  ORDER_TRASH_DEFAULT_RETENTION_DAYS,
  partitionOrdersByAutoDelete,
  partitionTrashedOrdersByRetention,
  RUSSIAN_SBP_BANKS,
} from '../utils/exchangeLogic';
import { formatMasterPresenceLabel, isMasterOnline } from '../utils/chatLogic';
import { ChatWorkspace } from './ChatWorkspace';
import { CitySelect } from './CitySelect';
import { OrderPhoto } from './OrderPhoto';
import { ReceiptPreviewModal } from './ReceiptPreviewModal';

type AdminTab = 'masters' | 'payouts' | 'tariffs' | 'orders' | 'admins' | 'chat';
type MasterFilter = 'all' | 'debtors' | 'blocked' | 'review';

const CATEGORIES: ServiceCategory[] = [
  'Смесители и раковины',
  'Унитазы и инсталляции',
  'Засоры и канализация',
  'Счетчики и арматура',
  'Отопление и полотенцесушители',
  'Аварийный ремонт',
];

export const AdminPortal: React.FC = () => {
  const {
    masters,
    activeMasterId,
    setActiveMasterId,
    openMasterPortalAsAdmin,
    isSettingsLoaded,
    isAdminAuthenticated,
    role,
    settings,
    updateSettings,
    priceList,
    addPriceItem,
    updatePriceItem,
    deletePriceItem,
    orders,
    trashedOrders,
    trashOrder,
    restoreOrder,
    permanentlyDeleteOrder,
    emptyOrderTrash,
    transactions,
    paymentReceipts,
    approvePaymentReceipt,
    notifications,
    markNotificationsRead,
    toggleMasterBlock,
    clearMasterReviewFlag,
    clearMasterDebt,
    setMasterDebt,
    adjustMasterXp,
    payoutRequests,
    clientPayoutProfiles,
    adminConfirmPayoutRequest,
    adminRejectPayoutRequest,
    integrations,
    admins,
    activeAdminId,
    setActiveAdminId,
    activeAdmin,
    assignAdmin,
    updateAdminLevel,
    revokeAdmin,
    logoutAdmin,
    resetDemoData,
    seedDemoData,
    openPrivacyModal,
    requestedOrderId,
    requestOpenOrder,
  } = useApp();

  const {
    totalUnreadCount: chatUnreadTotal,
    onlineMasterIds,
    masterLastSeen,
    setChatPanelOpen,
    requestedThreadId,
    requestOpenThread,
    openDirectChatWithMaster,
  } = useChat();

  const [tab, setTab] = useState<AdminTab>('masters');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const mobileMenuContainerRef = useRef<HTMLDivElement | null>(null);
  const mobileMenuButtonRef = useRef<HTMLButtonElement | null>(null);
  const [masterFilter, setMasterFilter] = useState<MasterFilter>('all');
  const [cityFilter, setCityFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Admin assignment state
  const [assignSource, setAssignSource] = useState<'master' | 'new'>('master');
  const [selectedMasterToPromote, setSelectedMasterToPromote] = useState('');
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminPhone, setNewAdminPhone] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminCity, setNewAdminCity] = useState(DEFAULT_CITY);
  const [newAdminLevel, setNewAdminLevel] = useState<AdminAccessLevel>('moderator');
  const [adminAssignBusy, setAdminAssignBusy] = useState(false);
  const [adminFeedback, setAdminFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [demoResetBusy, setDemoResetBusy] = useState(false);
  const [demoResetFeedback, setDemoResetFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [demoSeedBusy, setDemoSeedBusy] = useState(false);
  const [demoSeedFeedback, setDemoSeedFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  // Debt adjustment modal
  const [adjustingMaster, setAdjustingMaster] = useState<Master | null>(null);
  const [adjustDebtValue, setAdjustDebtValue] = useState('');
  const [adjustReason, setAdjustReason] = useState('');

  // XP adjustment modal
  const [xpMaster, setXpMaster] = useState<Master | null>(null);
  const [xpDelta, setXpDelta] = useState('10');
  const [xpReason, setXpReason] = useState('');
  const [xpBusy, setXpBusy] = useState(false);
  const [xpErr, setXpErr] = useState('');
  const [xpFeedback, setXpFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Receipt zoom preview modal
  const [previewReceipt, setPreviewReceipt] = useState<PaymentReceiptSubmission | null>(null);
  const [approvingReceiptId, setApprovingReceiptId] = useState<string | null>(null);

  // New price item form
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState<ServiceCategory>('Смесители и раковины');
  const [newPrice, setNewPrice] = useState('2500');
  const [newUnit, setNewUnit] = useState('шт.');
  const [newMinutes, setNewMinutes] = useState('60');
  const [priceFormError, setPriceFormError] = useState('');

  // Order auto-deletion draft state (saved explicitly to prevent accidental mid-typing deletion)
  const [draftUrgentEnabled, setDraftUrgentEnabled] = useState(
    settings.urgentOrderAutoDeleteEnabled
  );
  const [draftUrgentDays, setDraftUrgentDays] = useState(
    String(settings.urgentOrderAutoDeleteDays)
  );
  const [draftPlannedEnabled, setDraftPlannedEnabled] = useState(
    settings.plannedOrderAutoDeleteEnabled
  );
  const [draftPlannedDays, setDraftPlannedDays] = useState(
    String(settings.plannedOrderAutoDeleteDays)
  );
  const [draftTrashEnabled, setDraftTrashEnabled] = useState(
    settings.orderTrashAutoDeleteEnabled
  );
  const [draftTrashDays, setDraftTrashDays] = useState(
    String(settings.orderTrashRetentionDays)
  );
  const [ordersSubView, setOrdersSubView] = useState<'active' | 'trash'>('active');
  const [confirmEmptyTrash, setConfirmEmptyTrash] = useState(false);
  const [confirmPermDeleteId, setConfirmPermDeleteId] = useState<string | null>(null);
  const [orderTrashBusyId, setOrderTrashBusyId] = useState<string | null>(null);
  const [emptyTrashBusy, setEmptyTrashBusy] = useState(false);
  const [orderActionFeedback, setOrderActionFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [autoDeleteSaving, setAutoDeleteSaving] = useState(false);
  const [autoDeleteFeedback, setAutoDeleteFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  // Platform SBP Requisites draft state
  const [draftPlatformSbpPhone, setDraftPlatformSbpPhone] = useState(
    settings.platformSbpPhone || '+7 (999) 777-55-33'
  );
  const [draftPlatformSbpBank, setDraftPlatformSbpBank] = useState(
    settings.platformSbpBankName || RUSSIAN_SBP_BANKS[0]
  );
  const [platformSbpSaving, setPlatformSbpSaving] = useState(false);
  const [platformSbpFeedback, setPlatformSbpFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  // Min payout amount & referrer order percent settings & payout queue state
  const [draftMinPayoutAmount, setDraftMinPayoutAmount] = useState(
    String(normalizeMinPayoutAmount(settings.min_payout_amount, DEFAULT_MIN_PAYOUT_AMOUNT))
  );
  const [minPayoutSaving, setMinPayoutSaving] = useState(false);
  const [minPayoutFeedback, setMinPayoutFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [draftReferrerOrderPercent, setDraftReferrerOrderPercent] = useState(
    String(
      normalizeReferrerOrderPercent(
        settings.referrer_order_percent,
        DEFAULT_REFERRER_ORDER_PERCENT
      )
    )
  );
  const [referrerPctSaving, setReferrerPctSaving] = useState(false);
  const [bonusToggleSaving, setBonusToggleSaving] = useState(false);
  const [referrerPctFeedback, setReferrerPctFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [payoutActionBusyId, setPayoutActionBusyId] = useState<string | null>(null);
  const [payoutQueueFeedback, setPayoutQueueFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [previewPayoutReceipt, setPreviewPayoutReceipt] = useState<PayoutRequest | null>(null);

  const canEditBonusSettings =
    isSettingsLoaded && isAdminAuthenticated && role === 'admin';

  useEffect(() => {
    if (!isSettingsLoaded) return;
    setDraftMinPayoutAmount(
      String(normalizeMinPayoutAmount(settings.min_payout_amount, DEFAULT_MIN_PAYOUT_AMOUNT))
    );
  }, [isSettingsLoaded, settings.min_payout_amount]);

  useEffect(() => {
    if (!isSettingsLoaded) return;
    setDraftReferrerOrderPercent(
      String(
        normalizeReferrerOrderPercent(
          settings.referrer_order_percent,
          DEFAULT_REFERRER_ORDER_PERCENT
        )
      )
    );
  }, [isSettingsLoaded, settings.referrer_order_percent]);

  useEffect(() => {
    setChatPanelOpen(tab === 'chat');
    setMobileMenuOpen(false);
  }, [tab, setChatPanelOpen]);

  useEffect(() => {
    if (!mobileMenuOpen) return;

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (
        mobileMenuContainerRef.current &&
        target &&
        !mobileMenuContainerRef.current.contains(target)
      ) {
        setMobileMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileMenuOpen(false);
        mobileMenuButtonRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [mobileMenuOpen]);

  useEffect(() => {
    if (requestedThreadId) {
      setTab('chat');
      if (!requestedThreadId.startsWith('__direct_master__:')) {
        requestOpenThread(null);
      }
    }
  }, [requestedThreadId, requestOpenThread]);

  useEffect(() => {
    if (requestedOrderId) {
      setTab('orders');
      setOrdersSubView('active');
      requestOpenOrder(null);
    }
  }, [requestedOrderId, requestOpenOrder]);

  useEffect(() => {
    setDraftUrgentEnabled(settings.urgentOrderAutoDeleteEnabled);
    setDraftUrgentDays(String(settings.urgentOrderAutoDeleteDays));
    setDraftPlannedEnabled(settings.plannedOrderAutoDeleteEnabled);
    setDraftPlannedDays(String(settings.plannedOrderAutoDeleteDays));
    setDraftTrashEnabled(settings.orderTrashAutoDeleteEnabled);
    setDraftTrashDays(String(settings.orderTrashRetentionDays));
  }, [
    settings.urgentOrderAutoDeleteEnabled,
    settings.urgentOrderAutoDeleteDays,
    settings.plannedOrderAutoDeleteEnabled,
    settings.plannedOrderAutoDeleteDays,
    settings.orderTrashAutoDeleteEnabled,
    settings.orderTrashRetentionDays,
  ]);

  useEffect(() => {
    if (!isSettingsLoaded) return;
    setDraftPlatformSbpPhone(settings.platformSbpPhone || '+7 (999) 777-55-33');
    setDraftPlatformSbpBank(settings.platformSbpBankName || RUSSIAN_SBP_BANKS[0]);
  }, [isSettingsLoaded, settings.platformSbpPhone, settings.platformSbpBankName]);

  const availableCities = useMemo(() => {
    const citySet = new Set<string>();
    masters.forEach((m) => citySet.add(normalizeCity(m.city)));
    orders.forEach((o) => citySet.add(normalizeCity(o.city)));
    trashedOrders.forEach((o) => citySet.add(normalizeCity(o.city)));
    return Array.from(citySet).sort((a, b) => a.localeCompare(b, 'ru'));
  }, [masters, orders, trashedOrders]);

  const filteredMasters = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return masters.filter((m) => {
      if (masterFilter === 'debtors' && m.debtBalance <= 0) return false;
      if (masterFilter === 'blocked' && !m.isBlocked) return false;
      if (masterFilter === 'review' && !m.needsAdminReview) return false;
      if (cityFilter !== 'all' && !citiesMatch(m.city, cityFilter)) return false;
      if (q && !m.fullName.toLowerCase().includes(q) && !m.phone.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [masters, masterFilter, cityFilter, searchQuery]);

  const filteredOrders = useMemo(() => {
    if (cityFilter === 'all') return orders;
    return orders.filter((o) => citiesMatch(o.city, cityFilter));
  }, [orders, cityFilter]);

  const filteredTrashedOrders = useMemo(() => {
    const list =
      cityFilter === 'all'
        ? trashedOrders
        : trashedOrders.filter((o) => citiesMatch(o.city, cityFilter));
    return [...list].sort(
      (a, b) => Date.parse(b.deletedAt ?? b.createdAt) - Date.parse(a.deletedAt ?? a.createdAt)
    );
  }, [trashedOrders, cityFilter]);

  const pendingReceipts = useMemo(
    () => paymentReceipts.filter((r) => r.status === 'pending'),
    [paymentReceipts]
  );

  const adminNotifications = useMemo(
    () => notifications.filter((n) => n.targetRole === 'admin'),
    [notifications]
  );

  const unreadAdminNotifications = useMemo(
    () => adminNotifications.filter((n) => !n.isRead).length,
    [adminNotifications]
  );

  const reviewCount = useMemo(
    () => masters.filter((m) => m.needsAdminReview).length,
    [masters]
  );

  const totalDebt = useMemo(
    () => masters.reduce((sum, m) => sum + m.debtBalance, 0),
    [masters]
  );
  const debtorsCount = useMemo(
    () => masters.filter((m) => m.debtBalance > 0).length,
    [masters]
  );
  const blockedCount = useMemo(
    () => masters.filter((m) => m.isBlocked).length,
    [masters]
  );

  const openDebtModal = (m: Master) => {
    setAdjustingMaster(m);
    setAdjustDebtValue(String(m.debtBalance));
    setAdjustReason('');
  };

  const handleSaveDebtAdjustment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustingMaster) return;
    const parsed = Number(adjustDebtValue);
    if (!Number.isFinite(parsed) || parsed < 0) return;
    setMasterDebt(adjustingMaster.id, parsed, adjustReason);
    setAdjustingMaster(null);
  };

  const openXpModal = (m: Master) => {
    setXpMaster(m);
    setXpDelta('10');
    setXpReason('');
    setXpErr('');
  };

  const handleSaveXpAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!xpMaster) return;
    const parsedDelta = Math.round(Number(xpDelta));
    if (!Number.isFinite(parsedDelta) || parsedDelta === 0) {
      setXpErr('Укажите ненулевое изменение баллов (например, +10 или -20)');
      return;
    }
    const cleanReason = xpReason.trim() || 'Корректировка баллов администратором';
    setXpBusy(true);
    setXpErr('');
    try {
      const res = await adjustMasterXp(xpMaster.id, parsedDelta, cleanReason);
      if (!res.ok) {
        setXpErr(res.error);
        return;
      }
      const nextXp = getMasterXp(res.updatedMaster);
      setXpFeedback({
        type: 'ok',
        text: `Баллы мастера ${xpMaster.fullName} изменены (${parsedDelta > 0 ? `+${parsedDelta}` : parsedDelta} XP). Теперь: ${nextXp} XP · Лига «${getMasterLeague(nextXp).name}».`,
      });
      setXpMaster(null);
    } finally {
      setXpBusy(false);
    }
  };

  const handleAddPriceItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) {
      setPriceFormError('Введите название работы');
      return;
    }
    const priceNum = Number(newPrice);
    const minNum = Number(newMinutes);
    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      setPriceFormError('Укажите корректную цену больше 0');
      return;
    }
    setPriceFormError('');
    addPriceItem({
      title: newTitle.trim(),
      category: newCategory,
      basePrice: Math.round(priceNum),
      unit: newUnit.trim() || 'шт.',
      estimatedMinutes: Number.isFinite(minNum) && minNum > 0 ? Math.round(minNum) : 60,
      active: true,
    });
    setNewTitle('');
    setNewPrice('2500');
  };

  const eligibleMastersForAdmin = useMemo(
    () => masters.filter((m) => !admins.some((a) => a.id === m.id)),
    [masters, admins]
  );

  const superadminMember = useMemo(
    () => admins.find((a) => a.accessLevel === 'superadmin') ?? admins[0],
    [admins]
  );

  const isSuperadmin = !activeAdmin || activeAdmin.accessLevel === 'superadmin';

  const handleAssignAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperadmin) {
      setAdminFeedback({
        type: 'err',
        text: 'Назначать администраторов может только Главный администратор.',
      });
      return;
    }

    setAdminFeedback(null);
    setAdminAssignBusy(true);
    try {
      if (assignSource === 'master') {
        const targetId = selectedMasterToPromote || eligibleMastersForAdmin[0]?.id || '';
        if (!targetId) {
          setAdminFeedback({ type: 'err', text: 'Выберите мастера для назначения администратором.' });
          return;
        }
        const res = await assignAdmin({
          masterId: targetId,
          accessLevel: newAdminLevel,
        });
        if (!res.ok) {
          setAdminFeedback({ type: 'err', text: res.error });
          return;
        }
        setSelectedMasterToPromote('');
        setAdminFeedback({
          type: 'ok',
          text: `${res.admin.fullName} назначен(а) администратором (${res.admin.accessLevel === 'superadmin' ? 'Главный админ' : 'Модератор'}).`,
        });
      } else {
        const res = await assignAdmin({
          fullName: newAdminName,
          phone: newAdminPhone,
          email: newAdminEmail,
          city: newAdminCity,
          accessLevel: newAdminLevel,
        });
        if (!res.ok) {
          setAdminFeedback({ type: 'err', text: res.error });
          return;
        }
        setNewAdminName('');
        setNewAdminPhone('');
        setNewAdminEmail('');
        setAdminFeedback({
          type: 'ok',
          text: `${res.admin.fullName} добавлен(а) в список администраторов.`,
        });
      }
    } finally {
      setAdminAssignBusy(false);
    }
  };

  const handleChangeAdminLevel = async (adminId: string, nextLevel: AdminAccessLevel) => {
    setAdminFeedback(null);
    const res = await updateAdminLevel(adminId, nextLevel);
    if (!res.ok) {
      setAdminFeedback({ type: 'err', text: res.error });
      return;
    }
    setAdminFeedback({ type: 'ok', text: 'Уровень прав администратора обновлён.' });
  };

  const handleRevokeAdmin = async (adminId: string, fullName: string) => {
    setAdminFeedback(null);
    const res = await revokeAdmin(adminId);
    if (!res.ok) {
      setAdminFeedback({ type: 'err', text: res.error });
      return;
    }
    setAdminFeedback({ type: 'ok', text: `Права администратора сняты (${fullName}).` });
  };

  const handleResetDemoData = async () => {
    if (demoResetBusy) return;
    setDemoResetBusy(true);
    setDemoResetFeedback(null);
    setDemoSeedFeedback(null);
    try {
      const res = await resetDemoData();
      if (!res.ok) {
        setDemoResetFeedback({ type: 'err', text: res.error });
        return;
      }
      const { masters: rm, orders: ro, transactions: rt, receipts: rr, integrations: ri } =
        res.removed;
      const totalRemoved = rm + ro + rt + rr + ri;
      setDemoResetFeedback({
        type: 'ok',
        text:
          totalRemoved > 0
            ? `Демо-данные выключены (удалены тестовые записи): мастера (${rm}), заказы (${ro}), транзакции (${rt}), чеки (${rr}), интеграции (${ri}).`
            : 'Демо-данные уже были выключены.',
      });
    } finally {
      setDemoResetBusy(false);
    }
  };

  const handleSeedDemoData = async () => {
    if (demoSeedBusy) return;
    setDemoSeedBusy(true);
    setDemoSeedFeedback(null);
    setDemoResetFeedback(null);
    try {
      const res = await seedDemoData();
      if (!res.ok) {
        setDemoSeedFeedback({ type: 'err', text: res.error });
        return;
      }
      setDemoSeedFeedback({
        type: 'ok',
        text: 'Демо-данные успешно включены (загружены тестовые мастера, заказы и активные заявки на биржу).',
      });
    } finally {
      setDemoSeedBusy(false);
    }
  };

  const normalizedDraftUrgentDays = clampAutoDeleteDays(
    draftUrgentDays,
    settings.urgentOrderAutoDeleteDays
  );
  const normalizedDraftPlannedDays = clampAutoDeleteDays(
    draftPlannedDays,
    settings.plannedOrderAutoDeleteDays
  );
  const normalizedDraftTrashDays = clampAutoDeleteDays(
    draftTrashDays,
    settings.orderTrashRetentionDays || ORDER_TRASH_DEFAULT_RETENTION_DAYS
  );

  const hasAutoDeleteChanges =
    draftUrgentEnabled !== settings.urgentOrderAutoDeleteEnabled ||
    normalizedDraftUrgentDays !== settings.urgentOrderAutoDeleteDays ||
    draftPlannedEnabled !== settings.plannedOrderAutoDeleteEnabled ||
    normalizedDraftPlannedDays !== settings.plannedOrderAutoDeleteDays ||
    draftTrashEnabled !== settings.orderTrashAutoDeleteEnabled ||
    normalizedDraftTrashDays !== settings.orderTrashRetentionDays;

  const autoDeleteDraftPreview = useMemo(
    () =>
      partitionOrdersByAutoDelete(orders, {
        urgentOrderAutoDeleteEnabled: draftUrgentEnabled,
        urgentOrderAutoDeleteDays: normalizedDraftUrgentDays,
        plannedOrderAutoDeleteEnabled: draftPlannedEnabled,
        plannedOrderAutoDeleteDays: normalizedDraftPlannedDays,
      }),
    [
      orders,
      draftUrgentEnabled,
      normalizedDraftUrgentDays,
      draftPlannedEnabled,
      normalizedDraftPlannedDays,
    ]
  );

  const trashRetentionDraftPreview = useMemo(
    () =>
      partitionTrashedOrdersByRetention(trashedOrders, {
        orderTrashAutoDeleteEnabled: draftTrashEnabled,
        orderTrashRetentionDays: normalizedDraftTrashDays,
      }),
    [trashedOrders, draftTrashEnabled, normalizedDraftTrashDays]
  );

  const handleSaveOrderAutoDeleteSettings = async () => {
    if (autoDeleteSaving) return;
    setAutoDeleteSaving(true);
    setAutoDeleteFeedback(null);
    try {
      const nextUrgentDays = clampAutoDeleteDays(
        draftUrgentDays,
        settings.urgentOrderAutoDeleteDays
      );
      const nextPlannedDays = clampAutoDeleteDays(
        draftPlannedDays,
        settings.plannedOrderAutoDeleteDays
      );
      const nextTrashDays = clampAutoDeleteDays(
        draftTrashDays,
        settings.orderTrashRetentionDays || ORDER_TRASH_DEFAULT_RETENTION_DAYS
      );
      setDraftUrgentDays(String(nextUrgentDays));
      setDraftPlannedDays(String(nextPlannedDays));
      setDraftTrashDays(String(nextTrashDays));

      const res = await updateSettings({
        urgentOrderAutoDeleteEnabled: draftUrgentEnabled,
        urgentOrderAutoDeleteDays: nextUrgentDays,
        plannedOrderAutoDeleteEnabled: draftPlannedEnabled,
        plannedOrderAutoDeleteDays: nextPlannedDays,
        orderTrashAutoDeleteEnabled: draftTrashEnabled,
        orderTrashRetentionDays: nextTrashDays,
      });
      if (!res.ok) {
        setAutoDeleteFeedback({ type: 'err', text: res.error });
        return;
      }
      const notes: string[] = [];
      if (res.trashedCount > 0) {
        notes.push(`перемещено в корзину: ${res.trashedCount}`);
      }
      if (res.permanentlyDeletedCount > 0) {
        notes.push(`окончательно удалено из корзины: ${res.permanentlyDeletedCount}`);
      }
      setAutoDeleteFeedback({
        type: 'ok',
        text:
          notes.length > 0
            ? `Настройки сохранены (${notes.join(', ')}).`
            : 'Настройки автоудаления и хранения корзины сохранены.',
      });
    } finally {
      setAutoDeleteSaving(false);
    }
  };

  const handleMoveOrderToTrash = async (orderId: string, orderNumber: string) => {
    if (orderTrashBusyId) return;
    setOrderTrashBusyId(orderId);
    setOrderActionFeedback(null);
    try {
      const res = await trashOrder(orderId);
      if (!res.ok) {
        setOrderActionFeedback({ type: 'err', text: res.error });
        return;
      }
      setOrderActionFeedback({
        type: 'ok',
        text: `Заказ ${orderNumber} перемещён в корзину.`,
      });
    } finally {
      setOrderTrashBusyId(null);
    }
  };

  const handleRestoreOrderFromTrash = async (orderId: string, orderNumber: string) => {
    if (orderTrashBusyId) return;
    setOrderTrashBusyId(orderId);
    setOrderActionFeedback(null);
    try {
      const res = await restoreOrder(orderId);
      if (!res.ok) {
        setOrderActionFeedback({ type: 'err', text: res.error });
        return;
      }
      setConfirmPermDeleteId(null);
      setOrderActionFeedback({
        type: 'ok',
        text: `Заказ ${orderNumber} восстановлен и возвращён на площадку.`,
      });
    } finally {
      setOrderTrashBusyId(null);
    }
  };

  const handlePermanentlyDeleteOrder = async (orderId: string, orderNumber: string) => {
    if (orderTrashBusyId) return;
    setOrderTrashBusyId(orderId);
    setOrderActionFeedback(null);
    try {
      const res = await permanentlyDeleteOrder(orderId);
      if (!res.ok) {
        setOrderActionFeedback({ type: 'err', text: res.error });
        return;
      }
      setConfirmPermDeleteId(null);
      setOrderActionFeedback({
        type: 'ok',
        text: `Заказ ${orderNumber} удалён навсегда.`,
      });
    } finally {
      setOrderTrashBusyId(null);
    }
  };

  const handleEmptyOrderTrash = async () => {
    if (emptyTrashBusy) return;
    setEmptyTrashBusy(true);
    setOrderActionFeedback(null);
    try {
      const res = await emptyOrderTrash();
      if (!res.ok) {
        setOrderActionFeedback({ type: 'err', text: res.error });
        return;
      }
      setConfirmEmptyTrash(false);
      setConfirmPermDeleteId(null);
      setOrderActionFeedback({
        type: 'ok',
        text:
          res.deletedCount > 0
            ? `Корзина очищена. Удалено заказов навсегда: ${res.deletedCount}.`
            : 'Корзина уже пуста.',
      });
    } finally {
      setEmptyTrashBusy(false);
    }
  };

  return (
    <section className="max-w-6xl mx-auto px-3 sm:px-6 py-6 pb-20 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-slate-100">
            Панель администратора
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Управление тарифами P2P, прайс-листом, долговыми балансами и правами администраторов.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            disabled={demoSeedBusy}
            onClick={() => void handleSeedDemoData()}
            className="min-h-[44px] px-3.5 rounded-xl border border-sky-300 dark:border-sky-700 text-xs font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-950/40 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Zap
              className={`w-3.5 h-3.5 ${demoSeedBusy ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{demoSeedBusy ? 'Включение...' : 'Включить демо'}</span>
          </button>
          <button
            type="button"
            disabled={demoResetBusy}
            onClick={() => void handleResetDemoData()}
            className="min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <RotateCcw
              className={`w-3.5 h-3.5 ${demoResetBusy ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{demoResetBusy ? 'Выключение...' : 'Выключить демо'}</span>
          </button>
          <button
            type="button"
            onClick={logoutAdmin}
            className="min-h-[44px] px-3.5 rounded-xl border border-rose-300 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Выйти</span>
          </button>
        </div>
      </div>

      {demoResetFeedback && (
        <div
          role={demoResetFeedback.type === 'err' ? 'alert' : 'status'}
          className={`rounded-2xl border p-3.5 sm:px-5 flex items-center justify-between gap-3 text-xs sm:text-sm font-medium ${
            demoResetFeedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
          }`}
        >
          <span>{demoResetFeedback.text}</span>
          <button
            type="button"
            onClick={() => setDemoResetFeedback(null)}
            aria-label="Скрыть уведомление"
            className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {demoSeedFeedback && (
        <div
          role={demoSeedFeedback.type === 'err' ? 'alert' : 'status'}
          className={`rounded-2xl border p-3.5 sm:px-5 flex items-center justify-between gap-3 text-xs sm:text-sm font-medium ${
            demoSeedFeedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
          }`}
        >
          <span>{demoSeedFeedback.text}</span>
          <button
            type="button"
            onClick={() => setDemoSeedFeedback(null)}
            aria-label="Скрыть уведомление"
            className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Active Admin Context Strip (Desktop/Tablet) */}
      {admins.length > 0 && (
        <div className="hidden md:flex md:flex-row md:items-center justify-between gap-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 sm:px-5">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3 min-w-0">
            <label
              htmlFor="active-admin-select"
              className="text-xs font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap"
            >
              Активный администратор:
            </label>
            <select
              id="active-admin-select"
              value={activeAdminId}
              onChange={(e) => setActiveAdminId(e.target.value)}
              className="min-h-[38px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100"
            >
              {admins.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.fullName} · {a.accessLevel === 'superadmin' ? 'Главный админ' : 'Модератор'} · г. {a.city}
                </option>
              ))}
            </select>
            {activeAdmin && (
              <span
                className={`inline-flex items-center gap-1 text-xs font-bold ${
                  activeAdmin.accessLevel === 'superadmin'
                    ? 'text-indigo-700 dark:text-indigo-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {activeAdmin.accessLevel === 'superadmin' ? (
                  <>
                    <Crown className="w-3.5 h-3.5" aria-hidden="true" />
                    Полный доступ
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    Модератор
                  </>
                )}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setTab('admins')}
            className="min-h-[38px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 self-start sm:self-auto whitespace-nowrap cursor-pointer"
          >
            <UserCog className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Назначение админов ({admins.length})</span>
          </button>
        </div>
      )}

      {/* Admin-only Master Profile Switcher (Desktop/Tablet) */}
      {masters.length > 0 && (() => {
        const previewMaster = masters.find((m) => m.id === activeMasterId) ?? masters[0];
        return (
          <div className="hidden md:flex md:flex-row md:items-center justify-between gap-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 sm:px-5">
            <div className="flex flex-wrap items-center gap-2.5 min-w-0 w-full sm:w-auto">
              <label
                htmlFor="admin-master-preview-select"
                className="text-xs font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap"
              >
                Профиль мастера:
              </label>
              <select
                id="admin-master-preview-select"
                value={previewMaster?.id ?? ''}
                onChange={(e) => setActiveMasterId(e.target.value)}
                className="w-full sm:w-auto max-w-full min-w-0 min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600"
              >
                {masters.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.fullName} · г. {normalizeCity(m.city)} · ★ {m.rating.toFixed(1)}{' '}
                    {m.isBlocked ? '(Заблокирован)' : ''}
                  </option>
                ))}
              </select>
              {previewMaster && (
                <>
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 dark:text-sky-400">
                    <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                    г. {normalizeCity(previewMaster.city)}
                  </span>
                  {previewMaster.verifiedByInvite && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                      <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                      Проверенный по приглашению
                    </span>
                  )}
                </>
              )}
            </div>

            {previewMaster && (
              <button
                type="button"
                onClick={() => openMasterPortalAsAdmin(previewMaster.id)}
                className="min-h-[40px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Открыть биржу от мастера</span>
              </button>
            )}
          </div>
        );
      })()}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Всего мастеров</div>
          <div className="mt-1 text-2xl font-extrabold font-mono-num text-slate-900 dark:text-slate-100">
            {masters.length}
          </div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Мастера с долгом</div>
          <div className="mt-1 text-2xl font-extrabold font-mono-num text-amber-600 dark:text-amber-400">
            {debtorsCount}
          </div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Заблокировано на бирже</div>
          <div className="mt-1 text-2xl font-extrabold font-mono-num text-rose-600 dark:text-rose-400">
            {blockedCount}
          </div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Совокупный долг</div>
          <div className="mt-1 text-2xl font-extrabold font-mono-num text-slate-900 dark:text-slate-100">
            {formatRub(totalDebt)}
          </div>
        </div>
      </div>

      {/* Admin Sub-Navigation */}
      {(() => {
        const mastersAlertCount =
          pendingReceipts.length + unreadAdminNotifications + reviewCount;
        const adminTabs: Array<{
          id: AdminTab;
          label: string;
          icon: React.ReactNode;
          badgeCount?: number;
          badgeTone?: 'alert' | 'neutral';
        }> = [
          {
            id: 'masters',
            label: 'Реестр мастеров и долги',
            icon: <Users className="w-4 h-4 shrink-0" aria-hidden="true" />,
            badgeCount: mastersAlertCount > 0 ? mastersAlertCount : undefined,
            badgeTone: 'alert',
          },
          {
            id: 'payouts',
            label: 'Выплаты реферерам',
            icon: <Receipt className="w-4 h-4 shrink-0" aria-hidden="true" />,
            badgeCount: (() => {
              const awaiting = payoutRequests.filter(
                (r) => r.status === 'awaiting_confirmation'
              ).length;
              return awaiting > 0 ? awaiting : undefined;
            })(),
            badgeTone: 'alert',
          },
          {
            id: 'tariffs',
            label: 'Тарифы и прайс-лист',
            icon: <Sliders className="w-4 h-4 shrink-0" aria-hidden="true" />,
          },
          {
            id: 'orders',
            label: 'Все заказы и журнал',
            icon: <ClipboardList className="w-4 h-4 shrink-0" aria-hidden="true" />,
          },
          {
            id: 'admins',
            label: 'Администраторы',
            icon: <UserCog className="w-4 h-4 shrink-0" aria-hidden="true" />,
            badgeCount: admins.length,
            badgeTone: 'neutral',
          },
          {
            id: 'chat',
            label: 'Чат и уведомления',
            icon: <MessageSquare className="w-4 h-4 shrink-0" aria-hidden="true" />,
            badgeCount: chatUnreadTotal > 0 ? chatUnreadTotal : undefined,
            badgeTone: 'alert',
          },
        ];

        const activeTabItem =
          adminTabs.find((item) => item.id === tab) ?? adminTabs[0];
        const hasOtherTabAlerts = adminTabs.some(
          (item) =>
            item.id !== tab &&
            item.badgeTone === 'alert' &&
            (item.badgeCount ?? 0) > 0
        );

        return (
          <>
            {/* Mobile Three-Dots Section Switcher */}
            <div ref={mobileMenuContainerRef} className="md:hidden relative">
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2 pl-3.5 shadow-sm flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-9 h-9 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0">
                    {activeTabItem.icon}
                  </span>
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 leading-tight">
                      Раздел
                    </div>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-sm font-extrabold text-slate-900 dark:text-slate-100 truncate">
                        {activeTabItem.label}
                      </span>
                      {activeTabItem.badgeCount !== undefined && (
                        <span
                          className={`px-1.5 py-0.5 rounded-md text-[11px] font-bold font-mono-num shrink-0 ${
                            activeTabItem.badgeTone === 'alert'
                              ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {activeTabItem.badgeCount}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <button
                  ref={mobileMenuButtonRef}
                  type="button"
                  onClick={() => setMobileMenuOpen((prev) => !prev)}
                  aria-label="Меню разделов админ-панели"
                  aria-haspopup="true"
                  aria-expanded={mobileMenuOpen}
                  aria-controls="admin-mobile-tabs-menu"
                  className={`relative min-h-[44px] min-w-[44px] rounded-xl border flex items-center justify-center shrink-0 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 ${
                    mobileMenuOpen
                      ? 'bg-sky-700 border-sky-700 text-white dark:bg-sky-600 dark:border-sky-600'
                      : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-200/80 dark:hover:bg-slate-700'
                  }`}
                >
                  <MoreVertical className="w-5 h-5" aria-hidden="true" />
                  {hasOtherTabAlerts && !mobileMenuOpen && (
                    <span
                      aria-hidden="true"
                      className="w-2.5 h-2.5 rounded-full bg-rose-500 ring-2 ring-white dark:ring-slate-900 absolute top-1.5 right-1.5"
                    />
                  )}
                </button>
              </div>

              {mobileMenuOpen && (
                <div
                  id="admin-mobile-tabs-menu"
                  className="absolute right-0 top-full mt-2 w-full z-30 max-h-[75vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl p-2 space-y-2"
                >
                  <div
                    role="menu"
                    aria-label="Разделы администратора"
                    className="space-y-1"
                  >
                    {adminTabs.map((item) => {
                      const isActive = tab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="menuitem"
                          aria-current={isActive ? 'page' : undefined}
                          onClick={() => {
                            setTab(item.id);
                            setMobileMenuOpen(false);
                          }}
                          className={`w-full min-h-[44px] px-3 py-2 rounded-xl text-sm flex items-center justify-between gap-2.5 text-left transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 font-bold'
                              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium'
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            {item.icon}
                            <span className="truncate">{item.label}</span>
                          </span>
                          <span className="flex items-center gap-1.5 shrink-0">
                            {item.badgeCount !== undefined && (
                              <span
                                className={`px-2 py-0.5 rounded-md text-xs font-bold font-mono-num ${
                                  item.badgeTone === 'alert'
                                    ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {item.badgeCount}
                              </span>
                            )}
                            {isActive && (
                              <Check
                                className="w-4 h-4 text-sky-700 dark:text-sky-300"
                                aria-hidden="true"
                              />
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Mobile Active Admin Switcher */}
                  {admins.length > 0 && (
                    <div className="border-t border-slate-200 dark:border-slate-800 pt-2.5 px-1 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="mobile-active-admin-select"
                          className="text-xs font-semibold text-slate-500 dark:text-slate-400"
                        >
                          Активный администратор:
                        </label>
                        {activeAdmin && (
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-bold ${
                              activeAdmin.accessLevel === 'superadmin'
                                ? 'text-indigo-700 dark:text-indigo-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {activeAdmin.accessLevel === 'superadmin' ? (
                              <>
                                <Crown className="w-3 h-3" aria-hidden="true" />
                                Полный доступ
                              </>
                            ) : (
                              <>
                                <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                                Модератор
                              </>
                            )}
                          </span>
                        )}
                      </div>

                      <select
                        id="mobile-active-admin-select"
                        value={activeAdminId}
                        onChange={(e) => setActiveAdminId(e.target.value)}
                        className="w-full min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600"
                      >
                        {admins.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.fullName} ·{' '}
                            {a.accessLevel === 'superadmin' ? 'Главный админ' : 'Модератор'} · г.{' '}
                            {a.city}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() => {
                          setTab('admins');
                          setMobileMenuOpen(false);
                        }}
                        className="w-full min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <UserCog className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Назначение админов ({admins.length})</span>
                      </button>
                    </div>
                  )}

                  {/* Mobile Master Profile Switcher */}
                  {masters.length > 0 && (() => {
                    const previewMaster =
                      masters.find((m) => m.id === activeMasterId) ?? masters[0];
                    return (
                      <div className="border-t border-slate-200 dark:border-slate-800 pt-2.5 px-1 pb-1 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor="mobile-master-preview-select"
                            className="text-xs font-semibold text-slate-500 dark:text-slate-400"
                          >
                            Профиль мастера:
                          </label>
                          {previewMaster && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-700 dark:text-sky-400">
                              <MapPin className="w-3 h-3" aria-hidden="true" />
                              г. {normalizeCity(previewMaster.city)}
                            </span>
                          )}
                        </div>

                        <select
                          id="mobile-master-preview-select"
                          value={previewMaster?.id ?? ''}
                          onChange={(e) => setActiveMasterId(e.target.value)}
                          className="w-full min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600"
                        >
                          {masters.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.fullName} · г. {normalizeCity(m.city)} · ★ {m.rating.toFixed(1)}{' '}
                              {m.isBlocked ? '(Заблокирован)' : ''}
                            </option>
                          ))}
                        </select>

                        {previewMaster && (
                          <button
                            type="button"
                            onClick={() => {
                              setMobileMenuOpen(false);
                              openMasterPortalAsAdmin(previewMaster.id);
                            }}
                            className="w-full min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Открыть биржу от мастера</span>
                          </button>
                        )}
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>

            {/* Desktop Horizontal Tabs */}
            <div
              role="tablist"
              aria-label="Разделы администратора"
              className="hidden md:flex items-center gap-1.5 p-1.5 rounded-2xl bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto"
            >
              {adminTabs.map((item) => {
                const isActive = tab === item.id;
                const labelWithCount =
                  item.badgeCount !== undefined
                    ? `${item.label} (${item.badgeCount})`
                    : item.label;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setTab(item.id)}
                    className={`min-h-[42px] px-4 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer ${
                      isActive
                        ? 'bg-white dark:bg-slate-800 text-sky-800 dark:text-sky-300 shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {item.icon}
                    <span>{labelWithCount}</span>
                  </button>
                );
              })}
            </div>
          </>
        );
      })()}

      {/* TAB 1: MASTERS REGISTRY & DEBT CONTROL */}
      {tab === 'masters' && (
        <div className="space-y-4">
          {/* Pending Payment Receipts Queue */}
          {pendingReceipts.length > 0 && (
            <div className="rounded-2xl bg-amber-50/80 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-900/60 p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-amber-900 dark:text-amber-300">
                  <Receipt className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <h2 className="text-sm font-extrabold">
                    Чеки оплаты комиссии на проверке ({pendingReceipts.length})
                  </h2>
                </div>
              </div>

              <div className="space-y-3">
                {pendingReceipts.map((rcpt) => {
                  const sender = masters.find((m) => m.id === rcpt.masterId);
                  const creditor = rcpt.creditorMasterId
                    ? masters.find((m) => m.id === rcpt.creditorMasterId)
                    : undefined;
                  const isP2p = rcpt.targetType === 'p2p_master';
                  const pendingBonusInfo = !isP2p
                    ? getPendingReferrerBonusForMaster({
                        masterId: rcpt.masterId,
                        orders,
                        transactions,
                        clientPayoutProfiles,
                        receiptOrderId: rcpt.orderId,
                      })
                    : { totalPendingBonus: 0, items: [] };
                  return (
                    <div
                      key={rcpt.id}
                      className="rounded-xl bg-white dark:bg-slate-900 border border-amber-200/80 dark:border-slate-800 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <button
                          type="button"
                          onClick={() => setPreviewReceipt(rcpt)}
                          aria-label={`Открыть увеличенный чек от ${sender?.fullName ?? rcpt.masterId}`}
                          className="group relative w-16 h-16 rounded-xl shrink-0 overflow-hidden border border-slate-200 dark:border-slate-700 cursor-pointer focus:outline-none focus:ring-2 focus:ring-sky-600"
                        >
                          <OrderPhoto
                            src={rcpt.receiptUrl}
                            alt={`Чек оплаты от ${sender?.fullName ?? rcpt.masterId}`}
                            className="w-full h-full"
                          />
                          <span className="absolute inset-0 bg-slate-950/35 opacity-80 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                            <span className="w-7 h-7 rounded-lg bg-slate-950/75 text-white flex items-center justify-center shadow-sm">
                              <ZoomIn className="w-4 h-4" aria-hidden="true" />
                            </span>
                          </span>
                        </button>
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                            <span className="font-bold text-slate-900 dark:text-slate-100">
                              {sender?.fullName ?? rcpt.masterId}
                            </span>
                            <span className="font-extrabold font-mono-num text-emerald-700 dark:text-emerald-400">
                              {formatRub(rcpt.amount)}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                                isP2p
                                  ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                                  : 'bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300'
                              }`}
                            >
                              {isP2p
                                ? `P2P мастеру: ${creditor?.fullName ?? rcpt.creditorMasterId ?? 'коллеге'}`
                                : 'Комиссия площадки'}
                            </span>
                          </div>
                          {(rcpt.bankName || rcpt.recipientPhone) && (
                            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 font-mono-num">
                              СБП: {[rcpt.bankName, rcpt.recipientPhone].filter(Boolean).join(' · ')}
                            </div>
                          )}
                          {rcpt.comment && (
                            <p className="text-xs text-slate-600 dark:text-slate-300">
                              {rcpt.comment}
                            </p>
                          )}
                          {!isP2p && pendingBonusInfo.totalPendingBonus > 0 && (
                            <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                              После подтверждения оплаты комиссии будет разблокирован бонус рефереру:{' '}
                              {formatRub(pendingBonusInfo.totalPendingBonus)}
                            </p>
                          )}
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {new Date(rcpt.createdAt).toLocaleString('ru-RU')}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setPreviewReceipt(rcpt)}
                          className="min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                        >
                          <ZoomIn className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>Увеличить чек</span>
                        </button>

                        <button
                          type="button"
                          disabled={approvingReceiptId === rcpt.id}
                          onClick={async () => {
                            setApprovingReceiptId(rcpt.id);
                            try {
                              await approvePaymentReceipt(rcpt.id);
                            } finally {
                              setApprovingReceiptId(null);
                            }
                          }}
                          className="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                        >
                          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>
                            {approvingReceiptId === rcpt.id
                              ? 'Подтверждаем...'
                              : isP2p
                                ? 'Подтвердить P2P-чек'
                                : 'Подтвердить оплату и разблокировать'}
                          </span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Antifraud / Cancellation Alerts */}
          {adminNotifications.length > 0 && (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100">
                  <Bell className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
                  <h2 className="text-sm font-extrabold">
                    Уведомления и контроль отмен ({adminNotifications.length})
                  </h2>
                </div>
                {unreadAdminNotifications > 0 && (
                  <button
                    type="button"
                    onClick={markNotificationsRead}
                    className="min-h-[38px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Отметить прочитанными</span>
                  </button>
                )}
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {adminNotifications.slice(0, 6).map((n) => (
                  <div key={n.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                        <span>{n.title}</span>
                        {!n.isRead && (
                          <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
                            · Новое
                          </span>
                        )}
                      </div>
                      <p className="text-slate-600 dark:text-slate-300">{n.message}</p>
                    </div>
                    <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                      {new Date(n.createdAt).toLocaleTimeString('ru-RU', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto">
              {(
                [
                  { id: 'all', label: 'Все мастера' },
                  { id: 'debtors', label: 'Только должники' },
                  { id: 'blocked', label: 'Заблокированные' },
                  { id: 'review', label: `На проверке${reviewCount > 0 ? ` (${reviewCount})` : ''}` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setMasterFilter(f.id)}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    masterFilter === f.id
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <select
                id="admin-masters-city-filter"
                aria-label="Фильтр мастеров по городу"
                value={cityFilter}
                onChange={(e) => setCityFilter(e.target.value)}
                className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-100"
              >
                <option value="all">Все города</option>
                {availableCities.map((city) => (
                  <option key={city} value={city}>
                    г. {city}
                  </option>
                ))}
              </select>

              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Поиск по ФИО или телефону..."
                aria-label="Поиск мастера"
                className="w-full sm:w-64 min-h-[40px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {xpFeedback && (
            <div
              role="status"
              className={`rounded-2xl px-4 py-3 text-sm font-medium border flex items-center justify-between gap-3 ${
                xpFeedback.type === 'ok'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                  : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
              }`}
            >
              <span>{xpFeedback.text}</span>
              <button
                type="button"
                onClick={() => setXpFeedback(null)}
                aria-label="Закрыть уведомление"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}

          {filteredMasters.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Мастеров по выбранному фильтру не найдено.
            </div>
          ) : (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredMasters.map((m) => {
                  const debtStatus = evaluateMasterDebtBlocking(m, settings);
                  const masterXp = getMasterXp(m);
                  const masterLeague = getMasterLeague(masterXp);
                  const effectiveLimits = getEffectiveLeagueLimits(m, settings);
                  const ratingDisplay = formatMasterRatingDisplay(m.rating, m.reviewsCount);
                  const tgBound = Boolean(m.telegramNotificationsEnabled && m.telegramChatId);
                  const avitoInteg = integrations.find((i) => i.masterId === m.id);
                  const avitoModeLabel =
                    avitoInteg?.mode === 'auto_busy'
                      ? 'Авто-сброс'
                      : avitoInteg?.mode === 'manual_phrase'
                      ? 'По кодовой фразе'
                      : 'Резерв TG';
                  return (
                    <div
                      key={m.id}
                      className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-base font-bold text-slate-900 dark:text-slate-100">
                            {m.fullName}
                          </span>
                          {(() => {
                            const online = isMasterOnline(m.id, onlineMasterIds);
                            const presenceText = formatMasterPresenceLabel(
                              online,
                              masterLastSeen[m.id]
                            );
                            return (
                              <span
                                data-testid={`admin-master-presence-${m.id}`}
                                className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                                  online
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                <span
                                  aria-hidden="true"
                                  className={`w-2 h-2 rounded-full ${
                                    online ? 'bg-emerald-500' : 'bg-slate-400 dark:bg-slate-600'
                                  }`}
                                />
                                <span>{presenceText}</span>
                              </span>
                            );
                          })()}
                          <span className="text-xs font-semibold text-amber-600 dark:text-amber-400 tabular-nums">
                            ★ {ratingDisplay.shortLabel}
                          </span>
                          <span
                            data-testid={`admin-master-league-${m.id}`}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold tabular-nums ${
                              masterLeague.id === 'legend'
                                ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700'
                                : masterLeague.id === 'profi'
                                ? 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800'
                                : masterLeague.id === 'svoy'
                                ? 'bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            <Award className="w-3 h-3" aria-hidden="true" />
                            <span>
                              {masterLeague.name} · {masterXp} XP
                            </span>
                          </span>
                          {m.verifiedByInvite && (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                              Инвайт
                            </span>
                          )}
                          {(() => {
                            const adminEntry = admins.find((a) => a.id === m.id);
                            if (!adminEntry) return null;
                            return (
                              <span className="inline-flex items-center gap-1 text-xs font-bold text-indigo-700 dark:text-indigo-400">
                                <Crown className="w-3.5 h-3.5" aria-hidden="true" />
                                {adminEntry.accessLevel === 'superadmin' ? 'Главный админ' : 'Админ-модератор'}
                              </span>
                            );
                          })()}
                          {m.isBlocked && (
                            <span className="text-xs font-bold text-rose-600 dark:text-rose-400">
                              · Доступ заблокирован
                            </span>
                          )}
                          {m.needsAdminReview && (
                            <span className="inline-flex items-center gap-1 text-xs font-bold text-rose-600 dark:text-rose-400">
                              <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                              На проверку админу ({m.unconfirmedCancellations} спорн. отмен)
                            </span>
                          )}
                        </div>

                        <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="font-semibold text-slate-700 dark:text-slate-200">
                            г. {normalizeCity(m.city)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{m.phone}</span>
                          <span aria-hidden="true">·</span>
                          <span>Код: <strong className="font-mono-num">{m.inviteCode}</strong></span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {m.invitedByName
                              ? `Пригласил: ${m.invitedByName}${m.invited_by_code ? ` (${m.invited_by_code})` : ''}`
                              : m.invited_by_code
                              ? `По коду: ${m.invited_by_code}`
                              : 'Свободная регистрация'}
                          </span>

                        </div>

                        <div className="pt-0.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                          <span className="text-slate-600 dark:text-slate-300">
                            Заработано на передаче:{' '}
                            <strong className="font-mono-num text-emerald-700 dark:text-emerald-400">
                              {formatRub(m.earnedFromReferrals)}
                            </strong>
                          </span>
                          <span className="text-slate-600 dark:text-slate-300">
                            Учётный долг:{' '}
                            <strong
                              className={`font-mono-num ${
                                m.debtBalance > 0
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {formatRub(m.debtBalance)}
                            </strong>
                          </span>
                          <span className="text-slate-600 dark:text-slate-300">
                            Приглашено клиентов:{' '}
                            <strong className="font-mono-num text-sky-700 dark:text-sky-400">
                              {m.invited_clients_count ?? 0}
                            </strong>
                          </span>
                          <span className="text-slate-600 dark:text-slate-300">
                            Приглашено мастеров:{' '}
                            <strong className="font-mono-num text-indigo-700 dark:text-indigo-400">
                              {m.invited_masters_count ?? 0}
                            </strong>
                          </span>
                          {m.debtBalance > 0 && debtStatus.overdueHours !== undefined && (
                            <span className="inline-flex items-center gap-1 font-semibold text-rose-600 dark:text-rose-400 tabular-nums">
                              <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                              Просрочка {debtStatus.overdueHours} ч (лимит {effectiveLimits.graceHours} ч
                              {effectiveLimits.shieldActive ? ', щит +24ч' : ''})
                            </span>
                          )}
                          {!m.needsAdminReview && m.unconfirmedCancellations > 0 && (
                            <span className="text-amber-700 dark:text-amber-400 font-semibold tabular-nums">
                              Спорных отмен: {m.unconfirmedCancellations} / 2
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Admin Controls */}
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {m.needsAdminReview && (
                          <button
                            type="button"
                            onClick={() => clearMasterReviewFlag(m.id)}
                            className="min-h-[40px] px-3 rounded-xl border border-amber-400 dark:border-amber-700 text-xs font-bold text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                          >
                            <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Снять отметку проверки</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            openDirectChatWithMaster(m.id);
                            setTab('chat');
                          }}
                          className="min-h-[40px] px-3 rounded-xl border border-sky-300 dark:border-sky-800 text-xs font-semibold text-sky-800 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-950/40 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                        >
                          <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Чат</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => openDebtModal(m)}
                          className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Скорректировать долг</span>
                        </button>

                        <button
                          type="button"
                          data-testid={`admin-xp-btn-${m.id}`}
                          onClick={() => openXpModal(m)}
                          className="min-h-[40px] px-3 rounded-xl border border-indigo-300 dark:border-indigo-800 text-xs font-semibold text-indigo-800 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                        >
                          <Award className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Баллы (XP)</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => clearMasterDebt(m.id)}
                          disabled={m.debtBalance === 0 && !m.isBlocked}
                          className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap ${
                            m.debtBalance > 0 || m.isBlocked
                              ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-400 cursor-not-allowed'
                          }`}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Подтвердить оплату</span>
                        </button>
                        {(m.debtBalance > 0 || m.isBlocked) &&
                          (() => {
                            const pendingBonus = getPendingReferrerBonusForMaster({
                              masterId: m.id,
                              orders,
                              transactions,
                              clientPayoutProfiles,
                            });
                            if (pendingBonus.totalPendingBonus <= 0) return null;
                            return (
                              <span className="w-full text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                                После подтверждения оплаты комиссии будет разблокирован бонус рефереру:{' '}
                                {formatRub(pendingBonus.totalPendingBonus)}
                              </span>
                            );
                          })()}

                        <button
                          type="button"
                          role="switch"
                          aria-checked={m.isBlocked}
                          onClick={() => toggleMasterBlock(m.id)}
                          className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                            m.isBlocked
                              ? 'bg-rose-600 text-white hover:bg-rose-700'
                              : 'border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                          }`}
                        >
                          <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {m.isBlocked ? 'Доступ заблокирован (Разбл.)' : 'Заблокировать доступ к бирже'}
                          </span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: GLOBAL SETTINGS & UNIFIED PRICE LIST */}
      {tab === 'tariffs' && (
        <div className="space-y-4">
          {!isSuperadmin && (
            <div className="rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
              <span>
                Профиль <strong>{activeAdmin?.fullName}</strong> имеет права «Модератор». Изменение тарифов и прайс-листа доступно только Главному администратору.
              </span>
              {superadminMember && (
                <button
                  type="button"
                  onClick={() => setActiveAdminId(superadminMember.id)}
                  className="min-h-[38px] px-3 rounded-xl bg-amber-700 hover:bg-amber-800 text-white font-bold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Переключиться на {superadminMember.fullName}
                </button>
              )}
            </div>
          )}
          <div className={`grid grid-cols-1 lg:grid-cols-3 gap-5 ${!isSuperadmin ? 'opacity-60 pointer-events-none select-none' : ''}`}>
          {/* Global Settings */}
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-5 h-fit">
            <div className="flex items-center gap-2">
              <Settings className="w-5 h-5 text-sky-700 dark:text-sky-400" aria-hidden="true" />
              <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
                Тарифы и правила P2P
              </h2>
            </div>

            <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Вознаграждение мастеру за лид
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {settings.p2pRewardEnabled ? 'ВКЛ — начисляется за P2P' : 'ВЫКЛ — без выплаты'}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.p2pRewardEnabled}
                onClick={() => updateSettings({ p2pRewardEnabled: !settings.p2pRewardEnabled })}
                className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                  settings.p2pRewardEnabled
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-300 dark:bg-slate-700 text-slate-800 dark:text-slate-200'
                }`}
              >
                {settings.p2pRewardEnabled ? 'ВКЛ' : 'ВЫКЛ'}
              </button>
            </div>

            <div className="space-y-3.5">
              <div>
                <label
                  htmlFor="setting-p2p-percent"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Процент мастеру за переданный заказ (%)
                </label>
                <input
                  id="setting-p2p-percent"
                  type="number"
                  min={0}
                  max={50}
                  value={settings.p2pRewardPercent}
                  onChange={(e) =>
                    updateSettings({ p2pRewardPercent: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="setting-p2p-fixed"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Фиксированный бонус за переданный лид (₽)
                </label>
                <input
                  id="setting-p2p-fixed"
                  type="number"
                  min={0}
                  step={50}
                  value={settings.p2pFixedBonus}
                  onChange={(e) =>
                    updateSettings({ p2pFixedBonus: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="setting-platform-fee"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Комиссия площадки (%)
                </label>
                <input
                  id="setting-platform-fee"
                  type="number"
                  min={0}
                  max={30}
                  step={0.5}
                  value={settings.platformFeePercent}
                  onChange={(e) =>
                    updateSettings({
                      platformFeePercent: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="setting-max-debt"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Лимит долга до автоблокировки (₽)
                </label>
                <input
                  id="setting-max-debt"
                  type="number"
                  min={0}
                  step={500}
                  value={settings.maxDebtLimit}
                  onChange={(e) =>
                    updateSettings({
                      maxDebtLimit: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="setting-debt-grace"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Срок погашения комиссии (часов)
                </label>
                <input
                  id="setting-debt-grace"
                  type="number"
                  min={0}
                  step={6}
                  value={settings.debtGraceHours}
                  onChange={(e) =>
                    updateSettings({
                      debtGraceHours: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100"
                />
                <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Автоблокировка срабатывает при долге свыше {formatRub(settings.maxDebtLimit)} или просрочке более {settings.debtGraceHours} ч.
                </p>
              </div>
            </div>

            {/* Platform SBP Requisites */}
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center gap-2">
                <Landmark className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                <div className="text-xs font-extrabold text-slate-900 dark:text-slate-100">
                  Реквизиты площадки для приёма СБП ({settings.platformFeePercent}%)
                </div>
              </div>
              <div>
                <label
                  htmlFor="setting-platform-sbp-phone"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Телефон СБП площадки
                </label>
                <input
                  id="setting-platform-sbp-phone"
                  type="tel"
                  value={draftPlatformSbpPhone}
                  onChange={(e) => {
                    setDraftPlatformSbpPhone(e.target.value);
                    setPlatformSbpFeedback(null);
                  }}
                  placeholder="+7 (999) 777-55-33"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label
                  htmlFor="setting-platform-sbp-bank"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Банк площадки для СБП
                </label>
                <select
                  id="setting-platform-sbp-bank"
                  value={draftPlatformSbpBank}
                  onChange={(e) => {
                    setDraftPlatformSbpBank(e.target.value);
                    setPlatformSbpFeedback(null);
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
              <button
                type="button"
                disabled={platformSbpSaving}
                onClick={async () => {
                  setPlatformSbpFeedback(null);
                  const digits = normalizePhoneDigits(draftPlatformSbpPhone);
                  if (draftPlatformSbpPhone.trim() && digits.length < 10) {
                    setPlatformSbpFeedback({
                      type: 'err',
                      text: 'Укажите корректный номер телефона СБП (минимум 10 цифр).',
                    });
                    return;
                  }
                  setPlatformSbpSaving(true);
                  try {
                    const res = await updateSettings({
                      platformSbpPhone: draftPlatformSbpPhone.trim(),
                      platformSbpBankName: draftPlatformSbpBank,
                    });
                    if (!res.ok) {
                      setPlatformSbpFeedback({ type: 'err', text: res.error });
                      return;
                    }
                    setPlatformSbpFeedback({
                      type: 'ok',
                      text: `Реквизиты СБП площадки сохранены: ${draftPlatformSbpBank}, ${draftPlatformSbpPhone.trim()}.`,
                    });
                  } finally {
                    setPlatformSbpSaving(false);
                  }
                }}
                className="w-full min-h-[44px] px-4 rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                {platformSbpSaving ? 'Сохраняем...' : 'Сохранить реквизиты СБП площадки'}
              </button>
              {platformSbpFeedback && (
                <p
                  role={platformSbpFeedback.type === 'err' ? 'alert' : 'status'}
                  className={`text-xs font-semibold ${
                    platformSbpFeedback.type === 'err'
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {platformSbpFeedback.text}
                </p>
              )}
            </div>

            {/* Min Payout Amount & Referrer Order Percent Settings (P2P Offset) */}
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-4">
              {!isSettingsLoaded && (
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Загружаем сохранённые настройки бонусной программы...
                </div>
              )}
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-extrabold text-slate-900 dark:text-slate-100">
                    Бонусная программа заказчиков-рефереров
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {isReferrerBonusEnabled(settings)
                      ? 'ВКЛ — бонусы начисляются автоматически'
                      : 'ВЫКЛ — программа временно приостановлена'}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isReferrerBonusEnabled(settings)}
                  disabled={!canEditBonusSettings || bonusToggleSaving}
                  onClick={async () => {
                    if (!canEditBonusSettings) return;
                    setBonusToggleSaving(true);
                    try {
                      await updateSettings({
                        referrer_bonus_enabled: !isReferrerBonusEnabled(settings),
                      });
                    } finally {
                      setBonusToggleSaving(false);
                    }
                  }}
                  className={`min-h-[36px] px-3 rounded-xl text-xs font-bold transition-colors cursor-pointer disabled:opacity-60 shrink-0 ${
                    isReferrerBonusEnabled(settings)
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-300 dark:bg-slate-700 text-slate-800 dark:text-slate-200'
                  }`}
                >
                  {bonusToggleSaving ? '...' : isReferrerBonusEnabled(settings) ? 'ВКЛ' : 'ВЫКЛ'}
                </button>
              </div>

              <div className="space-y-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
                <label
                  htmlFor="setting-min-payout-amount"
                  className="block text-xs font-extrabold text-slate-900 dark:text-slate-100"
                >
                  Минимальная сумма выплаты рефереру (₽)
                </label>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  Определяет минимальный порог вывода бонусов для заказчиков-рефереров по взаимозачёту. Изменение применяется сразу ко всем новым заявкам.
                </p>
                <input
                  id="setting-min-payout-amount"
                  type="number"
                  min={0}
                  step={50}
                  disabled={!canEditBonusSettings || minPayoutSaving}
                  value={draftMinPayoutAmount}
                  onChange={(e) => {
                    setDraftMinPayoutAmount(e.target.value);
                    setMinPayoutFeedback(null);
                  }}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100 disabled:opacity-60"
                />
                <button
                  type="button"
                  disabled={!canEditBonusSettings || minPayoutSaving}
                  onClick={async () => {
                    setMinPayoutFeedback(null);
                    if (!canEditBonusSettings) {
                      setMinPayoutFeedback({
                        type: 'err',
                        text: 'Изменять настройки может только авторизованный администратор после загрузки.',
                      });
                      return;
                    }
                    const trimmed = draftMinPayoutAmount.trim();
                    const parsed = Number(trimmed);
                    if (trimmed === '' || !Number.isFinite(parsed) || parsed < 0) {
                      setMinPayoutFeedback({
                        type: 'err',
                        text: 'Введите корректную сумму выплаты (например, 0 или 500 ₽).',
                      });
                      return;
                    }
                    const cleanAmount = normalizeMinPayoutAmount(
                      trimmed,
                      normalizeMinPayoutAmount(settings.min_payout_amount, DEFAULT_MIN_PAYOUT_AMOUNT)
                    );
                    setMinPayoutSaving(true);
                    try {
                      const res = await updateSettings({ min_payout_amount: cleanAmount });
                      if (!res.ok) {
                        setMinPayoutFeedback({ type: 'err', text: res.error });
                        return;
                      }
                      setDraftMinPayoutAmount(String(cleanAmount));
                      setMinPayoutFeedback({
                        type: 'ok',
                        text: `Минимальная сумма вывода сохранена: ${formatRub(cleanAmount)}.`,
                      });
                    } finally {
                      setMinPayoutSaving(false);
                    }
                  }}
                  className="w-full min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                >
                  {minPayoutSaving ? 'Сохраняем...' : 'Сохранить минимальную сумму'}
                </button>
                {minPayoutFeedback && (
                  <p
                    role={minPayoutFeedback.type === 'err' ? 'alert' : 'status'}
                    className={`text-xs font-semibold ${
                      minPayoutFeedback.type === 'err'
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {minPayoutFeedback.text}
                  </p>
                )}
              </div>

              <div className="space-y-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
                <label
                  htmlFor="setting-referrer-order-percent"
                  className="block text-xs font-extrabold text-slate-900 dark:text-slate-100"
                >
                  Процент от выполненного заказа для реферера (%)
                </label>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  Автоматически начисляется рефереру после завершения заказа как за приглашённого заказчика, так и за приглашённого мастера (без двойных начислений за один заказ). Новая ставка сразу применяется к будущим выполненным заказам.
                </p>
                <input
                  id="setting-referrer-order-percent"
                  type="number"
                  min={0}
                  max={50}
                  step={0.5}
                  disabled={!canEditBonusSettings || referrerPctSaving}
                  value={draftReferrerOrderPercent}
                  onChange={(e) => {
                    setDraftReferrerOrderPercent(e.target.value);
                    setReferrerPctFeedback(null);
                  }}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100 disabled:opacity-60"
                />
                <button
                  type="button"
                  disabled={!canEditBonusSettings || referrerPctSaving}
                  onClick={async () => {
                    setReferrerPctFeedback(null);
                    if (!canEditBonusSettings) {
                      setReferrerPctFeedback({
                        type: 'err',
                        text: 'Изменять настройки может только авторизованный администратор после загрузки.',
                      });
                      return;
                    }
                    const trimmed = draftReferrerOrderPercent.trim();
                    const parsed = Number(trimmed);
                    if (trimmed === '' || !Number.isFinite(parsed) || parsed < 0) {
                      setReferrerPctFeedback({
                        type: 'err',
                        text: 'Введите корректный процент для реферера (например, 0 или 3%).',
                      });
                      return;
                    }
                    const cleanPct = normalizeReferrerOrderPercent(
                      trimmed,
                      normalizeReferrerOrderPercent(
                        settings.referrer_order_percent,
                        DEFAULT_REFERRER_ORDER_PERCENT
                      )
                    );
                    setReferrerPctSaving(true);
                    try {
                      const res = await updateSettings({ referrer_order_percent: cleanPct });
                      if (!res.ok) {
                        setReferrerPctFeedback({ type: 'err', text: res.error });
                        return;
                      }
                      setDraftReferrerOrderPercent(String(cleanPct));
                      setReferrerPctFeedback({
                        type: 'ok',
                        text: `Ставка рефереру сохранена: ${cleanPct}% от выполненного заказа.`,
                      });
                    } finally {
                      setReferrerPctSaving(false);
                    }
                  }}
                  className="w-full min-h-[44px] px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                >
                  {referrerPctSaving ? 'Сохраняем...' : 'Сохранить процент рефереру'}
                </button>
                {referrerPctFeedback && (
                  <p
                    role={referrerPctFeedback.type === 'err' ? 'alert' : 'status'}
                    className={`text-xs font-semibold ${
                      referrerPctFeedback.type === 'err'
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {referrerPctFeedback.text}
                  </p>
                )}
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
              <div className="font-bold text-slate-900 dark:text-slate-100">
                Требования 152-ФЗ для владельца площадки
              </div>
              <p className="leading-relaxed">
                Перед публичным запуском подайте уведомление об обработке ПДн в Роскомнадзор, разместите БД граждан РФ на серверах в РФ (ч. 5 ст. 18) и укажите реквизиты ИП/ООО в{' '}
                <button
                  type="button"
                  onClick={() => openPrivacyModal('policy')}
                  className="font-semibold text-sky-700 dark:text-sky-400 underline cursor-pointer"
                >
                  Политике 152-ФЗ
                </button>
                .
              </p>
            </div>
          </div>

          {/* Unified Price List Editor */}
          <div className="lg:col-span-2 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-5">
            <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
              Единый базовый прайс-лист ({priceList.length} поз.)
            </h2>

            {/* Add New Position */}
            <form
              onSubmit={handleAddPriceItem}
              className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3"
            >
              <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
                Добавить новую работу в прайс
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Название работы (например, Установка фильтра)"
                  aria-label="Название новой работы"
                  className="min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                />
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as ServiceCategory)}
                  aria-label="Категория работы"
                  className="min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
                <input
                  type="number"
                  min={100}
                  step={100}
                  value={newPrice}
                  onChange={(e) => setNewPrice(e.target.value)}
                  aria-label="Базовая цена в рублях"
                  placeholder="Цена ₽"
                  className="min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-num text-slate-900 dark:text-slate-100"
                />
                <input
                  type="text"
                  value={newUnit}
                  onChange={(e) => setNewUnit(e.target.value)}
                  aria-label="Единица измерения"
                  placeholder="шт."
                  className="min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                />
                <input
                  type="number"
                  min={15}
                  step={15}
                  value={newMinutes}
                  onChange={(e) => setNewMinutes(e.target.value)}
                  aria-label="Время в минутах"
                  placeholder="мин."
                  className="min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-num text-slate-900 dark:text-slate-100"
                />
                <button
                  type="submit"
                  className="col-span-3 sm:col-span-1 min-h-[42px] px-4 rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span>Добавить</span>
                </button>
              </div>
              {priceFormError && (
                <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {priceFormError}
                </p>
              )}
            </form>

            {/* Editable Price List */}
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {priceList.map((item) => (
                <div
                  key={item.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div
                      className={`text-sm font-semibold ${
                        item.active
                          ? 'text-slate-900 dark:text-slate-100'
                          : 'text-slate-400 line-through'
                      }`}
                    >
                      {item.title}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {item.category} · {item.unit} · ~{item.estimatedMinutes} мин
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      type="number"
                      min={100}
                      step={100}
                      aria-label={`Цена для ${item.title}`}
                      value={item.basePrice}
                      onChange={(e) =>
                        updatePriceItem(item.id, {
                          basePrice: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="w-28 min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-right text-sm font-bold font-mono-num text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => updatePriceItem(item.id, { active: !item.active })}
                      className={`min-h-[40px] px-3 rounded-xl border text-xs font-semibold cursor-pointer ${
                        item.active
                          ? 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                          : 'border-amber-400 text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {item.active ? 'Активна' : 'Скрыта'}
                    </button>
                    <button
                      type="button"
                      onClick={() => deletePriceItem(item.id)}
                      aria-label={`Удалить ${item.title}`}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
        </div>
      )}

      {/* TAB 3: ALL ORDERS & TRANSACTIONS */}
      {tab === 'orders' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
                Все заказы площадки
              </h2>
              <select
                id="admin-orders-city-filter"
                aria-label="Фильтр заказов по городу"
                value={cityFilter}
                onChange={(e) => setCityFilter(e.target.value)}
                className="min-h-[38px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold text-slate-800 dark:text-slate-100"
              >
                <option value="all">Все города</option>
                {availableCities.map((city) => (
                  <option key={city} value={city}>
                    г. {city}
                  </option>
                ))}
              </select>
            </div>

            {/* Active vs Trash View Segmented Switch */}
            <div
              role="group"
              aria-label="Переключатель списка заказов и корзины"
              className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            >
              <button
                type="button"
                onClick={() => {
                  setOrdersSubView('active');
                  setConfirmEmptyTrash(false);
                  setConfirmPermDeleteId(null);
                }}
                aria-pressed={ordersSubView === 'active'}
                className={`min-h-[40px] px-3 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                  ordersSubView === 'active'
                    ? 'bg-white dark:bg-slate-800 text-sky-800 dark:text-sky-300 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <ClipboardList className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Активные ({filteredOrders.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setOrdersSubView('trash')}
                aria-pressed={ordersSubView === 'trash'}
                className={`min-h-[40px] px-3 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                  ordersSubView === 'trash'
                    ? 'bg-white dark:bg-slate-800 text-rose-700 dark:text-rose-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Корзина ({filteredTrashedOrders.length})</span>
              </button>
            </div>

            {/* Order Auto-Deletion & Trash Retention Settings Panel */}
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 space-y-3.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900 dark:text-slate-100">
                    <Clock className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" aria-hidden="true" />
                    <span>Автоудаление и корзина заказов</span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Просроченные активные заказы попадают в корзину, откуда их можно восстановить до истечения срока хранения.
                  </p>
                </div>
                {hasAutoDeleteChanges && (
                  <span className="text-[11px] font-bold text-amber-700 dark:text-amber-400">
                    Есть несохранённые изменения
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Urgent Orders Rule */}
                <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-rose-700 dark:text-rose-400">
                      Срочные заказы
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-label="Автоудаление срочных заказов"
                      aria-checked={draftUrgentEnabled}
                      onClick={() => {
                        setAutoDeleteFeedback(null);
                        setDraftUrgentEnabled((v) => !v);
                      }}
                      className={`min-h-[34px] px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        draftUrgentEnabled
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {draftUrgentEnabled ? 'ВКЛ' : 'ВЫКЛ'}
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="auto-delete-urgent-days"
                      className="text-xs text-slate-600 dark:text-slate-300 shrink-0"
                    >
                      В корзину через
                    </label>
                    <input
                      id="auto-delete-urgent-days"
                      type="number"
                      min={ORDER_AUTO_DELETE_MIN_DAYS}
                      max={ORDER_AUTO_DELETE_MAX_DAYS}
                      value={draftUrgentDays}
                      onChange={(e) => {
                        setAutoDeleteFeedback(null);
                        setDraftUrgentDays(e.target.value);
                      }}
                      onBlur={() => setDraftUrgentDays(String(normalizedDraftUrgentDays))}
                      className={`w-20 min-h-[40px] px-2.5 rounded-lg border text-center text-sm font-bold font-mono-num ${
                        draftUrgentEnabled
                          ? 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900/60 text-slate-500 dark:text-slate-400'
                      }`}
                    />
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      дн.
                    </span>
                  </div>

                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {draftUrgentEnabled
                      ? `Срочные старше ${normalizedDraftUrgentDays} дн. уходят в корзину.`
                      : 'Автоудаление срочных заказов отключено.'}
                  </div>
                </div>

                {/* Planned Orders Rule */}
                <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-sky-700 dark:text-sky-400">
                      Плановые заказы
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-label="Автоудаление плановых заказов"
                      aria-checked={draftPlannedEnabled}
                      onClick={() => {
                        setAutoDeleteFeedback(null);
                        setDraftPlannedEnabled((v) => !v);
                      }}
                      className={`min-h-[34px] px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        draftPlannedEnabled
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {draftPlannedEnabled ? 'ВКЛ' : 'ВЫКЛ'}
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="auto-delete-planned-days"
                      className="text-xs text-slate-600 dark:text-slate-300 shrink-0"
                    >
                      В корзину через
                    </label>
                    <input
                      id="auto-delete-planned-days"
                      type="number"
                      min={ORDER_AUTO_DELETE_MIN_DAYS}
                      max={ORDER_AUTO_DELETE_MAX_DAYS}
                      value={draftPlannedDays}
                      onChange={(e) => {
                        setAutoDeleteFeedback(null);
                        setDraftPlannedDays(e.target.value);
                      }}
                      onBlur={() => setDraftPlannedDays(String(normalizedDraftPlannedDays))}
                      className={`w-20 min-h-[40px] px-2.5 rounded-lg border text-center text-sm font-bold font-mono-num ${
                        draftPlannedEnabled
                          ? 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900/60 text-slate-500 dark:text-slate-400'
                      }`}
                    />
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      дн.
                    </span>
                  </div>

                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {draftPlannedEnabled
                      ? `Плановые старше ${normalizedDraftPlannedDays} дн. уходят в корзину.`
                      : 'Автоудаление плановых заказов отключено.'}
                  </div>
                </div>

                {/* Trash Retention & Auto-Purge Rule */}
                <div className="sm:col-span-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-amber-700 dark:text-amber-400">
                      Корзина удалённых заказов
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-label="Автоочистка корзины заказов"
                      aria-checked={draftTrashEnabled}
                      onClick={() => {
                        setAutoDeleteFeedback(null);
                        setDraftTrashEnabled((v) => !v);
                      }}
                      className={`min-h-[34px] px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        draftTrashEnabled
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {draftTrashEnabled ? 'ВКЛ' : 'ВЫКЛ'}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      htmlFor="auto-delete-trash-days"
                      className="text-xs text-slate-600 dark:text-slate-300 shrink-0"
                    >
                      Хранить в корзине
                    </label>
                    <input
                      id="auto-delete-trash-days"
                      type="number"
                      min={ORDER_AUTO_DELETE_MIN_DAYS}
                      max={ORDER_AUTO_DELETE_MAX_DAYS}
                      value={draftTrashDays}
                      onChange={(e) => {
                        setAutoDeleteFeedback(null);
                        setDraftTrashDays(e.target.value);
                      }}
                      onBlur={() => setDraftTrashDays(String(normalizedDraftTrashDays))}
                      className={`w-20 min-h-[40px] px-2.5 rounded-lg border text-center text-sm font-bold font-mono-num ${
                        draftTrashEnabled
                          ? 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900/60 text-slate-500 dark:text-slate-400'
                      }`}
                    />
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      дн., затем удалять навсегда
                    </span>
                  </div>

                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {draftTrashEnabled
                      ? `Заказы в корзине хранятся ${normalizedDraftTrashDays} дн., затем удаляются безвозвратно.`
                      : 'Автоматическая очистка корзины отключена — удалённые заказы хранятся бессрочно.'}
                  </div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                <div className="text-xs text-slate-600 dark:text-slate-300 space-y-0.5">
                  {autoDeleteDraftPreview.expired.length > 0 ? (
                    <div className="font-semibold text-amber-700 dark:text-amber-400">
                      Будут перенесены в корзину: {autoDeleteDraftPreview.expired.length} (срочных:{' '}
                      {autoDeleteDraftPreview.expiredUrgentCount}, плановых:{' '}
                      {autoDeleteDraftPreview.expiredPlannedCount})
                    </div>
                  ) : draftUrgentEnabled || draftPlannedEnabled ? (
                    <div>Просроченных активных заказов сейчас нет.</div>
                  ) : (
                    <div>Автоперенос в корзину отключён.</div>
                  )}
                  {trashRetentionDraftPreview.expired.length > 0 && (
                    <div className="font-semibold text-rose-700 dark:text-rose-400">
                      Будут удалены из корзины навсегда: {trashRetentionDraftPreview.expired.length}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={autoDeleteSaving}
                  onClick={() => void handleSaveOrderAutoDeleteSettings()}
                  className="min-h-[44px] px-4 rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  {autoDeleteSaving ? 'Сохранение...' : 'Сохранить настройки'}
                </button>
              </div>

              {autoDeleteFeedback && (
                <div
                  role={autoDeleteFeedback.type === 'err' ? 'alert' : 'status'}
                  className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 ${
                    autoDeleteFeedback.type === 'ok'
                      ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                      : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
                  }`}
                >
                  <span>{autoDeleteFeedback.text}</span>
                  <button
                    type="button"
                    onClick={() => setAutoDeleteFeedback(null)}
                    aria-label="Скрыть сообщение"
                    className="p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>

            {orderActionFeedback && (
              <div
                role={orderActionFeedback.type === 'err' ? 'alert' : 'status'}
                className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 ${
                  orderActionFeedback.type === 'ok'
                    ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                    : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
                }`}
              >
                <span>{orderActionFeedback.text}</span>
                <button
                  type="button"
                  onClick={() => setOrderActionFeedback(null)}
                  aria-label="Скрыть сообщение"
                  className="p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {ordersSubView === 'active' ? (
              filteredOrders.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  По выбранному городу активных заказов пока нет.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredOrders.map((o) => {
                    const sender = masters.find((m) => m.id === o.senderMasterId);
                    const executor = masters.find((m) => m.id === o.assignedMasterId);
                    const autoDeleteLabel = getOrderAutoDeleteCountdownLabel(o, settings);
                    const isBusy = orderTrashBusyId === o.id;
                    return (
                      <div key={o.id} className="py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-3 text-sm">
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5">
                            <span className="font-mono-num font-bold text-slate-800 dark:text-slate-200">
                              {o.number}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={`font-bold ${
                                o.urgency === 'emergency'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {o.urgency === 'emergency' ? 'Срочный' : 'Плановый'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-slate-700 dark:text-slate-300">
                              г. {normalizeCity(o.city)}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{o.source === 'master' ? `P2P (${sender?.fullName})` : 'Клиент'}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold">
                              {o.status === 'searching'
                                ? 'На бирже'
                                : o.status === 'completed'
                                ? 'Выполнен'
                                : 'В работе'}
                            </span>
                            {o.leadChannel === 'avito' && (
                              <span className="inline-flex items-center gap-1 font-bold text-indigo-700 dark:text-indigo-400">
                                · <Zap className="w-3 h-3" aria-hidden="true" /> Авито-партнер
                              </span>
                            )}
                            {o.isRepeatOrder && (
                              <span className="font-bold text-amber-700 dark:text-amber-400">
                                · Повторная заявка
                              </span>
                            )}
                          </div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {o.items.map((i) => i.title).join(', ')}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2">
                            <span>
                              {executor ? `Исполнитель: ${executor.fullName}` : 'Исполнитель не назначен'}
                            </span>
                            <span className="tabular-nums">
                              · Создан {new Date(o.createdAt).toLocaleDateString('ru-RU')}
                            </span>
                            {o.restoredAt && (
                              <span className="text-sky-700 dark:text-sky-400 font-medium tabular-nums">
                                · Восстановлен {new Date(o.restoredAt).toLocaleDateString('ru-RU')}
                              </span>
                            )}
                            {autoDeleteLabel && (
                              <span className="text-amber-700 dark:text-amber-400 font-semibold tabular-nums">
                                · {autoDeleteLabel}
                              </span>
                            )}
                            {o.completionPin && (
                              <span className="font-mono-num">· PIN: {o.completionPin}</span>
                            )}
                            {o.afterPhotoUrl && (
                              <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                                · Фото «После» загружено
                              </span>
                            )}
                          </div>
                          {o.cancelReason && (
                            <div className="text-xs text-rose-600 dark:text-rose-400">
                              Причина прошлой отмены: {o.cancelReason}
                              {o.clientCancelConfirmation === 'disputed' ? ' (оспорено клиентом)' : ''}
                              {o.clientCancelConfirmation === 'confirmed' ? ' (подтверждено клиентом)' : ''}
                            </div>
                          )}
                        </div>
                        <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                          <span className="font-bold font-mono-num text-slate-900 dark:text-slate-100">
                            {formatRub(o.totalPrice)}
                          </span>
                          <button
                            type="button"
                            disabled={Boolean(orderTrashBusyId)}
                            aria-label={`Переместить заказ ${o.number} в корзину`}
                            onClick={() => void handleMoveOrderToTrash(o.id, o.number)}
                            className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:border-rose-300 dark:hover:border-rose-800 hover:text-rose-700 dark:hover:text-rose-400 disabled:opacity-50 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>{isBusy ? 'Перенос...' : 'В корзину'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            ) : (
              <div className="space-y-3">
                {trashedOrders.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-rose-50/60 dark:bg-rose-950/20 border border-rose-200/80 dark:border-rose-900/50 px-3.5 py-2.5">
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Всего в корзине: <strong className="font-mono-num">{trashedOrders.length}</strong>
                    </span>
                    {!confirmEmptyTrash && (
                      <button
                        type="button"
                        disabled={emptyTrashBusy}
                        onClick={() => setConfirmEmptyTrash(true)}
                        className="min-h-[38px] px-3 rounded-lg border border-rose-300 dark:border-rose-800 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-100/70 dark:hover:bg-rose-950/50 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>Очистить корзину</span>
                      </button>
                    )}
                  </div>
                )}

                {confirmEmptyTrash && (
                  <div
                    role="alert"
                    className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 p-3.5 space-y-2.5"
                  >
                    <p className="text-xs font-semibold text-rose-900 dark:text-rose-200">
                      Удалить навсегда все заказы в корзине ({trashedOrders.length})? Восстановить их после очистки будет невозможно.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={emptyTrashBusy}
                        onClick={() => void handleEmptyOrderTrash()}
                        className="min-h-[38px] px-3.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold whitespace-nowrap cursor-pointer"
                      >
                        {emptyTrashBusy ? 'Очистка...' : 'Подтвердить очистку'}
                      </button>
                      <button
                        type="button"
                        disabled={emptyTrashBusy}
                        onClick={() => setConfirmEmptyTrash(false)}
                        className="min-h-[38px] px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
                      >
                        Отмена
                      </button>
                    </div>
                  </div>
                )}

                {filteredTrashedOrders.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center space-y-1">
                    <Trash2 className="w-6 h-6 text-slate-400 mx-auto" aria-hidden="true" />
                    <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      {trashedOrders.length === 0
                        ? 'Корзина пуста.'
                        : 'В корзине по выбранному городу заказов нет.'}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Удалённые вручную или просроченные по таймеру заказы попадают сюда перед окончательным удалением.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredTrashedOrders.map((o) => {
                      const sender = masters.find((m) => m.id === o.senderMasterId);
                      const trashCountdown = getTrashedOrderCountdownLabel(o, settings);
                      const isBusy = orderTrashBusyId === o.id;
                      const isConfirmingPerm = confirmPermDeleteId === o.id;
                      return (
                        <div key={o.id} className="py-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3 text-sm">
                          <div className="min-w-0 space-y-1">
                            <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5">
                              <span className="font-mono-num font-bold text-slate-800 dark:text-slate-200">
                                {o.number}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span
                                className={`font-bold ${
                                  o.urgency === 'emergency'
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {o.urgency === 'emergency' ? 'Срочный' : 'Плановый'}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-semibold text-slate-700 dark:text-slate-300">
                                г. {normalizeCity(o.city)}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{o.source === 'master' ? `P2P (${sender?.fullName})` : 'Клиент'}</span>
                            </div>

                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {o.items.map((i) => i.title).join(', ')}
                            </div>

                            <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2">
                              <span className="tabular-nums">
                                Удалён{' '}
                                {o.deletedAt
                                  ? new Date(o.deletedAt).toLocaleDateString('ru-RU')
                                  : 'недавно'}
                              </span>
                              <span>
                                ·{' '}
                                {o.deletedReason === 'auto_expired'
                                  ? 'Истёк срок жизни'
                                  : 'Удалён админом'}
                              </span>
                              <span className="text-amber-700 dark:text-amber-400 font-semibold tabular-nums">
                                · {trashCountdown}
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-col items-start sm:items-end gap-2 shrink-0">
                            <span className="font-bold font-mono-num text-slate-900 dark:text-slate-100">
                              {formatRub(o.totalPrice)}
                            </span>
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={Boolean(orderTrashBusyId) || emptyTrashBusy}
                                aria-label={`Восстановить заказ ${o.number}`}
                                onClick={() => void handleRestoreOrderFromTrash(o.id, o.number)}
                                className="min-h-[38px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                              >
                                <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                <span>{isBusy ? 'Восстановление...' : 'Восстановить'}</span>
                              </button>

                              {isConfirmingPerm ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={Boolean(orderTrashBusyId) || emptyTrashBusy}
                                    onClick={() => void handlePermanentlyDeleteOrder(o.id, o.number)}
                                    className="min-h-[38px] px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold whitespace-nowrap cursor-pointer"
                                  >
                                    Точно удалить
                                  </button>
                                  <button
                                    type="button"
                                    disabled={Boolean(orderTrashBusyId) || emptyTrashBusy}
                                    onClick={() => setConfirmPermDeleteId(null)}
                                    className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap cursor-pointer"
                                  >
                                    Отмена
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  disabled={Boolean(orderTrashBusyId) || emptyTrashBusy}
                                  aria-label={`Удалить навсегда заказ ${o.number}`}
                                  onClick={() => setConfirmPermDeleteId(o.id)}
                                  className="min-h-[38px] px-2.5 rounded-lg border border-rose-300 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                  <span>Удалить навсегда</span>
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
              Журнал финансовых операций ({transactions.length})
            </h2>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {transactions.map((tx) => {
                const master = masters.find((m) => m.id === tx.masterId);
                return (
                  <div key={tx.id} className="py-3 flex items-start justify-between gap-3 text-sm">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        {master?.fullName ?? tx.masterId}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {tx.description}
                      </div>
                    </div>
                    <span className="font-bold font-mono-num text-slate-900 dark:text-slate-100 shrink-0">
                      {tx.type === 'invite_bonus' ? `+${tx.amount} б.` : formatRub(tx.amount)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: ADMIN ASSIGNMENT & PERMISSIONS */}
      {tab === 'admins' && (
        <div className="space-y-4">
          {!isSuperadmin && (
            <div className="rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
              <span>
                Уровень доступа «Модератор» позволяет просматривать список администраторов, но назначать новых и менять права может только Главный администратор.
              </span>
              {superadminMember && (
                <button
                  type="button"
                  onClick={() => setActiveAdminId(superadminMember.id)}
                  className="min-h-[38px] px-3 rounded-xl bg-amber-700 hover:bg-amber-800 text-white font-bold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Переключиться на {superadminMember.fullName}
                </button>
              )}
            </div>
          )}

          {adminFeedback && (
            <div
              role="status"
              className={`rounded-2xl border px-4 py-3 text-xs sm:text-sm font-semibold ${
                adminFeedback.type === 'ok'
                  ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/60 text-emerald-800 dark:text-emerald-300'
                  : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900/60 text-rose-800 dark:text-rose-300'
              }`}
            >
              {adminFeedback.text}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Assign New Admin Form */}
            <form
              onSubmit={handleAssignAdminSubmit}
              className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 h-fit"
            >
              <div className="flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-sky-700 dark:text-sky-400 shrink-0" aria-hidden="true" />
                <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
                  Назначить администратора
                </h2>
              </div>

              <div
                role="group"
                aria-label="Способ назначения администратора"
                className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              >
                <button
                  type="button"
                  onClick={() => setAssignSource('master')}
                  aria-pressed={assignSource === 'master'}
                  className={`min-h-[38px] px-2.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    assignSource === 'master'
                      ? 'bg-white dark:bg-slate-800 text-sky-800 dark:text-sky-300 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Из мастеров
                </button>
                <button
                  type="button"
                  onClick={() => setAssignSource('new')}
                  aria-pressed={assignSource === 'new'}
                  className={`min-h-[38px] px-2.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    assignSource === 'new'
                      ? 'bg-white dark:bg-slate-800 text-sky-800 dark:text-sky-300 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Новый человек
                </button>
              </div>

              {assignSource === 'master' ? (
                <div>
                  <label
                    htmlFor="assign-admin-master"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Выберите мастера биржи
                  </label>
                  {eligibleMastersForAdmin.length === 0 ? (
                    <p className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 text-xs text-slate-500 dark:text-slate-400">
                      Все зарегистрированные мастера уже назначены администраторами. Используйте вкладку «Новый человек».
                    </p>
                  ) : (
                    <select
                      id="assign-admin-master"
                      value={selectedMasterToPromote || eligibleMastersForAdmin[0]?.id || ''}
                      onChange={(e) => setSelectedMasterToPromote(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                    >
                      {eligibleMastersForAdmin.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.fullName} · г. {normalizeCity(m.city)} · {m.phone}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="new-admin-name"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                    >
                      ФИО администратора
                    </label>
                    <input
                      id="new-admin-name"
                      type="text"
                      value={newAdminName}
                      onChange={(e) => setNewAdminName(e.target.value)}
                      placeholder="Например, Павел Смирнов"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="new-admin-phone"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Телефон для связи и входа
                    </label>
                    <input
                      id="new-admin-phone"
                      type="tel"
                      value={newAdminPhone}
                      onChange={(e) => setNewAdminPhone(e.target.value)}
                      placeholder="+7 (920) 555-00-11"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="new-admin-email"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Email для входа в админку
                    </label>
                    <input
                      id="new-admin-email"
                      type="email"
                      value={newAdminEmail}
                      onChange={(e) => setNewAdminEmail(e.target.value)}
                      placeholder="admin@example.com"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="new-admin-city"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Город
                    </label>
                    <CitySelect
                      id="new-admin-city"
                      value={newAdminCity}
                      onChange={setNewAdminCity}
                    />
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="assign-admin-level"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Уровень прав доступа
                </label>
                <select
                  id="assign-admin-level"
                  value={newAdminLevel}
                  onChange={(e) => setNewAdminLevel(e.target.value as AdminAccessLevel)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-semibold text-slate-900 dark:text-slate-100"
                >
                  <option value="moderator">Модератор (чеки, долги, блокировки, заказы)</option>
                  <option value="superadmin">Главный администратор (полный доступ + тарифы + админы)</option>
                </select>
              </div>

              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                ФИО, телефон и email администратора обрабатываются исключительно для разграничения прав доступа по{' '}
                <button
                  type="button"
                  onClick={() => openPrivacyModal('policy')}
                  className="font-semibold text-sky-700 dark:text-sky-400 underline cursor-pointer"
                >
                  Политике 152-ФЗ
                </button>
                .
              </p>

              <button
                type="submit"
                disabled={
                  !isSuperadmin ||
                  adminAssignBusy ||
                  (assignSource === 'master' && eligibleMastersForAdmin.length === 0)
                }
                className={`w-full min-h-[46px] px-4 rounded-xl text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors ${
                  !isSuperadmin ||
                  adminAssignBusy ||
                  (assignSource === 'master' && eligibleMastersForAdmin.length === 0)
                    ? 'bg-slate-200 dark:bg-slate-800 text-slate-400 cursor-not-allowed'
                    : 'bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white cursor-pointer'
                }`}
              >
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                <span>
                  {adminAssignBusy
                    ? 'Назначение...'
                    : assignSource === 'master'
                    ? 'Назначить администратором'
                    : 'Добавить администратора'}
                </span>
              </button>
            </form>

            {/* Current Admins List */}
            <div className="lg:col-span-2 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
                  Действующие администраторы ({admins.length})
                </h2>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Главных админов: {admins.filter((a) => a.accessLevel === 'superadmin').length}
                </span>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {admins.map((adm) => {
                  const revokeGuard = canRevokeOrDowngradeAdmin(admins, adm.id, 'revoke');
                  const downgradeGuard = canRevokeOrDowngradeAdmin(admins, adm.id, 'downgrade');
                  const isCurrent = activeAdmin?.id === adm.id;
                  return (
                    <div
                      key={adm.id}
                      className="py-4 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                            {adm.fullName}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 text-xs font-bold ${
                              adm.accessLevel === 'superadmin'
                                ? 'text-indigo-700 dark:text-indigo-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {adm.accessLevel === 'superadmin' ? (
                              <>
                                <Crown className="w-3.5 h-3.5" aria-hidden="true" />
                                Главный админ
                              </>
                            ) : (
                              <>
                                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                                Модератор
                              </>
                            )}
                          </span>
                          {isCurrent && (
                            <span className="text-[11px] font-bold text-sky-700 dark:text-sky-400">
                              · Вы
                            </span>
                          )}
                        </div>

                        <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-semibold text-slate-700 dark:text-slate-300">
                            г. {normalizeCity(adm.city)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{adm.phone}</span>
                          {adm.email && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{adm.email}</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span>{adm.isMasterToo ? 'Мастер биржи' : 'Штатный администратор'}</span>
                        </div>

                        <div className="text-[11px] text-slate-400 dark:text-slate-500">
                          Назначен: {new Date(adm.assignedAt).toLocaleDateString('ru-RU')}
                          {adm.assignedByName ? ` · Назначил: ${adm.assignedByName}` : ''}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <select
                          aria-label={`Уровень доступа для ${adm.fullName}`}
                          value={adm.accessLevel}
                          disabled={!isSuperadmin || (!downgradeGuard.allowed && adm.accessLevel === 'superadmin')}
                          onChange={(e) =>
                            void handleChangeAdminLevel(adm.id, e.target.value as AdminAccessLevel)
                          }
                          className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold text-slate-800 dark:text-slate-100 disabled:opacity-60"
                        >
                          <option value="superadmin">Главный админ</option>
                          <option value="moderator">Модератор</option>
                        </select>

                        <button
                          type="button"
                          disabled={!isSuperadmin || !revokeGuard.allowed}
                          title={!revokeGuard.allowed ? revokeGuard.reason : 'Снять права администратора'}
                          onClick={() => void handleRevokeAdmin(adm.id, adm.fullName)}
                          className={`min-h-[40px] px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap ${
                            !isSuperadmin || !revokeGuard.allowed
                              ? 'bg-slate-100 dark:bg-slate-800 text-slate-400 cursor-not-allowed'
                              : 'border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer'
                          }`}
                        >
                          <UserMinus className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Снять права</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB: PAYOUTS QUEUE (P2P OFFSET) */}
      {tab === 'payouts' && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
                Очередь выплат реферерам (Взаимозачёт)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Текущий порог вывода: {formatRub(normalizeMinPayoutAmount(settings.min_payout_amount, DEFAULT_MIN_PAYOUT_AMOUNT))} · Всего заявок: {payoutRequests.length}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setTab('tariffs')}
              className="min-h-[40px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer self-start sm:self-auto"
            >
              Изменить минимальную сумму
            </button>
          </div>

          {payoutQueueFeedback && (
            <p
              role={payoutQueueFeedback.type === 'err' ? 'alert' : 'status'}
              className={`text-xs font-semibold ${
                payoutQueueFeedback.type === 'err'
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {payoutQueueFeedback.text}
            </p>
          )}

          {payoutRequests.length === 0 ? (
            <div className="p-8 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-center text-sm text-slate-500 dark:text-slate-400">
              Заявок на вывод бонусов пока нет.
            </div>
          ) : (
            <div className="space-y-3">
              {payoutRequests
                .slice()
                .sort((a, b) => {
                  const rank = (s: string) =>
                    s === 'awaiting_confirmation' ? 0 : s === 'waiting_master' ? 1 : 2;
                  const diff = rank(a.status) - rank(b.status);
                  if (diff !== 0) return diff;
                  return (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0);
                })
                .map((req) => (
                  <div
                    key={req.id}
                    className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-extrabold font-mono-num text-slate-900 dark:text-slate-100">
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
                      <div className="text-xs text-slate-700 dark:text-slate-300">
                        Реферер: <span className="font-semibold">{req.clientName || 'Без имени'}</span> · {req.clientPhone}
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-400">
                        Реквизиты СБП: <span className="font-semibold">{req.payout_bank}</span> · {req.payout_phone}
                      </div>
                      {req.assigned_master_name && (
                        <div className="text-xs text-slate-600 dark:text-slate-400">
                          Мастер-отправитель: <span className="font-semibold">{req.assigned_master_name}</span>
                        </div>
                      )}
                      {req.comment && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Комментарий: {req.comment}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {req.receipt_url && (
                        <button
                          type="button"
                          onClick={() => setPreviewPayoutReceipt(req)}
                          className="min-h-[42px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <ZoomIn className="w-4 h-4" aria-hidden="true" />
                          <span>Открыть чек</span>
                        </button>
                      )}
                      {req.status === 'awaiting_confirmation' && (
                        <button
                          type="button"
                          disabled={payoutActionBusyId === req.id}
                          onClick={async () => {
                            setPayoutQueueFeedback(null);
                            setPayoutActionBusyId(req.id);
                            try {
                              const res = await adminConfirmPayoutRequest(req.id);
                              if (!res.ok) {
                                setPayoutQueueFeedback({ type: 'err', text: res.error });
                                return;
                              }
                              setPayoutQueueFeedback({
                                type: 'ok',
                                text: `Взаимозачёт ${formatRub(req.amount)} подтверждён вручную.`,
                              });
                            } finally {
                              setPayoutActionBusyId(null);
                            }
                          }}
                          className="min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                        >
                          Подтвердить вручную
                        </button>
                      )}
                      {req.status === 'awaiting_confirmation' && (
                        <button
                          type="button"
                          disabled={payoutActionBusyId === req.id}
                          onClick={async () => {
                            setPayoutQueueFeedback(null);
                            setPayoutActionBusyId(req.id);
                            try {
                              const res = await adminRejectPayoutRequest(req.id);
                              if (!res.ok) {
                                setPayoutQueueFeedback({ type: 'err', text: res.error });
                                return;
                              }
                              setPayoutQueueFeedback({
                                type: 'ok',
                                text: `Заявка ${formatRub(req.amount)} возвращена в очередь ожидания мастера.`,
                              });
                            } finally {
                              setPayoutActionBusyId(null);
                            }
                          }}
                          className="min-h-[42px] px-4 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-bold cursor-pointer disabled:opacity-60"
                        >
                          Отклонить / Вернуть в очередь
                        </button>
                      )}
                    </div>
                  </div>
                ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 5: CHAT & MODERATION */}
      {tab === 'chat' && <ChatWorkspace mode="admin" />}

      {previewPayoutReceipt && previewPayoutReceipt.receipt_url && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          onClick={() => setPreviewPayoutReceipt(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
                Чек взаимозачёта на {formatRub(previewPayoutReceipt.amount)}
              </div>
              <button
                type="button"
                onClick={() => setPreviewPayoutReceipt(null)}
                className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <img
              src={previewPayoutReceipt.receipt_url}
              alt={`Чек перевода на ${formatRub(previewPayoutReceipt.amount)}`}
              className="w-full max-h-[70vh] object-contain rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
            />
          </div>
        </div>
      )}

      {/* Debt Adjustment Modal */}
      {adjustingMaster && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="adjust-debt-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-xl">
            <div className="flex items-center justify-between gap-4">
              <h2
                id="adjust-debt-title"
                className="text-base font-extrabold text-slate-900 dark:text-slate-100"
              >
                Корректировка долга
              </h2>
              <button
                type="button"
                onClick={() => setAdjustingMaster(null)}
                aria-label="Закрыть окно"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Мастер: <strong>{adjustingMaster.fullName}</strong>
            </p>

            <form onSubmit={handleSaveDebtAdjustment} className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="adjust-debt-amount"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Новая сумма долга (₽)
                </label>
                <input
                  id="adjust-debt-amount"
                  type="number"
                  min={0}
                  value={adjustDebtValue}
                  onChange={(e) => setAdjustDebtValue(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono-num text-base font-bold text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label
                  htmlFor="adjust-debt-reason"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Комментарий (необязательно)
                </label>
                <input
                  id="adjust-debt-reason"
                  type="text"
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  placeholder="Частичное погашение переводом"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              <button
                type="submit"
                className="w-full min-h-[46px] rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-sm font-bold cursor-pointer"
              >
                Сохранить сумму долга
              </button>
            </form>
          </div>
        </div>
      )}

      {/* XP Adjustment Modal */}
      {xpMaster && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="adjust-xp-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-xl">
            <div className="flex items-center justify-between gap-4">
              <h2
                id="adjust-xp-title"
                className="text-base font-extrabold text-slate-900 dark:text-slate-100 flex items-center gap-2"
              >
                <Award className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                <span>Начисление / списание баллов (XP)</span>
              </h2>
              <button
                type="button"
                onClick={() => setXpMaster(null)}
                aria-label="Закрыть окно"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Мастер: <strong>{xpMaster.fullName}</strong> · Сейчас:{' '}
              <strong className="font-mono-num">{getMasterXp(xpMaster)} XP</strong> (Лига «
              {getMasterLeague(getMasterXp(xpMaster)).name}»)
            </p>

            <form onSubmit={handleSaveXpAdjustment} className="mt-4 space-y-4">
              <div>
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                  Быстрый выбор изменения
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { delta: 5, reason: 'Бонус за реферала / передачу заказа', label: '+5 Реферал' },
                    { delta: 10, reason: 'Поощрение от администратора', label: '+10 Бонус' },
                    { delta: 15, reason: 'Месяц стабильной работы без споров', label: '+15 Стабильность' },
                    { delta: -10, reason: 'Отмена взятого заказа без уважительной причины', label: '-10 Отмена' },
                    { delta: -20, reason: 'Жалоба / низкая оценка клиента', label: '-20 Жалоба' },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setXpDelta(String(preset.delta));
                        setXpReason(preset.reason);
                        setXpErr('');
                      }}
                      className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold border cursor-pointer ${
                        preset.delta > 0
                          ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                          : 'border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-300'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="adjust-xp-delta"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Изменение баллов (можно отрицательное, например -20)
                </label>
                <input
                  id="adjust-xp-delta"
                  type="number"
                  value={xpDelta}
                  onChange={(e) => {
                    setXpDelta(e.target.value);
                    setXpErr('');
                  }}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono-num text-base font-bold text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label
                  htmlFor="adjust-xp-reason"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Причина (отразится в истории баллов мастера)
                </label>
                <input
                  id="adjust-xp-reason"
                  type="text"
                  value={xpReason}
                  onChange={(e) => setXpReason(e.target.value)}
                  placeholder="Например: Поощрение за качественный выезд"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              {xpErr && (
                <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {xpErr}
                </p>
              )}
              <button
                type="submit"
                disabled={xpBusy}
                className="w-full min-h-[46px] rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold cursor-pointer disabled:opacity-60"
              >
                {xpBusy ? 'Сохраняем...' : 'Применить изменение баллов'}
              </button>
            </form>
          </div>
        </div>
      )}
      {/* Receipt Preview / Zoom Modal */}
      {previewReceipt && (() => {
        const sender = masters.find((m) => m.id === previewReceipt.masterId);
        const creditor = previewReceipt.creditorMasterId
          ? masters.find((m) => m.id === previewReceipt.creditorMasterId)
          : undefined;
        return (
          <ReceiptPreviewModal
            receipt={previewReceipt}
            senderName={sender?.fullName ?? previewReceipt.masterId}
            creditorName={creditor?.fullName}
            approving={approvingReceiptId === previewReceipt.id}
            onClose={() => setPreviewReceipt(null)}
            onApprove={async () => {
              const targetId = previewReceipt.id;
              setApprovingReceiptId(targetId);
              try {
                await approvePaymentReceipt(targetId);
                setPreviewReceipt(null);
              } finally {
                setApprovingReceiptId(null);
              }
            }}
          />
        );
      })()}
    </section>
  );
};
