import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  INITIAL_INTEGRATIONS,
  INITIAL_MASTERS,
  INITIAL_NOTIFICATIONS,
  INITIAL_ORDERS,
  INITIAL_PRICE_LIST,
  INITIAL_RECEIPTS,
  INITIAL_SETTINGS,
  INITIAL_TRANSACTIONS,
} from '../data/seedData';
import {
  exchangeRepository,
  localRepository,
  type CreateOrderInput,
} from '../services/exchangeRepository';
import type {
  AppNotification,
  GlobalSettings,
  Master,
  MasterIntegration,
  Order,
  OrderStatus,
  PaymentReceiptSubmission,
  PriceItem,
  Transaction,
  UserRole,
} from '../types/domain';
import {
  applyAutomaticDebtBlocks,
  normalizeTelegramUsername,
  type InviteRegistrationInput,
} from '../utils/exchangeLogic';

interface AppState {
  isLoading: boolean;
  role: UserRole;
  theme: 'light' | 'dark';
  clientPhone: string;
  activeMasterId: string;
  settings: GlobalSettings;
  priceList: PriceItem[];
  masters: Master[];
  orders: Order[];
  transactions: Transaction[];
  paymentReceipts: PaymentReceiptSubmission[];
  notifications: AppNotification[];
  integrations: MasterIntegration[];
}

interface AppContextValue {
  isLoading: boolean;
  backendMode: 'supabase' | 'local';
  role: UserRole;
  setRole: (role: UserRole) => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  clientPhone: string;
  setClientPhone: (phone: string) => void;
  signInClientByPhone: (phone: string) => Promise<{ ok: true; requiresOtp: boolean } | { ok: false; error: string }>;
  verifyClientOtp: (phone: string, token: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  activeMasterId: string;
  setActiveMasterId: (id: string) => void;
  activeMaster: Master | undefined;
  settings: GlobalSettings;
  updateSettings: (next: Partial<GlobalSettings>) => Promise<void>;
  priceList: PriceItem[];
  addPriceItem: (item: Omit<PriceItem, 'id'>) => Promise<void>;
  updatePriceItem: (id: string, patch: Partial<PriceItem>) => Promise<void>;
  deletePriceItem: (id: string) => Promise<void>;
  masters: Master[];
  registerMaster: (input: InviteRegistrationInput) => Promise<{ ok: true; master: Master } | { ok: false; error: string }>;
  toggleMasterBlock: (masterId: string) => Promise<void>;
  clearMasterReviewFlag: (masterId: string) => Promise<void>;
  clearMasterDebt: (masterId: string) => Promise<void>;
  setMasterDebt: (masterId: string, newDebt: number, reason?: string) => Promise<void>;
  orders: Order[];
  createOrder: (input: CreateOrderInput) => Promise<Order>;
  claimOrder: (orderId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  advanceOrderStatus: (orderId: string, nextStatus: Exclude<OrderStatus, 'searching' | 'completed'>) => Promise<void>;
  uploadJobPhoto: (orderId: string, fileOrDataUrl: File | string) => Promise<string>;
  attachOrderAfterPhoto: (orderId: string, afterPhotoUrl: string) => void;
  completeOrder: (
    orderId: string,
    opts?: { finalTotal?: number; enteredPin?: string; afterPhotoUrl?: string }
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  cancelOrderByMaster: (
    orderId: string,
    reason: string
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  confirmClientCancellation: (orderId: string, confirmed: boolean) => Promise<void>;
  rateOrder: (orderId: string, rating: number, review?: string) => Promise<void>;
  transactions: Transaction[];
  paymentReceipts: PaymentReceiptSubmission[];
  submitPaymentReceipt: (
    masterId: string,
    amount: number,
    fileOrDataUrl: File | string,
    comment?: string
  ) => Promise<void>;
  approvePaymentReceipt: (receiptId: string) => Promise<void>;
  bindMasterTelegram: (
    masterId: string,
    chatId: string,
    username: string | undefined,
    enabled: boolean
  ) => Promise<void>;
  notifications: AppNotification[];
  markNotificationsRead: () => Promise<void>;
  integrations: MasterIntegration[];
  saveMasterAvitoIntegration: (
    integration: Omit<MasterIntegration, 'updatedAt'>
  ) => Promise<MasterIntegration>;
  disconnectMasterAvito: (masterId: string) => Promise<void>;
  resetDemoData: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<AppState>({
    isLoading: true,
    role: 'master',
    theme: 'light',
    clientPhone: '+7 (910) 451-22-18',
    activeMasterId: 'm-1',
    settings: INITIAL_SETTINGS,
    priceList: INITIAL_PRICE_LIST,
    masters: INITIAL_MASTERS,
    orders: INITIAL_ORDERS,
    transactions: INITIAL_TRANSACTIONS,
    paymentReceipts: INITIAL_RECEIPTS,
    notifications: INITIAL_NOTIFICATIONS,
    integrations: INITIAL_INTEGRATIONS,
  });

  const hydrate = useCallback(async () => {
    try {
      const snapshot = await exchangeRepository.loadAll();
      setState((prev) => ({
        ...prev,
        ...snapshot,
        isLoading: false,
      }));
    } catch {
      setState((prev) => ({ ...prev, isLoading: false }));
    }
  }, []);

  useEffect(() => {
    hydrate();
    const unsubscribe = exchangeRepository.subscribeRealtime(() => {
      hydrate();
    });
    return unsubscribe;
  }, [hydrate]);

  useEffect(() => {
    const root = document.documentElement;
    if (state.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [state.theme]);

  useEffect(() => {
    if (state.isLoading) return;
    exchangeRepository.savePreferences({
      role: state.role,
      theme: state.theme,
      clientPhone: state.clientPhone,
      activeMasterId: state.activeMasterId,
    });
    if (exchangeRepository.mode === 'local') {
      localRepository.persistSnapshot({
        role: state.role,
        theme: state.theme,
        clientPhone: state.clientPhone,
        activeMasterId: state.activeMasterId,
        settings: state.settings,
        priceList: state.priceList,
        masters: state.masters,
        orders: state.orders,
        transactions: state.transactions,
        paymentReceipts: state.paymentReceipts,
        notifications: state.notifications,
        integrations: state.integrations,
      });
    }
  }, [state]);

  const activeMaster = state.masters.find((m) => m.id === state.activeMasterId) ?? state.masters[0];

  const setRole = (role: UserRole) => setState((prev) => ({ ...prev, role }));

  const toggleTheme = () =>
    setState((prev) => ({ ...prev, theme: prev.theme === 'light' ? 'dark' : 'light' }));

  const setClientPhone = (clientPhone: string) =>
    setState((prev) => ({ ...prev, clientPhone }));

  const signInClientByPhone = async (phone: string) => {
    const res = await exchangeRepository.signInClientByPhone(phone);
    if (res.ok && !res.requiresOtp) {
      setState((prev) => ({ ...prev, clientPhone: phone.trim() }));
    }
    return res;
  };

  const verifyClientOtp = async (phone: string, token: string) => {
    const res = await exchangeRepository.verifyClientOtp(phone, token);
    if (res.ok) {
      setState((prev) => ({ ...prev, clientPhone: phone.trim() }));
      await hydrate();
    }
    return res;
  };

  const setActiveMasterId = (activeMasterId: string) =>
    setState((prev) => ({ ...prev, activeMasterId }));

  const updateSettings = async (next: Partial<GlobalSettings>) => {
    const updated = await exchangeRepository.updateSettings(next, state.settings);
    setState((prev) => ({
      ...prev,
      settings: updated,
      masters: applyAutomaticDebtBlocks(prev.masters, updated),
    }));
  };

  const addPriceItem = async (item: Omit<PriceItem, 'id'>) => {
    const created = await exchangeRepository.addPriceItem(item);
    setState((prev) => ({ ...prev, priceList: [...prev.priceList, created] }));
  };

  const updatePriceItem = async (id: string, patch: Partial<PriceItem>) => {
    await exchangeRepository.updatePriceItem(id, patch);
    setState((prev) => ({
      ...prev,
      priceList: prev.priceList.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));
  };

  const deletePriceItem = async (id: string) => {
    await exchangeRepository.deletePriceItem(id);
    setState((prev) => ({
      ...prev,
      priceList: prev.priceList.filter((p) => p.id !== id),
    }));
  };

  const registerMaster = async (
    input: InviteRegistrationInput
  ): Promise<{ ok: true; master: Master } | { ok: false; error: string }> => {
    const result = await exchangeRepository.registerMaster(state.masters, input);
    if (!result.ok) {
      return result;
    }
    setState((prev) => ({
      ...prev,
      masters: result.updatedMasters,
      activeMasterId: result.master.id,
      transactions:
        exchangeRepository.mode === 'supabase'
          ? result.newTransactions
          : [...result.newTransactions, ...prev.transactions],
    }));
    return { ok: true, master: result.master };
  };

  const toggleMasterBlock = async (masterId: string) => {
    const target = state.masters.find((m) => m.id === masterId);
    if (!target) return;
    const nextBlocked = !target.isBlocked;
    await exchangeRepository.toggleMasterBlock(masterId, nextBlocked);
    setState((prev) => ({
      ...prev,
      masters: prev.masters.map((m) =>
        m.id === masterId ? { ...m, isBlocked: nextBlocked } : m
      ),
    }));
  };

  const clearMasterReviewFlag = async (masterId: string) => {
    await exchangeRepository.clearMasterReviewFlag(masterId);
    setState((prev) => ({
      ...prev,
      masters: prev.masters.map((m) =>
        m.id === masterId ? { ...m, needsAdminReview: false, unconfirmedCancellations: 0 } : m
      ),
    }));
  };

  const clearMasterDebt = async (masterId: string) => {
    const target = state.masters.find((m) => m.id === masterId);
    if (!target) return;
    const { updatedMaster, transaction } = await exchangeRepository.clearMasterDebt(target);
    setState((prev) => ({
      ...prev,
      masters: prev.masters.map((m) => (m.id === masterId ? updatedMaster : m)),
      transactions: transaction ? [transaction, ...prev.transactions] : prev.transactions,
      paymentReceipts: prev.paymentReceipts.map((r) =>
        r.masterId === masterId && r.status === 'pending'
          ? { ...r, status: 'approved', reviewedAt: new Date().toISOString() }
          : r
      ),
    }));
  };

  const setMasterDebt = async (masterId: string, newDebt: number, reason?: string) => {
    const target = state.masters.find((m) => m.id === masterId);
    if (!target) return;
    const { updatedMaster, transaction } = await exchangeRepository.setMasterDebt(
      target,
      newDebt,
      reason
    );
    setState((prev) => ({
      ...prev,
      masters: applyAutomaticDebtBlocks(
        prev.masters.map((m) => (m.id === masterId ? updatedMaster : m)),
        prev.settings
      ),
      transactions: transaction ? [transaction, ...prev.transactions] : prev.transactions,
    }));
  };

  const createOrder = async (input: CreateOrderInput): Promise<Order> => {
    const created = await exchangeRepository.createOrder(input);
    setState((prev) => ({ ...prev, orders: [created, ...prev.orders] }));
    return created;
  };

  const claimOrder = async (
    orderId: string
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    const order = state.orders.find((o) => o.id === orderId);
    if (!order) return { ok: false, error: 'Заказ не найден' };
    const result = await exchangeRepository.acceptOrder(
      orderId,
      activeMaster,
      order,
      state.settings
    );
    if (!result.ok) {
      return result;
    }
    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) => (o.id === orderId ? result.updatedOrder : o)),
    }));
    return { ok: true };
  };

  const advanceOrderStatus = async (
    orderId: string,
    nextStatus: Exclude<OrderStatus, 'searching' | 'completed'>
  ) => {
    await exchangeRepository.advanceOrderStatus(orderId, nextStatus);
    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) => (o.id === orderId ? { ...o, status: nextStatus } : o)),
    }));
  };

  const uploadJobPhoto = async (orderId: string, fileOrDataUrl: File | string) => {
    return exchangeRepository.uploadJobPhoto(orderId, fileOrDataUrl);
  };

  const attachOrderAfterPhoto = (orderId: string, afterPhotoUrl: string) => {
    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) => (o.id === orderId ? { ...o, afterPhotoUrl } : o)),
    }));
  };

  const completeOrder = async (
    orderId: string,
    opts?: { finalTotal?: number; enteredPin?: string; afterPhotoUrl?: string }
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    const target = state.orders.find((o) => o.id === orderId);
    if (!target || target.status === 'completed') {
      return { ok: false, error: 'Заказ не найден или уже завершён' };
    }
    const res = await exchangeRepository.completeOrder({
      order: target,
      masters: state.masters,
      settings: state.settings,
      finalTotal: opts?.finalTotal,
      enteredPin: opts?.enteredPin,
      afterPhotoUrl: opts?.afterPhotoUrl,
    });
    if (!res.ok) {
      return res;
    }
    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) => (o.id === orderId ? res.updatedOrder : o)),
      masters: res.updatedMasters,
      transactions:
        exchangeRepository.mode === 'supabase'
          ? res.newTransactions
          : [...res.newTransactions, ...prev.transactions],
    }));
    return { ok: true };
  };

  const cancelOrderByMaster = async (
    orderId: string,
    reason: string
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    const target = state.orders.find((o) => o.id === orderId);
    if (!target || !activeMaster) return { ok: false, error: 'Заказ или мастер не найден' };
    const res = await exchangeRepository.cancelOrderByMaster(target, activeMaster, reason);
    if (!res.ok) return res;
    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) => (o.id === orderId ? res.updatedOrder : o)),
      notifications:
        exchangeRepository.mode === 'supabase'
          ? res.newNotifications
          : [...res.newNotifications, ...prev.notifications],
    }));
    return { ok: true };
  };

  const confirmClientCancellation = async (orderId: string, confirmed: boolean) => {
    const target = state.orders.find((o) => o.id === orderId);
    if (!target) return;
    const res = await exchangeRepository.confirmClientCancellation(
      target,
      state.masters,
      confirmed
    );
    const adminAlert: AppNotification | null =
      !confirmed
        ? {
            id: `notif-${Date.now()}-disp`,
            targetRole: 'admin',
            targetMasterId: target.cancelledByMasterId,
            orderId: target.id,
            title: res.flaggedForAdminReview
              ? `Проверка мастера после 2 спорных отмен`
              : `Клиент оспорил отмену заказа ${target.number}`,
            message: `Клиент указал, что мастер ${target.cancelledByMasterName ?? ''} приезжал на объект по заказу ${target.number}.`,
            isRead: false,
            createdAt: new Date().toISOString(),
          }
        : null;

    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) => (o.id === orderId ? res.updatedOrder : o)),
      masters: res.updatedMasters,
      notifications: adminAlert ? [adminAlert, ...prev.notifications] : prev.notifications,
    }));
  };

  const rateOrder = async (orderId: string, rating: number, review?: string) => {
    const order = state.orders.find((o) => o.id === orderId);
    if (!order || order.clientRating !== undefined) return;
    await exchangeRepository.rateOrder(orderId, rating, review);
    const masterId = order.assignedMasterId;
    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId ? { ...o, clientRating: rating, clientReview: review?.trim() } : o
      ),
      masters: prev.masters.map((m) => {
        if (m.id !== masterId) return m;
        const totalScore = m.rating * m.reviewsCount + rating;
        const nextCount = m.reviewsCount + 1;
        const nextRating = Number((totalScore / nextCount).toFixed(1));
        return {
          ...m,
          rating: nextRating,
          reviewsCount: nextCount,
          ratingScore: m.ratingScore + (rating >= 5 ? 3 : rating >= 4 ? 1 : -2),
        };
      }),
    }));
  };

  const submitPaymentReceipt = async (
    masterId: string,
    amount: number,
    fileOrDataUrl: File | string,
    comment?: string
  ) => {
    const target = state.masters.find((m) => m.id === masterId);
    if (!target) return;
    const { receipt, notification } = await exchangeRepository.submitPaymentReceipt(
      target,
      amount,
      fileOrDataUrl,
      comment
    );
    setState((prev) => ({
      ...prev,
      paymentReceipts: [receipt, ...prev.paymentReceipts],
      notifications: [notification, ...prev.notifications],
    }));
  };

  const approvePaymentReceipt = async (receiptId: string) => {
    const receipt = state.paymentReceipts.find((r) => r.id === receiptId);
    if (!receipt) return;
    const master = state.masters.find((m) => m.id === receipt.masterId);
    if (!master) return;
    const { updatedMaster, transaction } = await exchangeRepository.approvePaymentReceipt(
      receiptId,
      master
    );
    setState((prev) => ({
      ...prev,
      masters: prev.masters.map((m) => (m.id === master.id ? updatedMaster : m)),
      transactions: transaction ? [transaction, ...prev.transactions] : prev.transactions,
      paymentReceipts: prev.paymentReceipts.map((r) =>
        r.id === receiptId ? { ...r, status: 'approved', reviewedAt: new Date().toISOString() } : r
      ),
    }));
  };

  const bindMasterTelegram = async (
    masterId: string,
    chatId: string,
    username: string | undefined,
    enabled: boolean
  ) => {
    const cleanChatId = chatId.trim();
    const cleanUsername = normalizeTelegramUsername(username);
    await exchangeRepository.bindMasterTelegram(masterId, cleanChatId, cleanUsername, enabled);
    setState((prev) => ({
      ...prev,
      masters: prev.masters.map((m) =>
        m.id === masterId
          ? {
              ...m,
              telegramChatId: cleanChatId || undefined,
              telegramUsername: cleanUsername,
              telegramNotificationsEnabled: Boolean(enabled && cleanChatId),
            }
          : m
      ),
    }));
  };

  const markNotificationsRead = async () => {
    await exchangeRepository.markNotificationsRead();
    setState((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) => ({ ...n, isRead: true })),
    }));
  };

  const saveMasterAvitoIntegration = async (
    integration: Omit<MasterIntegration, 'updatedAt'>
  ): Promise<MasterIntegration> => {
    const saved = await exchangeRepository.upsertMasterIntegration(integration);
    setState((prev) => {
      const exists = prev.integrations.some((i) => i.masterId === saved.masterId);
      return {
        ...prev,
        integrations: exists
          ? prev.integrations.map((i) => (i.masterId === saved.masterId ? saved : i))
          : [...prev.integrations, saved],
      };
    });
    return saved;
  };

  const disconnectMasterAvito = async (masterId: string) => {
    await exchangeRepository.disconnectMasterAvito(masterId);
    setState((prev) => ({
      ...prev,
      integrations: prev.integrations.map((i) =>
        i.masterId === masterId
          ? { ...i, isActive: false, mode: 'off', updatedAt: new Date().toISOString() }
          : i
      ),
    }));
  };

  const resetDemoData = async () => {
    const fresh = await exchangeRepository.resetDemoData();
    setState((prev) => ({ ...prev, ...fresh, isLoading: false }));
  };

  return (
    <AppContext.Provider
      value={{
        isLoading: state.isLoading,
        backendMode: exchangeRepository.mode,
        role: state.role,
        setRole,
        theme: state.theme,
        toggleTheme,
        clientPhone: state.clientPhone,
        setClientPhone,
        signInClientByPhone,
        verifyClientOtp,
        activeMasterId: activeMaster?.id ?? 'm-1',
        setActiveMasterId,
        activeMaster,
        settings: state.settings,
        updateSettings,
        priceList: state.priceList,
        addPriceItem,
        updatePriceItem,
        deletePriceItem,
        masters: state.masters,
        registerMaster,
        toggleMasterBlock,
        clearMasterReviewFlag,
        clearMasterDebt,
        setMasterDebt,
        orders: state.orders,
        createOrder,
        claimOrder,
        advanceOrderStatus,
        uploadJobPhoto,
        attachOrderAfterPhoto,
        completeOrder,
        cancelOrderByMaster,
        confirmClientCancellation,
        rateOrder,
        transactions: state.transactions,
        paymentReceipts: state.paymentReceipts,
        submitPaymentReceipt,
        approvePaymentReceipt,
        bindMasterTelegram,
        notifications: state.notifications,
        markNotificationsRead,
        integrations: state.integrations,
        saveMasterAvitoIntegration,
        disconnectMasterAvito,
        resetDemoData,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
