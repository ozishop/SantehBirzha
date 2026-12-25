import {
  INITIAL_ADMINS,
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
import { authorizedFetch } from '../lib/apiClient';
import type {
  AdminAccessLevel,
  AdminMember,
  AppNotification,
  AvitoIntegrationMode,
  ClientPayoutProfile,
  GlobalSettings,
  LeadChannel,
  Master,
  MasterIntegration,
  Order,
  OrderStatus,
  OrderUrgency,
  OrderWorkItem,
  PaymentReceiptSubmission,
  PaymentReceiptTargetType,
  PayoutRequest,
  PriceItem,
  ServiceCategory,
  Transaction,
  UserRole,
  XpHistoryEntry,
} from '../types/domain';
import {
  activateBoosterCard,
  adjustMasterDebt,
  applyAutomaticDebtBlocks,
  applyMasterXpEvent,
  applyTargetedDebtSettlement,
  authenticateAppUser,
  calculateOrderTotal,
  type AppLoginResult,
  cancelOrderByMasterLogic,
  canMasterClaimOrder,
  canRevokeOrDowngradeAdmin,
  clearDemoDataFromSnapshot,
  collectOrderPhotoStoragePaths,
  completeOrderAccounting,
  DEFAULT_CITY,
  type DemoCleanupSummary,
  encodeDistrictStreetWithCity,
  fastDebtPaymentCheck,
  findProfileEmailByPhone,
  formatFullAddress,
  generateCompletionPin,
  type GoogleAuthCompletionInput,
  type GoogleAuthFlowResult,
  type GoogleUserClaimsInput,
  isAdminProfile,
  maskAddressForExchange,
  normalizeAdminAccessLevel,
  normalizeCity,
  normalizeOptionalCity,
  normalizeOrderAutoDeleteSettings,
  normalizePhoneDigits,
  normalizeTelegramUsername,
  parseOrderPhotoList,
  partitionOrdersByAutoDelete,
  partitionTrashedOrdersByRetention,
  pickDefaultMasterId,
  registerMasterWithOptionalInvite,
  resolveClientCancellationConfirmation,
  resolveLocalGoogleAuth,
  serializeOrderPhotoList,
  splitLocationFields,
  validateNewAdminInput,
  validateOrderCompletionInput,
  type InviteRegistrationInput,
  computePayoutOffsetSettlement,
  computeDeterministicClientInviteCode,
  ADMIN_SETTINGS_STORAGE_KEY,
  type AdminBonusSettingsBackup,
  DEFAULT_MIN_PAYOUT_AMOUNT,
  isSafeReceiptUrl,
  maskReferrerNameForMaster,
  mergeSettingsPreservingSaved,
  normalizeClientPayoutKey,
  normalizeMinPayoutAmount,
  normalizeSbpPhone,
  parseAdminSettingsBackup,
  serializeAdminSettingsBackup,
  validatePayoutRequisites,
  validatePayoutRequestAmount,
} from '../utils/exchangeLogic';
import {
  isClientDemoModeEnabled,
  readMasterSessionBackup,
  resolvePreservedMasterId,
  sanitizeMasterProfile,
  shouldFallbackToLocalOnBootstrapError,
} from '../utils/userContract';

class CloudSqlBootstrapError extends Error {
  readonly isServerNotConfigured: boolean;
  constructor(message: string, isServerNotConfigured: boolean) {
    super(message);
    this.name = 'CloudSqlBootstrapError';
    this.isServerNotConfigured = isServerNotConfigured;
  }
}

const MASTER_CITY_OVERRIDES_KEY = 'santehbirzha_master_cities_v1';
const LOCAL_GOOGLE_CLIENTS_KEY = 'santehbirzha_local_google_clients_v1';

export function readAdminBonusSettingsBackup(): AdminBonusSettingsBackup | null {
  if (typeof window === 'undefined') return null;
  try {
    return parseAdminSettingsBackup(window.localStorage.getItem(ADMIN_SETTINGS_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function writeAdminBonusSettingsBackup(
  settings: Pick<
    GlobalSettings,
    'min_payout_amount' | 'referrer_order_percent' | 'referrer_bonus_enabled'
  >
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      ADMIN_SETTINGS_STORAGE_KEY,
      serializeAdminSettingsBackup(settings)
    );
  } catch {
    // ignore storage quota errors
  }
}

interface LocalGoogleClientProfile {
  fullName: string;
  email: string;
  phone: string;
  city: string;
}

function readLocalGoogleClients(): LocalGoogleClientProfile[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_GOOGLE_CLIENTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LocalGoogleClientProfile[]) : [];
  } catch {
    return [];
  }
}

function writeLocalGoogleClient(profile: LocalGoogleClientProfile): void {
  if (typeof window === 'undefined') return;
  try {
    const cleanEmail = profile.email.trim().toLowerCase();
    const list = readLocalGoogleClients().filter(
      (p) => p.email.trim().toLowerCase() !== cleanEmail
    );
    list.unshift({
      fullName: profile.fullName.trim(),
      email: cleanEmail,
      phone: profile.phone.trim(),
      city: normalizeCity(profile.city),
    });
    window.localStorage.setItem(LOCAL_GOOGLE_CLIENTS_KEY, JSON.stringify(list.slice(0, 20)));
  } catch {
    // ignore
  }
}

function readMasterCityOverrides(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(MASTER_CITY_OVERRIDES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && v.trim()) {
        out[k] = normalizeCity(v);
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeMasterCityOverride(masterId: string, city: string): void {
  if (typeof window === 'undefined') return;
  try {
    const current = readMasterCityOverrides();
    current[masterId] = normalizeCity(city);
    window.localStorage.setItem(MASTER_CITY_OVERRIDES_KEY, JSON.stringify(current));
  } catch {
    // ignore
  }
}

function clearMasterCityOverrides(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(MASTER_CITY_OVERRIDES_KEY);
  } catch {
    // ignore
  }
}

function applyMasterCityOverrides(masters: Master[]): Master[] {
  const overrides = readMasterCityOverrides();
  return masters.map((m) => ({
    ...m,
    city: normalizeOptionalCity(overrides[m.id]) || normalizeCity(m.city),
  }));
}

export interface CreateOrderInput {
  source: 'client' | 'master';
  leadChannel?: LeadChannel;
  avitoChatId?: string;
  senderMasterId?: string;
  clientPhone: string;
  clientName?: string;
  city?: string;
  district: string;
  street: string;
  apartment: string;
  urgency: OrderUrgency;
  items: OrderWorkItem[];
  description: string;
  photoUrl?: string;
  photoUrls?: string[];
}

export interface AssignAdminInput {
  masterId?: string;
  fullName?: string;
  phone?: string;
  email?: string;
  city?: string;
  accessLevel: AdminAccessLevel;
  assignedById?: string;
  assignedByName?: string;
}

export interface PersistedSnapshot {
  role: UserRole;
  theme: 'light' | 'dark';
  clientPhone: string;
  clientCity: string;
  activeMasterId: string;
  settings: GlobalSettings;
  priceList: PriceItem[];
  masters: Master[];
  admins: AdminMember[];
  orders: Order[];
  trashedOrders: Order[];
  transactions: Transaction[];
  paymentReceipts: PaymentReceiptSubmission[];
  notifications: AppNotification[];
  integrations: MasterIntegration[];
  payoutRequests?: PayoutRequest[];
  clientPayoutProfiles?: ClientPayoutProfile[];
}

export interface CompleteOrderParams {
  order: Order;
  masters: Master[];
  settings: GlobalSettings;
  finalTotal?: number;
  enteredPin?: string;
  afterPhotoUrl?: string;
}

export interface ReceiptTargetMeta {
  targetType?: PaymentReceiptTargetType;
  creditorMasterId?: string;
  creditorMasterName?: string;
  orderId?: string;
  bankName?: string;
  recipientPhone?: string;
}

export interface ReceiptSettlementResult {
  updatedMaster: Master;
  updatedCreditorMaster?: Master;
  transaction: Transaction | null;
  settledTxIds?: string[];
  settledAmount?: number;
}

export interface ExchangeRepository {
  readonly mode: 'supabase' | 'local';
  loadAll(): Promise<PersistedSnapshot>;
  signInClientByPhone(phone: string): Promise<{ ok: true; requiresOtp: boolean } | { ok: false; error: string }>;
  verifyClientOtp(phone: string, token: string): Promise<{ ok: true } | { ok: false; error: string }>;
  savePreferences(prefs: {
    role: UserRole;
    theme: 'light' | 'dark';
    clientPhone: string;
    clientCity: string;
    activeMasterId: string;
  }): void;
  updateSettings(next: Partial<GlobalSettings>, current: GlobalSettings): Promise<GlobalSettings>;
  purgeExpiredOrders(): Promise<{
    deletedOrderIds: string[];
    deletedCount: number;
    deletedUrgentCount: number;
    deletedPlannedCount: number;
    trashedCount?: number;
    permanentlyDeletedCount?: number;
  }>;
  trashOrder(orderId: string): Promise<Order>;
  restoreOrder(orderId: string): Promise<Order>;
  permanentlyDeleteOrder(orderId: string): Promise<void>;
  emptyOrderTrash(): Promise<{ deletedOrderIds: string[]; deletedCount: number }>;
  addPriceItem(item: Omit<PriceItem, 'id'>): Promise<PriceItem>;
  updatePriceItem(id: string, patch: Partial<PriceItem>): Promise<void>;
  deletePriceItem(id: string): Promise<void>;
  registerMaster(
    masters: Master[],
    input: InviteRegistrationInput
  ): Promise<{ ok: true; master: Master; updatedMasters: Master[]; newTransactions: Transaction[] } | { ok: false; error: string }>;
  loginUser(
    identifier: string,
    context: { masters: Master[]; admins: AdminMember[]; orders: Order[] }
  ): Promise<AppLoginResult>;
  requestPhoneEmailLink(
    params: { phone: string; role: 'client' | 'master' },
    context: { masters: Master[]; admins: AdminMember[] }
  ): Promise<
    | { ok: true; maskedEmail: string; localEmail?: string }
    | { ok: false; error: string }
  >;
  loginWithGoogle(
    params: {
      idToken: string;
      claims: GoogleUserClaimsInput;
      role: 'client' | 'master';
      completion?: GoogleAuthCompletionInput;
      refCode?: string;
    },
    context: { masters: Master[]; admins: AdminMember[] }
  ): Promise<GoogleAuthFlowResult>;
  updateMasterCity(masterId: string, city: string): Promise<string>;
  updateMasterSbp(
    masterId: string,
    sbpPhone: string,
    sbpBankName: string
  ): Promise<{ sbpPhone: string; sbpBankName: string }>;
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
  activateMasterBooster(
    masterId: string,
    boosterId: string,
    targetOrderId?: string,
    context?: { master?: Master; orders?: Order[] }
  ): Promise<{ ok: true; updatedMaster: Master; updatedOrder?: Order } | { ok: false; error: string }>;
  adjustMasterXp(
    masterId: string,
    delta: number,
    reason: string,
    context?: { master?: Master }
  ): Promise<{ ok: true; updatedMaster: Master; entry: XpHistoryEntry } | { ok: false; error: string }>;
  ensureClientReferralProfile(params: {
    clientPhone: string;
    clientName?: string;
    city?: string;
    refCode?: string;
  }): Promise<{ ok: true; profile: ClientPayoutProfile } | { ok: false; error: string }>;
  saveClientPayoutRequisites(params: {
    clientId?: string;
    clientPhone: string;
    clientName?: string;
    payout_phone: string;
    payout_bank: string;
  }): Promise<{ ok: true; profile: ClientPayoutProfile } | { ok: false; error: string }>;
  createPayoutRequest(params: {
    clientPhone: string;
    clientName?: string;
    amount: number;
  }): Promise<{ ok: true; request: PayoutRequest } | { ok: false; error: string }>;
  markPayoutRequestTransferred(params: {
    requestId: string;
    masterId: string;
    receiptUrl: string;
    comment?: string;
  }): Promise<{ ok: true; request: PayoutRequest } | { ok: false; error: string }>;
  confirmPayoutRequestAsClient(params: {
    requestId: string;
    clientPhone: string;
  }): Promise<
    | { ok: true; request: PayoutRequest; transaction: Transaction; nextMasterDebt: number; nextClientBonusBalance: number }
    | { ok: false; error: string }
  >;
  adminConfirmPayoutRequest(requestId: string): Promise<
    | { ok: true; request: PayoutRequest; transaction: Transaction; nextMasterDebt: number; nextClientBonusBalance: number }
    | { ok: false; error: string }
  >;
  adminRejectPayoutRequest(
    requestId: string,
    reason?: string
  ): Promise<{ ok: true; request: PayoutRequest } | { ok: false; error: string }>;
  submitPaymentReceipt(
    master: Master,
    amount: number,
    fileOrDataUrl: File | string,
    comment?: string,
    meta?: ReceiptTargetMeta
  ): Promise<{ receipt: PaymentReceiptSubmission; notification: AppNotification }>;
  approvePaymentReceipt(
    receiptId: string,
    master: Master,
    context?: {
      receipt?: PaymentReceiptSubmission;
      creditorMaster?: Master;
      transactions?: Transaction[];
    }
  ): Promise<ReceiptSettlementResult>;
  confirmP2pReceipt(
    receiptId: string,
    creditorMasterId: string,
    context?: {
      receipt?: PaymentReceiptSubmission;
      debtorMaster?: Master;
      creditorMaster?: Master;
      transactions?: Transaction[];
    }
  ): Promise<ReceiptSettlementResult>;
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
  assignAdmin(
    input: AssignAdminInput,
    currentMasters: Master[],
    currentAdmins: AdminMember[]
  ): Promise<
    | { ok: true; admin: AdminMember; notification?: AppNotification }
    | { ok: false; error: string }
  >;
  updateAdminLevel(
    adminId: string,
    accessLevel: AdminAccessLevel,
    currentAdmins: AdminMember[]
  ): Promise<{ ok: true; admin?: AdminMember } | { ok: false; error: string }>;
  revokeAdmin(
    adminId: string,
    currentAdmins: AdminMember[]
  ): Promise<{ ok: true } | { ok: false; error: string }>;
  resetDemoData(): Promise<{ snapshot: PersistedSnapshot; removed: DemoCleanupSummary }>;
  seedDemoData(): Promise<{ snapshot: PersistedSnapshot }>;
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

function readFileAsDataUrlRaw(file: File): Promise<string> {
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

async function fileToDataUrl(file: File): Promise<string> {
  const rawDataUrl = await readFileAsDataUrlRaw(file);
  if (typeof document === 'undefined' || file.size <= 700_000) {
    return rawDataUrl;
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 1280;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawDataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const compressed = canvas.toDataURL('image/jpeg', 0.82);
        resolve(compressed.length < rawDataUrl.length ? compressed : rawDataUrl);
      } catch {
        resolve(rawDataUrl);
      }
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

class ApiRequestError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
  }
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await authorizedFetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const rawText = await resp.text().catch(() => '');
  let parsed: (T & { error?: string; code?: string }) | null = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText) as T & { error?: string; code?: string };
    } catch {
      parsed = null;
    }
  }
  if (!resp.ok) {
    const serverMsg =
      parsed && typeof parsed.error === 'string' && parsed.error.trim()
        ? parsed.error.trim()
        : `Ошибка сервера (HTTP ${resp.status})`;
    const serverCode =
      parsed && typeof parsed.code === 'string' && parsed.code.trim()
        ? parsed.code.trim()
        : undefined;
    throw new ApiRequestError(serverMsg, resp.status, serverCode);
  }
  return (parsed ?? {}) as T;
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

  savePreferences(prefs: {
    role: UserRole;
    theme: 'light' | 'dark';
    clientPhone: string;
    clientCity: string;
    activeMasterId: string;
  }): void {
    try {
      window.localStorage.setItem('santehbirzha_prefs_v3', JSON.stringify(prefs));
    } catch {
      // ignore
    }
  }

  async loadAll(): Promise<PersistedSnapshot> {
    const resp = await authorizedFetch('/api/db/bootstrap', { cache: 'no-store' });
    const contentType = resp.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new CloudSqlBootstrapError('Server API unavailable', false);
    }
    const payload = (await resp.json()) as {
      configured?: boolean;
      bonusSettingsPersisted?: boolean;
      error?: string;
      snapshot?: Omit<PersistedSnapshot, 'role' | 'theme' | 'clientPhone' | 'clientCity' | 'activeMasterId'>;
    };
    if (!resp.ok || !payload.configured || !payload.snapshot) {
      throw new CloudSqlBootstrapError(
        payload.error || 'База данных Cloud SQL временно недоступна',
        payload.configured === false
      );
    }

    const prefs = this.getPrefs();
    const backupBonusSettings = readAdminBonusSettingsBackup();
    const resolvedSettings = mergeSettingsPreservingSaved({
      defaults: INITIAL_SETTINGS,
      server: payload.snapshot.settings,
      backup: backupBonusSettings,
      serverBonusSettingsPersisted: payload.bonusSettingsPersisted,
    });
    if (payload.bonusSettingsPersisted === true) {
      writeAdminBonusSettingsBackup(resolvedSettings);
    }

    const masters = applyMasterCityOverrides(
      Array.isArray(payload.snapshot.masters) ? payload.snapshot.masters : []
    ).map(sanitizeMasterProfile);
    const admins = Array.isArray(payload.snapshot.admins) ? payload.snapshot.admins : [];
    const isAdminSession =
      typeof window !== 'undefined' &&
      window.localStorage.getItem('santeh_admin_auth') === 'true';
    const defaultMasterId = pickDefaultMasterId(masters, admins);
    const resolvedMasterId = resolvePreservedMasterId({
      masters,
      admins,
      prefsActiveMasterId: prefs.activeMasterId,
      sessionBackup: readMasterSessionBackup(),
      isAdminSession,
      defaultMasterId,
    });
    const resolvedRole =
      prefs.role === 'admin' && !isAdminSession ? 'master' : prefs.role ?? 'master';

    return {
      role: resolvedRole,
      theme: prefs.theme ?? 'light',
      clientPhone: prefs.clientPhone ?? '',
      clientCity: normalizeCity(prefs.clientCity),
      activeMasterId: resolvedMasterId,
      settings: resolvedSettings,
      priceList: Array.isArray(payload.snapshot.priceList) ? payload.snapshot.priceList : [],
      masters,
      admins,
      orders: (payload.snapshot.orders ?? []).map((o) => ({ ...o, city: normalizeCity(o.city) })),
      trashedOrders: (payload.snapshot.trashedOrders ?? []).map((o) => ({
        ...o,
        city: normalizeCity(o.city),
      })),
      transactions: payload.snapshot.transactions,
      paymentReceipts: payload.snapshot.paymentReceipts,
      notifications: payload.snapshot.notifications,
      integrations: payload.snapshot.integrations,
      payoutRequests: Array.isArray(payload.snapshot.payoutRequests)
        ? payload.snapshot.payoutRequests
        : [],
      clientPayoutProfiles: Array.isArray(payload.snapshot.clientPayoutProfiles)
        ? payload.snapshot.clientPayoutProfiles
        : [],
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
    writeAdminBonusSettingsBackup(data.settings);
    return data.settings;
  }

  async purgeExpiredOrders() {
    const data = await apiJson<{
      ok: boolean;
      deletedOrderIds: string[];
      deletedCount: number;
      deletedUrgentCount: number;
      deletedPlannedCount: number;
      trashedCount?: number;
      permanentlyDeletedCount?: number;
    }>('/api/db/orders/purge-expired', {
      method: 'POST',
    });
    return {
      deletedOrderIds: data.deletedOrderIds ?? [],
      deletedCount: Number(data.deletedCount ?? 0),
      deletedUrgentCount: Number(data.deletedUrgentCount ?? 0),
      deletedPlannedCount: Number(data.deletedPlannedCount ?? 0),
      trashedCount: Number(data.trashedCount ?? data.deletedCount ?? 0),
      permanentlyDeletedCount: Number(data.permanentlyDeletedCount ?? 0),
    };
  }

  async trashOrder(orderId: string): Promise<Order> {
    const data = await apiJson<{ ok: boolean; order: Order }>(
      `/api/db/orders/${encodeURIComponent(orderId)}/trash`,
      { method: 'POST' }
    );
    return { ...data.order, city: normalizeCity(data.order.city) };
  }

  async restoreOrder(orderId: string): Promise<Order> {
    const data = await apiJson<{ ok: boolean; order: Order }>(
      `/api/db/orders/${encodeURIComponent(orderId)}/restore`,
      { method: 'POST' }
    );
    return { ...data.order, city: normalizeCity(data.order.city) };
  }

  async permanentlyDeleteOrder(orderId: string): Promise<void> {
    await apiJson(`/api/db/orders/${encodeURIComponent(orderId)}`, {
      method: 'DELETE',
    });
  }

  async emptyOrderTrash(): Promise<{ deletedOrderIds: string[]; deletedCount: number }> {
    const data = await apiJson<{ ok: boolean; deletedOrderIds: string[]; deletedCount: number }>(
      '/api/db/orders/trash/empty',
      { method: 'POST' }
    );
    return {
      deletedOrderIds: data.deletedOrderIds ?? [],
      deletedCount: Number(data.deletedCount ?? 0),
    };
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
      const cleanCity = normalizeCity(input.city);
      const data = await apiJson<{ master: Master }>('/api/db/masters/register', {
        method: 'POST',
        body: JSON.stringify({ ...input, city: cleanCity }),
      });
      writeMasterCityOverride(data.master.id, cleanCity);
      const fresh = await this.loadAll();
      const created = fresh.masters.find((m) => m.id === data.master.id) ?? {
        ...data.master,
        city: cleanCity,
      };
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

  async loginUser(
    identifier: string,
    context: { masters: Master[]; admins: AdminMember[]; orders: Order[] }
  ): Promise<AppLoginResult> {
    try {
      const data = await apiJson<AppLoginResult>('/api/db/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier }),
      });
      return data;
    } catch (err) {
      if (err instanceof TypeError) {
        return authenticateAppUser(identifier, context.masters, context.admins, context.orders);
      }
      const msg = err instanceof Error ? err.message : 'Ошибка входа в приложение';
      if (msg.includes('Failed to fetch') || msg.includes('NetworkError')) {
        return authenticateAppUser(identifier, context.masters, context.admins, context.orders);
      }
      return { ok: false, error: msg };
    }
  }

  async requestPhoneEmailLink(
    params: { phone: string; role: 'client' | 'master' },
    context: { masters: Master[]; admins: AdminMember[] }
  ): Promise<
    | { ok: true; maskedEmail: string; localEmail?: string }
    | { ok: false; error: string }
  > {
    try {
      const data = await apiJson<{ ok: true; maskedEmail: string }>(
        '/api/db/auth/phone-email-link',
        {
          method: 'POST',
          body: JSON.stringify(params),
        }
      );
      return { ok: true, maskedEmail: data.maskedEmail };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Не удалось отправить письмо на привязанный email.';
      if (err instanceof TypeError || msg.includes('Failed to fetch') || msg.includes('NetworkError')) {
        const localFound = findProfileEmailByPhone({
          phone: params.phone,
          role: params.role,
          masters: context.masters,
          admins: context.admins,
          clientProfiles: readLocalGoogleClients(),
        });
        if (!localFound.ok) {
          return { ok: false, error: localFound.error };
        }
        return {
          ok: true,
          maskedEmail: localFound.maskedEmail,
          localEmail: localFound.email,
        };
      }
      return { ok: false, error: msg };
    }
  }

  async loginWithGoogle(
    params: {
      idToken: string;
      claims: GoogleUserClaimsInput;
      role: 'client' | 'master';
      completion?: GoogleAuthCompletionInput;
      refCode?: string;
    },
    context: { masters: Master[]; admins: AdminMember[] }
  ): Promise<GoogleAuthFlowResult> {
    try {
      const data = await apiJson<GoogleAuthFlowResult>('/api/db/auth/firebase', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.idToken}`,
        },
        body: JSON.stringify({
          role: params.role,
          completion: params.completion,
          refCode: params.refCode,
        }),
      });
      if (data.ok && data.status === 'authenticated' && data.master) {
        const cleanCity = normalizeCity(data.master.city);
        writeMasterCityOverride(data.master.id, cleanCity);
        if (data.isNewRegistration) {
          try {
            const fresh = await this.loadAll();
            return {
              ...data,
              master: fresh.masters.find((m) => m.id === data.master!.id) ?? {
                ...data.master,
                city: cleanCity,
              },
              updatedMasters: fresh.masters,
              newTransactions: data.newTransactions ?? fresh.transactions,
            };
          } catch {
            return data;
          }
        }
      }
      if (data.ok && data.status === 'authenticated' && data.accountType === 'client' && data.referralAttributed) {
        try {
          const fresh = await this.loadAll();
          return {
            ...data,
            updatedMasters: fresh.masters,
          };
        } catch {
          return data;
        }
      }
      return data;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ошибка входа Firebase';
      if (
        err instanceof TypeError ||
        msg.includes('Failed to fetch') ||
        msg.includes('NetworkError')
      ) {
        const localRes = resolveLocalGoogleAuth({
          role: params.role,
          claims: params.claims,
          masters: context.masters,
          admins: context.admins,
          clientProfiles: readLocalGoogleClients(),
          completion: params.completion,
          refCode: params.refCode,
        });
        if (
          localRes.ok &&
          localRes.status === 'authenticated' &&
          localRes.accountType === 'client' &&
          localRes.email &&
          localRes.clientPhone
        ) {
          writeLocalGoogleClient({
            fullName: localRes.clientName || 'Клиент',
            email: localRes.email,
            phone: localRes.clientPhone,
            city: localRes.clientCity || DEFAULT_CITY,
          });
        }
        return localRes;
      }
      return { ok: false, error: msg };
    }
  }

  async updateMasterCity(masterId: string, city: string): Promise<string> {
    const cleanCity = normalizeCity(city);
    writeMasterCityOverride(masterId, cleanCity);
    try {
      await apiJson(`/api/db/masters/${encodeURIComponent(masterId)}/city`, {
        method: 'POST',
        body: JSON.stringify({ city: cleanCity }),
      });
    } catch {
      // Keep local override if backend/column is not ready
    }
    return cleanCity;
  }

  async updateMasterSbp(
    masterId: string,
    sbpPhone: string,
    sbpBankName: string
  ): Promise<{ sbpPhone: string; sbpBankName: string }> {
    const data = await apiJson<{ ok: boolean; sbpPhone: string; sbpBankName: string }>(
      `/api/db/masters/${encodeURIComponent(masterId)}/sbp`,
      {
        method: 'POST',
        body: JSON.stringify({
          sbpPhone: sbpPhone.trim(),
          sbpBankName: sbpBankName.trim(),
        }),
      }
    );
    return {
      sbpPhone: data.sbpPhone ?? sbpPhone.trim(),
      sbpBankName: data.sbpBankName ?? sbpBankName.trim(),
    };
  }

  async uploadJobPhoto(orderId: string, fileOrDataUrl: File | string): Promise<string> {
    if (typeof fileOrDataUrl === 'string') return fileOrDataUrl;
    const dataUrl = await fileToDataUrl(fileOrDataUrl);
    try {
      const ext = fileOrDataUrl.name.split('.').pop()?.toLowerCase() || 'jpg';
      const uniqueSuffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const res = await apiJson<{ url: string }>('/api/db/upload-photo', {
        method: 'POST',
        body: JSON.stringify({
          bucket: 'order-photos',
          objectPath: `${orderId}/photo-${uniqueSuffix}.${ext}`,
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
    const fastBonus = fastDebtPaymentCheck({
      master: localAdj.updatedMaster,
      prevOldestUnpaidDebtAt: master.oldestUnpaidDebtAt,
    });
    return {
      updatedMaster: fastBonus.updatedMaster,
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
    comment?: string,
    meta?: ReceiptTargetMeta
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

    const targetType: PaymentReceiptTargetType =
      meta?.targetType === 'p2p_master' ? 'p2p_master' : 'platform';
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
        targetType,
        creditorMasterId: meta?.creditorMasterId,
        orderId: meta?.orderId,
        bankName: meta?.bankName,
        recipientPhone: meta?.recipientPhone,
      }),
    });

    return {
      receipt: data.receipt,
      notification: data.notification ?? {
        id: `notif-${Date.now()}`,
        targetRole: 'admin' as const,
        targetMasterId: master.id,
        title: `Чек СБП от ${master.fullName}`,
        message: `Мастер прикрепил чек на сумму ${amount} ₽.`,
        isRead: false,
        createdAt: new Date().toISOString(),
      },
    };
  }

  async approvePaymentReceipt(
    receiptId: string,
    master: Master,
    context?: {
      receipt?: PaymentReceiptSubmission;
      creditorMaster?: Master;
      transactions?: Transaction[];
    }
  ): Promise<ReceiptSettlementResult> {
    const data = await apiJson<{
      ok: boolean;
      transaction: Transaction | null;
      settledAmount?: number;
      nextDebtBalance?: number;
      nextIsBlocked?: boolean;
    }>(`/api/db/receipts/${encodeURIComponent(receiptId)}/approve`, {
      method: 'POST',
      body: JSON.stringify({ masterId: master.id }),
    });

    const receipt = context?.receipt;
    const localSettled = receipt
      ? applyTargetedDebtSettlement({
          master,
          creditorMaster: context?.creditorMaster,
          amount: receipt.amount || master.debtBalance,
          targetType: receipt.targetType ?? 'platform',
          creditorMasterId: receipt.creditorMasterId,
          bankName: receipt.bankName,
          recipientPhone: receipt.recipientPhone,
          transactions: context?.transactions ?? [],
          reason: 'Подтверждено администратором',
        })
      : {
          ...adjustMasterDebt(master, { mode: 'clear' }),
          updatedCreditorMaster: context?.creditorMaster,
          settledTxIds: [] as string[],
          settledAmount: master.debtBalance,
        };

    const rawUpdatedMaster: Master =
      typeof data.nextDebtBalance === 'number'
        ? {
            ...localSettled.updatedMaster,
            debtBalance: data.nextDebtBalance,
            isBlocked:
              typeof data.nextIsBlocked === 'boolean'
                ? data.nextIsBlocked
                : data.nextDebtBalance === 0
                ? false
                : localSettled.updatedMaster.isBlocked,
            oldestUnpaidDebtAt:
              data.nextDebtBalance === 0 ? undefined : localSettled.updatedMaster.oldestUnpaidDebtAt,
          }
        : localSettled.updatedMaster;

    const updatedMaster =
      rawUpdatedMaster.debtBalance === 0 && master.debtBalance > 0
        ? fastDebtPaymentCheck({
            master: rawUpdatedMaster,
            prevOldestUnpaidDebtAt: master.oldestUnpaidDebtAt,
          }).updatedMaster
        : rawUpdatedMaster;

    const localTx =
      'paymentTransaction' in localSettled
        ? localSettled.paymentTransaction
        : localSettled.transaction;

    return {
      updatedMaster,
      updatedCreditorMaster: localSettled.updatedCreditorMaster,
      transaction: data.transaction ?? localTx ?? null,
      settledTxIds: localSettled.settledTxIds,
      settledAmount: data.settledAmount ?? localSettled.settledAmount,
    };
  }

  async confirmP2pReceipt(
    receiptId: string,
    creditorMasterId: string,
    context?: {
      receipt?: PaymentReceiptSubmission;
      debtorMaster?: Master;
      creditorMaster?: Master;
      transactions?: Transaction[];
    }
  ): Promise<ReceiptSettlementResult> {
    const data = await apiJson<{
      ok: boolean;
      transaction: Transaction | null;
      settledAmount?: number;
      nextDebtBalance?: number;
      nextIsBlocked?: boolean;
    }>(`/api/db/receipts/${encodeURIComponent(receiptId)}/confirm-p2p`, {
      method: 'POST',
      body: JSON.stringify({ creditorMasterId }),
    });

    const fallbackDebtor: Master = context?.debtorMaster ?? {
      id: context?.receipt?.masterId ?? '',
      fullName: 'Мастер',
      phone: '',
      rating: 0,
      ratingScore: 0,
      xp: 0,
      league: 'novice',
      reviewsCount: 0,
      completedOrders: 0,
      verifiedByInvite: false,
      inviteCode: '',
      earnedFromReferrals: 0,
      receivableBalance: 0,
      debtBalance: 0,
      isBlocked: false,
      unconfirmedCancellations: 0,
      needsAdminReview: false,
      telegramNotificationsEnabled: false,
      joinedAt: new Date().toISOString(),
    };

    const localSettled = applyTargetedDebtSettlement({
      master: fallbackDebtor,
      creditorMaster: context?.creditorMaster,
      amount: context?.receipt?.amount ?? fallbackDebtor.debtBalance,
      targetType: 'p2p_master',
      creditorMasterId,
      bankName: context?.receipt?.bankName,
      recipientPhone: context?.receipt?.recipientPhone,
      transactions: context?.transactions ?? [],
      reason: 'Подтверждено мастером-получателем',
    });

    const rawUpdatedMaster: Master =
      typeof data.nextDebtBalance === 'number'
        ? {
            ...localSettled.updatedMaster,
            debtBalance: data.nextDebtBalance,
            isBlocked:
              typeof data.nextIsBlocked === 'boolean'
                ? data.nextIsBlocked
                : data.nextDebtBalance === 0
                ? false
                : localSettled.updatedMaster.isBlocked,
            oldestUnpaidDebtAt:
              data.nextDebtBalance === 0 ? undefined : localSettled.updatedMaster.oldestUnpaidDebtAt,
          }
        : localSettled.updatedMaster;

    const updatedMaster =
      rawUpdatedMaster.debtBalance === 0 && fallbackDebtor.debtBalance > 0
        ? fastDebtPaymentCheck({
            master: rawUpdatedMaster,
            prevOldestUnpaidDebtAt: fallbackDebtor.oldestUnpaidDebtAt,
          }).updatedMaster
        : rawUpdatedMaster;

    return {
      updatedMaster,
      updatedCreditorMaster: localSettled.updatedCreditorMaster,
      transaction: data.transaction ?? localSettled.paymentTransaction,
      settledTxIds: localSettled.settledTxIds,
      settledAmount: data.settledAmount ?? localSettled.settledAmount,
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

  async assignAdmin(
    input: AssignAdminInput
  ): Promise<
    | { ok: true; admin: AdminMember; notification?: AppNotification }
    | { ok: false; error: string }
  > {
    try {
      const data = await apiJson<{ admin: AdminMember; notification?: AppNotification }>(
        '/api/db/admins/assign',
        {
          method: 'POST',
          body: JSON.stringify(input),
        }
      );
      return { ok: true, admin: data.admin, notification: data.notification };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Ошибка назначения администратора',
      };
    }
  }

  async updateAdminLevel(
    adminId: string,
    accessLevel: AdminAccessLevel
  ): Promise<{ ok: true; admin?: AdminMember } | { ok: false; error: string }> {
    try {
      const data = await apiJson<{ admin: AdminMember }>(
        `/api/db/admins/${encodeURIComponent(adminId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ accessLevel }),
        }
      );
      return { ok: true, admin: data.admin };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Ошибка обновления прав администратора',
      };
    }
  }

  async revokeAdmin(adminId: string): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
      await apiJson(`/api/db/admins/${encodeURIComponent(adminId)}`, {
        method: 'DELETE',
      });
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Ошибка снятия прав администратора',
      };
    }
  }

  async resetDemoData(): Promise<{ snapshot: PersistedSnapshot; removed: DemoCleanupSummary }> {
    clearMasterCityOverrides();
    const res = await apiJson<{ ok: boolean; removed?: DemoCleanupSummary }>('/api/db/reset-demo', {
      method: 'POST',
    });
    const snapshot = await this.loadAll();
    return {
      snapshot,
      removed: res.removed ?? {
        masters: 0,
        orders: 0,
        transactions: 0,
        receipts: 0,
        integrations: 0,
      },
    };
  }

  async seedDemoData(): Promise<{ snapshot: PersistedSnapshot }> {
    clearMasterCityOverrides();
    await apiJson('/api/db/seed-demo', {
      method: 'POST',
    });
    const snapshot = await this.loadAll();
    return { snapshot };
  }

  async activateMasterBooster(
    masterId: string,
    boosterId: string,
    targetOrderId?: string
  ): Promise<{ ok: true; updatedMaster: Master; updatedOrder?: Order } | { ok: false; error: string }> {
    try {
      const data = await apiJson<{ ok: boolean; master: Master; order?: Order }>(
        `/api/db/masters/${encodeURIComponent(masterId)}/boosters/activate`,
        {
          method: 'POST',
          body: JSON.stringify({ boosterId, targetOrderId }),
        }
      );
      return {
        ok: true,
        updatedMaster: sanitizeMasterProfile(data.master),
        updatedOrder: data.order ? { ...data.order, city: normalizeCity(data.order.city) } : undefined,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Не удалось активировать бустер',
      };
    }
  }

  async adjustMasterXp(
    masterId: string,
    delta: number,
    reason: string
  ): Promise<{ ok: true; updatedMaster: Master; entry: XpHistoryEntry } | { ok: false; error: string }> {
    try {
      const data = await apiJson<{ ok: boolean; master: Master; entry: XpHistoryEntry }>(
        `/api/db/masters/${encodeURIComponent(masterId)}/xp`,
        {
          method: 'POST',
          body: JSON.stringify({ delta, reason }),
        }
      );
      return {
        ok: true,
        updatedMaster: sanitizeMasterProfile(data.master),
        entry: data.entry,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Не удалось изменить баллы мастера',
      };
    }
  }

  async ensureClientReferralProfile(params: {
    clientPhone: string;
    clientName?: string;
    city?: string;
    refCode?: string;
  }): Promise<{ ok: true; profile: ClientPayoutProfile } | { ok: false; error: string }> {
    try {
      const qs = new URLSearchParams({
        phone: params.clientPhone,
        ensure: '1',
      });
      if (params.clientName?.trim()) qs.set('name', params.clientName.trim());
      if (params.city?.trim()) qs.set('city', params.city.trim());
      if (params.refCode?.trim()) qs.set('refCode', params.refCode.trim());
      const data = await apiJson<{ profile: ClientPayoutProfile }>(
        `/api/db/client/payout-profile?${qs.toString()}`
      );
      return { ok: true, profile: data.profile };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Не удалось загрузить реферальный код заказчика',
      };
    }
  }

  async saveClientPayoutRequisites(params: {
    clientId?: string;
    clientPhone: string;
    clientName?: string;
    payout_phone: string;
    payout_bank: string;
  }): Promise<{ ok: true; profile: ClientPayoutProfile } | { ok: false; error: string }> {
    const normalizedPayoutPhone = normalizeSbpPhone(params.payout_phone);
    const validation = validatePayoutRequisites({
      payout_phone: normalizedPayoutPhone,
      payout_bank: params.payout_bank,
    });
    if (!validation.ok) {
      return {
        ok: false,
        error: `Ошибка сохранения реквизитов СБП. ${validation.error}`,
      };
    }

    const rawClientPhone = String(params.clientPhone || '').trim();
    const effectiveClientPhone =
      normalizePhoneDigits(rawClientPhone).length >= 10
        ? normalizeSbpPhone(rawClientPhone)
        : validation.payout_phone;
    if (!normalizeClientPayoutKey(effectiveClientPhone)) {
      return {
        ok: false,
        error: 'Ошибка сохранения реквизитов СБП. Укажите корректный телефон аккаунта заказчика.',
      };
    }

    try {
      const data = await apiJson<{ ok: boolean; profile: ClientPayoutProfile }>(
        '/api/db/client/payout-requisites',
        {
          method: 'PUT',
          body: JSON.stringify({
            clientId: params.clientId || undefined,
            clientPhone: effectiveClientPhone,
            clientName: params.clientName?.trim() || undefined,
            payout_phone: validation.payout_phone,
            payout_bank: validation.payout_bank,
          }),
        }
      );
      return { ok: true, profile: data.profile };
    } catch (err) {
      const status = err instanceof ApiRequestError ? err.status : undefined;
      const code = err instanceof ApiRequestError ? err.code : undefined;
      const rawMessage = err instanceof Error ? err.message : String(err);
      console.error('[saveClientPayoutRequisites] error:', {
        status,
        code,
        message: rawMessage,
      });

      if (status === 401 || status === 403) {
        return {
          ok: false,
          error: `Ошибка сохранения реквизитов СБП. Нет прав доступа или истекла сессия (HTTP ${status}).`,
        };
      }
      if (err instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(rawMessage)) {
        return {
          ok: false,
          error: 'Ошибка сохранения реквизитов СБП. Не удалось подключиться к серверу, проверьте сеть и повторите попытку.',
        };
      }
      if (rawMessage.startsWith('Ошибка сохранения реквизитов СБП')) {
        return { ok: false, error: rawMessage };
      }
      return {
        ok: false,
        error: rawMessage
          ? `Ошибка сохранения реквизитов СБП. ${rawMessage}`
          : 'Ошибка сохранения реквизитов СБП.',
      };
    }
  }

  async createPayoutRequest(params: {
    clientPhone: string;
    clientName?: string;
    amount: number;
  }): Promise<{ ok: true; request: PayoutRequest } | { ok: false; error: string }> {
    try {
      const data = await apiJson<{ ok: boolean; request: PayoutRequest }>(
        '/api/db/payout-requests',
        { method: 'POST', body: JSON.stringify(params) }
      );
      return { ok: true, request: data.request };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Не удалось создать заявку на вывод',
      };
    }
  }

  async markPayoutRequestTransferred(params: {
    requestId: string;
    masterId: string;
    receiptUrl: string;
    comment?: string;
  }): Promise<{ ok: true; request: PayoutRequest } | { ok: false; error: string }> {
    try {
      const data = await apiJson<{ ok: boolean; request: PayoutRequest }>(
        `/api/db/payout-requests/${encodeURIComponent(params.requestId)}/mark-transferred`,
        {
          method: 'POST',
          body: JSON.stringify({
            masterId: params.masterId,
            receiptUrl: params.receiptUrl,
            comment: params.comment,
          }),
        }
      );
      return { ok: true, request: data.request };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Не удалось зафиксировать перевод',
      };
    }
  }

  async confirmPayoutRequestAsClient(params: {
    requestId: string;
    clientPhone: string;
  }): Promise<
    | { ok: true; request: PayoutRequest; transaction: Transaction; nextMasterDebt: number; nextClientBonusBalance: number }
    | { ok: false; error: string }
  > {
    try {
      const data = await apiJson<{
        ok: true;
        request: PayoutRequest;
        transaction: Transaction;
        nextMasterDebt: number;
        nextClientBonusBalance: number;
      }>(`/api/db/payout-requests/${encodeURIComponent(params.requestId)}/confirm-client`, {
        method: 'POST',
        body: JSON.stringify({ clientPhone: params.clientPhone }),
      });
      return data;
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Не удалось подтвердить получение',
      };
    }
  }

  async adminConfirmPayoutRequest(requestId: string): Promise<
    | { ok: true; request: PayoutRequest; transaction: Transaction; nextMasterDebt: number; nextClientBonusBalance: number }
    | { ok: false; error: string }
  > {
    try {
      const data = await apiJson<{
        ok: true;
        request: PayoutRequest;
        transaction: Transaction;
        nextMasterDebt: number;
        nextClientBonusBalance: number;
      }>(`/api/db/payout-requests/${encodeURIComponent(requestId)}/admin-confirm`, {
        method: 'POST',
      });
      return data;
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Не удалось подтвердить заявку',
      };
    }
  }

  async adminRejectPayoutRequest(
    requestId: string,
    reason?: string
  ): Promise<{ ok: true; request: PayoutRequest } | { ok: false; error: string }> {
    try {
      const data = await apiJson<{ ok: true; request: PayoutRequest }>(
        `/api/db/payout-requests/${encodeURIComponent(requestId)}/admin-reject`,
        { method: 'POST', body: JSON.stringify({ reason }) }
      );
      return data;
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Не удалось отклонить заявку',
      };
    }
  }

  subscribeRealtime(onChange: () => void): () => void {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        onChange();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    const intervalId = window.setInterval(onChange, 8_000);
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

  savePreferences(prefs: {
    role: UserRole;
    theme: 'light' | 'dark';
    clientPhone: string;
    clientCity: string;
    activeMasterId: string;
  }): void {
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
    const rawSettings: GlobalSettings = settingsRow
      ? {
          p2pRewardEnabled: Boolean(settingsRow.referral_percent_enabled),
          p2pRewardPercent: Number(settingsRow.referral_percent),
          p2pFixedBonus: Number(settingsRow.fixed_lead_bonus),
          platformFeePercent: Number(settingsRow.platform_fee_percent),
          maxDebtLimit: Number(settingsRow.max_debt_limit ?? 3000),
          debtGraceHours: Number(settingsRow.debt_grace_hours ?? 48),
          ...normalizeOrderAutoDeleteSettings({
            urgentOrderAutoDeleteEnabled: Boolean(settingsRow.urgent_order_auto_delete_enabled),
            urgentOrderAutoDeleteDays: Number(settingsRow.urgent_order_auto_delete_days ?? 7),
            plannedOrderAutoDeleteEnabled: Boolean(settingsRow.planned_order_auto_delete_enabled),
            plannedOrderAutoDeleteDays: Number(settingsRow.planned_order_auto_delete_days ?? 14),
            orderTrashAutoDeleteEnabled:
              typeof settingsRow.order_trash_auto_delete_enabled === 'boolean'
                ? settingsRow.order_trash_auto_delete_enabled
                : true,
            orderTrashRetentionDays: Number(settingsRow.order_trash_retention_days ?? 30),
          }),
          platformSbpPhone:
            typeof settingsRow.platform_sbp_phone === 'string' && settingsRow.platform_sbp_phone.trim()
              ? settingsRow.platform_sbp_phone.trim()
              : '+7 (999) 777-55-33',
          platformSbpBankName:
            typeof settingsRow.platform_sbp_bank_name === 'string' && settingsRow.platform_sbp_bank_name.trim()
              ? settingsRow.platform_sbp_bank_name.trim()
              : 'Сбербанк',
          ...(settingsRow.min_payout_amount !== null && settingsRow.min_payout_amount !== undefined
            ? { min_payout_amount: Number(settingsRow.min_payout_amount) }
            : {}),
          ...(settingsRow.referrer_order_percent !== null && settingsRow.referrer_order_percent !== undefined
            ? { referrer_order_percent: Number(settingsRow.referrer_order_percent) }
            : {}),
          ...(typeof settingsRow.referrer_bonus_enabled === 'boolean'
            ? { referrer_bonus_enabled: settingsRow.referrer_bonus_enabled }
            : {}),
        }
      : INITIAL_SETTINGS;

    const settings = mergeSettingsPreservingSaved({
      defaults: INITIAL_SETTINGS,
      server: rawSettings,
      backup: readAdminBonusSettingsBackup(),
      serverBonusSettingsPersisted: Boolean(
        settingsRow &&
          (settingsRow.min_payout_amount != null ||
            settingsRow.referrer_order_percent != null ||
            typeof settingsRow.referrer_bonus_enabled === 'boolean')
      ),
    });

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

    const overrides = readMasterCityOverrides();
    const rawMasters: Master[] = profileRows
      .filter((p) => p.role === 'master')
      .map((p) => ({
        id: p.id,
        fullName: p.full_name,
        phone: p.phone,
        city:
          normalizeOptionalCity(overrides[p.id]) ||
          normalizeOptionalCity((p as { city?: string | null }).city) ||
          DEFAULT_CITY,
        rating: Number(p.rating ?? 0),
        ratingScore: Number(p.rating_score ?? 0),
        xp: Number(p.rating_score ?? 0),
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
        sbpPhone: (p.sbp_phone as string | null) ?? undefined,
        sbpBankName: (p.sbp_bank_name as string | null) ?? undefined,
        joinedAt: p.created_at,
      }));

    const masters = applyAutomaticDebtBlocks(rawMasters, settings);

    const orderById = new Map<string, Order>();
    const mapOrderRow = (o: Record<string, unknown>): Order => {
      const { city, district, street } = splitLocationFields(
        String(o.district_street ?? ''),
        (o.city as string | null | undefined) ?? null
      );
      const { apartment, phone } = parseFullAddressPhone(o.full_address_phone as string | null);
      const cancelledMasterId = (o.cancelled_by_master_id as string | null) ?? undefined;
      const photoUrls = parseOrderPhotoList(o.photo_url as string | null);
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
        city,
        district,
        street,
        apartment,
        urgency: o.is_urgent ? 'emergency' : 'planned',
        items: Array.isArray(o.items_json) ? (o.items_json as OrderWorkItem[]) : [],
        totalPrice: Number(o.total_price ?? 0),
        description: String(o.description ?? ''),
        photoUrl: photoUrls[0],
        photoUrls,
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
        creditorMasterId: (tx.creditor_master_id as string | null) ?? undefined,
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
      targetType: r.target_type === 'p2p_master' ? ('p2p_master' as PaymentReceiptTargetType) : 'platform',
      creditorMasterId: (r.creditor_master_id as string | null) ?? undefined,
      orderId: (r.order_id as string | null) ?? undefined,
      bankName: (r.bank_name as string | null) ?? undefined,
      recipientPhone: (r.recipient_phone as string | null) ?? undefined,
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
      clientCity: normalizeCity(prefs.clientCity),
      activeMasterId: prefs.activeMasterId ?? masters[0]?.id ?? 'm-1',
      settings,
      priceList: priceList.length > 0 ? priceList : INITIAL_PRICE_LIST,
      masters,
      admins: INITIAL_ADMINS,
      orders: Array.from(orderById.values()).filter((o) => !o.deletedAt),
      trashedOrders: Array.from(orderById.values()).filter((o) => Boolean(o.deletedAt)),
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
    const merged: GlobalSettings = {
      ...current,
      ...next,
      ...normalizeOrderAutoDeleteSettings(next, current),
    };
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
          urgent_order_auto_delete_enabled: merged.urgentOrderAutoDeleteEnabled,
          urgent_order_auto_delete_days: merged.urgentOrderAutoDeleteDays,
          planned_order_auto_delete_enabled: merged.plannedOrderAutoDeleteEnabled,
          planned_order_auto_delete_days: merged.plannedOrderAutoDeleteDays,
          order_trash_auto_delete_enabled: merged.orderTrashAutoDeleteEnabled,
          order_trash_retention_days: merged.orderTrashRetentionDays,
          platform_sbp_phone: merged.platformSbpPhone || '+7 (999) 777-55-33',
          platform_sbp_bank_name: merged.platformSbpBankName || 'Сбербанк',
          updated_at: new Date().toISOString(),
        })
        .eq('id', 1);
    }
    writeAdminBonusSettingsBackup(merged);
    return merged;
  }

  async purgeExpiredOrders() {
    if (!supabase) {
      return {
        deletedOrderIds: [],
        deletedCount: 0,
        deletedUrgentCount: 0,
        deletedPlannedCount: 0,
      };
    }
    const snap = await this.loadAll();
    const { expired, expiredUrgentCount, expiredPlannedCount } = partitionOrdersByAutoDelete(
      snap.orders,
      snap.settings
    );
    const expiredIds = expired.map((o) => o.id);
    if (expiredIds.length > 0) {
      await supabase
        .from('orders')
        .update({ deleted_at: new Date().toISOString(), deleted_reason: 'auto_expired' })
        .in('id', expiredIds);
    }
    return {
      deletedOrderIds: expiredIds,
      deletedCount: expiredIds.length,
      deletedUrgentCount: expiredUrgentCount,
      deletedPlannedCount: expiredPlannedCount,
    };
  }

  async trashOrder(orderId: string): Promise<Order> {
    if (!supabase) throw new Error('Supabase не настроен');
    const nowIso = new Date().toISOString();
    await supabase
      .from('orders')
      .update({ deleted_at: nowIso, deleted_reason: 'manual_admin' })
      .eq('id', orderId);
    const snap = await this.loadAll();
    const found = snap.trashedOrders.find((o) => o.id === orderId) ?? snap.orders.find((o) => o.id === orderId);
    if (!found) throw new Error('Заказ не найден');
    return { ...found, deletedAt: nowIso, deletedReason: 'manual_admin' };
  }

  async restoreOrder(orderId: string): Promise<Order> {
    if (!supabase) throw new Error('Supabase не настроен');
    const nowIso = new Date().toISOString();
    await supabase
      .from('orders')
      .update({ deleted_at: null, deleted_reason: null, restored_at: nowIso })
      .eq('id', orderId);
    const snap = await this.loadAll();
    const found = snap.orders.find((o) => o.id === orderId);
    if (!found) throw new Error('Заказ не найден');
    return { ...found, deletedAt: undefined, deletedReason: undefined, restoredAt: nowIso };
  }

  async permanentlyDeleteOrder(orderId: string): Promise<void> {
    if (!supabase) return;
    await supabase.from('orders').delete().eq('id', orderId);
  }

  async emptyOrderTrash(): Promise<{ deletedOrderIds: string[]; deletedCount: number }> {
    if (!supabase) return { deletedOrderIds: [], deletedCount: 0 };
    const snap = await this.loadAll();
    const ids = snap.trashedOrders.map((o) => o.id);
    if (ids.length > 0) {
      await supabase.from('orders').delete().in('id', ids);
    }
    return { deletedOrderIds: ids, deletedCount: ids.length };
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
    const cleanCity = normalizeCity(input.city);
    let { data, error } = await supabase.rpc('register_master_with_invite', {
      p_full_name: input.fullName,
      p_phone: input.phone,
      p_invite_code: input.inviteCode?.trim() || null,
      p_city: cleanCity,
    });
    if (error && error.message.toLowerCase().includes('p_city')) {
      const retry = await supabase.rpc('register_master_with_invite', {
        p_full_name: input.fullName,
        p_phone: input.phone,
        p_invite_code: input.inviteCode?.trim() || null,
      });
      data = retry.data;
      error = retry.error;
    }
    if (error) return { ok: false as const, error: error.message };
    if (data?.id) {
      writeMasterCityOverride(String(data.id), cleanCity);
    }
    const fresh = await this.loadAll();
    const created = fresh.masters.find((m) => m.id === data.id) ?? fresh.masters[0];
    return {
      ok: true as const,
      master: created,
      updatedMasters: fresh.masters.length > 0 ? fresh.masters : masters,
      newTransactions: fresh.transactions,
    };
  }

  async loginUser(
    identifier: string,
    context: { masters: Master[]; admins: AdminMember[]; orders: Order[] }
  ): Promise<AppLoginResult> {
    return authenticateAppUser(identifier, context.masters, context.admins, context.orders);
  }

  async requestPhoneEmailLink(
    params: { phone: string; role: 'client' | 'master' },
    context: { masters: Master[]; admins: AdminMember[] }
  ): Promise<
    | { ok: true; maskedEmail: string; localEmail?: string }
    | { ok: false; error: string }
  > {
    const found = findProfileEmailByPhone({
      phone: params.phone,
      role: params.role,
      masters: context.masters,
      admins: context.admins,
      clientProfiles: readLocalGoogleClients(),
    });
    if (!found.ok) {
      return { ok: false, error: found.error };
    }
    return {
      ok: true,
      maskedEmail: found.maskedEmail,
      localEmail: found.email,
    };
  }

  async loginWithGoogle(
    params: {
      idToken: string;
      claims: GoogleUserClaimsInput;
      role: 'client' | 'master';
      completion?: GoogleAuthCompletionInput;
      refCode?: string;
    },
    context: { masters: Master[]; admins: AdminMember[] }
  ): Promise<GoogleAuthFlowResult> {
    const res = resolveLocalGoogleAuth({
      role: params.role,
      claims: params.claims,
      masters: context.masters,
      admins: context.admins,
      clientProfiles: readLocalGoogleClients(),
      completion: params.completion,
      refCode: params.refCode,
    });
    if (
      res.ok &&
      res.status === 'authenticated' &&
      res.accountType === 'client' &&
      res.email &&
      res.clientPhone
    ) {
      writeLocalGoogleClient({
        fullName: res.clientName || 'Клиент',
        email: res.email,
        phone: res.clientPhone,
        city: res.clientCity || DEFAULT_CITY,
      });
    }
    return res;
  }

  async updateMasterCity(masterId: string, city: string): Promise<string> {
    const cleanCity = normalizeCity(city);
    writeMasterCityOverride(masterId, cleanCity);
    if (supabase) {
      await supabase.from('profiles').update({ city: cleanCity }).eq('id', masterId);
    }
    return cleanCity;
  }

  async updateMasterSbp(
    masterId: string,
    sbpPhone: string,
    sbpBankName: string
  ): Promise<{ sbpPhone: string; sbpBankName: string }> {
    const cleanPhone = sbpPhone.trim();
    const cleanBank = sbpBankName.trim();
    if (supabase) {
      await supabase
        .from('profiles')
        .update({ sbp_phone: cleanPhone || null, sbp_bank_name: cleanBank || null })
        .eq('id', masterId);
    }
    return { sbpPhone: cleanPhone, sbpBankName: cleanBank };
  }

  async uploadJobPhoto(orderId: string, fileOrDataUrl: File | string): Promise<string> {
    if (typeof fileOrDataUrl === 'string') return fileOrDataUrl;
    if (!supabase) return fileToDataUrl(fileOrDataUrl);

    const ext = fileOrDataUrl.name.split('.').pop()?.toLowerCase() || 'jpg';
    const uniqueSuffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const path = `${orderId}/photo-${uniqueSuffix}.${ext}`;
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

    const normalizedPhotos = parseOrderPhotoList(input.photoUrl, input.photoUrls);
    const serializedPhotoUrl = serializeOrderPhotoList(normalizedPhotos);
    const cleanCity = normalizeCity(input.city);

    const baseInsert = {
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
      photo_url: serializedPhotoUrl,
      completion_pin: completionPin,
      is_urgent: input.urgency === 'emergency',
    };

    let { data, error } = await supabase
      .from('orders')
      .insert({ ...baseInsert, city: cleanCity })
      .select()
      .single();

    if (error && String(error.message ?? '').toLowerCase().includes('city')) {
      const retry = await supabase
        .from('orders')
        .insert({
          ...baseInsert,
          district_street: encodeDistrictStreetWithCity(cleanCity, input.district, input.street),
        })
        .select()
        .single();
      data = retry.data;
      error = retry.error;
    }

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
      city: cleanCity,
      district: input.district.trim(),
      street: input.street.trim(),
      apartment: input.apartment.trim(),
      urgency: input.urgency,
      items: input.items,
      totalPrice: total,
      description: input.description.trim(),
      photoUrl: normalizedPhotos[0],
      photoUrls: normalizedPhotos,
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

    const storagePathsToRemove = collectOrderPhotoStoragePaths(order, [afterPhotoUrl]);

    const { error } = await supabase.rpc('complete_order', {
      p_order_id: order.id,
      p_final_total: check.effectiveTotal,
      p_completion_pin: enteredPin?.trim() || null,
      p_after_photo_url: afterPhotoUrl?.trim() || order.afterPhotoUrl || null,
    });
    if (error) {
      return { ok: false as const, error: error.message };
    }

    if (storagePathsToRemove.length > 0) {
      try {
        await supabase.storage.from('order-photos').remove(storagePathsToRemove);
      } catch {
        // Ignore storage cleanup error
      }
    }
    try {
      await supabase
        .from('orders')
        .update({ photo_url: null, after_photo_url: null })
        .eq('id', order.id);
    } catch {
      // Ignore if RLS restricts direct post-completion update
    }

    const fresh = await this.loadAll();
    const loadedOrder = fresh.orders.find((o) => o.id === order.id);
    const updatedOrder: Order = loadedOrder
      ? {
          ...loadedOrder,
          photoUrl: undefined,
          photoUrls: [],
          afterPhotoUrl: undefined,
        }
      : {
          ...order,
          totalPrice: check.effectiveTotal,
          photoUrl: undefined,
          photoUrls: [],
          afterPhotoUrl: undefined,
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
    comment?: string,
    meta?: ReceiptTargetMeta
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

    const targetType: PaymentReceiptTargetType =
      meta?.targetType === 'p2p_master' ? 'p2p_master' : 'platform';
    const nowIso = new Date().toISOString();
    let receiptId = `rcpt-${Date.now()}`;
    if (supabase) {
      const { data } = await supabase
        .from('payment_receipts')
        .insert({
          master_id: master.id,
          target_type: targetType,
          creditor_master_id: targetType === 'p2p_master' ? meta?.creditorMasterId ?? null : null,
          order_id: meta?.orderId ?? null,
          bank_name: meta?.bankName?.trim() || null,
          recipient_phone: meta?.recipientPhone?.trim() || null,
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
        title: `Чек СБП от ${master.fullName}`,
        message: `Мастер прикрепил чек на сумму ${amount} ₽ (${targetType === 'p2p_master' ? 'P2P мастеру' : 'комиссия площадки'}).`,
      });
    }

    return {
      receipt: {
        id: receiptId,
        masterId: master.id,
        targetType,
        creditorMasterId: targetType === 'p2p_master' ? meta?.creditorMasterId : undefined,
        orderId: meta?.orderId,
        bankName: meta?.bankName?.trim() || undefined,
        recipientPhone: meta?.recipientPhone?.trim() || undefined,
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
        title: `Чек СБП от ${master.fullName}`,
        message: `Мастер прикрепил чек на сумму ${amount} ₽.`,
        isRead: false,
        createdAt: nowIso,
      },
    };
  }

  async approvePaymentReceipt(
    receiptId: string,
    master: Master,
    context?: {
      receipt?: PaymentReceiptSubmission;
      creditorMaster?: Master;
      transactions?: Transaction[];
    }
  ): Promise<ReceiptSettlementResult> {
    const settled = context?.receipt
      ? applyTargetedDebtSettlement({
          master,
          creditorMaster: context?.creditorMaster,
          amount: context.receipt.amount || master.debtBalance,
          targetType: context.receipt.targetType ?? 'platform',
          creditorMasterId: context.receipt.creditorMasterId,
          bankName: context.receipt.bankName,
          recipientPhone: context.receipt.recipientPhone,
          transactions: context?.transactions ?? [],
          reason: 'Подтверждено администратором',
        })
      : {
          ...adjustMasterDebt(master, { mode: 'clear' }),
          updatedCreditorMaster: context?.creditorMaster,
          settledTxIds: [] as string[],
          settledAmount: master.debtBalance,
        };

    if (supabase) {
      await supabase
        .from('payment_receipts')
        .update({ status: 'approved', reviewed_at: new Date().toISOString() })
        .eq('id', receiptId);
      await supabase
        .from('profiles')
        .update({
          debt_balance: settled.updatedMaster.debtBalance,
          oldest_unpaid_debt_at: settled.updatedMaster.oldestUnpaidDebtAt ?? null,
          is_blocked: settled.updatedMaster.isBlocked,
        })
        .eq('id', master.id);
      if (settled.settledTxIds.length > 0) {
        await supabase
          .from('transactions_ledger')
          .update({ status: 'paid' })
          .in('id', settled.settledTxIds);
      }
      const payTx = 'paymentTransaction' in settled ? settled.paymentTransaction : settled.transaction;
      if (payTx) {
        await supabase.from('transactions_ledger').insert({
          debtor_master_id: master.id,
          creditor_master_id: payTx.creditorMasterId ?? null,
          type: 'debt_repayment',
          amount: payTx.amount,
          status: 'paid',
          description: payTx.description,
        });
      }
    }
    const payTx = 'paymentTransaction' in settled ? settled.paymentTransaction : settled.transaction;
    return {
      updatedMaster: settled.updatedMaster,
      updatedCreditorMaster: settled.updatedCreditorMaster,
      transaction: payTx ?? null,
      settledTxIds: settled.settledTxIds,
      settledAmount: settled.settledAmount,
    };
  }

  async confirmP2pReceipt(
    receiptId: string,
    creditorMasterId: string,
    context?: {
      receipt?: PaymentReceiptSubmission;
      debtorMaster?: Master;
      creditorMaster?: Master;
      transactions?: Transaction[];
    }
  ): Promise<ReceiptSettlementResult> {
    const debtor = context?.debtorMaster ?? {
      id: context?.receipt?.masterId ?? '',
      fullName: 'Мастер',
      phone: '',
      rating: 4.8,
      ratingScore: 100,
      reviewsCount: 0,
      completedOrders: 0,
      verifiedByInvite: false,
      inviteCode: '',
      earnedFromReferrals: 0,
      receivableBalance: 0,
      debtBalance: 0,
      isBlocked: false,
      unconfirmedCancellations: 0,
      needsAdminReview: false,
      telegramNotificationsEnabled: false,
      joinedAt: new Date().toISOString(),
    };
    const settled = applyTargetedDebtSettlement({
      master: debtor,
      creditorMaster: context?.creditorMaster,
      amount: context?.receipt?.amount ?? debtor.debtBalance,
      targetType: 'p2p_master',
      creditorMasterId,
      bankName: context?.receipt?.bankName,
      recipientPhone: context?.receipt?.recipientPhone,
      transactions: context?.transactions ?? [],
      reason: 'Подтверждено мастером-получателем',
    });

    if (supabase) {
      await supabase
        .from('payment_receipts')
        .update({ status: 'approved', reviewed_at: new Date().toISOString() })
        .eq('id', receiptId);
      await supabase
        .from('profiles')
        .update({
          debt_balance: settled.updatedMaster.debtBalance,
          oldest_unpaid_debt_at: settled.updatedMaster.oldestUnpaidDebtAt ?? null,
          is_blocked: settled.updatedMaster.isBlocked,
        })
        .eq('id', debtor.id);
      if (settled.settledTxIds.length > 0) {
        await supabase
          .from('transactions_ledger')
          .update({ status: 'paid' })
          .in('id', settled.settledTxIds);
      }
      if (settled.paymentTransaction) {
        await supabase.from('transactions_ledger').insert({
          debtor_master_id: debtor.id,
          creditor_master_id: creditorMasterId,
          type: 'debt_repayment',
          amount: settled.paymentTransaction.amount,
          status: 'paid',
          description: settled.paymentTransaction.description,
        });
      }
    }

    return {
      updatedMaster: settled.updatedMaster,
      updatedCreditorMaster: settled.updatedCreditorMaster,
      transaction: settled.paymentTransaction,
      settledTxIds: settled.settledTxIds,
      settledAmount: settled.settledAmount,
    };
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

  async assignAdmin(
    input: AssignAdminInput,
    currentMasters: Master[],
    currentAdmins: AdminMember[]
  ): Promise<
    | { ok: true; admin: AdminMember; notification?: AppNotification }
    | { ok: false; error: string }
  > {
    return localRepository.assignAdmin(input, currentMasters, currentAdmins);
  }

  async updateAdminLevel(
    adminId: string,
    accessLevel: AdminAccessLevel,
    currentAdmins: AdminMember[]
  ) {
    return localRepository.updateAdminLevel(adminId, accessLevel, currentAdmins);
  }

  async revokeAdmin(adminId: string, currentAdmins: AdminMember[]) {
    return localRepository.revokeAdmin(adminId, currentAdmins);
  }

  async resetDemoData(): Promise<{ snapshot: PersistedSnapshot; removed: DemoCleanupSummary }> {
    const current = await this.loadAll();
    const { snapshot, removed } = clearDemoDataFromSnapshot(current);
    return { snapshot, removed };
  }

  async seedDemoData(): Promise<{ snapshot: PersistedSnapshot }> {
    const snapshot = await this.loadAll();
    return { snapshot };
  }

  async activateMasterBooster(
    masterId: string,
    boosterId: string,
    targetOrderId?: string,
    context?: { master?: Master; orders?: Order[] }
  ) {
    return localRepository.activateMasterBooster(masterId, boosterId, targetOrderId, context);
  }

  async adjustMasterXp(
    masterId: string,
    delta: number,
    reason: string,
    context?: { master?: Master }
  ) {
    return localRepository.adjustMasterXp(masterId, delta, reason, context);
  }

  ensureClientReferralProfile(params: {
    clientPhone: string;
    clientName?: string;
    city?: string;
    refCode?: string;
  }) {
    return localRepository.ensureClientReferralProfile(params);
  }

  saveClientPayoutRequisites(params: {
    clientId?: string;
    clientPhone: string;
    clientName?: string;
    payout_phone: string;
    payout_bank: string;
  }) {
    return localRepository.saveClientPayoutRequisites(params);
  }

  createPayoutRequest(params: { clientPhone: string; clientName?: string; amount: number }) {
    return localRepository.createPayoutRequest(params);
  }

  markPayoutRequestTransferred(params: {
    requestId: string;
    masterId: string;
    receiptUrl: string;
    comment?: string;
  }) {
    return localRepository.markPayoutRequestTransferred(params);
  }

  confirmPayoutRequestAsClient(params: { requestId: string; clientPhone: string }) {
    return localRepository.confirmPayoutRequestAsClient(params);
  }

  adminConfirmPayoutRequest(requestId: string) {
    return localRepository.adminConfirmPayoutRequest(requestId);
  }

  adminRejectPayoutRequest(requestId: string, reason?: string) {
    return localRepository.adminRejectPayoutRequest(requestId, reason);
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
    const masters = applyAutomaticDebtBlocks(INITIAL_MASTERS, INITIAL_SETTINGS).map(sanitizeMasterProfile);
    return {
      role: 'master',
      theme: 'light',
      clientPhone: '+7 (910) 451-22-18',
      clientCity: DEFAULT_CITY,
      activeMasterId: pickDefaultMasterId(masters, INITIAL_ADMINS),
      settings: INITIAL_SETTINGS,
      priceList: INITIAL_PRICE_LIST,
      masters,
      admins: INITIAL_ADMINS,
      orders: INITIAL_ORDERS,
      trashedOrders: [],
      transactions: INITIAL_TRANSACTIONS,
      paymentReceipts: INITIAL_RECEIPTS,
      notifications: INITIAL_NOTIFICATIONS,
      integrations: INITIAL_INTEGRATIONS,
      payoutRequests: [],
      clientPayoutProfiles: [],
    };
  }

  savePreferences(prefs: {
    role: UserRole;
    theme: 'light' | 'dark';
    clientPhone: string;
    clientCity: string;
    activeMasterId: string;
  }): void {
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
      const settings = mergeSettingsPreservingSaved({
        defaults: defaults.settings,
        server: parsed.settings ?? null,
        backup: readAdminBonusSettingsBackup(),
        serverBonusSettingsPersisted: Boolean(parsed.settings),
      });
      const rawMasters = (
        Array.isArray(parsed.masters) ? parsed.masters : defaults.masters
      ).map((m) =>
        sanitizeMasterProfile({
          ...m,
          city: normalizeCity(m.city),
        })
      );
      const rawOrders = (
        Array.isArray(parsed.orders) ? parsed.orders : defaults.orders
      ).map((o) => ({
        ...o,
        city: normalizeCity(o.city),
      }));
      const rawTrashedOrders = (
        Array.isArray(parsed.trashedOrders) ? parsed.trashedOrders : []
      ).map((o) => ({
        ...o,
        city: normalizeCity(o.city),
        deletedAt: o.deletedAt ?? new Date().toISOString(),
      }));
      const resolvedMasters = applyAutomaticDebtBlocks(rawMasters, settings);
      const resolvedAdmins =
        Array.isArray(parsed.admins) && parsed.admins.length > 0 ? parsed.admins : defaults.admins;
      const isAdminSession = window.localStorage.getItem('santeh_admin_auth') === 'true';
      const savedMaster = parsed.activeMasterId
        ? resolvedMasters.find((m) => m.id === parsed.activeMasterId)
        : undefined;
      const allowSavedMaster = Boolean(
        savedMaster && (isAdminSession || !isAdminProfile(savedMaster, resolvedAdmins))
      );
      const resolvedRole =
        parsed.role === 'admin' && !isAdminSession ? 'master' : parsed.role ?? defaults.role;

      const nowIso = new Date().toISOString();
      const { kept: keptOrders, expired: newlyExpired } = partitionOrdersByAutoDelete(rawOrders, settings);
      const mergedTrashed = [
        ...newlyExpired.map((o) => ({
          ...o,
          deletedAt: o.deletedAt ?? nowIso,
          deletedReason: o.deletedReason ?? 'auto_expired',
        })),
        ...rawTrashedOrders,
      ];
      const { kept: keptTrashed } = partitionTrashedOrdersByRetention(mergedTrashed, settings);

      return {
        ...defaults,
        ...parsed,
        role: resolvedRole,
        activeMasterId: allowSavedMaster
          ? savedMaster!.id
          : pickDefaultMasterId(resolvedMasters, resolvedAdmins),
        clientCity: normalizeCity(parsed.clientCity),
        settings,
        priceList: Array.isArray(parsed.priceList) && parsed.priceList.length > 0 ? parsed.priceList : defaults.priceList,
        masters: resolvedMasters,
        admins: resolvedAdmins,
        orders: keptOrders,
        trashedOrders: keptTrashed,
        transactions: Array.isArray(parsed.transactions) ? parsed.transactions : defaults.transactions,
        paymentReceipts: Array.isArray(parsed.paymentReceipts) ? parsed.paymentReceipts : defaults.paymentReceipts,
        notifications: Array.isArray(parsed.notifications) ? parsed.notifications : defaults.notifications,
        integrations: Array.isArray(parsed.integrations) ? parsed.integrations : defaults.integrations,
        payoutRequests: Array.isArray(parsed.payoutRequests) ? parsed.payoutRequests : [],
        clientPayoutProfiles: Array.isArray(parsed.clientPayoutProfiles)
          ? parsed.clientPayoutProfiles
          : [],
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
    const merged: GlobalSettings = {
      ...current,
      ...next,
      ...normalizeOrderAutoDeleteSettings(next, current),
    };
    writeAdminBonusSettingsBackup(merged);
    return merged;
  }

  async purgeExpiredOrders() {
    const snap = await this.loadAll();
    const nowIso = new Date().toISOString();
    const { kept, expired, expiredUrgentCount, expiredPlannedCount } = partitionOrdersByAutoDelete(
      snap.orders,
      snap.settings
    );
    const newlyTrashed = expired.map((o) => ({
      ...o,
      deletedAt: nowIso,
      deletedReason: 'auto_expired',
    }));
    const { kept: keptTrashed, expired: permanentlyExpired } = partitionTrashedOrdersByRetention(
      [...newlyTrashed, ...snap.trashedOrders],
      snap.settings
    );
    if (expired.length > 0 || permanentlyExpired.length > 0) {
      const permIds = new Set(permanentlyExpired.map((o) => o.id));
      this.persistSnapshot({
        ...snap,
        orders: kept,
        trashedOrders: keptTrashed,
        transactions:
          permIds.size > 0
            ? snap.transactions.map((t) =>
                t.orderId && permIds.has(t.orderId) ? { ...t, orderId: undefined } : t
              )
            : snap.transactions,
        notifications:
          permIds.size > 0
            ? snap.notifications.filter((n) => !n.orderId || !permIds.has(n.orderId))
            : snap.notifications,
      });
    }
    return {
      deletedOrderIds: expired.map((o) => o.id),
      deletedCount: expired.length,
      deletedUrgentCount: expiredUrgentCount,
      deletedPlannedCount: expiredPlannedCount,
      trashedCount: expired.length,
      permanentlyDeletedCount: permanentlyExpired.length,
    };
  }

  async trashOrder(orderId: string): Promise<Order> {
    const snap = await this.loadAll();
    const target = snap.orders.find((o) => o.id === orderId);
    if (!target) throw new Error('Активный заказ не найден');
    const trashed: Order = {
      ...target,
      deletedAt: new Date().toISOString(),
      deletedReason: 'manual_admin',
    };
    this.persistSnapshot({
      ...snap,
      orders: snap.orders.filter((o) => o.id !== orderId),
      trashedOrders: [trashed, ...snap.trashedOrders],
    });
    return trashed;
  }

  async restoreOrder(orderId: string): Promise<Order> {
    const snap = await this.loadAll();
    const target = snap.trashedOrders.find((o) => o.id === orderId);
    if (!target) throw new Error('Заказ в корзине не найден');
    const restored: Order = {
      ...target,
      deletedAt: undefined,
      deletedReason: undefined,
      restoredAt: new Date().toISOString(),
    };
    this.persistSnapshot({
      ...snap,
      orders: [restored, ...snap.orders],
      trashedOrders: snap.trashedOrders.filter((o) => o.id !== orderId),
    });
    return restored;
  }

  async permanentlyDeleteOrder(orderId: string): Promise<void> {
    const snap = await this.loadAll();
    this.persistSnapshot({
      ...snap,
      trashedOrders: snap.trashedOrders.filter((o) => o.id !== orderId),
      transactions: snap.transactions.map((t) =>
        t.orderId === orderId ? { ...t, orderId: undefined } : t
      ),
      notifications: snap.notifications.filter((n) => n.orderId !== orderId),
    });
  }

  async emptyOrderTrash(): Promise<{ deletedOrderIds: string[]; deletedCount: number }> {
    const snap = await this.loadAll();
    const ids = snap.trashedOrders.map((o) => o.id);
    const idSet = new Set(ids);
    this.persistSnapshot({
      ...snap,
      trashedOrders: [],
      transactions: snap.transactions.map((t) =>
        t.orderId && idSet.has(t.orderId) ? { ...t, orderId: undefined } : t
      ),
      notifications: snap.notifications.filter((n) => !n.orderId || !idSet.has(n.orderId)),
    });
    return { deletedOrderIds: ids, deletedCount: ids.length };
  }

  async addPriceItem(item: Omit<PriceItem, 'id'>): Promise<PriceItem> {
    return { ...item, id: `p-${Date.now()}` };
  }

  async updatePriceItem(): Promise<void> {}
  async deletePriceItem(): Promise<void> {}

  async registerMaster(masters: Master[], input: InviteRegistrationInput) {
    const snap = await this.loadAll();
    const res = registerMasterWithOptionalInvite(
      masters,
      input,
      new Date().toISOString(),
      snap.clientPayoutProfiles
    );
    if (!res.ok) return res;
    if (res.updatedClientPayoutProfiles) {
      this.persistSnapshot({ ...snap, clientPayoutProfiles: res.updatedClientPayoutProfiles });
    }
    return {
      ok: true as const,
      master: res.newMaster,
      updatedMasters: res.updatedMasters,
      newTransactions: res.transactions,
    };
  }

  async loginUser(
    identifier: string,
    context: { masters: Master[]; admins: AdminMember[]; orders: Order[] }
  ): Promise<AppLoginResult> {
    return authenticateAppUser(identifier, context.masters, context.admins, context.orders);
  }

  async requestPhoneEmailLink(
    params: { phone: string; role: 'client' | 'master' },
    context: { masters: Master[]; admins: AdminMember[] }
  ): Promise<
    | { ok: true; maskedEmail: string; localEmail?: string }
    | { ok: false; error: string }
  > {
    const found = findProfileEmailByPhone({
      phone: params.phone,
      role: params.role,
      masters: context.masters,
      admins: context.admins,
      clientProfiles: readLocalGoogleClients(),
    });
    if (!found.ok) {
      return { ok: false, error: found.error };
    }
    return {
      ok: true,
      maskedEmail: found.maskedEmail,
      localEmail: found.email,
    };
  }

  async loginWithGoogle(
    params: {
      idToken: string;
      claims: GoogleUserClaimsInput;
      role: 'client' | 'master';
      completion?: GoogleAuthCompletionInput;
      refCode?: string;
    },
    context: { masters: Master[]; admins: AdminMember[] }
  ): Promise<GoogleAuthFlowResult> {
    const res = resolveLocalGoogleAuth({
      role: params.role,
      claims: params.claims,
      masters: context.masters,
      admins: context.admins,
      clientProfiles: readLocalGoogleClients(),
      completion: params.completion,
      refCode: params.refCode,
    });
    if (
      res.ok &&
      res.status === 'authenticated' &&
      res.accountType === 'client' &&
      res.email &&
      res.clientPhone
    ) {
      writeLocalGoogleClient({
        fullName: res.clientName || 'Клиент',
        email: res.email,
        phone: res.clientPhone,
        city: res.clientCity || DEFAULT_CITY,
      });
    }
    return res;
  }

  async updateMasterCity(_masterId: string, city: string): Promise<string> {
    return normalizeCity(city);
  }

  async updateMasterSbp(
    _masterId: string,
    sbpPhone: string,
    sbpBankName: string
  ): Promise<{ sbpPhone: string; sbpBankName: string }> {
    return { sbpPhone: sbpPhone.trim(), sbpBankName: sbpBankName.trim() };
  }

  async uploadJobPhoto(_orderId: string, fileOrDataUrl: File | string): Promise<string> {
    if (typeof fileOrDataUrl === 'string') return fileOrDataUrl;
    return fileToDataUrl(fileOrDataUrl);
  }

  async createOrder(input: CreateOrderInput): Promise<Order> {
    const numSuffix = Math.floor(2405 + Math.random() * 590);
    const normalizedPhotos = parseOrderPhotoList(input.photoUrl, input.photoUrls);
    return {
      id: `o-${Date.now()}`,
      number: `СБ-${numSuffix}`,
      source: input.source,
      leadChannel: input.leadChannel ?? 'direct',
      avitoChatId: input.avitoChatId,
      senderMasterId: input.senderMasterId,
      clientPhone: input.clientPhone.trim(),
      clientName: input.clientName?.trim(),
      city: normalizeCity(input.city),
      district: input.district.trim(),
      street: input.street.trim(),
      apartment: input.apartment.trim(),
      urgency: input.urgency,
      items: input.items,
      totalPrice: calculateOrderTotal(input.items),
      description: input.description.trim(),
      photoUrl: normalizedPhotos[0],
      photoUrls: normalizedPhotos,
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
      afterPhotoUrl,
      enteredPin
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
    const res = adjustMasterDebt(master, { mode: 'clear' });
    const fast = fastDebtPaymentCheck({
      master: res.updatedMaster,
      prevOldestUnpaidDebtAt: master.oldestUnpaidDebtAt,
    });
    return {
      updatedMaster: fast.updatedMaster,
      transaction: res.transaction,
    };
  }

  async setMasterDebt(master: Master, newDebt: number, reason?: string) {
    return adjustMasterDebt(master, { mode: 'set', newDebt, reason });
  }

  async submitPaymentReceipt(
    master: Master,
    amount: number,
    fileOrDataUrl: File | string,
    comment?: string,
    meta?: ReceiptTargetMeta
  ) {
    const receiptUrl = typeof fileOrDataUrl === 'string' ? fileOrDataUrl : await fileToDataUrl(fileOrDataUrl);
    const nowIso = new Date().toISOString();
    const targetType: PaymentReceiptTargetType =
      meta?.targetType === 'p2p_master' ? 'p2p_master' : 'platform';
    const targetLabel =
      targetType === 'p2p_master'
        ? `перевод P2P мастеру${meta?.creditorMasterName ? ` ${meta.creditorMasterName}` : ''}`
        : 'комиссия площадки';
    return {
      receipt: {
        id: `rcpt-${Date.now()}`,
        masterId: master.id,
        targetType,
        creditorMasterId: targetType === 'p2p_master' ? meta?.creditorMasterId : undefined,
        orderId: meta?.orderId,
        bankName: meta?.bankName?.trim() || undefined,
        recipientPhone: meta?.recipientPhone?.trim() || undefined,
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
        title: `Чек СБП от ${master.fullName}`,
        message: `Мастер прикрепил чек (${targetLabel}, ${amount} ₽).`,
        isRead: false,
        createdAt: nowIso,
      },
    };
  }

  async approvePaymentReceipt(
    _receiptId: string,
    master: Master,
    context?: {
      receipt?: PaymentReceiptSubmission;
      creditorMaster?: Master;
      transactions?: Transaction[];
    }
  ): Promise<ReceiptSettlementResult> {
    if (context?.receipt) {
      const res = applyTargetedDebtSettlement({
        master,
        creditorMaster: context.creditorMaster,
        amount: context.receipt.amount || master.debtBalance,
        targetType: context.receipt.targetType ?? 'platform',
        creditorMasterId: context.receipt.creditorMasterId,
        bankName: context.receipt.bankName,
        recipientPhone: context.receipt.recipientPhone,
        transactions: context.transactions ?? [],
        reason: 'Подтверждено администратором',
      });
      const updatedMaster =
        res.updatedMaster.debtBalance === 0 && master.debtBalance > 0
          ? fastDebtPaymentCheck({
              master: res.updatedMaster,
              prevOldestUnpaidDebtAt: master.oldestUnpaidDebtAt,
            }).updatedMaster
          : res.updatedMaster;
      return {
        updatedMaster,
        updatedCreditorMaster: res.updatedCreditorMaster,
        transaction: res.paymentTransaction,
        settledTxIds: res.settledTxIds,
        settledAmount: res.settledAmount,
      };
    }
    const cleared = adjustMasterDebt(master, { mode: 'clear' });
    return {
      updatedMaster: fastDebtPaymentCheck({
        master: cleared.updatedMaster,
        prevOldestUnpaidDebtAt: master.oldestUnpaidDebtAt,
      }).updatedMaster,
      transaction: cleared.transaction,
    };
  }

  async confirmP2pReceipt(
    _receiptId: string,
    creditorMasterId: string,
    context?: {
      receipt?: PaymentReceiptSubmission;
      debtorMaster?: Master;
      creditorMaster?: Master;
      transactions?: Transaction[];
    }
  ): Promise<ReceiptSettlementResult> {
    const debtor = context?.debtorMaster;
    if (!debtor) {
      throw new Error('Мастер-отправитель оплаты не найден');
    }
    const res = applyTargetedDebtSettlement({
      master: debtor,
      creditorMaster: context?.creditorMaster,
      amount: context?.receipt?.amount ?? debtor.debtBalance,
      targetType: 'p2p_master',
      creditorMasterId,
      bankName: context?.receipt?.bankName,
      recipientPhone: context?.receipt?.recipientPhone,
      transactions: context?.transactions ?? [],
      reason: 'Подтверждено мастером-получателем',
    });
    const updatedMaster =
      res.updatedMaster.debtBalance === 0 && debtor.debtBalance > 0
        ? fastDebtPaymentCheck({
            master: res.updatedMaster,
            prevOldestUnpaidDebtAt: debtor.oldestUnpaidDebtAt,
          }).updatedMaster
        : res.updatedMaster;
    return {
      updatedMaster,
      updatedCreditorMaster: res.updatedCreditorMaster,
      transaction: res.paymentTransaction,
      settledTxIds: res.settledTxIds,
      settledAmount: res.settledAmount,
    };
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

  async assignAdmin(
    input: AssignAdminInput,
    currentMasters: Master[],
    currentAdmins: AdminMember[]
  ): Promise<
    | { ok: true; admin: AdminMember; notification?: AppNotification }
    | { ok: false; error: string }
  > {
    const cleanLevel = normalizeAdminAccessLevel(input.accessLevel);
    const nowIso = new Date().toISOString();
    let adminMember: AdminMember | null = null;

    if (input.masterId) {
      const found = currentMasters.find((m) => m.id === input.masterId);
      if (!found) {
        return { ok: false, error: 'Мастер не найден' };
      }
      if (currentAdmins.some((a) => a.id === found.id)) {
        return { ok: false, error: `${found.fullName} уже назначен администратором` };
      }
      adminMember = {
        id: found.id,
        fullName: found.fullName,
        email: found.email,
        phone: found.phone,
        city: normalizeCity(found.city),
        accessLevel: cleanLevel,
        isMasterToo: true,
        assignedByName: input.assignedByName,
        assignedAt: nowIso,
      };
    } else {
      const check = validateNewAdminInput(
        {
          fullName: input.fullName ?? '',
          phone: input.phone ?? '',
          email: input.email,
          city: input.city,
        },
        currentAdmins
      );
      if (!check.ok) {
        return check;
      }
      const phoneDigits = normalizePhoneDigits(check.phone);
      const existingMaster = currentMasters.find(
        (m) => normalizePhoneDigits(m.phone) === phoneDigits
      );
      adminMember = {
        id: existingMaster ? existingMaster.id : `adm-${Date.now()}`,
        fullName: existingMaster ? existingMaster.fullName : check.fullName,
        email: check.email ?? existingMaster?.email,
        phone: existingMaster ? existingMaster.phone : check.phone,
        city: existingMaster ? normalizeCity(existingMaster.city) : check.city,
        accessLevel: cleanLevel,
        isMasterToo: Boolean(existingMaster),
        assignedByName: input.assignedByName,
        assignedAt: nowIso,
      };
    }

    const levelLabel = cleanLevel === 'superadmin' ? 'Главный администратор' : 'Модератор';
    return {
      ok: true,
      admin: adminMember,
      notification: {
        id: `notif-${Date.now()}-adm`,
        targetRole: 'admin',
        targetMasterId: adminMember.isMasterToo ? adminMember.id : undefined,
        title: `Назначен администратор: ${adminMember.fullName}`,
        message: `Выданы права «${levelLabel}» (г. ${adminMember.city}).`,
        isRead: false,
        createdAt: nowIso,
      },
    };
  }

  async updateAdminLevel(
    adminId: string,
    accessLevel: AdminAccessLevel,
    currentAdmins: AdminMember[]
  ): Promise<{ ok: true; admin?: AdminMember } | { ok: false; error: string }> {
    const cleanLevel = normalizeAdminAccessLevel(accessLevel);
    if (cleanLevel === 'moderator') {
      const guard = canRevokeOrDowngradeAdmin(currentAdmins, adminId, 'downgrade');
      if (!guard.allowed) {
        return { ok: false, error: guard.reason || 'Невозможно изменить уровень доступа' };
      }
    }
    const existing = currentAdmins.find((a) => a.id === adminId);
    if (!existing) {
      return { ok: false, error: 'Администратор не найден' };
    }
    return {
      ok: true,
      admin: { ...existing, accessLevel: cleanLevel },
    };
  }

  async revokeAdmin(
    adminId: string,
    currentAdmins: AdminMember[]
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    const guard = canRevokeOrDowngradeAdmin(currentAdmins, adminId, 'revoke');
    if (!guard.allowed) {
      return { ok: false, error: guard.reason || 'Невозможно снять права администратора' };
    }
    return { ok: true };
  }

  async resetDemoData(): Promise<{ snapshot: PersistedSnapshot; removed: DemoCleanupSummary }> {
    const current = await this.loadAll();
    const { snapshot, removed } = clearDemoDataFromSnapshot(current);
    this.persistSnapshot(snapshot);
    return { snapshot, removed };
  }

  async seedDemoData(): Promise<{ snapshot: PersistedSnapshot }> {
    const snapshot = this.getDefaults();
    this.persistSnapshot(snapshot);
    return { snapshot };
  }

  async activateMasterBooster(
    masterId: string,
    boosterId: string,
    targetOrderId?: string,
    context?: { master?: Master; orders?: Order[] }
  ): Promise<{ ok: true; updatedMaster: Master; updatedOrder?: Order } | { ok: false; error: string }> {
    const snap = await this.loadAll();
    const targetMaster = context?.master ?? snap.masters.find((m) => m.id === masterId);
    if (!targetMaster) {
      return { ok: false, error: 'Профиль мастера не найден' };
    }
    const ordersList = context?.orders ?? snap.orders;
    const res = activateBoosterCard({
      master: targetMaster,
      boosterId,
      targetOrderId,
      orders: ordersList,
    });
    if (!res.ok) return res;
    this.persistSnapshot({
      ...snap,
      masters: snap.masters.map((m) => (m.id === masterId ? res.updatedMaster : m)),
      orders: res.updatedOrder
        ? snap.orders.map((o) => (o.id === res.updatedOrder!.id ? res.updatedOrder! : o))
        : snap.orders,
    });
    return { ok: true, updatedMaster: res.updatedMaster, updatedOrder: res.updatedOrder };
  }

  async adjustMasterXp(
    masterId: string,
    delta: number,
    reason: string,
    context?: { master?: Master }
  ): Promise<{ ok: true; updatedMaster: Master; entry: XpHistoryEntry } | { ok: false; error: string }> {
    const snap = await this.loadAll();
    const targetMaster = context?.master ?? snap.masters.find((m) => m.id === masterId);
    if (!targetMaster) {
      return { ok: false, error: 'Профиль мастера не найден' };
    }
    const cleanDelta = Math.round(Number(delta) || 0);
    if (!Number.isFinite(cleanDelta) || cleanDelta === 0) {
      return { ok: false, error: 'Укажите ненулевое изменение баллов' };
    }
    const res = applyMasterXpEvent(targetMaster, {
      delta: cleanDelta,
      reason: reason.trim() || `Корректировка администратором (${cleanDelta > 0 ? `+${cleanDelta}` : cleanDelta})`,
      category: 'admin_adjustment',
    });
    this.persistSnapshot({
      ...snap,
      masters: snap.masters.map((m) => (m.id === masterId ? res.updatedMaster : m)),
    });
    return { ok: true, updatedMaster: res.updatedMaster, entry: res.entry };
  }

  async ensureClientReferralProfile(params: {
    clientPhone: string;
    clientName?: string;
    city?: string;
    refCode?: string;
  }): Promise<{ ok: true; profile: ClientPayoutProfile } | { ok: false; error: string }> {
    const key = normalizeClientPayoutKey(params.clientPhone);
    if (!key) return { ok: false, error: 'Укажите корректный телефон заказчика.' };
    const snap = await this.loadAll();
    const list = snap.clientPayoutProfiles ?? [];
    const existing = list.find((p) => p.clientKey === key);
    if (existing?.invite_code) {
      return { ok: true, profile: existing };
    }
    const updated: ClientPayoutProfile = {
      clientKey: key,
      clientPhone: existing?.clientPhone || params.clientPhone.trim(),
      clientName: existing?.clientName || params.clientName?.trim() || undefined,
      client_bonus_balance: existing?.client_bonus_balance ?? 0,
      payout_phone: existing?.payout_phone,
      payout_bank: existing?.payout_bank,
      invite_code: existing?.invite_code || computeDeterministicClientInviteCode(params.clientPhone),
      invited_by_code: existing?.invited_by_code,
      invited_clients_count: existing?.invited_clients_count ?? 0,
      invited_masters_count: existing?.invited_masters_count ?? 0,
      updatedAt: new Date().toISOString(),
    };
    const nextList = existing
      ? list.map((p) => (p.clientKey === key ? updated : p))
      : [updated, ...list];
    this.persistSnapshot({ ...snap, clientPayoutProfiles: nextList });
    return { ok: true, profile: updated };
  }

  async saveClientPayoutRequisites(params: {
    clientId?: string;
    clientPhone: string;
    clientName?: string;
    payout_phone: string;
    payout_bank: string;
  }): Promise<{ ok: true; profile: ClientPayoutProfile } | { ok: false; error: string }> {
    const normalizedPayout = normalizeSbpPhone(params.payout_phone);
    const check = validatePayoutRequisites({
      payout_phone: normalizedPayout,
      payout_bank: params.payout_bank,
    });
    if (!check.ok) {
      return { ok: false, error: `Ошибка сохранения реквизитов СБП. ${check.error}` };
    }
    const rawAccountPhone = String(params.clientPhone || '').trim() || check.payout_phone;
    const key = normalizeClientPayoutKey(rawAccountPhone);
    if (!key) {
      return {
        ok: false,
        error: 'Ошибка сохранения реквизитов СБП. Укажите корректный телефон аккаунта заказчика.',
      };
    }
    const snap = await this.loadAll();
    const list = snap.clientPayoutProfiles ?? [];
    const existing = list.find((p) => p.clientKey === key);
    const updated: ClientPayoutProfile = {
      id: existing?.id || params.clientId,
      clientKey: key,
      clientPhone: existing?.clientPhone || normalizeSbpPhone(rawAccountPhone),
      clientName: params.clientName?.trim() || existing?.clientName,
      client_bonus_balance: existing?.client_bonus_balance ?? 0,
      pending_bonus_balance: existing?.pending_bonus_balance,
      client_bonus_history: existing?.client_bonus_history,
      payout_phone: check.payout_phone,
      payout_bank: check.payout_bank,
      invite_code: existing?.invite_code || computeDeterministicClientInviteCode(rawAccountPhone),
      invited_by_code: existing?.invited_by_code,
      invited_clients_count: existing?.invited_clients_count ?? 0,
      invited_masters_count: existing?.invited_masters_count ?? 0,
      updatedAt: new Date().toISOString(),
    };
    const nextList = existing
      ? list.map((p) => (p.clientKey === key ? updated : p))
      : [updated, ...list];
    this.persistSnapshot({ ...snap, clientPayoutProfiles: nextList });
    return { ok: true, profile: updated };
  }

  async createPayoutRequest(params: {
    clientPhone: string;
    clientName?: string;
    amount: number;
  }): Promise<{ ok: true; request: PayoutRequest } | { ok: false; error: string }> {
    const key = normalizeClientPayoutKey(params.clientPhone);
    if (!key) return { ok: false, error: 'Укажите корректный телефон заказчика.' };
    const snap = await this.loadAll();
    const profile = (snap.clientPayoutProfiles ?? []).find((p) => p.clientKey === key);
    if (!profile) return { ok: false, error: 'Сначала сохраните реквизиты СБП (телефон и банк).' };
    const minAmount = normalizeMinPayoutAmount(snap.settings.min_payout_amount, DEFAULT_MIN_PAYOUT_AMOUNT);
    const reserved = (snap.payoutRequests ?? [])
      .filter((r) => r.clientId === key && (r.status === 'waiting_master' || r.status === 'awaiting_confirmation'))
      .reduce((sum, r) => sum + r.amount, 0);
    const available = Math.max(0, profile.client_bonus_balance - reserved);
    const check = validatePayoutRequestAmount({
      amount: params.amount,
      bonusBalance: available,
      minPayoutAmount: minAmount,
      payout_phone: profile.payout_phone,
      payout_bank: profile.payout_bank,
    });
    if (!check.ok) return check;
    const nowIso = new Date().toISOString();
    const newReq: PayoutRequest = {
      id: `po-${Date.now()}`,
      clientId: key,
      clientPhone: profile.clientPhone,
      clientName: params.clientName?.trim() || profile.clientName,
      amount: check.amount,
      payout_phone: profile.payout_phone!,
      payout_bank: profile.payout_bank!,
      status: 'waiting_master',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.persistSnapshot({ ...snap, payoutRequests: [...(snap.payoutRequests ?? []), newReq] });
    return { ok: true, request: newReq };
  }

  async markPayoutRequestTransferred(params: {
    requestId: string;
    masterId: string;
    receiptUrl: string;
    comment?: string;
  }): Promise<{ ok: true; request: PayoutRequest } | { ok: false; error: string }> {
    if (!isSafeReceiptUrl(params.receiptUrl)) {
      return { ok: false, error: 'Прикрепите корректный скриншот чека (PNG, JPG, WebP).' };
    }
    const snap = await this.loadAll();
    const list = snap.payoutRequests ?? [];
    const req = list.find((r) => r.id === params.requestId);
    if (!req) return { ok: false, error: 'Заявка на вывод не найдена.' };
    if (req.status !== 'waiting_master') {
      return { ok: false, error: 'Эта заявка уже взята в оплату другим мастером или завершена.' };
    }
    const master = snap.masters.find((m) => m.id === params.masterId);
    if (!master) return { ok: false, error: 'Профиль мастера не найден.' };
    if (master.debtBalance < req.amount) {
      return { ok: false, error: 'Сумма заявки превышает ваш текущий долг перед площадкой.' };
    }
    const nowIso = new Date().toISOString();
    const updated: PayoutRequest = {
      ...req,
      status: 'awaiting_confirmation',
      assigned_master_id: master.id,
      assigned_master_name: master.fullName,
      receipt_url: params.receiptUrl.trim(),
      comment: params.comment?.trim() || undefined,
      transferredAt: nowIso,
      updatedAt: nowIso,
    };
    this.persistSnapshot({
      ...snap,
      payoutRequests: list.map((r) => (r.id === req.id ? updated : r)),
    });
    return { ok: true, request: updated };
  }

  private async settleLocalPayout(
    requestId: string,
    opts: { requireClientPhone?: string; actorLabel: string }
  ): Promise<
    | { ok: true; request: PayoutRequest; transaction: Transaction; nextMasterDebt: number; nextClientBonusBalance: number }
    | { ok: false; error: string }
  > {
    const snap = await this.loadAll();
    const list = snap.payoutRequests ?? [];
    const req = list.find((r) => r.id === requestId);
    if (!req) return { ok: false, error: 'Заявка на вывод не найдена.' };
    if (opts.requireClientPhone) {
      if (normalizePhoneDigits(opts.requireClientPhone) !== normalizePhoneDigits(req.clientPhone)) {
        return { ok: false, error: 'Подтвердить получение может только автор заявки.' };
      }
    }
    if (req.status !== 'awaiting_confirmation' || !req.assigned_master_id) {
      return { ok: false, error: 'Заявка ещё не оплачена мастером.' };
    }
    const master = snap.masters.find((m) => m.id === req.assigned_master_id);
    if (!master) return { ok: false, error: 'Профиль мастера-отправителя не найден.' };
    const profiles = snap.clientPayoutProfiles ?? [];
    const profile = profiles.find((p) => p.clientKey === req.clientId);
    const settled = computePayoutOffsetSettlement({
      masterDebtBalance: master.debtBalance,
      clientBonusBalance: profile?.client_bonus_balance ?? 0,
      amount: req.amount,
    });
    const nowIso = new Date().toISOString();
    const tx: Transaction = {
      id: `tx-offset-${Date.now()}`,
      masterId: master.id,
      type: 'p2p_offset',
      amount: req.amount,
      status: 'paid',
      description: `Взаимозачёт: мастер → реферер (${maskReferrerNameForMaster(req.clientName)}, ${opts.actorLabel})`,
      createdAt: nowIso,
    };
    const updatedReq: PayoutRequest = {
      ...req,
      status: 'completed',
      completedAt: nowIso,
      updatedAt: nowIso,
    };
    this.persistSnapshot({
      ...snap,
      masters: snap.masters.map((m) =>
        m.id === master.id
          ? {
              ...m,
              debtBalance: settled.nextMasterDebt,
              oldestUnpaidDebtAt: settled.nextMasterDebt === 0 ? undefined : m.oldestUnpaidDebtAt,
            }
          : m
      ),
      clientPayoutProfiles: profiles.map((p) =>
        p.clientKey === req.clientId
          ? { ...p, client_bonus_balance: settled.nextClientBonusBalance, updatedAt: nowIso }
          : p
      ),
      payoutRequests: list.map((r) => (r.id === req.id ? updatedReq : r)),
      transactions: [tx, ...snap.transactions],
    });
    return {
      ok: true,
      request: updatedReq,
      transaction: tx,
      nextMasterDebt: settled.nextMasterDebt,
      nextClientBonusBalance: settled.nextClientBonusBalance,
    };
  }

  confirmPayoutRequestAsClient(params: { requestId: string; clientPhone: string }) {
    return this.settleLocalPayout(params.requestId, {
      requireClientPhone: params.clientPhone,
      actorLabel: 'подтверждено реферером',
    });
  }

  adminConfirmPayoutRequest(requestId: string) {
    return this.settleLocalPayout(requestId, { actorLabel: 'подтверждено админом' });
  }

  async adminRejectPayoutRequest(
    requestId: string,
    reason?: string
  ): Promise<{ ok: true; request: PayoutRequest } | { ok: false; error: string }> {
    const snap = await this.loadAll();
    const list = snap.payoutRequests ?? [];
    const req = list.find((r) => r.id === requestId);
    if (!req || req.status === 'completed') {
      return { ok: false, error: 'Заявка не найдена или уже завершена.' };
    }
    const updated: PayoutRequest = {
      ...req,
      status: 'waiting_master',
      assigned_master_id: undefined,
      assigned_master_name: undefined,
      receipt_url: undefined,
      transferredAt: undefined,
      comment: reason?.trim() || 'Чек отклонён администратором, заявка возвращена в очередь.',
      updatedAt: new Date().toISOString(),
    };
    this.persistSnapshot({
      ...snap,
      payoutRequests: list.map((r) => (r.id === req.id ? updated : r)),
    });
    return { ok: true, request: updated };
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
    } catch (firstErr) {
      const demoModeEnabled = isClientDemoModeEnabled();
      const isNotConfiguredFirst =
        firstErr instanceof CloudSqlBootstrapError && firstErr.isServerNotConfigured;

      if (!isNotConfiguredFirst) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        try {
          const retrySnap = await this.serverPrimary.loadAll();
          this.activeBackend = 'server';
          return retrySnap;
        } catch (retryErr) {
          const isNotConfiguredRetry =
            retryErr instanceof CloudSqlBootstrapError && retryErr.isServerNotConfigured;
          const allowFallback = shouldFallbackToLocalOnBootstrapError({
            isServerNotConfigured: isNotConfiguredRetry,
            hasActiveServerSession: Boolean(readMasterSessionBackup()),
            activeBackend: this.activeBackend,
            demoModeEnabled,
          });
          if (!allowFallback) {
            throw retryErr;
          }
        }
      } else {
        const allowFallback = shouldFallbackToLocalOnBootstrapError({
          isServerNotConfigured: true,
          hasActiveServerSession: Boolean(readMasterSessionBackup()),
          activeBackend: this.activeBackend,
          demoModeEnabled,
        });
        if (!allowFallback) {
          throw firstErr;
        }
      }

      if (demoModeEnabled && isSupabaseConfigured) {
        try {
          const snap = await this.directSupabase.loadAll();
          this.activeBackend = 'direct';
          if (this.serverRealtimeCb && !this.activeUnsubscribe) {
            this.activeUnsubscribe = this.directSupabase.subscribeRealtime(this.serverRealtimeCb);
          }
          return snap;
        } catch {
          // Fall through to explicit demo local storage preview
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
  savePreferences(prefs: {
    role: UserRole;
    theme: 'light' | 'dark';
    clientPhone: string;
    clientCity: string;
    activeMasterId: string;
  }) {
    return this.active.savePreferences(prefs);
  }
  updateSettings(next: Partial<GlobalSettings>, current: GlobalSettings) {
    return this.active.updateSettings(next, current);
  }
  purgeExpiredOrders() {
    return this.active.purgeExpiredOrders();
  }
  trashOrder(orderId: string) {
    return this.active.trashOrder(orderId);
  }
  restoreOrder(orderId: string) {
    return this.active.restoreOrder(orderId);
  }
  permanentlyDeleteOrder(orderId: string) {
    return this.active.permanentlyDeleteOrder(orderId);
  }
  emptyOrderTrash() {
    return this.active.emptyOrderTrash();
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
  loginUser(
    identifier: string,
    context: { masters: Master[]; admins: AdminMember[]; orders: Order[] }
  ) {
    return this.active.loginUser(identifier, context);
  }
  requestPhoneEmailLink(
    params: { phone: string; role: 'client' | 'master' },
    context: { masters: Master[]; admins: AdminMember[] }
  ) {
    return this.active.requestPhoneEmailLink(params, context);
  }
  loginWithGoogle(
    params: {
      idToken: string;
      claims: GoogleUserClaimsInput;
      role: 'client' | 'master';
      completion?: GoogleAuthCompletionInput;
      refCode?: string;
    },
    context: { masters: Master[]; admins: AdminMember[] }
  ) {
    return this.active.loginWithGoogle(params, context);
  }
  updateMasterCity(masterId: string, city: string) {
    return this.active.updateMasterCity(masterId, city);
  }
  updateMasterSbp(masterId: string, sbpPhone: string, sbpBankName: string) {
    return this.active.updateMasterSbp(masterId, sbpPhone, sbpBankName);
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
  submitPaymentReceipt(
    master: Master,
    amount: number,
    fileOrDataUrl: File | string,
    comment?: string,
    meta?: ReceiptTargetMeta
  ) {
    return this.active.submitPaymentReceipt(master, amount, fileOrDataUrl, comment, meta);
  }
  approvePaymentReceipt(
    receiptId: string,
    master: Master,
    context?: {
      receipt?: PaymentReceiptSubmission;
      creditorMaster?: Master;
      transactions?: Transaction[];
    }
  ) {
    return this.active.approvePaymentReceipt(receiptId, master, context);
  }
  confirmP2pReceipt(
    receiptId: string,
    creditorMasterId: string,
    context?: {
      receipt?: PaymentReceiptSubmission;
      debtorMaster?: Master;
      creditorMaster?: Master;
      transactions?: Transaction[];
    }
  ) {
    return this.active.confirmP2pReceipt(receiptId, creditorMasterId, context);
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
  assignAdmin(input: AssignAdminInput, currentMasters: Master[], currentAdmins: AdminMember[]) {
    return this.active.assignAdmin(input, currentMasters, currentAdmins);
  }
  updateAdminLevel(adminId: string, accessLevel: AdminAccessLevel, currentAdmins: AdminMember[]) {
    return this.active.updateAdminLevel(adminId, accessLevel, currentAdmins);
  }
  revokeAdmin(adminId: string, currentAdmins: AdminMember[]) {
    return this.active.revokeAdmin(adminId, currentAdmins);
  }
  resetDemoData() {
    return this.active.resetDemoData();
  }
  seedDemoData() {
    return this.active.seedDemoData();
  }
  activateMasterBooster(
    masterId: string,
    boosterId: string,
    targetOrderId?: string,
    context?: { master?: Master; orders?: Order[] }
  ) {
    return this.active.activateMasterBooster(masterId, boosterId, targetOrderId, context);
  }
  adjustMasterXp(
    masterId: string,
    delta: number,
    reason: string,
    context?: { master?: Master }
  ) {
    return this.active.adjustMasterXp(masterId, delta, reason, context);
  }
  ensureClientReferralProfile(params: {
    clientPhone: string;
    clientName?: string;
    city?: string;
    refCode?: string;
  }) {
    return this.active.ensureClientReferralProfile(params);
  }
  saveClientPayoutRequisites(params: {
    clientId?: string;
    clientPhone: string;
    clientName?: string;
    payout_phone: string;
    payout_bank: string;
  }) {
    return this.active.saveClientPayoutRequisites(params);
  }
  createPayoutRequest(params: { clientPhone: string; clientName?: string; amount: number }) {
    return this.active.createPayoutRequest(params);
  }
  markPayoutRequestTransferred(params: {
    requestId: string;
    masterId: string;
    receiptUrl: string;
    comment?: string;
  }) {
    return this.active.markPayoutRequestTransferred(params);
  }
  confirmPayoutRequestAsClient(params: { requestId: string; clientPhone: string }) {
    return this.active.confirmPayoutRequestAsClient(params);
  }
  adminConfirmPayoutRequest(requestId: string) {
    return this.active.adminConfirmPayoutRequest(requestId);
  }
  adminRejectPayoutRequest(requestId: string, reason?: string) {
    return this.active.adminRejectPayoutRequest(requestId, reason);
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
