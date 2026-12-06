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
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type {
  AppNotification,
  AvitoIntegrationMode,
  GlobalSettings,
  LeadChannel,
  Master,
  MasterIntegration,
  Order,
  OrderStatus,
  OrderUrgency,
  OrderWorkItem,
  PaymentReceiptSubmission,
  PriceItem,
  ServiceCategory,
  Transaction,
  UserRole,
} from '../types/domain';
import {
  adjustMasterDebt,
  applyAutomaticDebtBlocks,
  calculateOrderTotal,
  cancelOrderByMasterLogic,
  canMasterClaimOrder,
  completeOrderAccounting,
  formatFullAddress,
  generateCompletionPin,
  maskAddressForExchange,
  normalizeTelegramUsername,
  registerMasterWithOptionalInvite,
  resolveClientCancellationConfirmation,
  validateOrderCompletionInput,
  type InviteRegistrationInput,
} from '../utils/exchangeLogic';

export interface CreateOrderInput {
  source: 'client' | 'master';
  leadChannel?: LeadChannel;
  avitoChatId?: string;
  senderMasterId?: string;
  clientPhone: string;
  clientName?: string;
  district: string;
  street: string;
  apartment: string;
  urgency: OrderUrgency;
  items: OrderWorkItem[];
  description: string;
  photoUrl?: string;
}

export interface PersistedSnapshot {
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

export interface CompleteOrderParams {
  order: Order;
  masters: Master[];
  settings: GlobalSettings;
  finalTotal?: number;
  enteredPin?: string;
  afterPhotoUrl?: string;
}

export interface ExchangeRepository {
  readonly mode: 'supabase' | 'local';
  loadAll(): Promise<PersistedSnapshot>;
  signInClientByPhone(phone: string): Promise<{ ok: true; requiresOtp: boolean } | { ok: false; error: string }>;
  verifyClientOtp(phone: string, token: string): Promise<{ ok: true } | { ok: false; error: string }>;
  savePreferences(prefs: { role: UserRole; theme: 'light' | 'dark'; clientPhone: string; activeMasterId: string }): void;
  updateSettings(next: Partial<GlobalSettings>, current: GlobalSettings): Promise<GlobalSettings>;
  addPriceItem(item: Omit<PriceItem, 'id'>): Promise<PriceItem>;
  updatePriceItem(id: string, patch: Partial<PriceItem>): Promise<void>;
  deletePriceItem(id: string): Promise<void>;
  registerMaster(
    masters: Master[],
    input: InviteRegistrationInput
  ): Promise<{ ok: true; master: Master; updatedMasters: Master[]; newTransactions: Transaction[] } | { ok: false; error: string }>;
  createOrder(input: CreateOrderInput, clientId?: string): Promise<Order>;
  acceptOrder(
    orderId: string,
    master: Master | undefined,
    order: Order,
    settings: GlobalSettings
  ): Promise<{ ok: true; updatedOrder: Order } | { ok: false; error: string }>;
  advanceOrderStatus(orderId: string, nextStatus: Exclude<OrderStatus, 'searching' | 'completed'>): Promise<void>;
  uploadJobPhoto(orderId: string, fileOrDataUrl: File | string): Promise<string>;
  completeOrder(
    params: CompleteOrderParams
  ): Promise<
    | { ok: true; updatedOrder: Order; updatedMasters: Master[]; newTransactions: Transaction[] }
    | { ok: false; error: string }
  >;
  cancelOrderByMaster(
    order: Order,
    master: Master,
    reason: string
  ): Promise<{ ok: true; updatedOrder: Order; newNotifications: AppNotification[] } | { ok: false; error: string }>;
  confirmClientCancellation(
    order: Order,
    masters: Master[],
    confirmed: boolean
  ): Promise<{ updatedOrder: Order; updatedMasters: Master[]; flaggedForAdminReview: boolean }>;
  rateOrder(orderId: string, rating: number, review?: string): Promise<void>;
  toggleMasterBlock(masterId: string, nextBlocked: boolean): Promise<void>;
  clearMasterReviewFlag(masterId: string): Promise<void>;
  clearMasterDebt(master: Master): Promise<{ updatedMaster: Master; transaction: Transaction | null }>;
  setMasterDebt(master: Master, newDebt: number, reason?: string): Promise<{ updatedMaster: Master; transaction: Transaction | null }>;
  submitPaymentReceipt(
    master: Master,
    amount: number,
    fileOrDataUrl: File | string,
    comment?: string
  ): Promise<{ receipt: PaymentReceiptSubmission; notification: AppNotification }>;
  approvePaymentReceipt(
    receiptId: string,
    master: Master
  ): Promise<{ updatedMaster: Master; transaction: Transaction | null }>;
  bindMasterTelegram(
    masterId: string,
    chatId: string,
    username: string | undefined,
    enabled: boolean
  ): Promise<void>;
  upsertMasterIntegration(
    integration: Omit<MasterIntegration, 'updatedAt'>
  ): Promise<MasterIntegration>;
  disconnectMasterAvito(masterId: string): Promise<void>;
  markNotificationsRead(): Promise<void>;
  resetDemoData(): Promise<PersistedSnapshot>;
  subscribeRealtime(onChange: () => void): () => void;
}

const STORAGE_KEY = 'santehbirzha_state_v4';

function mapDbStatusToUi(status: string, workStage?: string | null): OrderStatus {
  if (status === 'new') return 'searching';
  if (status === 'completed' || status === 'cancelled') return 'completed';
  if (workStage === 'en_route') return 'en_route';
  if (workStage === 'on_site' || status === 'in_progress') return 'on_site';
  return 'assigned';
}

function splitDistrictStreet(districtStreet: string): { district: string; street: string } {
  const idx = districtStreet.indexOf(',');
  if (idx === -1) return { district: districtStreet, street: '' };
  return {
    district: districtStreet.slice(0, idx).trim(),
    street: districtStreet.slice(idx + 1).trim(),
  };
}

function parseFullAddressPhone(fullAddressPhone: string | null | undefined): {
  apartment: string;
  phone: string;
} {
  if (!fullAddressPhone) return { apartment: '', phone: '' };
  const parts = fullAddressPhone.split('|').map((s) => s.trim());
  const addrPart = parts[0] ?? '';
  const phone = parts[1] ?? '';
  const aptMatch = addrPart.match(/кв\.\/оф\.\s*([^,]+)$/i);
  return {
    apartment: aptMatch ? aptMatch[1].trim() : '',
    phone,
  };
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Не удалось прочитать файл'));
    };
    reader.onerror = () => reject(new Error('Ошибка чтения файла'));
    reader.readAsDataURL(file);
  });
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data = (await resp.json().catch(() => ({}))) as T & { error?: string };
  if (!resp.ok) {
    throw new Error(data?.error || `Ошибка сервера (${resp.status})`);
  }
  return data;
}

// ----------------------------------------------------------------------------
// 0. SERVER-PROXIED SUPABASE REPOSITORY (/api/db/* with SUPABASE_SERVICE_ROLE_KEY)
// ----------------------------------------------------------------------------
class ServerSupabaseRepository implements ExchangeRepository {
  readonly mode = 'supabase' as const;

  private getPrefs() {
    try {
      const raw = window.localStorage.getItem('santehbirzha_prefs_v3');
      if (raw) return JSON.parse(raw) as Partial<PersistedSnapshot>;
    } catch {
      // ignore
    }
    return {};
  }

  savePreferences(prefs: { role: UserRole; theme: 'light' | 'dark'; clientPhone: string; activeMasterId: string }): void {
    try {
      window.localStorage.setItem('santehbirzha_prefs_v3', JSON.stringify(prefs));
    } catch {
      // ignore
    }
  }

  async loadAll(): Promise<PersistedSnapshot> {
    const resp = await fetch('/api/db/bootstrap', { cache: 'no-store' });
    const contentType = resp.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new Error('Server API unavailable');
    }
    const payload = (await resp.json()) as {
      configured?: boolean;
      error?: string;
      snapshot?: Omit<PersistedSnapshot, 'role' | 'theme' | 'clientPhone' | 'activeMasterId'>;
    };
    if (!resp.ok || !payload.configured || !payload.snapshot) {
      throw new Error(payload.error || 'Server Supabase not configured');
    }

    const prefs = this.getPrefs();
    const masters = payload.snapshot.masters;
    const savedMasterValid = Boolean(
      prefs.activeMasterId && masters.some((m) => m.id === prefs.activeMasterId)
    );

    return {
      role: prefs.role ?? 'master',
      theme: prefs.theme ?? 'light',
      clientPhone: prefs.clientPhone ?? '+7 (910) 451-22-18',
      activeMasterId: savedMasterValid ? (prefs.activeMasterId as string) : masters[0]?.id ?? 'm-1',
      settings: payload.snapshot.settings,
      priceList: payload.snapshot.priceList.length > 0 ? payload.snapshot.priceList : INITIAL_PRICE_LIST,
      masters,
      orders: payload.snapshot.orders,
      transactions: payload.snapshot.transactions,
      paymentReceipts: payload.snapshot.paymentReceipts,
      notifications: payload.snapshot.notifications,
      integrations: payload.snapshot.integrations,
    };
  }

  async signInClientByPhone(phone: string) {
    if (phone.replace(/\D/g, '').length < 10) {
      return { ok: false as const, error: 'Укажите корректный номер телефона (минимум 10 цифр)' };
    }
    return { ok: true as const, requiresOtp: false };
  }

  async verifyClientOtp() {
    return { ok: true as const };
  }

  async updateSettings(next: Partial<GlobalSettings>): Promise<GlobalSettings> {
    const data = await apiJson<{ settings: GlobalSettings }>('/api/db/settings', {
      method: 'PATCH',
      body: JSON.stringify(next),
    });
    return data.settings;
  }

  async addPriceItem(item: Omit<PriceItem, 'id'>): Promise<PriceItem> {
    const data = await apiJson<{ item: PriceItem }>('/api/db/price-list', {
      method: 'POST',
      body: JSON.stringify(item),
    });
    return data.item;
  }

  async updatePriceItem(id: string, patch: Partial<PriceItem>): Promise<void> {
    await apiJson(`/api/db/price-list/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  }

  async deletePriceItem(id: string): Promise<void> {
    await apiJson(`/api/db/price-list/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  async registerMaster(_masters: Master[], input: InviteRegistrationInput) {
    try {
      const data = await apiJson<{ master: Master }>('/api/db/masters/register', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      const fresh = await this.loadAll();
      const created = fresh.masters.find((m) => m.id === data.master.id) ?? data.master;
      return {
        ok: true as const,
        master: created,
        updatedMasters: fresh.masters,
        newTransactions: fresh.transactions,
      };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : 'Ошибка регистрации мастера',
      };
    }
  }

  async uploadJobPhoto(orderId: string, fileOrDataUrl: File | string): Promise<string> {
    if (typeof fileOrDataUrl === 'string') return fileOrDataUrl;
    const dataUrl = await fileToDataUrl(fileOrDataUrl);
    try {
      const ext = fileOrDataUrl.name.split('.').pop()?.toLowerCase() || 'jpg';
      const res = await apiJson<{ url: string }>('/api/db/upload-photo', {
        method: 'POST',
        body: JSON.stringify({
          bucket: 'order-photos',
          objectPath: `${orderId}/after-${Date.now()}.${ext}`,
          dataUrl,
        }),
      });
      return res.url || dataUrl;
    } catch {
      return dataUrl;
    }
  }

  async createOrder(input: CreateOrderInput): Promise<Order> {
    const data = await apiJson<{ order: Order }>('/api/db/orders', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data.order;
  }

  async acceptOrder(orderId: string, master: Master | undefined, order: Order, settings: GlobalSettings) {
    if (!master) {
      return { ok: false as const, error: 'Авторизуйтесь как мастер' };
    }
    const localCheck = canMasterClaimOrder(master, order, settings);
    if (!localCheck.allowed) {
      return { ok: false as const, error: localCheck.reason || 'Невозможно забрать заказ' };
    }
    try {
      const data = await apiJson<{ order: Order }>(`/api/db/orders/${encodeURIComponent(orderId)}/accept`, {
        method: 'POST',
        body: JSON.stringify({ masterId: master.id }),
      });
      return {
        ok: true as const,
        updatedOrder: data.order,
      };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : 'Не удалось забрать заказ',
      };
    }
  }

  async advanceOrderStatus(
    orderId: string,
    nextStatus: Exclude<OrderStatus, 'searching' | 'completed'>
  ): Promise<void> {
    await apiJson(`/api/db/orders/${encodeURIComponent(orderId)}/stage`, {
      method: 'POST',
      body: JSON.stringify({ nextStatus }),
    });
  }

  async completeOrder({ order, finalTotal, enteredPin, afterPhotoUrl }: CompleteOrderParams) {
    const check = validateOrderCompletionInput(order, {
      finalTotal,
      enteredPin,
      afterPhotoUrl: afterPhotoUrl ?? order.afterPhotoUrl,
    });
    if (!check.ok) {
      return check;
    }
    try {
      const data = await apiJson<{ order: Order }>(`/api/db/orders/${encodeURIComponent(order.id)}/complete`, {
        method: 'POST',
        body: JSON.stringify({
          finalTotal: check.effectiveTotal,
          enteredPin: enteredPin?.trim() || undefined,
          afterPhotoUrl: afterPhotoUrl?.trim() || order.afterPhotoUrl || undefined,
        }),
      });
      const fresh = await this.loadAll();
      return {
        ok: true as const,
        updatedOrder: fresh.orders.find((o) => o.id === order.id) ?? data.order,
        updatedMasters: fresh.masters,
        newTransactions: fresh.transactions,
      };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : 'Ошибка завершения заказа',
      };
    }
  }

  async cancelOrderByMaster(order: Order, master: Master, reason: string) {
    try {
      const data = await apiJson<{ order: Order }>(`/api/db/orders/${encodeURIComponent(order.id)}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ masterId: master.id, reason: reason.trim() }),
      });
      const fresh = await this.loadAll();
      return {
        ok: true as const,
        updatedOrder: fresh.orders.find((o) => o.id === order.id) ?? data.order,
        newNotifications: fresh.notifications,
      };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : 'Ошибка отмены заказа',
      };
    }
  }

  async confirmClientCancellation(order: Order, masters: Master[], confirmed: boolean) {
    await apiJson(`/api/db/orders/${encodeURIComponent(order.id)}/confirm-cancel`, {
      method: 'POST',
      body: JSON.stringify({ confirmed }),
    });
    return resolveClientCancellationConfirmation(order, masters, confirmed);
  }

  async rateOrder(orderId: string, rating: number, review?: string): Promise<void> {
    await apiJson(`/api/db/orders/${encodeURIComponent(orderId)}/rate`, {
      method: 'POST',
      body: JSON.stringify({ rating, review }),
    });
  }

  async toggleMasterBlock(masterId: string, nextBlocked: boolean): Promise<void> {
    await apiJson(`/api/db/masters/${encodeURIComponent(masterId)}/block`, {
      method: 'POST',
      body: JSON.stringify({ isBlocked: nextBlocked }),
    });
  }

  async clearMasterReviewFlag(masterId: string): Promise<void> {
    await apiJson(`/api/db/masters/${encodeURIComponent(masterId)}/clear-review`, {
      method: 'POST',
    });
  }

  async clearMasterDebt(master: Master) {
    const data = await apiJson<{ ok: boolean; transaction: Transaction | null }>(
      `/api/db/masters/${encodeURIComponent(master.id)}/debt`,
      {
        method: 'POST',
        body: JSON.stringify({ mode: 'clear' }),
      }
    );
    const localAdj = adjustMasterDebt(master, { mode: 'clear' });
    return {
      updatedMaster: localAdj.updatedMaster,
      transaction: data.transaction ?? localAdj.transaction,
    };
  }

  async setMasterDebt(master: Master, newDebt: number, reason?: string) {
    const data = await apiJson<{ ok: boolean; transaction: Transaction | null }>(
      `/api/db/masters/${encodeURIComponent(master.id)}/debt`,
      {
        method: 'POST',
        body: JSON.stringify({ mode: 'set', newDebt, reason }),
      }
    );
    const localAdj = adjustMasterDebt(master, { mode: 'set', newDebt, reason });
    return {
      updatedMaster: localAdj.updatedMaster,
      transaction: data.transaction ?? localAdj.transaction,
    };
  }

  async submitPaymentReceipt(
    master: Master,
    amount: number,
    fileOrDataUrl: File | string,
    comment?: string
  ) {
    let receiptUrl =
      typeof fileOrDataUrl === 'string' ? fileOrDataUrl : await fileToDataUrl(fileOrDataUrl);
    if (typeof fileOrDataUrl !== 'string') {
      try {
        const ext = fileOrDataUrl.name.split('.').pop()?.toLowerCase() || 'jpg';
        const upload = await apiJson<{ url: string }>('/api/db/upload-photo', {
          method: 'POST',
          body: JSON.stringify({
            bucket: 'payment-receipts',
            objectPath: `${master.id}/receipt-${Date.now()}.${ext}`,
            dataUrl: receiptUrl,
          }),
        });
        if (upload.url) receiptUrl = upload.url;
      } catch {
        // Fallback to dataUrl
      }
    }

    const data = await apiJson<{
      receipt: PaymentReceiptSubmission;
      notification: AppNotification | null;
    }>('/api/db/receipts', {
      method: 'POST',
      body: JSON.stringify({
        masterId: master.id,
        masterName: master.fullName,
        amount,
        receiptUrl,
        comment,
      }),
    });

    return {
      receipt: data.receipt,
      notification: data.notification ?? {
        id: `notif-${Date.now()}`,
        targetRole: 'admin' as const,
        targetMasterId: master.id,
        title: `Чек оплаты от ${master.fullName}`,
        message: `Мастер прикрепил чек на сумму ${amount} ₽.`,
        isRead: false,
        createdAt: new Date().toISOString(),
      },
    };
  }

  async approvePaymentReceipt(receiptId: string, master: Master) {
    const data = await apiJson<{ ok: boolean; transaction: Transaction | null }>(
      `/api/db/receipts/${encodeURIComponent(receiptId)}/approve`,
      {
        method: 'POST',
        body: JSON.stringify({ masterId: master.id }),
      }
    );
    const localAdj = adjustMasterDebt(master, { mode: 'clear' });
    return {
      updatedMaster: localAdj.updatedMaster,
      transaction: data.transaction ?? localAdj.transaction,
    };
  }

  async bindMasterTelegram(
    masterId: string,
    chatId: string,
    username: string | undefined,
    enabled: boolean
  ): Promise<void> {
    await apiJson(`/api/db/masters/${encodeURIComponent(masterId)}/telegram`, {
      method: 'POST',
      body: JSON.stringify({ chatId, username, enabled }),
    });
  }

  async upsertMasterIntegration(
    integration: Omit<MasterIntegration, 'updatedAt'>
  ): Promise<MasterIntegration> {
    const data = await apiJson<{ integration: MasterIntegration }>(
      `/api/db/masters/${encodeURIComponent(integration.masterId)}/avito`,
      {
        method: 'POST',
        body: JSON.stringify(integration),
      }
    );
    return data.integration;
  }

  async disconnectMasterAvito(masterId: string): Promise<void> {
    await apiJson(`/api/db/masters/${encodeURIComponent(masterId)}/avito`, {
      method: 'DELETE',
    });
  }

  async markNotificationsRead(): Promise<void> {
    await apiJson('/api/db/notifications/read', { method: 'POST' });
  }

  async resetDemoData(): Promise<PersistedSnapshot> {
    await apiJson('/api/db/reset-demo', { method: 'POST' });
    return this.loadAll();
  }

  subscribeRealtime(onChange: () => void): () => void {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        onChange();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    const intervalId = window.setInterval(onChange, 25_000);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.clearInterval(intervalId);
    };
  }
}

// ----------------------------------------------------------------------------
// 1. DIRECT SUPABASE REPOSITORY (PostgreSQL + RLS + RPC + Storage + Realtime)
// ----------------------------------------------------------------------------
class SupabaseExchangeRepository implements ExchangeRepository {
  readonly mode = 'supabase' as const;

  private getPrefs() {
    try {
      const raw = window.localStorage.getItem('santehbirzha_prefs_v3');
      if (raw) return JSON.parse(raw) as Partial<PersistedSnapshot>;
    } catch {
      // ignore
    }
    return {};
  }

  savePreferences(prefs: { role: UserRole; theme: 'light' | 'dark'; clientPhone: string; activeMasterId: string }): void {
    try {
      window.localStorage.setItem('santehbirzha_prefs_v3', JSON.stringify(prefs));
    } catch {
      // ignore
    }
  }

  async loadAll(): Promise<PersistedSnapshot> {
    if (!supabase) throw new Error('Supabase client is not configured');
    const prefs = this.getPrefs();

    const settingsRes = await supabase.from('app_settings').select('*').eq('id', 1).maybeSingle();
    if (settingsRes.error) {
      throw new Error(settingsRes.error.message || 'Supabase unavailable');
    }

    const [
      priceRes,
      profilesRes,
      exchangeRes,
      myOrdersRes,
      ledgerRes,
      receiptsRes,
      notifRes,
      integrationsRes,
    ] = await Promise.all([
      supabase.from('price_list').select('*').order('category', { ascending: true }),
      supabase.from('profiles').select('*').in('role', ['master', 'admin']).order('rating_score', { ascending: false }),
      supabase.from('exchange_orders').select('*').order('created_at', { ascending: false }),
      supabase.from('orders').select('*').order('created_at', { ascending: false }),
      supabase.from('transactions_ledger').select('*').order('created_at', { ascending: false }),
      supabase.from('payment_receipts').select('*').order('created_at', { ascending: false }),
      supabase.from('app_notifications').select('*').order('created_at', { ascending: false }).limit(30),
      supabase.from('master_integrations_safe').select('*'),
    ]);

    if (priceRes.error || profilesRes.error || (exchangeRes.error && myOrdersRes.error)) {
      throw new Error(
        priceRes.error?.message ||
          profilesRes.error?.message ||
          exchangeRes.error?.message ||
          myOrdersRes.error?.message ||
          'Supabase unavailable'
      );
    }

    const settingsRow = settingsRes.data;
    const settings: GlobalSettings = settingsRow
      ? {
          p2pRewardEnabled: Boolean(settingsRow.referral_percent_enabled),
          p2pRewardPercent: Number(settingsRow.referral_percent),
          p2pFixedBonus: Number(settingsRow.fixed_lead_bonus),
          platformFeePercent: Number(settingsRow.platform_fee_percent),
          maxDebtLimit: Number(settingsRow.max_debt_limit ?? 3000),
          debtGraceHours: Number(settingsRow.debt_grace_hours ?? 48),
        }
      : INITIAL_SETTINGS;

    const priceList: PriceItem[] = (priceRes.data ?? []).map((p) => ({
      id: p.id,
      title: p.title,
      category: p.category as ServiceCategory,
      basePrice: Number(p.base_price),
      unit: p.unit ?? 'шт.',
      estimatedMinutes: Number(p.estimated_minutes ?? 60),
      active: Boolean(p.is_active),
    }));

    const profileRows = profilesRes.data ?? [];
    const profileMap = new Map(profileRows.map((p) => [p.id, p]));

    const rawMasters: Master[] = profileRows
      .filter((p) => p.role === 'master')
      .map((p) => ({
        id: p.id,
        fullName: p.full_name,
        phone: p.phone,
        rating: Number(p.rating),
        ratingScore: Number(p.rating_score ?? 100),
        reviewsCount: Number(p.reviews_count ?? 0),
        completedOrders: Number(p.completed_orders ?? 0),
        invitedByMasterId: p.invited_by ?? undefined,
        invitedByName: p.invited_by ? profileMap.get(p.invited_by)?.full_name : undefined,
        verifiedByInvite: Boolean(p.verified_by_invite),
        inviteCode: p.invite_code,
        earnedFromReferrals: Number(p.earned_referral_balance ?? 0),
        receivableBalance: Number(p.earned_referral_balance ?? 0),
        debtBalance: Number(p.debt_balance ?? 0),
        oldestUnpaidDebtAt: (p.oldest_unpaid_debt_at as string | null) ?? undefined,
        isBlocked: Boolean(p.is_blocked),
        unconfirmedCancellations: Number(p.unconfirmed_cancellations ?? 0),
        needsAdminReview: Boolean(p.needs_admin_review),
        telegramChatId: (p.telegram_chat_id as string | null) ?? undefined,
        telegramUsername: (p.telegram_username as string | null) ?? undefined,
        telegramNotificationsEnabled: Boolean(p.telegram_notifications_enabled),
        joinedAt: p.created_at,
      }));

    const masters = applyAutomaticDebtBlocks(rawMasters, settings);

    const orderById = new Map<string, Order>();
    const mapOrderRow = (o: Record<string, unknown>): Order => {
      const { district, street } = splitDistrictStreet(String(o.district_street ?? ''));
      const { apartment, phone } = parseFullAddressPhone(o.full_address_phone as string | null);
      const cancelledMasterId = (o.cancelled_by_master_id as string | null) ?? undefined;
      return {
        id: String(o.id),
        number: String(o.order_number ?? 'СБ-0000'),
        source: o.creator_master_id ? 'master' : 'client',
        leadChannel: (o.lead_channel as LeadChannel | null) ?? 'direct',
        avitoChatId: (o.avito_chat_id as string | null) ?? undefined,
        clientId: (o.client_id as string | null) ?? undefined,
        senderMasterId: (o.creator_master_id as string | null) ?? undefined,
        senderMasterName: (o.creator_master_name as string | null) ?? undefined,
        senderMasterRating: o.creator_master_rating ? Number(o.creator_master_rating) : undefined,
        assignedMasterId: (o.executor_master_id as string | null) ?? undefined,
        clientPhone: String(o.client_phone ?? phone ?? ''),
        clientName: (o.client_name as string | null) ?? undefined,
        district,
        street,
        apartment,
        urgency: o.is_urgent ? 'emergency' : 'planned',
        items: Array.isArray(o.items_json) ? (o.items_json as OrderWorkItem[]) : [],
        totalPrice: Number(o.total_price ?? 0),
        description: String(o.description ?? ''),
        photoUrl: (o.photo_url as string | null) ?? undefined,
        afterPhotoUrl: (o.after_photo_url as string | null) ?? undefined,
        completionPin: (o.completion_pin as string | null) ?? undefined,
        isRepeatOrder: Boolean(o.is_repeat_order),
        cancelReason: (o.cancel_reason as string | null) ?? undefined,
        cancelledByMasterId: cancelledMasterId,
        cancelledByMasterName: cancelledMasterId ? profileMap.get(cancelledMasterId)?.full_name : undefined,
        cancelledAt: (o.cancelled_at as string | null) ?? undefined,
        clientCancelConfirmation: (o.client_cancel_confirmation as Order['clientCancelConfirmation']) ?? undefined,
        status: mapDbStatusToUi(String(o.status ?? 'new'), (o.work_stage as string | null) ?? null),
        createdAt: String(o.created_at ?? new Date().toISOString()),
        completedAt: (o.completed_at as string | null) ?? undefined,
        clientRating: o.client_rating ? Number(o.client_rating) : undefined,
        clientReview: (o.client_review as string | null) ?? undefined,
      };
    };

    for (const row of exchangeRes.data ?? []) {
      const mapped = mapOrderRow(row as Record<string, unknown>);
      orderById.set(mapped.id, mapped);
    }
    for (const row of myOrdersRes.data ?? []) {
      const mapped = mapOrderRow(row as Record<string, unknown>);
      orderById.set(mapped.id, mapped);
    }

    const transactions: Transaction[] = (ledgerRes.data ?? []).map((tx) => {
      const mappedType =
        tx.type === 'referral_fee' || tx.type === 'lead_bonus'
          ? 'p2p_debt'
          : tx.type === 'debt_repayment'
          ? 'debt_payment'
          : (tx.type as Transaction['type']);
      return {
        id: tx.id,
        masterId: tx.debtor_master_id,
        orderId: tx.order_id ?? undefined,
        type: mappedType,
        amount: Number(tx.amount),
        status: tx.status as 'unpaid' | 'paid',
        description: tx.description ?? '',
        createdAt: tx.created_at,
      };
    });

    const paymentReceipts: PaymentReceiptSubmission[] = (receiptsRes.data ?? []).map((r) => ({
      id: r.id,
      masterId: r.master_id,
      amount: Number(r.amount),
      receiptUrl: r.receipt_url,
      comment: r.comment ?? undefined,
      status: r.status as PaymentReceiptSubmission['status'],
      createdAt: r.created_at,
      reviewedAt: r.reviewed_at ?? undefined,
    }));

    const notifications: AppNotification[] = (notifRes.data ?? []).map((n) => ({
      id: n.id,
      targetRole: n.target_role as AppNotification['targetRole'],
      targetMasterId: n.target_master_id ?? undefined,
      orderId: n.order_id ?? undefined,
      title: n.title,
      message: n.message,
      isRead: Boolean(n.is_read),
      createdAt: n.created_at,
    }));

    const integrations: MasterIntegration[] = (integrationsRes.data ?? []).map((row) => ({
      masterId: String(row.master_id),
      avitoUserId: (row.avito_user_id as string | null) ?? undefined,
      mode: (row.mode as AvitoIntegrationMode) ?? 'manual_phrase',
      triggerPhrase: String(row.trigger_phrase ?? 'передам напарнику, #биржа'),
      autoReplyText: String(row.auto_reply_text ?? ''),
      isActive: Boolean(row.is_active),
      updatedAt: String(row.updated_at ?? new Date().toISOString()),
    }));

    return {
      role: prefs.role ?? 'master',
      theme: prefs.theme ?? 'light',
      clientPhone: prefs.clientPhone ?? '+7 (910) 451-22-18',
      activeMasterId: prefs.activeMasterId ?? masters[0]?.id ?? 'm-1',
      settings,
      priceList: priceList.length > 0 ? priceList : INITIAL_PRICE_LIST,
      masters,
      orders: Array.from(orderById.values()),
      transactions,
      paymentReceipts,
      notifications,
      integrations,
    };
  }

  async signInClientByPhone(phone: string) {
    if (!supabase) return { ok: false as const, error: 'Supabase не настроен' };
    const { error } = await supabase.auth.signInWithOtp({ phone });
    if (error) return { ok: false as const, error: error.message };
    return { ok: true as const, requiresOtp: true };
  }

  async verifyClientOtp(phone: string, token: string) {
    if (!supabase) return { ok: false as const, error: 'Supabase не настроен' };
    const { error } = await supabase.auth.verifyOtp({ phone, token, type: 'sms' });
    if (error) return { ok: false as const, error: error.message };
    return { ok: true as const };
  }

  async updateSettings(next: Partial<GlobalSettings>, current: GlobalSettings): Promise<GlobalSettings> {
    const merged = { ...current, ...next };
    if (supabase) {
      await supabase
        .from('app_settings')
        .update({
          referral_percent_enabled: merged.p2pRewardEnabled,
          referral_percent: merged.p2pRewardPercent,
          fixed_lead_bonus: merged.p2pFixedBonus,
          platform_fee_percent: merged.platformFeePercent,
          max_debt_limit: merged.maxDebtLimit,
          debt_grace_hours: merged.debtGraceHours,
          updated_at: new Date().toISOString(),
        })
        .eq('id', 1);
    }
    return merged;
  }

  async addPriceItem(item: Omit<PriceItem, 'id'>): Promise<PriceItem> {
    if (!supabase) throw new Error('Supabase client missing');
    const { data, error } = await supabase
      .from('price_list')
      .insert({
        category: item.category,
        title: item.title,
        base_price: item.basePrice,
        unit: item.unit,
        estimated_minutes: item.estimatedMinutes,
        is_active: item.active,
      })
      .select()
      .single();
    if (error) throw error;
    return {
      id: data.id,
      title: data.title,
      category: data.category as ServiceCategory,
      basePrice: Number(data.base_price),
      unit: data.unit,
      estimatedMinutes: Number(data.estimated_minutes),
      active: Boolean(data.is_active),
    };
  }

  async updatePriceItem(id: string, patch: Partial<PriceItem>): Promise<void> {
    if (!supabase) return;
    const dbPatch: Record<string, unknown> = {};
    if (patch.title !== undefined) dbPatch.title = patch.title;
    if (patch.category !== undefined) dbPatch.category = patch.category;
    if (patch.basePrice !== undefined) dbPatch.base_price = patch.basePrice;
    if (patch.unit !== undefined) dbPatch.unit = patch.unit;
    if (patch.estimatedMinutes !== undefined) dbPatch.estimated_minutes = patch.estimatedMinutes;
    if (patch.active !== undefined) dbPatch.is_active = patch.active;
    await supabase.from('price_list').update(dbPatch).eq('id', id);
  }

  async deletePriceItem(id: string): Promise<void> {
    if (!supabase) return;
    await supabase.from('price_list').delete().eq('id', id);
  }

  async registerMaster(masters: Master[], input: InviteRegistrationInput) {
    if (!supabase) return { ok: false as const, error: 'Supabase не настроен' };
    const { data, error } = await supabase.rpc('register_master_with_invite', {
      p_full_name: input.fullName,
      p_phone: input.phone,
      p_invite_code: input.inviteCode?.trim() || null,
    });
    if (error) return { ok: false as const, error: error.message };
    const fresh = await this.loadAll();
    const created = fresh.masters.find((m) => m.id === data.id) ?? fresh.masters[0];
    return {
      ok: true as const,
      master: created,
      updatedMasters: fresh.masters.length > 0 ? fresh.masters : masters,
      newTransactions: fresh.transactions,
    };
  }

  async uploadJobPhoto(orderId: string, fileOrDataUrl: File | string): Promise<string> {
    if (typeof fileOrDataUrl === 'string') return fileOrDataUrl;
    if (!supabase) return fileToDataUrl(fileOrDataUrl);

    const ext = fileOrDataUrl.name.split('.').pop()?.toLowerCase() || 'jpg';
    const path = `${orderId}/after-${Date.now()}.${ext}`;
    const { error } = await supabase.storage.from('order-photos').upload(path, fileOrDataUrl, {
      upsert: true,
      contentType: fileOrDataUrl.type || 'image/jpeg',
    });
    if (error) {
      return fileToDataUrl(fileOrDataUrl);
    }
    const { data } = supabase.storage.from('order-photos').getPublicUrl(path);
    return data.publicUrl;
  }

  async createOrder(input: CreateOrderInput, clientId?: string): Promise<Order> {
    if (!supabase) throw new Error('Supabase client missing');
    const total = calculateOrderTotal(input.items);
    const districtStreet = maskAddressForExchange(input.district, input.street);
    const fullAddressPhone = `${formatFullAddress(input.district, input.street, input.apartment)} | ${input.clientPhone.trim()}`;
    const completionPin = generateCompletionPin();

    let resolvedClientId = clientId ?? null;
    if (input.source === 'client' && !resolvedClientId) {
      const { data: userRes } = await supabase.auth.getUser();
      const authUserId = userRes.user?.id;
      if (authUserId) {
        const { data: existingProfile } = await supabase
          .from('profiles')
          .select('id')
          .eq('auth_user_id', authUserId)
          .maybeSingle();
        if (existingProfile?.id) {
          resolvedClientId = existingProfile.id;
        } else {
          const cleanCode = `CL-${Math.floor(1000 + Math.random() * 8999)}`;
          const { data: createdProfile } = await supabase
            .from('profiles')
            .insert({
              auth_user_id: authUserId,
              role: 'client',
              full_name: input.clientName?.trim() || 'Клиент',
              phone: input.clientPhone.trim(),
              invite_code: cleanCode,
            })
            .select('id')
            .single();
          resolvedClientId = createdProfile?.id ?? null;
        }
      }
    }

    const { data, error } = await supabase
      .from('orders')
      .insert({
        client_id: resolvedClientId,
        creator_master_id: input.source === 'master' ? input.senderMasterId ?? null : null,
        lead_channel: input.leadChannel ?? 'direct',
        avito_chat_id: input.avitoChatId ?? null,
        status: 'new',
        items_json: input.items,
        total_price: total,
        district_street: districtStreet,
        full_address_phone: fullAddressPhone,
        client_phone: input.clientPhone.trim(),
        client_name: input.clientName?.trim() || null,
        description: input.description.trim(),
        photo_url: input.photoUrl ?? null,
        completion_pin: completionPin,
        is_urgent: input.urgency === 'emergency',
      })
      .select()
      .single();

    if (error) throw error;
    return {
      id: data.id,
      number: data.order_number,
      source: input.source,
      leadChannel: input.leadChannel ?? 'direct',
      avitoChatId: input.avitoChatId,
      senderMasterId: input.senderMasterId,
      clientPhone: input.clientPhone.trim(),
      clientName: input.clientName?.trim(),
      district: input.district.trim(),
      street: input.street.trim(),
      apartment: input.apartment.trim(),
      urgency: input.urgency,
      items: input.items,
      totalPrice: total,
      description: input.description.trim(),
      photoUrl: input.photoUrl,
      completionPin: data.completion_pin ?? completionPin,
      status: 'searching',
      createdAt: data.created_at,
    };
  }

  async acceptOrder(orderId: string, master: Master | undefined, order: Order, settings: GlobalSettings) {
    if (!supabase || !master) {
      return { ok: false as const, error: 'Авторизуйтесь как мастер' };
    }
    const localCheck = canMasterClaimOrder(master, order, settings);
    if (!localCheck.allowed) {
      return { ok: false as const, error: localCheck.reason || 'Невозможно забрать заказ' };
    }
    const { data, error } = await supabase.rpc('accept_order', {
      p_order_id: orderId,
      p_master_id: master.id,
    });
    if (error) {
      return { ok: false as const, error: error.message };
    }
    const { apartment, phone } = parseFullAddressPhone(data.full_address_phone);
    return {
      ok: true as const,
      updatedOrder: {
        ...order,
        status: 'assigned' as const,
        assignedMasterId: master.id,
        apartment: apartment || order.apartment,
        clientPhone: data.client_phone || phone || order.clientPhone,
      },
    };
  }

  async advanceOrderStatus(orderId: string, nextStatus: Exclude<OrderStatus, 'searching' | 'completed'>): Promise<void> {
    if (!supabase) return;
    await supabase
      .from('orders')
      .update({
        status: nextStatus === 'on_site' ? 'in_progress' : 'accepted',
        work_stage: nextStatus,
      })
      .eq('id', orderId);
  }

  async completeOrder({ order, finalTotal, enteredPin, afterPhotoUrl }: CompleteOrderParams) {
    if (!supabase) {
      return { ok: false as const, error: 'Supabase не настроен' };
    }
    const check = validateOrderCompletionInput(order, {
      finalTotal,
      enteredPin,
      afterPhotoUrl: afterPhotoUrl ?? order.afterPhotoUrl,
    });
    if (!check.ok) {
      return check;
    }

    const { error } = await supabase.rpc('complete_order', {
      p_order_id: order.id,
      p_final_total: check.effectiveTotal,
      p_completion_pin: enteredPin?.trim() || null,
      p_after_photo_url: afterPhotoUrl?.trim() || order.afterPhotoUrl || null,
    });
    if (error) {
      return { ok: false as const, error: error.message };
    }
    const fresh = await this.loadAll();
    const updatedOrder = fresh.orders.find((o) => o.id === order.id) ?? {
      ...order,
      totalPrice: check.effectiveTotal,
      afterPhotoUrl: afterPhotoUrl ?? order.afterPhotoUrl,
      status: 'completed' as const,
    };
    return {
      ok: true as const,
      updatedOrder,
      updatedMasters: fresh.masters,
      newTransactions: fresh.transactions,
    };
  }

  async cancelOrderByMaster(order: Order, master: Master, reason: string) {
    if (!supabase) return { ok: false as const, error: 'Supabase не настроен' };
    const { error } = await supabase.rpc('cancel_order_by_master', {
      p_order_id: order.id,
      p_reason: reason.trim(),
    });
    if (error) return { ok: false as const, error: error.message };
    const fresh = await this.loadAll();
    const updatedOrder = fresh.orders.find((o) => o.id === order.id) ?? {
      ...order,
      status: 'searching' as const,
      assignedMasterId: undefined,
      isRepeatOrder: true,
      cancelReason: reason,
    };
    return { ok: true as const, updatedOrder, newNotifications: fresh.notifications };
  }

  async confirmClientCancellation(order: Order, masters: Master[], confirmed: boolean) {
    if (supabase) {
      await supabase.rpc('confirm_client_cancellation', {
        p_order_id: order.id,
        p_confirmed: confirmed,
      });
    }
    return resolveClientCancellationConfirmation(order, masters, confirmed);
  }

  async rateOrder(orderId: string, rating: number, review?: string): Promise<void> {
    if (!supabase) return;
    await supabase
      .from('orders')
      .update({
        client_rating: rating,
        client_review: review?.trim() || null,
      })
      .eq('id', orderId);
  }

  async toggleMasterBlock(masterId: string, nextBlocked: boolean): Promise<void> {
    if (!supabase) return;
    await supabase.from('profiles').update({ is_blocked: nextBlocked }).eq('id', masterId);
  }

  async clearMasterReviewFlag(masterId: string): Promise<void> {
    if (!supabase) return;
    await supabase
      .from('profiles')
      .update({ needs_admin_review: false, unconfirmed_cancellations: 0 })
      .eq('id', masterId);
  }

  async clearMasterDebt(master: Master) {
    const res = adjustMasterDebt(master, { mode: 'clear' });
    if (supabase) {
      await supabase
        .from('profiles')
        .update({ debt_balance: 0, oldest_unpaid_debt_at: null, is_blocked: false })
        .eq('id', master.id);
      await supabase
        .from('transactions_ledger')
        .update({ status: 'paid' })
        .eq('debtor_master_id', master.id)
        .eq('status', 'unpaid');
      if (res.transaction) {
        await supabase.from('transactions_ledger').insert({
          debtor_master_id: master.id,
          type: 'debt_repayment',
          amount: res.transaction.amount,
          status: 'paid',
          description: res.transaction.description,
        });
      }
    }
    return res;
  }

  async setMasterDebt(master: Master, newDebt: number, reason?: string) {
    const res = adjustMasterDebt(master, { mode: 'set', newDebt, reason });
    if (supabase) {
      await supabase
        .from('profiles')
        .update({
          debt_balance: res.updatedMaster.debtBalance,
          oldest_unpaid_debt_at: res.updatedMaster.oldestUnpaidDebtAt ?? null,
        })
        .eq('id', master.id);
      if (res.transaction) {
        await supabase.from('transactions_ledger').insert({
          debtor_master_id: master.id,
          type: 'debt_adjustment',
          amount: res.transaction.amount,
          status: res.updatedMaster.debtBalance === 0 ? 'paid' : 'unpaid',
          description: res.transaction.description,
        });
      }
    }
    return res;
  }

  async submitPaymentReceipt(
    master: Master,
    amount: number,
    fileOrDataUrl: File | string,
    comment?: string
  ) {
    let receiptUrl = typeof fileOrDataUrl === 'string' ? fileOrDataUrl : await fileToDataUrl(fileOrDataUrl);
    if (supabase && typeof fileOrDataUrl !== 'string') {
      const ext = fileOrDataUrl.name.split('.').pop()?.toLowerCase() || 'jpg';
      const path = `${master.id}/receipt-${Date.now()}.${ext}`;
      const { error } = await supabase.storage.from('payment-receipts').upload(path, fileOrDataUrl, {
        upsert: true,
        contentType: fileOrDataUrl.type || 'image/jpeg',
      });
      if (!error) {
        const { data } = await supabase.storage.from('payment-receipts').createSignedUrl(path, 60 * 60 * 24 * 7);
        if (data?.signedUrl) receiptUrl = data.signedUrl;
      }
    }

    const nowIso = new Date().toISOString();
    let receiptId = `rcpt-${Date.now()}`;
    if (supabase) {
      const { data } = await supabase
        .from('payment_receipts')
        .insert({
          master_id: master.id,
          amount,
          receipt_url: receiptUrl,
          comment: comment?.trim() || null,
          status: 'pending',
        })
        .select('id')
        .single();
      if (data?.id) receiptId = data.id;

      await supabase.from('app_notifications').insert({
        target_role: 'admin',
        target_master_id: master.id,
        title: `Чек оплаты от ${master.fullName}`,
        message: `Мастер прикрепил чек на сумму ${amount} ₽. Проверьте и подтвердите разблокировку.`,
      });
    }

    return {
      receipt: {
        id: receiptId,
        masterId: master.id,
        amount,
        receiptUrl,
        comment: comment?.trim() || undefined,
        status: 'pending' as const,
        createdAt: nowIso,
      },
      notification: {
        id: `notif-${Date.now()}`,
        targetRole: 'admin' as const,
        targetMasterId: master.id,
        title: `Чек оплаты от ${master.fullName}`,
        message: `Мастер прикрепил чек на сумму ${amount} ₽. Проверьте и подтвердите разблокировку.`,
        isRead: false,
        createdAt: nowIso,
      },
    };
  }

  async approvePaymentReceipt(receiptId: string, master: Master) {
    if (supabase) {
      await supabase
        .from('payment_receipts')
        .update({ status: 'approved', reviewed_at: new Date().toISOString() })
        .eq('id', receiptId);
    }
    return this.clearMasterDebt(master);
  }

  async bindMasterTelegram(masterId: string, chatId: string, username: string | undefined, enabled: boolean) {
    if (!supabase) return;
    const cleanUsername = normalizeTelegramUsername(username) ?? null;
    const cleanChatId = chatId.trim() || null;
    const { error } = await supabase
      .from('profiles')
      .update({
        telegram_chat_id: cleanChatId,
        telegram_username: cleanUsername,
        telegram_notifications_enabled: enabled && Boolean(cleanChatId),
      })
      .eq('id', masterId);
    if (error) {
      throw new Error(`Не удалось сохранить привязку Telegram в БД: ${error.message}`);
    }
  }

  async upsertMasterIntegration(integration: Omit<MasterIntegration, 'updatedAt'>): Promise<MasterIntegration> {
    const nowIso = new Date().toISOString();
    if (!supabase) {
      return { ...integration, updatedAt: nowIso };
    }
    const { data, error } = await supabase.rpc('upsert_master_avito_settings', {
      p_master_id: integration.masterId,
      p_mode: integration.mode,
      p_trigger_phrase: integration.triggerPhrase,
      p_auto_reply_text: integration.autoReplyText,
      p_is_active: integration.isActive,
    });
    if (error || !data) {
      return { ...integration, updatedAt: nowIso };
    }
    return {
      masterId: String(data.master_id),
      avitoUserId: (data.avito_user_id as string | null) ?? integration.avitoUserId,
      mode: (data.mode as AvitoIntegrationMode) ?? integration.mode,
      triggerPhrase: String(data.trigger_phrase ?? integration.triggerPhrase),
      autoReplyText: String(data.auto_reply_text ?? integration.autoReplyText),
      isActive: Boolean(data.is_active),
      updatedAt: String(data.updated_at ?? nowIso),
    };
  }

  async disconnectMasterAvito(masterId: string): Promise<void> {
    if (!supabase) return;
    await supabase.rpc('upsert_master_avito_settings', {
      p_master_id: masterId,
      p_mode: 'off',
      p_trigger_phrase: 'передам напарнику, #биржа',
      p_auto_reply_text: '',
      p_is_active: false,
    });
  }

  async markNotificationsRead() {
    if (!supabase) return;
    await supabase.from('app_notifications').update({ is_read: true }).eq('is_read', false);
  }

  async resetDemoData(): Promise<PersistedSnapshot> {
    return this.loadAll();
  }

  subscribeRealtime(onChange: () => void): () => void {
    const client = supabase;
    if (!client) return () => {};
    const channel = client
      .channel('santehbirzha-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'price_list' }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'app_settings' }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payment_receipts' }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'app_notifications' }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'master_integrations' }, onChange)
      .subscribe();

    return () => {
      client.removeChannel(channel);
    };
  }
}

// ----------------------------------------------------------------------------
// 2. LOCAL PREVIEW FALLBACK REPOSITORY (Exact Schema & RPC Parity)
// ----------------------------------------------------------------------------
class LocalExchangeRepository implements ExchangeRepository {
  readonly mode = 'local' as const;

  private getDefaults(): PersistedSnapshot {
    return {
      role: 'master',
      theme: 'light',
      clientPhone: '+7 (910) 451-22-18',
      activeMasterId: 'm-1',
      settings: INITIAL_SETTINGS,
      priceList: INITIAL_PRICE_LIST,
      masters: applyAutomaticDebtBlocks(INITIAL_MASTERS, INITIAL_SETTINGS),
      orders: INITIAL_ORDERS,
      transactions: INITIAL_TRANSACTIONS,
      paymentReceipts: INITIAL_RECEIPTS,
      notifications: INITIAL_NOTIFICATIONS,
      integrations: INITIAL_INTEGRATIONS,
    };
  }

  savePreferences(prefs: { role: UserRole; theme: 'light' | 'dark'; clientPhone: string; activeMasterId: string }): void {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      const current = raw ? (JSON.parse(raw) as Partial<PersistedSnapshot>) : this.getDefaults();
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...current, ...prefs }));
    } catch {
      // ignore
    }
  }

  persistSnapshot(snapshot: PersistedSnapshot): void {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // ignore
    }
  }

  async loadAll(): Promise<PersistedSnapshot> {
    const defaults = this.getDefaults();
    if (typeof window === 'undefined') return defaults;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw) as Partial<PersistedSnapshot>;
      const settings = { ...defaults.settings, ...(parsed.settings ?? {}) };
      const rawMasters =
        Array.isArray(parsed.masters) && parsed.masters.length > 0 ? parsed.masters : defaults.masters;
      return {
        ...defaults,
        ...parsed,
        settings,
        priceList: Array.isArray(parsed.priceList) && parsed.priceList.length > 0 ? parsed.priceList : defaults.priceList,
        masters: applyAutomaticDebtBlocks(rawMasters, settings),
        orders: Array.isArray(parsed.orders) && parsed.orders.length > 0 ? parsed.orders : defaults.orders,
        transactions: Array.isArray(parsed.transactions) ? parsed.transactions : defaults.transactions,
        paymentReceipts: Array.isArray(parsed.paymentReceipts) ? parsed.paymentReceipts : defaults.paymentReceipts,
        notifications: Array.isArray(parsed.notifications) ? parsed.notifications : defaults.notifications,
        integrations: Array.isArray(parsed.integrations) ? parsed.integrations : defaults.integrations,
      };
    } catch {
      return defaults;
    }
  }

  async signInClientByPhone(phone: string) {
    if (phone.replace(/\D/g, '').length < 10) {
      return { ok: false as const, error: 'Укажите корректный номер телефона (минимум 10 цифр)' };
    }
    return { ok: true as const, requiresOtp: false };
  }

  async verifyClientOtp() {
    return { ok: true as const };
  }

  async updateSettings(next: Partial<GlobalSettings>, current: GlobalSettings): Promise<GlobalSettings> {
    return { ...current, ...next };
  }

  async addPriceItem(item: Omit<PriceItem, 'id'>): Promise<PriceItem> {
    return { ...item, id: `p-${Date.now()}` };
  }

  async updatePriceItem(): Promise<void> {}
  async deletePriceItem(): Promise<void> {}

  async registerMaster(masters: Master[], input: InviteRegistrationInput) {
    const res = registerMasterWithOptionalInvite(masters, input);
    if (!res.ok) return res;
    return {
      ok: true as const,
      master: res.newMaster,
      updatedMasters: res.updatedMasters,
      newTransactions: res.transactions,
    };
  }

  async uploadJobPhoto(_orderId: string, fileOrDataUrl: File | string): Promise<string> {
    if (typeof fileOrDataUrl === 'string') return fileOrDataUrl;
    return fileToDataUrl(fileOrDataUrl);
  }

  async createOrder(input: CreateOrderInput): Promise<Order> {
    const numSuffix = Math.floor(2405 + Math.random() * 590);
    return {
      id: `o-${Date.now()}`,
      number: `СБ-${numSuffix}`,
      source: input.source,
      leadChannel: input.leadChannel ?? 'direct',
      avitoChatId: input.avitoChatId,
      senderMasterId: input.senderMasterId,
      clientPhone: input.clientPhone.trim(),
      clientName: input.clientName?.trim(),
      district: input.district.trim(),
      street: input.street.trim(),
      apartment: input.apartment.trim(),
      urgency: input.urgency,
      items: input.items,
      totalPrice: calculateOrderTotal(input.items),
      description: input.description.trim(),
      photoUrl: input.photoUrl,
      completionPin: generateCompletionPin(),
      status: 'searching',
      createdAt: new Date().toISOString(),
    };
  }

  async acceptOrder(_orderId: string, master: Master | undefined, order: Order, settings: GlobalSettings) {
    const check = canMasterClaimOrder(master, order, settings);
    if (!check.allowed) {
      return { ok: false as const, error: check.reason || 'Невозможно забрать заказ' };
    }
    return {
      ok: true as const,
      updatedOrder: {
        ...order,
        status: 'assigned' as const,
        assignedMasterId: master!.id,
      },
    };
  }

  async advanceOrderStatus(): Promise<void> {}

  async completeOrder({ order, masters, settings, finalTotal, enteredPin, afterPhotoUrl }: CompleteOrderParams) {
    const check = validateOrderCompletionInput(order, {
      finalTotal,
      enteredPin,
      afterPhotoUrl: afterPhotoUrl ?? order.afterPhotoUrl,
    });
    if (!check.ok) {
      return check;
    }
    const res = completeOrderAccounting(
      order,
      masters,
      settings,
      check.effectiveTotal,
      new Date().toISOString(),
      afterPhotoUrl
    );
    return {
      ok: true as const,
      updatedOrder: res.updatedOrder,
      updatedMasters: res.updatedMasters,
      newTransactions: res.newTransactions,
    };
  }

  async cancelOrderByMaster(order: Order, master: Master, reason: string) {
    if (!reason.trim()) {
      return { ok: false as const, error: 'Укажите причину отмены заказа' };
    }
    const res = cancelOrderByMasterLogic(order, master, reason);
    return {
      ok: true as const,
      updatedOrder: res.updatedOrder,
      newNotifications: res.notifications,
    };
  }

  async confirmClientCancellation(order: Order, masters: Master[], confirmed: boolean) {
    return resolveClientCancellationConfirmation(order, masters, confirmed);
  }

  async rateOrder(): Promise<void> {}
  async toggleMasterBlock(): Promise<void> {}
  async clearMasterReviewFlag(): Promise<void> {}

  async clearMasterDebt(master: Master) {
    return adjustMasterDebt(master, { mode: 'clear' });
  }

  async setMasterDebt(master: Master, newDebt: number, reason?: string) {
    return adjustMasterDebt(master, { mode: 'set', newDebt, reason });
  }

  async submitPaymentReceipt(
    master: Master,
    amount: number,
    fileOrDataUrl: File | string,
    comment?: string
  ) {
    const receiptUrl = typeof fileOrDataUrl === 'string' ? fileOrDataUrl : await fileToDataUrl(fileOrDataUrl);
    const nowIso = new Date().toISOString();
    return {
      receipt: {
        id: `rcpt-${Date.now()}`,
        masterId: master.id,
        amount,
        receiptUrl,
        comment: comment?.trim() || undefined,
        status: 'pending' as const,
        createdAt: nowIso,
      },
      notification: {
        id: `notif-${Date.now()}`,
        targetRole: 'admin' as const,
        targetMasterId: master.id,
        title: `Чек оплаты от ${master.fullName}`,
        message: `Мастер прикрепил чек оплаты комиссии (${amount} ₽). Проверьте и подтвердите разблокировку.`,
        isRead: false,
        createdAt: nowIso,
      },
    };
  }

  async approvePaymentReceipt(_receiptId: string, master: Master) {
    return adjustMasterDebt(master, { mode: 'clear' });
  }

  async bindMasterTelegram(masterId: string, chatId: string, username: string | undefined, enabled: boolean): Promise<void> {
    const snap = await this.loadAll();
    const cleanChatId = chatId.trim() || undefined;
    const cleanUsername = normalizeTelegramUsername(username);
    this.persistSnapshot({
      ...snap,
      masters: snap.masters.map((m) =>
        m.id === masterId
          ? {
              ...m,
              telegramChatId: cleanChatId,
              telegramUsername: cleanUsername,
              telegramNotificationsEnabled: Boolean(enabled && cleanChatId),
            }
          : m
      ),
    });
  }
  async upsertMasterIntegration(integration: Omit<MasterIntegration, 'updatedAt'>): Promise<MasterIntegration> {
    return { ...integration, updatedAt: new Date().toISOString() };
  }
  async disconnectMasterAvito(): Promise<void> {}
  async markNotificationsRead(): Promise<void> {}

  async resetDemoData(): Promise<PersistedSnapshot> {
    const defaults = this.getDefaults();
    this.persistSnapshot(defaults);
    return defaults;
  }

  subscribeRealtime(): () => void {
    return () => {};
  }
}

export const localRepository = new LocalExchangeRepository();

class ResilientExchangeRepository implements ExchangeRepository {
  private readonly serverPrimary = new ServerSupabaseRepository();
  private readonly directSupabase = new SupabaseExchangeRepository();
  private activeBackend: 'server' | 'direct' | 'local' = 'server';
  private serverRealtimeCb: (() => void) | null = null;
  private activeUnsubscribe: (() => void) | null = null;

  private get active(): ExchangeRepository {
    if (this.activeBackend === 'server') return this.serverPrimary;
    if (this.activeBackend === 'direct') return this.directSupabase;
    return localRepository;
  }

  get mode(): 'supabase' | 'local' {
    return this.active.mode;
  }

  async loadAll(): Promise<PersistedSnapshot> {
    try {
      const snap = await this.serverPrimary.loadAll();
      this.activeBackend = 'server';
      return snap;
    } catch {
      if (isSupabaseConfigured) {
        try {
          const snap = await this.directSupabase.loadAll();
          this.activeBackend = 'direct';
          if (this.serverRealtimeCb && !this.activeUnsubscribe) {
            this.activeUnsubscribe = this.directSupabase.subscribeRealtime(this.serverRealtimeCb);
          }
          return snap;
        } catch {
          // Fall through to local storage preview
        }
      }
      this.activeBackend = 'local';
      return localRepository.loadAll();
    }
  }

  signInClientByPhone(phone: string) {
    return this.active.signInClientByPhone(phone);
  }
  verifyClientOtp(phone: string, token: string) {
    return this.active.verifyClientOtp(phone, token);
  }
  savePreferences(prefs: { role: UserRole; theme: 'light' | 'dark'; clientPhone: string; activeMasterId: string }) {
    return this.active.savePreferences(prefs);
  }
  updateSettings(next: Partial<GlobalSettings>, current: GlobalSettings) {
    return this.active.updateSettings(next, current);
  }
  addPriceItem(item: Omit<PriceItem, 'id'>) {
    return this.active.addPriceItem(item);
  }
  updatePriceItem(id: string, patch: Partial<PriceItem>) {
    return this.active.updatePriceItem(id, patch);
  }
  deletePriceItem(id: string) {
    return this.active.deletePriceItem(id);
  }
  registerMaster(masters: Master[], input: InviteRegistrationInput) {
    return this.active.registerMaster(masters, input);
  }
  createOrder(input: CreateOrderInput, clientId?: string) {
    return this.active.createOrder(input, clientId);
  }
  acceptOrder(orderId: string, master: Master | undefined, order: Order, settings: GlobalSettings) {
    return this.active.acceptOrder(orderId, master, order, settings);
  }
  advanceOrderStatus(orderId: string, nextStatus: Exclude<OrderStatus, 'searching' | 'completed'>) {
    return this.active.advanceOrderStatus(orderId, nextStatus);
  }
  uploadJobPhoto(orderId: string, fileOrDataUrl: File | string) {
    return this.active.uploadJobPhoto(orderId, fileOrDataUrl);
  }
  completeOrder(params: CompleteOrderParams) {
    return this.active.completeOrder(params);
  }
  cancelOrderByMaster(order: Order, master: Master, reason: string) {
    return this.active.cancelOrderByMaster(order, master, reason);
  }
  confirmClientCancellation(order: Order, masters: Master[], confirmed: boolean) {
    return this.active.confirmClientCancellation(order, masters, confirmed);
  }
  rateOrder(orderId: string, rating: number, review?: string) {
    return this.active.rateOrder(orderId, rating, review);
  }
  toggleMasterBlock(masterId: string, nextBlocked: boolean) {
    return this.active.toggleMasterBlock(masterId, nextBlocked);
  }
  clearMasterReviewFlag(masterId: string) {
    return this.active.clearMasterReviewFlag(masterId);
  }
  clearMasterDebt(master: Master) {
    return this.active.clearMasterDebt(master);
  }
  setMasterDebt(master: Master, newDebt: number, reason?: string) {
    return this.active.setMasterDebt(master, newDebt, reason);
  }
  submitPaymentReceipt(master: Master, amount: number, fileOrDataUrl: File | string, comment?: string) {
    return this.active.submitPaymentReceipt(master, amount, fileOrDataUrl, comment);
  }
  approvePaymentReceipt(receiptId: string, master: Master) {
    return this.active.approvePaymentReceipt(receiptId, master);
  }
  bindMasterTelegram(masterId: string, chatId: string, username: string | undefined, enabled: boolean) {
    return this.active.bindMasterTelegram(masterId, chatId, username, enabled);
  }
  upsertMasterIntegration(integration: Omit<MasterIntegration, 'updatedAt'>) {
    return this.active.upsertMasterIntegration(integration);
  }
  disconnectMasterAvito(masterId: string) {
    return this.active.disconnectMasterAvito(masterId);
  }
  markNotificationsRead() {
    return this.active.markNotificationsRead();
  }
  resetDemoData() {
    return this.active.resetDemoData();
  }
  subscribeRealtime(onChange: () => void) {
    this.serverRealtimeCb = onChange;
    const unsubServer = this.serverPrimary.subscribeRealtime(() => {
      if (this.activeBackend === 'server') {
        onChange();
      }
    });
    return () => {
      unsubServer();
      this.activeUnsubscribe?.();
      this.activeUnsubscribe = null;
      this.serverRealtimeCb = null;
    };
  }
}

export const exchangeRepository: ExchangeRepository = new ResilientExchangeRepository();
